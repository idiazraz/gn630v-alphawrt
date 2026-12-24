#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
# Compile the packages' ucode programs, and load the modules they share. The
# LuCI templates (.ut) are not covered.
# Nothing does that at build time: a typo would only show on a box, as a page
# without its backend. Runs on a throwaway OpenWrt root filesystem, because it
# copies the packages' files over /:
#
#   docker run --rm -v "$PWD:/repo:ro" openwrt/rootfs:x86-64 \
#     /bin/sh /repo/tools/check-ucode.sh
#
# The snapshot image, as in tools/test-mesh.sh: mesh.uc needs a newer ucode than
# the 25.12 release has.
set -u
HERE=$(cd "$(dirname "$0")/.." && pwd)
[ -f /etc/openwrt_release ] && [ ! -e /sys/class/net/br-lan ] || { echo "only for a throwaway OpenWrt container" >&2; exit 1; }
for d in "$HERE"/package/*/root; do cp -r "$d"/. /; done

n=0 fail=0
for f in $(find "$HERE/package" -type f ! -path '*/test/*'); do
	src=$f
	case "$f" in
	*.uc | */rpcd/ucode/*) ;;
	*) head -n 1 "$f" 2>/dev/null | grep -q '^#!/usr/bin/ucode' || continue ;;
	esac
	# a module with exports isn't a program, so import it from one
	if grep -q '^export ' "$f"; then
		src=/tmp/check.uc
		printf 'import * as m from "%s";\n' "/${f#*/root/}" > $src
	fi
	n=$((n + 1))
	ucode -L /usr/share/ucode -c -o /dev/null "$src" || { echo "FAIL ${f#"$HERE"/}"; fail=$((fail + 1)); }
done
echo "$((n - fail))/$n ucode files compile"
[ "$n" -gt 0 ] && [ "$fail" = 0 ]
