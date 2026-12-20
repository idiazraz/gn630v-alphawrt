# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
"""Syntax checks for every tracked script: Python compiles, shell parses, JS parses.

Run: python3 tests/test_syntax.py   (no dependencies; JS is skipped without node)
"""
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILES = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
NODE = shutil.which("node")


def error(path):
    if path.endswith(".py"):
        try:
            compile((ROOT / path).read_bytes(), path, "exec")
        except SyntaxError as e:
            return str(e)
        return None
    if path.endswith(".sh"):
        cmd = ["bash", "-n", path]
    elif path.endswith(".js") and NODE:
        cmd = [NODE, "--check", path]
    else:
        return None
    r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    return r.stderr.strip() or "failed" if r.returncode else None


if __name__ == "__main__":
    checked = failed = 0
    for f in FILES:
        if not (ROOT / f).is_file() or not f.endswith((".py", ".sh", ".js")):
            continue
        checked += 1
        e = error(f)
        if e:
            failed += 1
            print(f"FAIL {f}: {e}")
    print(f"{checked - failed}/{checked} files OK" + ("" if NODE else " (node not found: JS skipped)"))
    sys.exit(1 if failed else 0)
