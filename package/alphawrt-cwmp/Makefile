# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Ken Marfilla
# Copyright (C) 2026 Razman Zaidi
#
# AlphaWRT TR-069 client: reports the box to the ISP's management server
# (ACS), so the ISP's app and support tools see live fibre telemetry.
# Read-only towards the ISP and on by default. Settings come from the
# preset, the stock firmware, the OLT (OMCI) or DHCP. See docs/TR-069.md.
#
# This is free software, licensed under the GNU General Public License v2.
#

include $(TOPDIR)/rules.mk

PKG_NAME:=alphawrt-cwmp
PKG_VERSION:=2
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-only

include $(INCLUDE_DIR)/package.mk

define Package/alphawrt-cwmp
  SECTION:=net
  CATEGORY:=Network
  TITLE:=Read-only TR-069 client for AlphaWRT
  DEPENDS:=+curl +rpcd-mod-ucode +ucode-mod-fs +ucode-mod-uci +ucode-mod-ubus \
	+ucode-mod-socket +ucode-mod-digest +ucode-mod-math
  PKGARCH:=all
endef

define Package/alphawrt-cwmp/conffiles
/etc/config/cwmp
endef

define Build/Compile
endef

define Package/alphawrt-cwmp/install
	$(CP) ./root/* $(1)/
	chmod 0755 $(1)/usr/sbin/cwmpd $(1)/usr/sbin/cwmpd-connreq \
		$(1)/usr/libexec/cwmp-net $(1)/etc/init.d/cwmpd
endef

$(eval $(call BuildPackage,alphawrt-cwmp))
