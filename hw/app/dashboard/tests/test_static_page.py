"""D02: render static dashboard with Playwright against fake_run + collector (needs playwright; skipped if absent)."""
import os, subprocess, sys, time, shutil, tempfile, urllib.request
import pytest

pw = pytest.importorskip("playwright.sync_api")
DASH = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RUN = os.path.join(DASH, "run")
PORT = 8791


def shot(page, name):
    png = tempfile.mktemp(suffix=".png")
    page.screenshot(path=png)
    from PIL import Image
    Image.open(png).convert("RGB").save(os.path.join(RUN, name), "JPEG", quality=70)
    os.unlink(png)


def wait_phase(phase, port, t=60):
    end = time.time() + t
    while time.time() < end:
        try:
            s = urllib.request.urlopen("http://127.0.0.1:%d/state.json" % port).read().decode()
            if '"phase":"%s"' % phase in s and ('"train_rows":0' not in s):
                return
        except Exception:
            pass
        time.sleep(1)
    raise AssertionError("phase %s not reached" % phase)


def test_page_renders_both_phases(tmp_path):
    root = str(tmp_path / "fr")
    procs = []
    try:
        procs.append(subprocess.Popen([sys.executable, os.path.join(DASH, "fake_run.py"), "--root", root, "--fresh",
                                       "--phases", "setup:2,train:14,eval:60", "--tick", "1"]))
        time.sleep(3)
        procs.append(subprocess.Popen([sys.executable, os.path.join(DASH, "collector.py"), "--source", "local",
                                       "--hw-dir", root + "/hw", "--evidence-dir", root + "/evidence",
                                       "--nvidia-smi", root + "/bin/nvidia-smi", "--track", "A",
                                       "--port", str(PORT), "--interval", "2", "--run-dir", str(tmp_path / "run")]))
        time.sleep(2)
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            b = p.chromium.launch()
            page = b.new_page(viewport={"width": 1280, "height": 720})
            errs = []
            page.on("console", lambda m: errs.append(m.text) if m.type == "error" and "404" not in m.text else None)
            page.on("pageerror", lambda e: errs.append(str(e)))
            page.goto("http://127.0.0.1:%d/" % PORT)
            wait_phase("train", PORT)
            time.sleep(5)
            assert page.evaluate("document.documentElement.scrollHeight<=720 && document.documentElement.scrollWidth<=1280")
            for sel in ("#p1", "#p2", "#p3", "#p4", "#clock", "#nonce", "#phase", "#sha"):
                assert page.is_visible(sel), sel
            assert page.inner_text("#nonce") == "2cab5tp5zu17"
            shot(page, "sample.jpg")
            wait_phase("eval", PORT, 60)
            time.sleep(8)
            shot(page, "sample_eval.jpg")
            assert "Validation" in page.inner_text("#p4body")
            assert not errs, errs
            b.close()
    finally:
        for pr in procs:
            pr.terminate()
    for n in ("sample.jpg", "sample_eval.jpg"):
        assert os.path.getsize(os.path.join(RUN, n)) <= 150 * 1024
