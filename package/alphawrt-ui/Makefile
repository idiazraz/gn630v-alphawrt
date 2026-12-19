# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
#
# AlphaWRT Simple UI: the everyday pages at http://<box>/, with LuCI kept as
# Advanced at /cgi-bin/luci/. Static HTML, ES modules and one CSS file built
# ahead of time by ui/build.sh (the compiled root/www/alphawrt/ui.css is
# committed, so the build needs nothing new). See SIMPLE-UI.md.
#
# This is free software, licensed under the GNU General Public License v2.
#

include $(TOPDIR)/rules.mk

PKG_NAME:=alphawrt-ui
PKG_VERSION:=0.3.0
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-only

include $(INCLUDE_DIR)/package.mk

define Package/alphawrt-ui
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=AlphaWRT Simple UI
  DEPENDS:=+luci-app-alphawrt +rpcd +uhttpd +uhttpd-mod-ubus +rpcd-mod-ucode +ucode-mod-fs +ucode-mod-ubus +ethtool-full
  PKGARCH:=all
endef

define Package/alphawrt-ui/description
  Phone-first everyday pages (Home, Wi-Fi, Devices, Fibre, System, VPN,
  Quick Setup) on top of the AlphaWRT rpcd backend, sharing LuCI's login.
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
endef

define Build/Compile
endef

define Package/alphawrt-ui/install
	$(CP) ./root/* $(1)/
	ID=$$$$(cd ./root/www/alphawrt && find . -type f | LC_ALL=C sort | xargs cat | md5sum | cut -c1-12); \
		echo $$$$ID > $(1)/www/alphawrt/build.txt; \
		mkdir -p $(1)/www/alphawrt/b; \
		ln -s .. $(1)/www/alphawrt/b/$$$$ID
endef

define Package/alphawrt-ui/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || { cp /www/alphawrt/index.html /www/index.html; /etc/init.d/rpcd reload; /etc/init.d/alphawrt-traffic enable; /etc/init.d/alphawrt-traffic restart; }
endef

$(eval $(call BuildPackage,alphawrt-ui))
