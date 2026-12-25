# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
"""Syntax checks for every tracked script: Python compiles, shell parses, JS parses.

Also for ucode: a pattern that must match a whole string, /^...$/ or
regexp('^...$'), needs the s flag. Without it ^ and $ match at every line break, so "ok\\n; rm -rf /" passes.
And an rpcd plugin connects to ubus once, in a top-level const: a connection
opened inside a call stays open, and rpcd runs out of files after some hours.
And ^ isn't used to find a line in a /proc file: on the box it only matches the
start of the file. Use \\n, or split into lines.

Run: python3 tests/test_syntax.py   (no dependencies; JS is skipped without node)
"""
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILES = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
NODE = shutil.which("node")
DASH = "dash" if shutil.which("dash") else "bash"
WHOLE = re.compile(r"/\^(?:[^/\\\n\[]|\\.|\[(?:[^\]\\\n]|\\.)*\])*\$/(?!\w*s)\w*"
                   r"|regexp\('\^[^']*\$'\)")

CONNECT = re.compile(r"^(?!const |\s*(?:\*|/[*/])).*(?<![\w.])connect\(")
PROC = re.compile(r"match\(readfile\('/proc/.*/\^")


def ucode(path):
    """The lines of a ucode file, or none for any other file."""
    if path.endswith((".js", ".md", ".py", ".patch")):
        return []
    try:
        lines = (ROOT / path).read_text().split("\n")
    except (UnicodeDecodeError, OSError):
        return []
    return lines if path.endswith(".uc") or "/rpcd/ucode/" in path or "ucode" in lines[0] else []


SOURCED = ("/hotplug.d/", "/rc.button/", "/rc.wps/", "/udhcpc.user.d/")


def shell(path):
    """The program that checks a shell script, or None for any other file. The boxes' own shell is an ash, dash is close to it."""
    try:
        with open(ROOT / path, "rb") as f:
            first = f.readline()
    except OSError:
        return None
    if first.startswith((b"#!/bin/bash", b"#!/usr/bin/env bash")):
        return "bash"
    if first.startswith(b"#!") and b"sh" not in first:
        return None
    return DASH if path.endswith(".sh") or first.startswith((b"#!/bin/sh", b"#!/bin/ash")) or any(d in path for d in SOURCED) else None


def error(path):
    if path.endswith(".py"):
        try:
            compile((ROOT / path).read_bytes(), path, "exec")
        except SyntaxError as e:
            return str(e)
        return None
    if shell(path):
        cmd = [shell(path), "-n", path]
    elif path.endswith(".js") and NODE:
        cmd = [NODE, "--check", path]
    else:
        return None
    r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    return r.stderr.strip() or "failed" if r.returncode else None


if __name__ == "__main__":
    checked = failed = 0
    for f in FILES:
        if not (ROOT / f).is_file() or not (f.endswith((".py", ".js")) or shell(f)):
            continue
        checked += 1
        e = error(f)
        if e:
            failed += 1
            print(f"FAIL {f}: {e}")
    for f in FILES:
        lines = ucode(f)
        checked += bool(lines)
        bad = [f"{n}: {m[0]}" for n, line in enumerate(lines, 1) for m in WHOLE.finditer(line)]
        if bad:
            failed += 1
            print(f"FAIL {f}: a whole-string pattern needs the s flag: line " + ", line ".join(bad))
        leak = [str(n) for n, line in enumerate(lines, 1) if "/rpcd/ucode/" in f and CONNECT.search(line)]
        if leak:
            failed += 1
            print(f"FAIL {f}: a ubus connection per call is never closed, use one top-level const: line " + ", line ".join(leak))
        proc = [str(n) for n, line in enumerate(lines, 1) if PROC.search(line)]
        if proc:
            failed += 1
            print(f"FAIL {f}: ^ only matches the first line of a /proc file: line " + ", line ".join(proc))
    print(f"{checked - failed}/{checked} files OK" + ("" if NODE else " (node not found: JS skipped)"))
    sys.exit(1 if failed else 0)
