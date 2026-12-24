#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
# Build AlphaWRT for the Skyworth GN630V: OpenWrt main at a pinned commit with
# Sirherobrine23's airoha branch and patches/ on top, on his airoha_all kernel
# (open GPON stack, net/xpon) at a pinned commit plus the 6.18 stable fixes in
# base-kernel/ and kernel-patches/. Needs the
# OpenWrt build prerequisites and a case-sensitive filesystem (see README.md).
#
#   ./build.sh [openwrt-dir]      default: ./openwrt
#
# Images end up in <openwrt-dir>/bin/targets/airoha/en7523/:
#   *-squashfs-tclinux-factory.bin   install from the stock web UI
#   *-squashfs-sysupgrade.bin        upgrade from AlphaWRT
#   *-initramfs-kernel.bin           RAM boot over U-Boot TFTP (docs/INSTALL.md)
set -eu

cat >&2 <<'BANNER'
AlphaWRT for the Skyworth GN630V: https://github.com/idiazraz/gn630v-alphawrt
Just want the firmware? Official images, tested on hardware: https://github.com/idiazraz/gn630v-alphawrt/releases
Building a fork? GPL-2.0 allows it. Keep the AlphaWRT name, credit and
notices, and share the source with any image you share (see AGENTS.md).
BANNER

# The airoha branch: the commits BASE has on top of BASE_MAIN
BASE=40dae2d99323675511c85f2830b36133158cf448
BASE_MAIN=936a9a06c837b2a2fdf322ce63714341e5362270
# The OpenWrt main commit they are moved onto (2026-12-22): names the build
# r<main>+<ours>-<main>. A newer one needs patches/0000 made again.
MAIN=dad8b7a1014e362f79dc80c8f76438d6b224a28b
OPENWRT=https://github.com/openwrt/openwrt.git
# GitHub mirror of sirherobrine23.com.br/airoha/openwrt (same commits, faster)
TREE=https://github.com/Sirherobrine23/openwrt.git
KBASE=fcecadf4175c4cf6b98b93d613755402fafefdb5
KTREE=https://github.com/Sirherobrine23/airoha_kernel.git
HERE=$(cd "$(dirname "$0")" && pwd)
DIR=${1:-openwrt}
GIT="git -c user.name=AlphaWRT -c user.email=build@alphawrt.invalid"
GIT_AM="$GIT am -q --committer-date-is-author-date"

[ -d "$DIR/.git" ] || git clone "$TREE" "$DIR"
cd "$DIR"
git cat-file -e "$BASE^{commit}" 2>/dev/null || git fetch -q "$TREE" "$BASE"
git cat-file -e "$MAIN^{commit}" 2>/dev/null || git fetch -q "$OPENWRT" "$MAIN"
# a run that stopped in the middle of either leaves its state behind
git am --abort 2>/dev/null || git rebase --abort 2>/dev/null || :
# -f: a previous run leaves the voice nodes appended to the board dts
git checkout -q -f -B alphawrt "$BASE"
# Where both sides changed a line the airoha one wins; patches/0000 puts
# right what that gets wrong
$GIT rebase -q -X theirs --committer-date-is-author-date --onto "$MAIN" "$BASE_MAIN"
# Same patches give the same commits, so the same SOURCE_DATE_EPOCH (the
# last commit's date) and revision on every machine
$GIT_AM "$HERE"/patches/*.patch
git branch -q -f openwrt-main "$MAIN"
git branch -q -u openwrt-main
git config core.abbrev 10

# The kernel: airoha_all with base-kernel/ and kernel-patches/, in airoha-kernel/ inside the
# tree. OpenWrt archives it from CONFIG_KERNEL_GIT_CLONE_URI at
# CONFIG_KERNEL_GIT_REF and applies no target patches to it. The URI is
# relative to tmp/dl, where the clone runs, so no build path ends up in
# LINUX_VERSION; the same patches give the same commit, so the same ref.
[ -d airoha-kernel/.git ] || git clone -q --no-checkout "$KTREE" airoha-kernel
git -C airoha-kernel cat-file -e "$KBASE^{commit}" 2>/dev/null || git -C airoha-kernel fetch -q "$KTREE" "$KBASE"
git -C airoha-kernel am --abort 2>/dev/null || :
git -C airoha-kernel checkout -q -f -B alphawrt "$KBASE"
(cd airoha-kernel && xz -dc "$HERE"/base-kernel/*.patch.xz | $GIT_AM && $GIT_AM "$HERE"/kernel-patches/*.patch)
KREF=$(git -C airoha-kernel rev-parse HEAD)
# Note: OpenNPU (the NPU firmware) builds with GCC and binutils forks that
# only sirherobrine23.com.br serves, where a full clone takes hours. With
# $SRC_MIRROR/{gcc,binutils,OpenNPU}.git (tools/seed-src-mirror.sh) the
# build clones those instead; without it the build downloads them as usual.
SRC_MIRROR=${SRC_MIRROR:-$HOME/.cache/alphawrt-src}
if [ -d "$SRC_MIRROR/gcc.git" ]; then
	n=0
	for r in gcc binutils OpenNPU; do
		[ -d "$SRC_MIRROR/$r.git" ] || continue
		export GIT_CONFIG_KEY_$n="url.$SRC_MIRROR/$r.git.insteadOf" GIT_CONFIG_VALUE_$n="https://sirherobrine23.com.br/airoha/$r.git"
		n=$((n + 1))
	done
	export GIT_CONFIG_COUNT=$n
fi

# AlphaWRT's own packages go inside the tree (not a linked feed), so the
# images carry no path from the build machine. They aren't in git, so they
# take the tree's date instead of the checkout time.
rm -rf package/alphawrt && cp -R "$HERE/package" package/alphawrt
for p in package/alphawrt/*/; do git log -1 --format=%ct > "$p/version.date"; done
# The NPU runs OpenNPU, built from source (airoha-en7523-npu-firmware);
# the stock NPU blobs no longer go into the image.
rm -rf files
cp "$HERE/config/feeds.conf" feeds.conf
# feeds update skips a feed that is already there, also when its clone was cut
# short or feeds.conf has a new commit: drop those, and check the result
pins() { sed -n 's/^src-git \([^ ]*\) .*\^\([0-9a-f]*\)$/\1 \2/p' feeds.conf; }
at_pin() { [ "$(git -C "feeds/$1" rev-parse HEAD 2>/dev/null)" = "$2" ]; }
pins | while read -r n c; do at_pin "$n" "$c" || rm -rf "feeds/$n"; done
./scripts/feeds update -a
pins | while read -r n c; do at_pin "$n" "$c" || { echo "feed $n is not at $c" >&2; exit 1; }; done
mkdir -p feeds/packages/libs/giflib/patches
cp "$HERE/feed-patches/giflib-990-target-is-linux.patch" feeds/packages/libs/giflib/patches/
# Note: on macOS the host glib2 tools don't link without libiconv named
if [ "$(uname)" = Darwin ] && ! grep -q liconv feeds/packages/libs/glib2/Makefile; then
	sed -i '/^MESON_HOST_ARGS += \$(COMP_ARGS)/a\
HOST_LDFLAGS += -liconv\
MESON_HOST_ARGS += -Dobjc_link_args="-L$(STAGING_DIR_HOSTPKG)/lib -liconv"' feeds/packages/libs/glib2/Makefile
fi
# Phone (TEL port) SIP stack: libre and baresip on mbedtls, which the image
# already carries, instead of OpenSSL, and baresip without its WAV sounds
# (the SLIC makes the line tones). Saves ~2.5 MB of flash.
# The pinned feed has 3.16.0: build 4.14.0, with its security fixes. It also
# registers the plain number as the Contact user by itself (needed for Unifi).
sed -i -e 's/^PKG_VERSION:=.*/PKG_VERSION:=4.14.0/' -e 's/^PKG_RELEASE:=.*/PKG_RELEASE:=1/' \
	-e 's/^PKG_HASH:=.*/PKG_HASH:=72b42ce3c9be7fa4ce785ffefea4e9bb5903094eb6eb786c87ee2d102603ede2/' feeds/telephony/libs/re/Makefile
sed -i -e 's/^PKG_VERSION:=.*/PKG_VERSION:=4.14.0/' -e 's/^PKG_RELEASE:=.*/PKG_RELEASE:=1/' \
	-e 's/^PKG_HASH:=.*/PKG_HASH:=1aa4d65fdd86eb9e58a710b919884d26a89e5bc6e765a6115f547ab9379451de/' feeds/telephony/net/baresip/Makefile
# Note: a tree built before still has the Contact patch 3.16.0 needed
rm -f feeds/telephony/net/baresip/patches/baresip-990-plain-contact-user.patch
grep -q USE_MBEDTLS=ON feeds/telephony/libs/re/Makefile || sed -i \
	-e 's/DEPENDS:=+libopenssl +zlib/DEPENDS:=+libmbedtls +zlib/' \
	-e '/^define Package\/libre$/i CMAKE_OPTIONS += -DUSE_OPENSSL=OFF -DUSE_MBEDTLS=ON' \
	-e '/^define Package\/libre$/i TARGET_LDFLAGS += -lmbedcrypto' feeds/telephony/libs/re/Makefile
grep -q USE_MBEDTLS=ON feeds/telephony/net/baresip/Makefile || sed -i \
	-e '/share\/baresip/d' \
	-e '/^CMAKE_OPTIONS += -DMODULES/i CMAKE_OPTIONS += -DUSE_OPENSSL=OFF -DUSE_MBEDTLS=ON' feeds/telephony/net/baresip/Makefile
# every feed package gn630v.config selects, or defconfig silently drops it
./scripts/feeds install luci dnsproxy luci-proto-wireguard pbr qrencode usteer luci-app-usteer \
	prometheus-node-exporter-lua iperf3 etherwake miniupnpd luci-app-upnp \
	ddns-scripts luci-app-ddns htop cgi-io baresip

cp "$HERE/config/gn630v.config" .config
printf 'CONFIG_DEVEL=y\nCONFIG_KERNEL_GIT_CLONE_URI="../../airoha-kernel"\nCONFIG_KERNEL_GIT_REF="%s"\n' "$KREF" >> .config
# The TEL port's FXS driver (airoha_voip with the Silicon Labs ProSLIC API)
# is proprietary: official images may carry it, but it is not distributed. Put its
# checkout at voip/airoha_voip and the board's voice nodes at
# voip/gn630v-voice.dtsi; without them the build works, and the Phone page
# says the port isn't ready.
if [ -d "$HERE/voip/airoha_voip" ] && [ -f "$HERE/voip/gn630v-voice.dtsi" ]; then
	sh "$HERE/voip/airoha_voip/tools/install-openwrt.sh" .
	rm -rf package/network/services/asterisk-chan-en75xx
	cat "$HERE/voip/gn630v-voice.dtsi" >> target/linux/airoha/dts/en7523-skyworth_gn630v.dts
	printf 'CONFIG_PACKAGE_%s=y\n' kmod-en75xx-slic-si3219x en75xx-proslic-firmware en75xx-fxs-bench-test >> .config
fi
# bridger's BPF program is built with the host clang/llc: on macOS that is
# Homebrew's llvm, which isn't on PATH (on Linux, the distribution's clang
# and llvm packages are)
if [ "$(uname)" = Darwin ]; then
	echo "CONFIG_BPF_TOOLCHAIN_HOST_PATH=\"$(brew --prefix llvm)\"" >> .config
	# the host golang-bootstrap doesn't build on macOS: use Homebrew's Go
	echo "CONFIG_GOLANG_EXTERNAL_BOOTSTRAP_ROOT=\"$(brew --prefix go)/libexec\"" >> .config
	echo "# CONFIG_GOLANG_BUILD_BOOTSTRAP is not set" >> .config
fi
make defconfig
make -j"$(getconf _NPROCESSORS_ONLN)"
# flash budget: kernel, rootfs and package sizes against the 0.3.0 base
python3 "$HERE/tools/budget.py" .
