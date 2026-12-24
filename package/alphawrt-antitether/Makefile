# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
#
# AlphaWRT hotspot sharing block: drops forwarded LAN/guest packets with
# TTL or hop limit 63/127 (a device sharing its connection is one more hop)
# and lists the devices doing it. Settings in uci alphawrt.antitether, rpcd
# status for the Simple UI's Network page, details in
# /usr/libexec/alphawrt/antitether.
#
# This is free software, licensed under the GNU General Public License v2.
#

include $(TOPDIR)/rules.mk

PKG_NAME:=alphawrt-antitether
PKG_VERSION:=1
PKG_RELEASE:=2
PKG_LICENSE:=GPL-2.0-only

include $(INCLUDE_DIR)/package.mk

define Package/alphawrt-antitether
  SECTION:=net
  CATEGORY:=Network
  TITLE:=Block hotspot sharing by LAN devices
  DEPENDS:=+firewall4 +rpcd +jsonfilter
  PKGARCH:=all
endef

define Package/alphawrt-antitether/description
  Stops devices on the LAN or guest Wi-Fi from sharing the connection
  (phone hotspot, a second router): forwarded packets with TTL or hop
  limit 63 or 127 are dropped, and the sharing devices are listed.
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
endef

define Build/Compile
endef

define Package/alphawrt-antitether/install
	$(CP) ./root/* $(1)/
endef

define Package/alphawrt-antitether/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

define Package/alphawrt-antitether/prerm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /usr/libexec/alphawrt/antitether stop
exit 0
endef

$(eval $(call BuildPackage,alphawrt-antitether))
