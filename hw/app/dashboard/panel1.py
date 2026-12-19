#!/usr/bin/env python3
"""Panel 1: blurred screenshot of the Modal page -> dashboard/run/panel1.jpg (620x330 JPEG q70).

Without --storage-state (or when the capture fails and no old image exists) a
fallback card drawn from run/state.json is written instead. A failed capture
keeps the previous image and is logged. Secrets/storage state are never printed.
"""
import argparse
import html
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
RUN_DIR = os.path.join(HERE, "run")
W, H = 620, 330
SHOT_W, SHOT_H = 1240, 660

EMAIL_RE = r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"
MONEY_RE = r"\$ ?[0-9][0-9,]*(\.[0-9]+)?"
KEY_RE = r"(ak-|as-|tok|sk-|github_pat_|hf_)[A-Za-z0-9_-]{6,}|[A-Za-z0-9_-]{32,}"

BLUR_JS = r"""
(cfg) => {
  const res = cfg.patterns.map(p => new RegExp(p));
  const mark = el => { el.style.setProperty('filter', 'blur(6px)', 'important'); el.setAttribute('data-p1blur', '1'); };
  const run = () => {
    const w = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const t = n.nodeValue || '';
      if (t.length < 3 || !n.parentElement) continue;
      if (res.some(r => r.test(t))) mark(n.parentElement);
    }
    document.querySelectorAll('input,textarea').forEach(e => {
      if (res.some(r => r.test(e.value || ''))) mark(e);
    });
    cfg.selectors.forEach(s => { try { document.querySelectorAll(s).forEach(mark); } catch (e) {} });
  };
  run();
  if (!window.__p1obs) {
    window.__p1obs = new MutationObserver(run);
    window.__p1obs.observe(document.documentElement, {childList: true, subtree: true, characterData: true});
  }
}
"""


def log(msg):
    print("[panel1 %s] %s" % (time.strftime("%H:%M:%S"), msg), file=sys.stderr, flush=True)


def find_ffmpeg(arg):
    return arg or shutil.which("ffmpeg") or "ffmpeg"


def to_jpeg(ffmpeg, src, dst):
    """Resize any image to WxH JPEG q70 (ffmpeg q:v ~ 5 ~= q70)."""
    cmd = [ffmpeg, "-y", "-loglevel", "error", "-i", src, "-vf",
           "scale=%d:%d:flags=lanczos" % (W, H), "-q:v", "5", "-frames:v", "1", dst]
    subprocess.run(cmd, check=True, timeout=60)


def publish(tmp_jpg, out):
    os.makedirs(os.path.dirname(out), exist_ok=True)
    os.replace(tmp_jpg, out)


def card_html(run_dir):
    st = {}
    try:
        with open(os.path.join(run_dir, "state.json"), encoding="utf-8") as f:
            st = json.load(f)
    except Exception:  # noqa: BLE001
        pass
    m = st.get("machine") or {}
    rows = [("Track", st.get("track") or st.get("tag")), ("Phase", st.get("phase")),
            ("Source", m.get("source")), ("App", m.get("app")), ("Sandbox", m.get("sandbox")),
            ("GPU", m.get("gpu")), ("Uptime s", m.get("uptime_s")),
            ("Est. $/h", m.get("price_per_hour_est")), ("Updated", st.get("collected_utc"))]
    body = "".join("<tr><td>%s</td><td>%s</td></tr>" % (html.escape(k), html.escape(str(v if v is not None else "-")))
                   for k, v in rows)
    return ("<html><body style='margin:0;width:%dpx;height:%dpx;background:#0f172a;color:#e2e8f0;"
            "font:22px sans-serif'><div style='padding:24px 40px'><div style='font-size:30px;color:#7dd3fc'>"
            "Modal Sandbox (fallback card)</div><table style='margin-top:14px;font-size:24px'>%s</table>"
            "</div></body></html>" % (SHOT_W, SHOT_H, body))


def capture(args, use_page):
    """Return path of a raw PNG, or raise."""
    from playwright.sync_api import sync_playwright
    fd, raw = tempfile.mkstemp(suffix=".png", prefix="panel1_")
    os.close(fd)
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        try:
            kw = {"viewport": {"width": SHOT_W, "height": SHOT_H}}
            if use_page and args.storage_state:
                kw["storage_state"] = args.storage_state
            ctx = browser.new_context(**kw)
            page = ctx.new_page()
            if use_page:
                page.goto(args.url, wait_until="load", timeout=args.timeout * 1000)
                page.wait_for_timeout(int(args.settle * 1000))
                page.evaluate(BLUR_JS, {"patterns": [EMAIL_RE, MONEY_RE, KEY_RE],
                                        "selectors": args.blur_selector or []})
                page.wait_for_timeout(300)
            else:
                page.set_content(card_html(args.run_dir))
            page.screenshot(path=raw, type="png")
        finally:
            browser.close()
    return raw


def once(args):
    out = os.path.join(args.run_dir, "panel1.jpg")
    use_page = bool(args.storage_state and args.url)
    if args.storage_state and not os.path.isfile(args.storage_state):
        log("storage state file not found; using fallback card")
        use_page = False
    raw = None
    tmp_jpg = out + ".tmp.jpg"
    try:
        raw = capture(args, use_page)
        os.makedirs(args.run_dir, exist_ok=True)
        to_jpeg(find_ffmpeg(args.ffmpeg), raw, tmp_jpg)
        publish(tmp_jpg, out)
        log("wrote %s (%s)" % (out, "page" if use_page else "card"))
        return True
    except Exception as e:  # noqa: BLE001
        log("capture failed (%s: %s); %s" % (type(e).__name__, str(e).splitlines()[0][:200] if str(e) else "",
                                              "keeping old image" if os.path.exists(out) else "no image yet"))
        if os.path.exists(tmp_jpg):
            os.unlink(tmp_jpg)
        if use_page and not os.path.exists(out):
            try:  # first image must exist: fall back to the card
                raw2 = capture(args, False)
                to_jpeg(find_ffmpeg(args.ffmpeg), raw2, tmp_jpg)
                publish(tmp_jpg, out)
                os.unlink(raw2)
                log("wrote fallback card")
            except Exception as e2:  # noqa: BLE001
                log("fallback card failed: %s" % type(e2).__name__)
        return False
    finally:
        if raw and os.path.exists(raw):
            os.unlink(raw)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--url", help="Modal page, e.g. https://modal.com/apps/<workspace>/main/deployed/<app>")
    ap.add_argument("--storage-state", help="Playwright storage state file (outside the repo; never printed)")
    ap.add_argument("--blur-selector", action="append", default=[], help="extra CSS selector to blur (repeatable)")
    ap.add_argument("--interval", type=float, default=60)
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--run-dir", default=RUN_DIR)
    ap.add_argument("--ffmpeg", default=None)
    ap.add_argument("--timeout", type=float, default=30, help="page load timeout seconds")
    ap.add_argument("--settle", type=float, default=2.0, help="seconds to wait after load before blurring")
    args = ap.parse_args(argv)
    if args.once:
        return 0 if once(args) else 1
    while True:
        t0 = time.time()
        once(args)
        time.sleep(max(1.0, args.interval - (time.time() - t0)))


if __name__ == "__main__":
    sys.exit(main())
