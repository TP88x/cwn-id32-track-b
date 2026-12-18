"""InvoiceFlow · ai/eval/metrics.py · B11 · answer conversion (= web/src/lib/answer.ts) + quality metrics (track B).

Two jobs, standard library only:

1. Turn the model reply into `answer` exactly like the web does (DESIGN 5.2 · REQUIREMENTS DC-1..DC-4).
   This is a line-by-line port of web/src/lib/answer.ts (parseCents · cleanText · grossValueSpan ·
   selectGrossTokens · confPct · parseModelJson · convertAnswer · convertCompletion), including the
   JavaScript details that differ from plain Python:
     - JSON.parse: NaN / Infinity are not JSON; numbers are IEEE doubles (String(1.0) == "1")
     - JS `\\s` / String.prototype.trim whitespace set (not str.isspace) · `\\d` is ASCII 0-9 only
     - JS `.` never matches \\n \\r \\u2028 \\u2029 · booleans are not numbers
   so `answer` in every predictions file can be recomputed from `raw` (README K9):
     answer_from_raw(raw) == answer   (fields from raw.text, conf_pct from raw.logprobs)

2. Problem 03 section 6 metrics, 1 decimal, half-up:
     acc_invoice_no · acc_invoice_date · acc_gross · acc_all (main)
   M = number of items in the set · `answer: null` = wrong on every field · text exact after trim ·
   money compared in cents.  Hand example of section 6 -> 80.0 80.0 80.0 40.0 (see selftest()).

CLI
  python3 metrics.py FILE.jsonl [...]     scores per model (lines need `truth`, e.g. val_predictions.jsonl)
  python3 metrics.py --recompute FILE...  re-derive every answer from raw, report mismatches (exit 1 if any)
  python3 metrics.py --selftest           section 6 hand example + DC-1/DC-3 edge cases
"""

from __future__ import annotations

import json
import math
import re
import sys
from decimal import Decimal
from fractions import Fraction
from pathlib import Path
from typing import Iterable

TAG = "hw-32b-xp4xcb"

MODEL_KEYS = ("invoice_no", "invoice_date", "seller", "client", "net", "vat", "gross")  # problem 03 section 4
HEADER_KEYS = ("invoice_no", "invoice_date", "seller", "client")
ANSWER_KEYS = ("invoice_no", "invoice_date", "seller", "client", "net_c", "vat_c", "gross_c", "conf_pct")
RAW_KEYS = ("text", "logprobs", "completion_tokens")
METRIC_KEYS = ("acc_invoice_no", "acc_invoice_date", "acc_gross", "acc_all")
MAIN_METRIC = "acc_all"

# ───────────────────────── JavaScript compatibility ─────────────────────────

# ECMAScript WhiteSpace + LineTerminator (what `\s` and String.prototype.trim use)
_JS_WS = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
_JS_WS_CLASS = "[" + re.escape(_JS_WS) + "]"
_JS_WS_RUN = re.compile(_JS_WS_CLASS + "+")
MAX_SAFE_INTEGER = 2**53 - 1


def _is_js_number(v) -> bool:
    """typeof v === "number" && Number.isFinite(v)  (bool is not a number in JS)."""
    if isinstance(v, bool):
        return False
    if isinstance(v, int):
        return True
    return isinstance(v, float) and math.isfinite(v)


def js_number_string(v: int | float) -> str:
    """String(v) for a finite JS number (Number::toString: shortest round-trip digits)."""
    f = float(v)  # JSON.parse turns every number into a double
    if f == 0:
        return "0"  # also -0
    sign = "-" if f < 0 else ""
    digits, exp = _shortest_digits(abs(f))  # value = 0.d1d2..dk x 10^exp  (ECMAScript n = exp)
    k, n = len(digits), exp
    if k <= n <= 21:
        return sign + digits + "0" * (n - k)
    if 0 < n <= 21:
        return sign + digits[:n] + "." + digits[n:]
    if -6 < n <= 0:
        return sign + "0." + "0" * (-n) + digits
    e = n - 1
    es = ("+" if e >= 0 else "-") + str(abs(e))
    return sign + digits[0] + ("." + digits[1:] if k > 1 else "") + "e" + es


def _shortest_digits(f: float) -> tuple[str, int]:
    """(digits, n) with value = 0.digits x 10^n · repr() gives the shortest round-trip digits, as ECMAScript does."""
    _, dig, e = Decimal(repr(f)).normalize().as_tuple()
    digits = "".join(map(str, dig))
    return digits, len(digits) + e


def _reject_constant(name: str):
    raise ValueError(f"{name} is not valid JSON")


def js_json_parse(text: str):
    """JSON.parse: like json.loads but NaN / Infinity / -Infinity are errors (JS rejects them)."""
    return json.loads(text, parse_constant=_reject_constant)


# ───────────────────────── DC-1 · money -> integer cents ─────────────────────────

_AMOUNT_RE = re.compile(r"([+-]?)([0-9]*)(?:\.([0-9]*))?")  # used with fullmatch (= JS ^...$)


def parse_cents(value) -> int | None:
    """Drop `$` and every whitespace -> `,` is the decimal point -> x100, half away from zero, integer math.

    "$ 192,81" -> 19281 · "$ 8 825,67" -> 882567 · "$ 1,005" -> 101 · "$ -5,005" -> -501 · "abc" -> None
    More than one `,`/`.` -> None. A JSON number is converted through String(n) first.
    """
    if isinstance(value, str):
        s = value
    elif _is_js_number(value):
        s = js_number_string(value)
    else:
        return None
    s = _JS_WS_RUN.sub("", s.replace("$", "")).replace(",", ".")
    m = _AMOUNT_RE.fullmatch(s)
    if not m:
        return None
    sign, int_digits, frac_digits = m.group(1), m.group(2), m.group(3) or ""
    if int_digits == "" and frac_digits == "":
        return None  # "" · "." · "-"
    cents = int(int_digits or "0") * 100 + int((frac_digits + "00")[:2])
    if len(frac_digits) > 2 and frac_digits[2] >= "5":
        cents += 1
    if sign == "-":
        cents = -cents
    if abs(cents) > MAX_SAFE_INTEGER:
        return None
    return cents  # Python has no -0


# ───────────────────────── DC-2 · text fields ─────────────────────────


def clean_text(value) -> str | None:
    """Trim (JS whitespace set) · empty / null -> None · a JSON number becomes its String(n)."""
    if isinstance(value, str):
        s = value
    elif _is_js_number(value):
        s = js_number_string(value)
    else:
        return None
    s = s.strip(_JS_WS)
    return s or None


# ───────────────────────── DC-3 · conf_pct from the gross tokens ─────────────────────────

# DESIGN 5.2 step 4 · `"gross"\s*:\s*("(?:[^"\\]|\\.)*"|null)` with JS meanings of \s and `.`
GROSS_VALUE_RE = re.compile(
    '"gross"' + _JS_WS_CLASS + "*:" + _JS_WS_CLASS + '*("(?:[^"\\\\]|\\\\[^\\n\\r\\u2028\\u2029])*"|null)'
)


def gross_value_span(text: str) -> tuple[int, int] | None:
    """[start, end) of the gross value in text (a string value = only the characters inside the quotes)."""
    m = GROSS_VALUE_RE.search(text)
    if not m:
        return None
    start, end = m.start(1), m.end(1)
    if m.group(1).startswith('"'):
        start += 1
        end -= 1
    return start, end


def _utf16_len(s: str) -> int:
    """JS string length (UTF-16 code units); positions must be counted like the web does."""
    return len(s.encode("utf-16-le", "surrogatepass")) // 2


def _utf16_index(text: str, py_index: int) -> int:
    return _utf16_len(text[:py_index])


def to_token_logprobs(content) -> list[dict]:
    if not isinstance(content, list):
        return []
    out = []
    for c in content:
        if not isinstance(c, dict):
            continue
        token, logprob = c.get("token"), c.get("logprob")
        if not isinstance(token, str):
            continue
        lp = float(logprob) if _is_js_number(logprob) else float("-inf")
        out.append({"token": token, "logprob": lp})
    return out


def select_gross_tokens(content) -> list[dict]:
    """Join every token -> find the gross value span -> keep the tokens that overlap it, in order.

    An empty span (`"gross": ""`) keeps the token that covers that position.
    """
    tokens = to_token_logprobs(content)
    joined = "".join(t["token"] for t in tokens)
    span = gross_value_span(joined)
    if span is None:
        return []
    start, end = _utf16_index(joined, span[0]), _utf16_index(joined, span[1])
    picked, pos = [], 0
    for t in tokens:
        ts = pos
        te = pos + _utf16_len(t["token"])
        pos = te
        overlaps = (ts < end and te > start) if end > start else (ts <= start < te)
        if overlaps:
            picked.append({"token": t["token"], "logprob": t["logprob"]})
    return picked


def conf_pct(picked: Iterable[dict]) -> int:
    """⌊exp(Σ logprob) x 100⌋ clipped to 0..100 · no token -> 0."""
    picked = list(picked)
    if not picked:
        return 0
    total = 0.0
    for t in picked:
        lp = t.get("logprob") if isinstance(t, dict) else None
        total += float(lp) if _is_js_number(lp) else float("-inf")
    try:
        x = math.exp(total) * 100
    except OverflowError:
        return 100
    if math.isnan(x):
        return 0
    if math.isinf(x):
        return 100
    pct = math.floor(x)
    return 0 if pct < 0 else min(100, pct)


# ───────────────────────── DC-4 + all steps ─────────────────────────


def parse_model_json(text) -> dict | None:
    """JSON.parse, must be an object with all 7 keys (values may be null) · otherwise None (DC-4)."""
    if not isinstance(text, str):
        return None
    try:
        v = js_json_parse(text)
    except (ValueError, RecursionError):
        return None
    if not isinstance(v, dict):
        return None
    if any(k not in v for k in MODEL_KEYS):
        return None
    return v


def answer_from_obj(obj: dict, picked: list[dict]) -> dict:
    return {
        "invoice_no": clean_text(obj["invoice_no"]),
        "invoice_date": clean_text(obj["invoice_date"]),
        "seller": clean_text(obj["seller"]),
        "client": clean_text(obj["client"]),
        "net_c": parse_cents(obj["net"]),
        "vat_c": parse_cents(obj["vat"]),
        "gross_c": parse_cents(obj["gross"]),
        "conf_pct": conf_pct(picked),
    }


def convert_answer(text, logprobs_content=None, completion_tokens=None) -> tuple[dict | None, dict, str | None]:
    """= convertAnswer of answer.ts -> (answer or None, raw, error or None). raw is always returned."""
    picked = select_gross_tokens(logprobs_content)
    raw = {
        "text": text if isinstance(text, str) else "",
        "logprobs": picked,
        "completion_tokens": completion_tokens if _is_js_number(completion_tokens) else None,
    }
    obj = parse_model_json(text)
    if obj is None:
        return None, raw, "unparsable reply: not a JSON object with all 7 keys (DC-4)"
    return answer_from_obj(obj, picked), raw, None


def convert_completion(body) -> tuple[dict | None, dict, str | None]:
    """= convertCompletion of answer.ts: body of POST /v1/chat/completions (DESIGN 5)."""
    b = body if isinstance(body, dict) else {}
    choices = b.get("choices")
    choice = choices[0] if isinstance(choices, list) and choices else None
    choice = choice if isinstance(choice, dict) else {}
    message = choice.get("message") if isinstance(choice.get("message"), dict) else {}
    logprobs = choice.get("logprobs") if isinstance(choice.get("logprobs"), dict) else {}
    usage = b.get("usage") if isinstance(b.get("usage"), dict) else {}
    return convert_answer(message.get("content"), logprobs.get("content"), usage.get("completion_tokens"))


def answer_from_raw(raw) -> dict | None:
    """Recompute `answer` from a stored `raw` (K9): fields from raw.text, conf_pct from raw.logprobs
    (raw.logprobs already holds only the gross tokens, so they are summed as they are)."""
    if not isinstance(raw, dict):
        return None
    obj = parse_model_json(raw.get("text"))
    if obj is None:
        return None
    lps = raw.get("logprobs")
    return answer_from_obj(obj, lps if isinstance(lps, list) else [])


def truth_from_fields(fields: dict) -> dict:
    """Ground truth (7 printed values from the dataset) in the `answer` shape, with the same DC-1/DC-2 code.
    conf_pct of a ground truth is 100 by definition (it is not used by any metric)."""
    return answer_from_obj({k: fields.get(k) for k in MODEL_KEYS}, [{"token": "", "logprob": 0.0}])


# ───────────────────────── problem 03 section 6 ─────────────────────────


def round_1dp(num: int, den: int) -> float | None:
    """num / den x 100, 1 decimal, half-up on the exact fraction (no float error). None when den == 0."""
    if not den:
        return None
    tenth = Fraction(num * 1000, den)  # value x 10
    fl = tenth.numerator // tenth.denominator
    rounded = fl + (1 if tenth - fl >= Fraction(1, 2) else 0)
    return float(Decimal(rounded) / Decimal(10))


def item_hits(answer, truth: dict) -> dict:
    """{invoice_no, invoice_date, gross, all} as booleans for one item. answer None = all wrong."""
    if not isinstance(answer, dict):
        return {"invoice_no": False, "invoice_date": False, "gross": False, "all": False}
    no = clean_text(answer.get("invoice_no")) == clean_text(truth.get("invoice_no"))
    date = clean_text(answer.get("invoice_date")) == clean_text(truth.get("invoice_date"))
    g_a, g_t = answer.get("gross_c"), truth.get("gross_c")
    gross = (
        not isinstance(g_a, bool) and not isinstance(g_t, bool)
        and (g_a is None or isinstance(g_a, int)) and (g_t is None or isinstance(g_t, int)) and g_a == g_t
    )
    return {"invoice_no": no, "invoice_date": date, "gross": gross, "all": no and date and gross}


def compute(pairs: Iterable[tuple]) -> dict:
    """pairs of (answer or None, truth) -> {n, hits, acc_invoice_no, acc_invoice_date, acc_gross, acc_all}."""
    n = 0
    hit = {"invoice_no": 0, "invoice_date": 0, "gross": 0, "all": 0}
    for answer, truth in pairs:
        n += 1
        for k, v in item_hits(answer, truth).items():
            hit[k] += int(v)
    out = {"n": n, "hits": hit}
    out.update({f"acc_{k}": round_1dp(v, n) for k, v in hit.items()})
    return out


def score_rows(rows: list[dict]) -> dict:
    return compute((r.get("answer"), r["truth"]) for r in rows)


def by_model(rows: list[dict]) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {}
    for r in rows:
        out.setdefault(r.get("model"), []).append(r)
    return out


def read_jsonl(path: Path | str) -> list[dict]:
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def recompute_problems(rows: list[dict]) -> list[str]:
    """Lines whose `answer` is not what answer_from_raw(raw) gives (K9)."""
    probs = []
    for n, r in enumerate(rows, 1):
        ans = r.get("answer")
        if ans is None:
            continue
        again = answer_from_raw(r.get("raw"))
        if again != ans:
            probs.append(f"line {n} ({r.get('id')} · {r.get('model')}): answer {ans} != from raw {again}")
    return probs


# ───────────────────────── selftest ─────────────────────────


def selftest() -> None:
    # problem 03 section 6 hand example: 5 items, ✓/✗ for invoice_no, invoice_date, gross_c
    truth = {"invoice_no": "1", "invoice_date": "01/01/2020", "seller": None, "client": None,
             "net_c": 100, "vat_c": 0, "gross_c": 100, "conf_pct": 100}
    marks = [(1, 1, 1), (1, 1, 1), (0, 1, 1), (1, 0, 1), (1, 1, 0)]
    pairs = []
    for no, date, gross in marks:
        a = dict(truth, conf_pct=90)
        if not no:
            a["invoice_no"] = "2"
        if not date:
            a["invoice_date"] = "02/01/2020"
        if not gross:
            a["gross_c"] = 101
        pairs.append((a, truth))
    r = compute(pairs)
    got = tuple(r[k] for k in METRIC_KEYS)
    assert got == (80.0, 80.0, 80.0, 40.0), got
    assert r["n"] == 5 and r["hits"]["all"] == 2
    # null answer = wrong on every field; M counts it
    r = compute(pairs + [(None, truth)])
    assert (r["n"], r["hits"]["all"], r["acc_all"]) == (6, 2, 33.3), r

    # DC-1 (problem 03 section 2 + B02 board notes)
    for s, want in [("$ 192,81", 19281), ("$ 8 825,67", 882567), ("$ 1,005", 101), ("$ -5,005", -501),
                    ("$ 107,00", 10700), ("abc", None), ("1.234,56", None), ("", None), ("$", None),
                    ("-", None), (",5", 50), ("$\u00a01\u202f234,5", 123450), (None, None), (True, None),
                    (107, 10700), (8825.67, 882567), (1e21, None)]:
        assert parse_cents(s) == want, (s, parse_cents(s), want)
    # DC-2
    assert clean_text("  40378170 ") == "40378170" and clean_text("   ") is None and clean_text(None) is None
    assert clean_text(40378170) == "40378170" and clean_text(1.0) == "1" and clean_text(False) is None
    assert clean_text("\ufeffX\u3000") == "X"
    # String(n) edge cases
    for v, want in [(1.5, "1.5"), (1e-7, "1e-7"), (1.5e-6, "0.0000015"), (1e21, "1e+21"), (123456789012.5, "123456789012.5"),
                    (2**60, "1152921504606847000"), (12345678901234567890, "12345678901234567000"), (-0.0, "0"), (0.1 + 0.2, "0.30000000000000004")]:
        assert js_number_string(v) == want, (v, js_number_string(v), want)
    # DC-3 · gross span over tokens
    toks = [{"token": t, "logprob": lp} for t, lp in [
        ('{"', 0.0), ("gross", 0.0), ('":', 0.0), (' "$', math.log(0.5)), (" 8", 0.0), (" 825", 0.0), (",67", 0.0), ('"}', math.log(0.5))]]
    picked = select_gross_tokens(toks)
    assert [t["token"] for t in picked] == [' "$', " 8", " 825", ",67"], picked
    assert conf_pct(picked) == 50
    assert [t["token"] for t in select_gross_tokens([{"token": '{"gross": null}', "logprob": -0.1}])] == ['{"gross": null}']
    assert select_gross_tokens([{"token": '{"gross": ""}', "logprob": -0.1}])[0]["token"] == '{"gross": ""}'
    assert select_gross_tokens([{"token": '{"net": "1"}', "logprob": 0.0}]) == [] and conf_pct([]) == 0
    assert conf_pct([{"token": "x", "logprob": math.log(0.905)}]) == 90
    # DC-4
    seven = {k: None for k in MODEL_KEYS}
    assert parse_model_json(json.dumps(seven)) is not None
    assert parse_model_json('```json\n' + json.dumps(seven) + '\n```') is None
    assert parse_model_json(json.dumps({k: None for k in MODEL_KEYS[:-1]})) is None
    assert parse_model_json('{"invoice_no": NaN}') is None and parse_model_json("[1]") is None
    # full conversion + recompute from raw
    text = json.dumps({"invoice_no": "40378170", "invoice_date": "10/15/2012", "seller": "A", "client": " B ",
                       "net": "$ 8 250,00", "vat": "$ 575,67", "gross": "$ 8 825,67"})
    pieces = [text[i:i + 3] for i in range(0, len(text), 3)]
    body = {"choices": [{"message": {"content": text},
                         "logprobs": {"content": [{"token": p, "logprob": -0.001} for p in pieces]}}],
            "usage": {"completion_tokens": len(pieces)}}
    ans, raw, err = convert_completion(body)
    assert err is None and ans["gross_c"] == 882567 and ans["client"] == "B" and 0 < ans["conf_pct"] < 100, ans
    assert answer_from_raw(raw) == ans
    assert convert_completion({})[0] is None
    print(f"[{TAG}] metrics selftest OK · section 6 example -> "
          + " ".join(f"{k}={v}" for k, v in zip(METRIC_KEYS, got)))


# ───────────────────────── CLI ─────────────────────────


def main(argv: list[str]) -> int:
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0 if argv else 2
    if argv[0] == "--selftest":
        selftest()
        return 0
    if argv[0] == "--recompute":
        bad = 0
        for p in argv[1:]:
            rows = read_jsonl(p)
            probs = recompute_problems(rows)
            for q in probs:
                print(f"[{TAG}] {p}: {q}")
            bad += len(probs)
            print(f"[{TAG}] {p}: {len(rows)} lines · answer from raw " + ("OK" if not probs else f"{len(probs)} MISMATCH"))
        return 1 if bad else 0
    for p in argv:
        rows = read_jsonl(p)
        for model, lines in by_model(rows).items():
            if any("truth" not in r for r in lines):
                print(f"[{TAG}] {p} [{model}]: {len(lines)} lines · no `truth` (hidden set: hw_checker scores it)")
                continue
            r = score_rows(lines)
            print(f"[{TAG}] {p} [{model}]: n={r['n']} " + " ".join(f"{k}={r[k]}" for k in METRIC_KEYS))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
