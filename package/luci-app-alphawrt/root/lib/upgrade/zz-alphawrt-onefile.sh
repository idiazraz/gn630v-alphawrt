# SPDX-License-Identifier: GPL-2.0-only
# One image file for every install path on the GN630V and GN630E: the
# tclinux-factory.bin that the stock web upgrade takes also goes through
# sysupgrade, without the metadata trailer. The board check stays in
# platform_check_image: the HDR2 header names the model (EN7523,GN630 or
# EN7523,GN630E), and nothing else is written without it.
# Named zz- so include() sources it after platform.sh, which sets the default.
# Limit: an image without metadata skips the compat_version check; a future
# flash layout change must be caught in platform_check_image instead.

case "$(board_name)" in
skyworth,gn630v|skyworth,gn630e) REQUIRE_IMAGE_METADATA=0 ;;
esac
