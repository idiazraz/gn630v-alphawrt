#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
# Under the login banner: the version and the address of the pages, as they are
# now. /etc/banner is written once, and an SK-G7220 keeps it over an update.
(
	. /etc/openwrt_release
	. /lib/functions/network.sh
	echo " $DISTRIB_DESCRIPTION"
	network_get_ipaddr ip lan 2>/dev/null && echo " Basic and Advanced web interface: http://$ip"
	echo
)
