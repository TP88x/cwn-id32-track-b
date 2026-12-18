"""Unit tests for ai/train (no GPU, no network):  python ai/train/test_common.py   (or: pytest ai/train)"""
from __future__ import annotations

import io
import json
import sys
import tarfile
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from common import (  # noqa: E402
    FIELDS,
    SEED,
    TAG,
    extract_fields,
    gt_answer,
    label_issues,
    load_system_prompt,
    parse_answer,
    resize_jpeg,
    score,
    target_text,
    to_cents,
)


def test_identity():
    assert TAG == "hw-32b-xp4xcb" and SEED == 3764752060


def test_dc1_money():
    # REQUIREMENTS DC-1 + problem 03 section 2 + TEST-DATA TC-R4-U1/U2
    assert to_cents("$ 192,81") == 19281
    assert to_cents("$ 8 825,67") == 882567
    assert to_cents("$62853,39") == 6285339
    assert to_cents("214,41") == 21441  # gross labels without "$" still convert
    assert to_cents("$ 0,00") == 0
    assert to_cents("$ -5,00") == -500
    assert to_cents("$ 1,005") == 101  # half-up from the text, no float
    assert to_cents("$ 1,004") == 100
    assert to_cents("abc") is None and to_cents("Total") is None and to_cents(None) is None and to_cents("") is None


def test_extract_three_shapes():
    nested = {"gt_parse": {"header": {"invoice_no": " 40378170 ", "invoice_date": "10/15/2012", "seller": "A", "client": "B"},
                           "items": [{"item_desc": "x", "item_net_worth": "1,00"}],
                           "summary": {"total_net_worth": "$ 8 250,00", "total_vat": "$ 575,67", "total_gross_worth": "$ 8 825,67"}}}
    flat = {"gt_parse": {"invoice_no": "1", "invoice_date": "d", "seller": "s", "client": "c", "item_desc": "x",
                         "total_net_worth": "$1,00", "total_vat": "$0,10", "total_gross_worth": "$1,10"}}
    wrapped = {"gt_parse": {"None": flat["gt_parse"]}}
    f, shape = extract_fields(json.dumps(nested))
    assert shape == "nested" and f["invoice_no"] == "40378170" and f["gross"] == "$ 8 825,67"
    f2, shape2 = extract_fields(json.dumps(flat))
    f3, shape3 = extract_fields(json.dumps(wrapped))
    assert shape2 == "flat" and shape3 == "wrapped:None" and f2 == f3 and f2["vat"] == "$0,10"
    missing = {"gt_parse": {"header": {"invoice_date": "d", "seller": "s", "client": "c"},
                            "summary": {"total_net_worth": "$71,94", "total_vat": "$7,19", "total_gross_worth": "Total"}}}
    f4, _ = extract_fields(json.dumps(missing))
    assert f4["invoice_no"] is None
    assert label_issues(f4) == ["missing:invoice_no", "not_money:gross"]
    assert label_issues(f) == []


def test_target_matches_prompt_format():
    f, _ = extract_fields(json.dumps({"gt_parse": {"invoice_no": "61356291", "invoice_date": None, "seller": "S", "client": "C",
                                                   "total_net_worth": "$ 192,81", "total_vat": "$ 19,28", "total_gross_worth": "$ 212,09"}}))
    t = target_text(f)
    assert t.startswith('{"invoice_no": "61356291", "invoice_date": null, "seller": "S"')
    assert list(json.loads(t)) == list(FIELDS)
    assert parse_answer(t) == gt_answer(f)


def test_parse_answer_dc2_dc4():
    a = parse_answer('{"invoice_no": "  7 ", "invoice_date": "", "seller": null, "client": "C", "net": "$ 1,00", "vat": "$0,07", "gross": "x"}')
    assert a == {"invoice_no": "7", "invoice_date": None, "seller": None, "client": "C", "net_c": 100, "vat_c": 7, "gross_c": None}
    assert parse_answer("I cannot read") is None
    assert parse_answer('{"invoice_no": "1"}') is None  # missing keys
    assert parse_answer('```json\n{}\n```') is None
    assert parse_answer(None) is None


def test_score_hand_example():
    # problem 03 section 6: 5 invoices -> 80.0 / 80.0 / 80.0 / 40.0
    truth = [{"invoice_no": "n", "invoice_date": "d", "gross_c": 1}] * 5
    marks = [(1, 1, 1), (1, 1, 1), (0, 1, 1), (1, 0, 1), (1, 1, 0)]
    answers = [{"invoice_no": "n" if a else "x", "invoice_date": "d" if b else "x", "gross_c": 1 if c else 2} for a, b, c in marks]
    m = score(answers, truth)
    assert (m["acc_invoice_no"], m["acc_invoice_date"], m["acc_gross"], m["acc_all"]) == (80.0, 80.0, 80.0, 40.0)
    assert score([None], truth[:1])["acc_all"] == 0.0


def test_resize_like_dispatcher():
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (2481, 3508), "white").save(buf, format="JPEG")
    out, size = resize_jpeg(buf.getvalue(), 1280, 90)
    assert size == (905, 1280)
    with Image.open(io.BytesIO(out)) as im:
        assert im.format == "JPEG" and im.size == (905, 1280)
    small = io.BytesIO()
    Image.new("RGB", (300, 200), "white").save(small, format="PNG")
    assert resize_jpeg(small.getvalue(), 1280, 90)[1] == (300, 200)  # never upscaled


def test_system_prompt_from_b08():
    text, src = load_system_prompt()
    assert src.name == "system.txt" and text == text.strip()
    for key in FIELDS:
        assert key in text


def test_deterministic_tar():
    from train import deterministic_tar

    with tempfile.TemporaryDirectory() as d:
        src = Path(d) / "adapter"
        src.mkdir()
        (src / "adapter_config.json").write_text("{}")
        (src / "adapter_model.safetensors").write_bytes(b"\0" * 10)
        deterministic_tar(src, Path(d) / "a.tar.gz")
        (src / "adapter_config.json").touch()  # new mtime must not change the archive
        deterministic_tar(src, Path(d) / "b.tar.gz")
        assert (Path(d) / "a.tar.gz").read_bytes() == (Path(d) / "b.tar.gz").read_bytes()
        with tarfile.open(Path(d) / "a.tar.gz") as t:
            assert t.getnames() == ["adapter", "adapter/adapter_config.json", "adapter/adapter_model.safetensors"]


if __name__ == "__main__":
    tests = [(n, f) for n, f in sorted(globals().items()) if n.startswith("test_") and callable(f)]
    for name, fn in tests:
        fn()
        print(f"PASS {name}")
    print(f"{len(tests)} tests passed")
