#!/usr/bin/env python3
"""Fixture images for T09 · TEST-PLAN 3.2–3.5 (G1–G6) · output: fixtures/g_files/

Usage: python3 g_make.py NAME [NAME...]   (builds only missing files; deterministic)

Rules by file name (the mock reads its result from the name prefix only):
  *_s<digits>.jpg   JPEG padded with 0x00 after EOI to exactly <digits> bytes (G2 sizes)
  bad_type.gif      real GIF (GIF89a)          · fake_gif.jpg  GIF content with .jpg name
  bad_type.pdf      bytes start with %PDF-1.4  · *.png         white 64x64 PNG
  otherwise         white 64x64 JPEG (quality 90)
"""
import io
import os
import re
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "g_files")


def img_bytes(fmt: str) -> bytes:
    buf = io.BytesIO()
    im = Image.new("RGB", (64, 64), "white")
    if fmt == "JPEG":
        im.save(buf, "JPEG", quality=90)
    else:
        im.save(buf, fmt)
    return buf.getvalue()


def build(name: str) -> bytes:
    low = name.lower()
    if low in ("bad_type.gif", "fake_gif.jpg"):
        return img_bytes("GIF")
    if low == "bad_type.pdf":
        return b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
    if low.endswith(".png"):
        return img_bytes("PNG")
    data = img_bytes("JPEG")
    m = re.search(r"_s(\d{5,})\.jpe?g$", low)
    if m:
        size = int(m.group(1))
        assert size >= len(data), name
        data += b"\x00" * (size - len(data))
    return data


def main(names):
    os.makedirs(OUT, exist_ok=True)
    for n in names:
        n = os.path.basename(n)
        p = os.path.join(OUT, n)
        if os.path.exists(p):
            continue
        data = build(n)
        with open(p, "wb") as f:
            f.write(data)
        m = re.search(r"_s(\d{5,})\.jpe?g$", n.lower())
        if m:
            assert os.path.getsize(p) == int(m.group(1)), n


if __name__ == "__main__":
    main(sys.argv[1:])
