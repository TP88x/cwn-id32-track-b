#!/usr/bin/env python3
"""Open a visible Chromium so YOU can log in, then save the storage state.

Usage: python3 dashboard/login_state.py --out /path/outside/repo/_private/modal_state.json [--url https://modal.com/login]

Keep the output file in a private folder (e.g. _private/), never inside the repo
and never commit it. This script never logs in for you and never prints the state.
"""
import argparse
import os
import sys


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True, help="where to save storage state (keep in _private/, outside the repo)")
    ap.add_argument("--url", default="https://modal.com/login")
    args = ap.parse_args(argv)
    from playwright.sync_api import sync_playwright
    out = os.path.abspath(os.path.expanduser(args.out))
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=False)
        ctx = browser.new_context()
        page = ctx.new_page()
        page.goto(args.url)
        print("Log in yourself in the opened browser window.")
        input("When you are logged in, press Enter here to save the state... ")
        fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        os.close(fd)
        ctx.storage_state(path=out)
        os.chmod(out, 0o600)
        browser.close()
    print("Saved storage state to %s (keep it private, do not commit)" % out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
