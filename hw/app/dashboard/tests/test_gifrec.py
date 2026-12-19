import http.server
import os
import re
import shutil
import subprocess
import sys
import threading

import pytest

DASH = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, DASH)
import gifrec  # noqa: E402

pytestmark = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="no ffmpeg")

PAGE = b"""<html><body style="font:40px sans-serif"><div id=c>0</div>
<script>let n=0;setInterval(()=>{document.getElementById('c').textContent=++n;
document.body.style.background='hsl('+(n*30%360)+',60%,70%)'},200)</script></body></html>"""
LOGIN = b"""<html><body><input data-testid=login-username><input type=password data-testid=login-password>
<button data-testid=login-submit onclick="location.href='/home'">go</button></body></html>"""


class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = LOGIN if self.path == "/login" else PAGE
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


@pytest.fixture
def server():
    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    yield "http://127.0.0.1:%d/" % s.server_address[1]
    s.shutdown()


def probe(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries",
                          "stream=width,r_frame_rate", "-of", "csv=p=0", path],
                         capture_output=True, text=True).stdout.strip()
    return out


def test_record_gif(server, tmp_path):
    out = str(tmp_path / "x.gif")
    r = subprocess.run([sys.executable, os.path.join(DASH, "gifrec.py"), "--url", server,
                        "--seconds", "4", "--out", out], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert os.path.getsize(out) <= 3 * 1024 * 1024
    assert probe(out).startswith("960,10/1")
    m = re.search(r"duration=([\d.]+)s fps=(\d+) width=(\d+)", r.stdout)
    assert m and float(m.group(1)) <= 20 and m.group(2) == "10" and m.group(3) == "960"


def test_steps_and_login(server, tmp_path, monkeypatch):
    steps = tmp_path / "s.py"
    steps.write_text("def run(page):\n    page.mouse.click(10, 10)\n")
    out = str(tmp_path / "y.gif")
    monkeypatch.setenv("GIFREC_PW", "secret")
    rc = gifrec.main(["--url", server, "--seconds", "2", "--out", out, "--steps", str(steps),
                      "--login", "--user", "u", "--password-env", "GIFREC_PW"])
    assert rc == 0 and os.path.getsize(out) > 0


def test_login_requires_env(server, tmp_path, monkeypatch):
    monkeypatch.delenv("NOPE_PW", raising=False)
    with pytest.raises(SystemExit):
        gifrec.main(["--url", server, "--out", str(tmp_path / "z.gif"), "--login",
                     "--user", "u", "--password-env", "NOPE_PW"])


def test_size_ladder(tmp_path):
    # tiny size limit forces the fallback ladder down to fps 8 / smaller colors
    webm_dir = tmp_path
    src = str(webm_dir / "n.mp4")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i",
                    "testsrc2=size=1280x720:rate=25", "-t", "3", src], check=True)
    out = str(tmp_path / "n.gif")
    info = gifrec.make_gif(src, out, "ffmpeg", 3, max_bytes=1)
    assert info["fps"] == 8 and info["colors"] == 64
