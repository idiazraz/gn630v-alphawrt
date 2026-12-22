# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
"""Syntax checks for every tracked script: Python compiles, shell parses, JS parses.

Shell includes the packages' scripts without an extension: the ones with a
shell shebang, and the snippets other scripts source (hotplug.d, rc.button,
udhcpc.user.d). ucode needs an OpenWrt root filesystem: tools/check-ucode.sh.

Run: python3 tests/test_syntax.py   (no dependencies; JS is skipped without node)
"""
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILES = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
NODE = shutil.which("node")

SOURCED = ("/hotplug.d/", "/rc.button/", "/rc.wps/", "/udhcpc.user.d/")


def kind(path):
    """py, js, bash or sh for a script, None for anything else."""
    ext = {".py": "py", ".js": "js", ".mjs": "js"}.get(Path(path).suffix)
    if ext:
        return ext
    with open(ROOT / path, "rb") as f:
        first = f.readline(80)
    if first.startswith(b"#!"):
        return "bash" if b"bash" in first else "sh" if b"/sh" in first or b"/ash" in first or b"rc.common" in first else None
    return "sh" if path.endswith(".sh") or any(d in path for d in SOURCED) else None


def error(path, kind):
    if kind == "py":
        try:
            compile((ROOT / path).read_bytes(), path, "exec")
        except SyntaxError as e:
            return str(e)
        return None
    if kind == "js" and not NODE:
        return None
    cmd = [NODE, "--check", path] if kind == "js" else [kind, "-n", path]
    r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    return r.stderr.strip() or "failed" if r.returncode else None


if __name__ == "__main__":
    checked = failed = 0
    for f in FILES:
        k = kind(f) if (ROOT / f).is_file() else None
        if not k:
            continue
        checked += 1
        e = error(f, k)
        if e:
            failed += 1
            print(f"FAIL {f}: {e}")
    print(f"{checked - failed}/{checked} files OK" + ("" if NODE else " (node not found: JS skipped)"))
    sys.exit(1 if failed else 0)
