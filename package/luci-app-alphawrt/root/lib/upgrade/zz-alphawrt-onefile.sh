# SPDX-License-Identifier: GPL-2.0-only
# One image file for every install path on the GN630V and GN630E: the
# tclinux-factory.bin that the stock web upgrade takes also goes through
# sysupgrade, without the metadata trailer. The board check stays in
# platform.sh: the HDR2 header names the model, and nothing else is written
# without it.
# Named zz- so include() sources it after platform.sh, which sets the default.
# Limit: an image without metadata skips the compat_version check; a future
# flash layout change must be caught in platform_check_image instead.

# The whole file, as the stock web upgrade checks it: the length and checksum in
# the header. The header comes first, so a download cut short has a good one, and
# it would be written over the system that is running. 74 = broken, not even
# --force installs it. gzip ends its output with the CRC-32 of what it read; the
# header has that number inverted.
alphawrt_check_whole() {
	local hdr len crc size
	set -- "$1" $(hexdump -n 16 -e '4/4 "%u "' "$1")
	hdr=$3 len=$4 crc=$5
	size=$(wc -c < "$1")
	[ "$hdr" = 256 ] && [ "${len:-0}" -gt 256 ] || { echo "The image header is damaged"; return 74; }
	[ "$size" -ge "$len" ] || {
		echo "The file is cut short ($size of $len bytes): download it again"; return 74; }
	[ "$(tail -c +257 "$1" | head -c $((len - 256)) | gzip -c | tail -c 8 | hexdump -n 4 -e '1/4 "%u"')" = $((crc ^ 0xffffffff)) ] || {
		echo "The file is damaged (wrong checksum): download it again"; return 74; }
}

case "$(board_name)" in
skyworth,gn630v|skyworth,gn630e)
	REQUIRE_IMAGE_METADATA=0
	platform_check_image() {
		local board=$(board_name) model=EN7523,GN630
		[ "$#" -gt 1 ] && return 1
		${board#skyworth,}_check_image "$1" || return 1
		# the whole name: platform.sh compares as many letters as its own
		# model has, and the GN630E's name starts with the GN630V's
		[ "$board" = skyworth,gn630e ] && model=EN7523,GN630E
		[ "$(dd if="$1" bs=1 skip=92 count=16 2>/dev/null | tr -d '\000')" = "$model" ] || {
			echo "This file is for another model"; return 1; }
		alphawrt_check_whole "$1" || return $?
		! gn630v_bad_blocks "$(alphawrt_bank || alphawrt_install_bank)" || return 74
	} ;;
esac
