#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
"""sysupgrade's check of a GN630V/GN630E image: a whole file for this model
passes, one for the other model is refused, and so is a cut-short or damaged
one (74: broken, --force can't install it).

    python3 tests/test_image_check.py [image.bin ...]   real images must pass too
"""
import os, struct, subprocess, sys, tempfile, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.join(HERE, '../package/luci-app-alphawrt/root/lib/upgrade/zz-alphawrt-onefile.sh')


def image(body, crc=None, model=b'EN7523,GN630'):
    crc = zlib.crc32(body) ^ 0xffffffff if crc is None else crc
    head = struct.pack('<4sIII', b'HDR2', 256, 256 + len(body), crc).ljust(92, b'\0') + model
    return head.ljust(256, b'\0') + body


def check(path, board='gn630v', bad=''):
    # platform.sh's own check, as patches/0002 and the GN630E's have it
    sh = f"""board_name() {{ echo skyworth,{board}; }}
model() {{ [ "$(dd if="$1" bs=1 skip=92 count=$2 2>/dev/null)" = "$3" ]; }}
gn630v_check_image() {{ model "$1" 12 EN7523,GN630; }}
gn630e_check_image() {{ model "$1" 13 EN7523,GN630E; }}
alphawrt_bank() {{ echo a; }}
gn630v_bad_blocks() {{ [ -n "$BAD" ] && echo "bad block in bank $1"; }}
. "{LIB}"
platform_check_image "$1"
"""
    return subprocess.run(['sh', '-c', sh, 'sh', path], env={**os.environ, 'BAD': bad}, stdout=subprocess.PIPE).returncode


body = os.urandom(300001)	# odd length: the rootfs isn't padded
good, other = image(body), image(body, model=b'EN7523,GN630E')
cases = [
    ('whole', good, 0), ('whole, metadata behind it', good + b'{"metadata"}', 0),
    ("the GN630E's file", other, 1), ("another maker's file", image(body, model=b'EN7523,X'), 1),
    ('cut short', good[:200000], 74), ('last byte missing', good[:-1], 74),
    ('one bit wrong', good[:150000] + bytes([good[150000] ^ 1]) + good[150001:], 74),
    ('wrong checksum', image(body, 1), 74), ('only a header', good[:256], 74), ('header cut: no model in it', good[:10], 1),
]
bad = 0
with tempfile.TemporaryDirectory() as d:
    p = os.path.join(d, 'fw.bin')
    for name, data, want in cases:
        open(p, 'wb').write(data)
        got = check(p)
        bad += got != want
        print('ok  ' if got == want else 'FAIL', name, '' if got == want else f'(got {got}, want {want})')
    for name, data, want in [('on a GN630E: its own file', other, 0), ("on a GN630E: the GN630V's", good, 1)]:
        open(p, 'wb').write(data)
        got = check(p, 'gn630e')
        bad += got != want
        print('ok  ' if got == want else 'FAIL', name, '' if got == want else f'(got {got}, want {want})')
    open(p, 'wb').write(good)
    got = check(p, bad='1')
    bad += got != 74
    print('ok  ' if got == 74 else 'FAIL', "a bad block where the kernel goes")
for p in sys.argv[1:]:
    got = check(p, 'gn630e' if 'gn630e' in p.lower() else 'gn630v')
    bad += got != 0
    print('ok  ' if got == 0 else 'FAIL', os.path.basename(p))
sys.exit(bad != 0)
