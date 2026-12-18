# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
"""Syntax checks for every tracked script: Python compiles, shell parses, JS parses."""
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
FILES = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()


def tracked(*suffixes):
    return [f for f in FILES if f.endswith(suffixes) and (ROOT / f).is_file()]


@pytest.mark.parametrize("path", tracked(".py"))
def test_python_compiles(path):
    compile((ROOT / path).read_bytes(), path, "exec")


@pytest.mark.parametrize("path", tracked(".sh"))
def test_shell_parses(path):
    r = subprocess.run(["bash", "-n", path], cwd=ROOT, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


@pytest.mark.skipif(not shutil.which("node"), reason="node not installed")
@pytest.mark.parametrize("path", tracked(".js"))
def test_js_parses(path):
    r = subprocess.run(["node", "--check", path], cwd=ROOT, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
