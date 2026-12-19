#!/usr/bin/env python3
"""Record a web page as a GIF (Playwright record_video + ffmpeg palettegen/paletteuse).

Usage:
  gifrec.py --url URL --seconds 12 --out /tmp/x.gif
  gifrec.py --url URL --login --user alice --password-env HW_PASSWORD --out x.gif
  gifrec.py --url URL --steps steps.py --out x.gif     # steps.py defines run(page)

The password is only read from an environment variable, never from argv.
"""
import argparse
import importlib.util
import os
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit

MAX_SECONDS = 20.0
MAX_BYTES = 3 * 1024 * 1024
WIDTH = 960


def log(msg):
    print(msg, flush=True)


def load_steps(path):
    spec = importlib.util.spec_from_file_location("gifrec_steps", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    if not callable(getattr(mod, "run", None)):
        raise SystemExit("steps file must define run(page)")
    return mod.run


def do_login(page, url, user, password, timeout_ms=15000):
    parts = urlsplit(url)
    login_url = "%s://%s/login" % (parts.scheme, parts.netloc)
    page.goto(login_url, wait_until="load", timeout=timeout_ms)
    page.get_by_test_id("login-username").fill(user)
    page.get_by_test_id("login-password").fill(password)
    page.get_by_test_id("login-submit").click()
    try:
        page.wait_for_url(lambda u: "/login" not in u, timeout=timeout_ms)
    except Exception:
        err = page.get_by_test_id("login-error")
        if err.count() and err.first.is_visible():
            raise SystemExit("login failed: %s" % err.first.inner_text()[:100])
        raise SystemExit("login failed: still on /login")


def record(url, seconds, steps=None, login=None, ffmpeg_dir=None, viewport=(1280, 720)):
    """Return (webm_path, tmpdir). Caller removes tmpdir."""
    from playwright.sync_api import sync_playwright
    tmp = tempfile.mkdtemp(prefix="gifrec_")
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(
            viewport={"width": viewport[0], "height": viewport[1]},
            record_video_dir=tmp,
            record_video_size={"width": viewport[0], "height": viewport[1]})
        page = ctx.new_page()
        video = page.video
        try:
            if login:
                do_login(page, url, login[0], login[1])
            t0 = time.time()
            page.goto(url, wait_until="load", timeout=30000)
            if steps:
                steps(page)
            remain = seconds - (time.time() - t0)
            if remain > 0:
                page.wait_for_timeout(int(remain * 1000))
        finally:
            ctx.close()
            browser.close()
        path = video.path()
    return path, tmp


def ffmpeg_gif(ffmpeg, src, dst, fps, colors, width, max_t, palette):
    vf = "fps=%s,scale=%d:-1:flags=lanczos" % (fps, width)
    base = [ffmpeg, "-y", "-loglevel", "error", "-t", "%.2f" % max_t, "-i", src]
    subprocess.run(base + ["-vf", "%s,palettegen=max_colors=%d" % (vf, colors), palette],
                   check=True)
    subprocess.run(base + ["-i", palette, "-lavfi",
                           "%s [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=4" % vf,
                           "-loop", "0", dst], check=True)


def probe_duration(ffmpeg, path):
    ffprobe = os.path.join(os.path.dirname(ffmpeg), "ffprobe") if os.path.dirname(ffmpeg) \
        else "ffprobe"
    if not shutil.which(ffprobe) and not os.path.isfile(ffprobe):
        ffprobe = "ffprobe"
    try:
        out = subprocess.run([ffprobe, "-v", "error", "-show_entries", "format=duration",
                              "-of", "default=nw=1:nk=1", path],
                             capture_output=True, text=True, check=True).stdout
        return float(out.strip())
    except Exception:
        return None


def make_gif(webm, out, ffmpeg="ffmpeg", seconds=MAX_SECONDS, max_bytes=MAX_BYTES):
    """Convert with fallback ladder. Returns dict(size, duration, fps, colors, width)."""
    seconds = min(seconds, MAX_SECONDS)
    tmp = tempfile.mkdtemp(prefix="gifrec_pal_")
    palette = os.path.join(tmp, "pal.png")
    ladder = [(10, 256), (10, 128), (10, 64), (8, 64)]
    width = WIDTH
    try:
        res = None
        for fps, colors in ladder:
            ffmpeg_gif(ffmpeg, webm, out, fps, colors, width, seconds, palette)
            res = (fps, colors, width)
            if os.path.getsize(out) <= max_bytes:
                break
        else:
            # last resort: shrink width (still reported honestly)
            while os.path.getsize(out) > max_bytes and width > 320:
                width = int(width * 0.8) // 2 * 2
                ffmpeg_gif(ffmpeg, webm, out, 8, 64, width, seconds, palette)
                res = (8, 64, width)
        dur = probe_duration(ffmpeg, out)
        return {"size": os.path.getsize(out), "duration": dur,
                "fps": res[0], "colors": res[1], "width": res[2]}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Record a page into a GIF")
    ap.add_argument("--url", required=True)
    ap.add_argument("--seconds", type=float, default=12, help="max 20")
    ap.add_argument("--out", required=True)
    ap.add_argument("--steps", help="python file defining run(page)")
    ap.add_argument("--login", action="store_true", help="log in at /login first")
    ap.add_argument("--user")
    ap.add_argument("--password-env", help="env var holding the password")
    ap.add_argument("--ffmpeg", default=shutil.which("ffmpeg") or "ffmpeg")
    a = ap.parse_args(argv)

    seconds = max(1.0, min(a.seconds, MAX_SECONDS))
    login = None
    if a.login:
        if not a.user or not a.password_env:
            ap.error("--login needs --user and --password-env")
        pw = os.environ.get(a.password_env)
        if pw is None:
            ap.error("env var %s is not set" % a.password_env)
        login = (a.user, pw)
    steps = load_steps(a.steps) if a.steps else None

    webm, tmp = record(a.url, seconds, steps, login)
    try:
        info = make_gif(webm, a.out, a.ffmpeg, seconds)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    log("gif=%s size=%.2fMB duration=%.1fs fps=%d width=%d colors=%d" % (
        a.out, info["size"] / 1048576.0, info["duration"] or 0, info["fps"],
        info["width"], info["colors"]))
    if info["size"] > MAX_BYTES:
        log("WARNING: GIF still exceeds 3 MB")
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
