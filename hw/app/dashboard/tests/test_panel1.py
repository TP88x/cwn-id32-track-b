import json
import os
import subprocess
import sys

D = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIX = os.path.join(D, "tests", "fixtures", "panel1_page.html")
sys.path.insert(0, D)


def _run(tmp_path, *extra):
    return subprocess.run([sys.executable, os.path.join(D, "panel1.py"), "--once", "--run-dir", str(tmp_path),
                           "--settle", "0.2", *extra], capture_output=True, text=True, timeout=120)


def _size(p):
    out = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "stream=width,height",
                                   "-of", "csv=p=0", str(p)], text=True).strip()
    return tuple(int(x) for x in out.split(","))


def test_page_blur(tmp_path):
    st = tmp_path / "st.json"
    st.write_text(json.dumps({"cookies": [], "origins": []}))
    r = _run(tmp_path, "--url", "file://" + FIX, "--storage-state", str(st), "--blur-selector", "#extra")
    assert r.returncode == 0, r.stderr
    assert _size(tmp_path / "panel1.jpg") == (620, 330)


def test_blur_js_marks():
    from playwright.sync_api import sync_playwright
    import panel1
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page()
        pg.goto("file://" + FIX)
        pg.evaluate(panel1.BLUR_JS, {"patterns": [panel1.EMAIL_RE, panel1.MONEY_RE, panel1.KEY_RE], "selectors": ["#extra"]})
        got = pg.evaluate("[...document.querySelectorAll('[data-p1blur]')].map(e=>e.id)")
        b.close()
    assert sorted(got) == ["extra", "key", "mail", "money"]


def test_fallback_card(tmp_path):
    (tmp_path / "state.json").write_text(json.dumps({"phase": "train", "machine": {"gpu": "2x NVIDIA L4"}}))
    r = _run(tmp_path)
    assert r.returncode == 0, r.stderr
    assert _size(tmp_path / "panel1.jpg") == (620, 330)
