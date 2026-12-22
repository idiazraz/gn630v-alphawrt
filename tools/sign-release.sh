#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
# Sign a release's SHA256SUMS with the AlphaWRT release key, in OpenWrt's
# usign/signify format, so anyone can check that the images came from us:
#   usign -V -m SHA256SUMS -p alphawrt-release.pub     (on any OpenWrt router)
#   signify -V -m SHA256SUMS -p alphawrt-release.pub   (Linux, BSD, macOS)
#
#   tools/sign-release.sh init        make the key (once) and write alphawrt-release.pub
#   tools/sign-release.sh DIR...      check DIR/SHA256SUMS against the files, sign it
#                                     (DIR/SHA256SUMS.sig), and verify the signature
#
# The private key lives in the macOS login keychain (service
# alphawrt-release-signing), never in a file. Elsewhere, set
# ALPHAWRT_SIGNING_KEY to a base64 DER Ed25519 private key file; init makes
# it when it doesn't exist.
# Forks: make your own key; the AlphaWRT key signs official images only.
set -euo pipefail
cd "$(dirname "$0")/.."
SVC=alphawrt-release-signing
PUB=alphawrt-release.pub
OPENSSL=${OPENSSL:-$(command -v /opt/homebrew/bin/openssl || command -v openssl)}
"$OPENSSL" version | grep -q '^OpenSSL [3-9]' || { echo "need OpenSSL 3 or newer (set OPENSSL=)" >&2; exit 1; }

key() {  # base64 DER private key on stdout
	if [ -n "${ALPHAWRT_SIGNING_KEY:-}" ]; then cat "$ALPHAWRT_SIGNING_KEY"
	else security find-generic-password -s "$SVC" -w; fi
}
b64() { "$OPENSSL" base64 -A; }
# usign/signify blob: "Ed" + 8-byte key number + key or signature.
# The key number is the first 8 bytes of sha256(public key).
keynum() { printf %s "$1" | "$OPENSSL" base64 -d -A | "$OPENSSL" dgst -sha256 -binary | head -c 8; }
rawpub() { key | "$OPENSSL" base64 -d -A | "$OPENSSL" pkey -inform DER -pubout -outform DER | tail -c 32 | b64; }

if [ "${1:-}" = init ]; then
	if key >/dev/null 2>&1; then echo "a signing key already exists; refusing to replace it" >&2; exit 1; fi
	k=$("$OPENSSL" genpkey -algorithm ed25519 -outform DER | b64)
	if [ -n "${ALPHAWRT_SIGNING_KEY:-}" ]; then (umask 077; echo "$k" > "$ALPHAWRT_SIGNING_KEY")
	else security add-generic-password -a alphawrt -s "$SVC" -l "AlphaWRT release signing key" -w "$k"; fi
	p=$(rawpub)
	{ echo "untrusted comment: AlphaWRT release key"; { printf Ed; keynum "$p"; printf %s "$p" | "$OPENSSL" base64 -d -A; } | b64; echo; } > "$PUB"
	echo "wrote $PUB; back up the private key (${ALPHAWRT_SIGNING_KEY:-security find-generic-password -s $SVC -w}) somewhere offline"
	exit 0
fi

[ $# -gt 0 ] || { sed -n '4,17p' "$0" >&2; exit 1; }
[ "$(rawpub)" = "$(sed -n 2p "$PUB" | "$OPENSSL" base64 -d -A | tail -c 32 | b64)" ] || { echo "keychain key does not match $PUB" >&2; exit 1; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
for d in "$@"; do
	s=$d/SHA256SUMS
	# a file that isn't listed would be published without anyone noticing
	for f in "$d"/*.bin "$d"/*.manifest; do
		[ -e "$f" ] || continue
		awk -v f="${f##*/}" '{ sub(/^\*/, "", $2) } $2 == f { ok = 1 } END { exit !ok }' "$s" || { echo "$f is not in $s" >&2; exit 1; }
	done
	(cd "$d" && sha256 -c SHA256SUMS >/dev/null) || { echo "$s does not match the files in $d" >&2; exit 1; }
	sig=$("$OPENSSL" pkeyutl -sign -rawin -keyform DER -inkey <(key | "$OPENSSL" base64 -d -A) -in "$s" | b64)
	{ echo "untrusted comment: signed by AlphaWRT release key"; { printf Ed; keynum "$(rawpub)"; printf %s "$sig" | "$OPENSSL" base64 -d -A; } | b64; echo; } > "$s.sig"
	# check it the way a user would: the public key file only
	"$OPENSSL" pkeyutl -verify -rawin -pubin -keyform DER -inkey <(printf '\x30\x2a\x30\x05\x06\x03\x2b\x65\x70\x03\x21\x00'; sed -n 2p "$PUB" | "$OPENSSL" base64 -d -A | tail -c 32) \
		-in "$s" -sigfile <(sed -n 2p "$s.sig" | "$OPENSSL" base64 -d -A | tail -c 64) >/dev/null
	echo "signed and verified: $s.sig"
done
