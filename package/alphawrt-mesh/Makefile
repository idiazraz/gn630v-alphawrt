# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
#
# AlphaWRT mesh: boxes in AP mode report to the main AlphaWRT box and take
# its Wi-Fi settings; the Simple UI's Mesh page shows the topology and the
# traffic. Agent /usr/libexec/alphawrt/mesh-ap, main side
# /www/cgi-bin/alphawrt-mesh, rpcd alphawrt.mesh.
#
# This is free software, licensed under the GNU General Public License v2.
#

include $(TOPDIR)/rules.mk

PKG_NAME:=alphawrt-mesh
PKG_VERSION:=1
PKG_RELEASE:=4
PKG_LICENSE:=GPL-2.0-only

include $(INCLUDE_DIR)/package.mk

define Package/alphawrt-mesh
  SECTION:=net
  CATEGORY:=Network
  TITLE:=AlphaWRT mesh: main box and access points
  DEPENDS:=+ucode +ucode-mod-fs +ucode-mod-ubus +ucode-mod-uci +ucode-mod-digest +rpcd-mod-ucode +uhttpd +uclient-fetch +nftables-json +alphawrt-antitether +ucode-mod-uloop +iperf3
  PKGARCH:=all
endef

define Package/alphawrt-mesh/description
  One AlphaWRT box runs the network; others in AP mode extend its Wi-Fi
  over cable or 5 GHz wireless (daisy chains included, paired with the
  WPS button), take its Wi-Fi name, password and
  hotspot block setting, and report their clients and traffic to it.
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
endef

define Build/Compile
endef

define Package/alphawrt-mesh/install
	$(CP) ./root/* $(1)/
endef

define Package/alphawrt-mesh/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

$(eval $(call BuildPackage,alphawrt-mesh))
