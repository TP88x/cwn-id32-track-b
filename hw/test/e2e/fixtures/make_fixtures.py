#!/usr/bin/env python3
"""Create deterministic invoice test images for InvoiceFlow phase D (TEST-PLAN 2.2).

Usage:
  python3 make_fixtures.py                 # build the default set into ./files/
  python3 make_fixtures.py NAME [NAME...]  # build only the given file names (on demand)

The mock AI reads its result from the file name only, so every image has the same
content (white 64x64). Exact-size files are JPEG padded with 0x00 after the EOI marker.
"""
import io
import os
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "files")

# Files of TEST-PLAN 3.1 (R1-R4, G7, mock pattern) plus common extras of 2.2.
DEFAULT = [
    "n10000_v700_g10700_m0.jpg", "n10000_v700_g10701_m0.jpg", "n10000_v700_g10702_m0.jpg",
    "n10000_v700_g10698_m0.jpg",
    "n934579_v65420_g999999_m0.jpg", "n934579_v65421_g1000000_m0.jpg", "n934579_v65422_g1000001_m0.jpg",
    "n10000_v700_g10700_m0_r3.jpg", "n10000_v700_g10700_m1.jpg", "n10000_v700_g10700_m2.jpg",
    "n0_v0_g0_m0.jpg", "n1_v0_g1_m0.jpg", "n2_v0_g2_m0.jpg",
    "n934579_v65421_g1000000_m2.jpg", "n10000_v700_g0_m2.jpg", "scan.jpg",
    "n10000_v700_g10702_m1.jpg", "n934579_v65421_g1000000_m1.jpg", "n0_v0_g0_m4.jpg",
    "n10000_v700_g10700_m0_base.png",
]
EXACT_SIZES = [5_242_879, 5_242_880, 5_242_881]


def base_bytes(fmt: str) -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGB", (64, 64), "white")
    if fmt == "JPEG":
        img.save(buf, "JPEG", quality=90)
    else:
        img.save(buf, fmt)
    return buf.getvalue()


def write(name: str, data: bytes) -> None:
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name)
    with open(path, "wb") as f:
        f.write(data)


def make(name: str) -> None:
    low = name.lower()
    if low == "bad_type.gif" or low == "fake_gif.jpg":
        buf = io.BytesIO()
        Image.new("RGB", (64, 64), "white").save(buf, "GIF")
        write(name, buf.getvalue())
    elif low == "bad_type.pdf":
        write(name, b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n")
    elif low.endswith(".png"):
        write(name, base_bytes("PNG"))
    else:
        write(name, base_bytes("JPEG"))


def make_exact(size: int) -> str:
    name = f"n10000_v700_g10700_m0_size{size}.jpg"
    data = base_bytes("JPEG")
    data += b"\x00" * (size - len(data))
    write(name, data)
    assert os.path.getsize(os.path.join(OUT, name)) == size, name
    return name


def main(argv):
    if argv:
        for n in argv:
            make(os.path.basename(n))
        return
    for n in DEFAULT + ["bad_type.gif", "bad_type.pdf", "fake_gif.jpg"]:
        make(n)
    for s in EXACT_SIZES:
        make_exact(s)


if __name__ == "__main__":
    main(sys.argv[1:])
