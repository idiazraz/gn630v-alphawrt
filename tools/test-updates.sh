#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
# What the first-boot scripts for DNS, time and the phone's zone make of a new
# box, and of one that comes from 0.7.0 with its settings. Needs OpenWrt's uci,
# and replaces /etc/config, so only in a container:
#
#   docker run --rm -v "$PWD:/w:ro" openwrt/rootfs:x86-64 sh /w/tools/test-updates.sh
#
# gn630v (and GN630E): 0.7.0 switched encrypted DNS on with every update.
# sk (SK-G7220, SR1041Y): it never did. The SK-G7220 also keeps its files, as
# does any box reflashed from the stock web page or the bootloader: a script that
# ran once never runs again there under its name. After a sysupgrade all run again.
[ -f /.dockerenv ] || { echo "this replaces /etc/config: run it in a container"; exit 1; }
W=$(cd "$(dirname "$0")/.." && pwd)
D=$W/package/luci-app-alphawrt/root/etc/uci-defaults
O=/tmp/old-scripts
fail=0 n=0
mkdir -p $O /var/lock /var/run
u() { uci -q get "$1"; }
# its service, which the public image doesn't have
printf '#!/bin/sh /etc/rc.common\nSTART=90\n' > /etc/init.d/dnsproxy; chmod +x /etc/init.d/dnsproxy
is() { n=$((n + 1)); [ "$2" = "$3" ] || { fail=$((fail + 1)); echo "FAIL $1: \"$2\" instead of \"$3\""; }; }

# as /etc/init.d/boot runs them
run() { for f; do ( . "$f" ); done; uci commit; }
# 0.7.0's own DNS script on the GN630V is what patch 0024 takes away. The other two are still the same
sed -n '/^@@/,/^-- $/s/^-//p' "$W"/patches/0024-*.patch | sed '$d' > $O/95_alphawrt_dns
grep -q "^add_list dhcp.@dnsmasq\[0\].server='127.0.0.1#5353'" $O/95_alphawrt_dns || { echo "no old script in patches/0024"; exit 1; }
old_gn630v() { run $O/95_alphawrt_dns $D/95_alphawrt_quiet_logs $D/97_alphawrt_ntp_server; }
old_sk() { run $D/95_alphawrt_quiet_logs $D/97_alphawrt_ntp_server; }
# the offload defaults are in the OpenWrt tree: what patch 0025 adds, and the lines after it
sed -n '/^+# First boot only/,/^-- $/s/^[+ ]//p' "$W"/patches/0025-*.patch > $O/96_alphawrt_offload
grep -q '^set firewall.@defaults\[0\].flow_offloading=1' $O/96_alphawrt_offload || { echo "no offload script in patches/0025"; exit 1; }
update() { run $D/95_alphawrt_dns $D/95_alphawrt_quiet_logs $O/96_alphawrt_offload $D/97_alphawrt_ntp_server $D/98_alphawrt_ntp_address; }
update_overlay() { run $D/95_alphawrt_dns $D/98_alphawrt_ntp_address; }

# the settings that matter here, as in the 0.7.0 images and as config_generate writes them
new_box() {
	rm -rf /etc/config /tmp/.uci; mkdir -p /etc/config
	/etc/init.d/dnsproxy enable
	printf "config setup 'setup'\n\toption done '0'\n" > /etc/config/alphawrt
	printf "config dnsmasq\n\toption domainneeded 1\n\toption rebind_protection 1\n\toption filter_aaaa 0\n\toption filter_a 0\n" > /etc/config/dhcp
	printf "config interface 'wan'\n\toption proto 'dhcp'\n\nconfig interface 'wan6'\n\toption device '@wan'\n\toption proto 'dhcpv6'\n" > /etc/config/network
	printf "\nconfig globals 'globals'\n" >> /etc/config/network
	printf "config defaults\n\toption input 'REJECT'\n" > /etc/config/firewall
	printf "config system\n\toption log_size '128'\n\nconfig timeserver 'ntp'\n\toption enabled '1'\n\toption enable_server '0'\n" > /etc/config/system
	for i in 0 1 2 3; do printf "\tlist server '%s.openwrt.pool.ntp.org'\n" $i; done >> /etc/config/system
	printf "config dnsproxy 'global'\n\toption enabled '0'\n\tlist listen_addr '127.0.0.1'\n\tlist listen_port '5353'\n\toption log_file ''\n\toption http3 '0'\n\nconfig dnsproxy 'servers'\n\tlist bootstrap 'tls://8.8.8.8'\n\tlist fallback 'tls://9.9.9.9'\n\tlist upstream 'tls://1.1.1.1'\n" > /etc/config/dnsproxy
}

# what the DNS card on the Network page shows
card() {
	case "$(u dhcp.@dnsmasq[0].server)/$(u dhcp.@dnsmasq[0].noresolv)/$(u dnsproxy.global.enabled)" in
	'127.0.0.1#5353/1/1') echo encrypted ;;
	//*) echo provider ;;
	*) echo "own $(u dhcp.@dnsmasq[0].server)" ;;
	esac
}
# a choice there, as pages/network.js saves it, or one in Advanced settings
pick() {
	for c; do case "$c" in
	encrypted) pick isp; uci set dnsproxy.global.enabled=1; uci add_list dhcp.@dnsmasq[0].server='127.0.0.1#5353'; uci set dhcp.@dnsmasq[0].noresolv=1 ;;
	isp) uci -q delete dhcp.@dnsmasq[0].server; uci -q delete dhcp.@dnsmasq[0].noresolv ;;
	own) pick isp; uci add_list dhcp.@dnsmasq[0].server=9.9.9.9; uci set dhcp.@dnsmasq[0].noresolv=1 ;;
	off) pick isp; uci set dnsproxy.global.enabled=0 ;;   # by hand, as the old script's comment said
	wan) uci add_list network.wan.dns=9.9.9.9 ;;
	wan6) uci add_list network.wan6.dns=2620:fe::fe ;;
	peerdns) uci set network.wan.peerdns=0 ;;
	phone) uci set network.voice=interface; uci set network.voice.peerdns=0 ;;   # ours, not the user's
	lan) uci set network.lan=interface; uci add_list network.lan.dns=192.168.1.254 ;;   # an access point set up by hand
	vpn) uci set network.vpn=interface; uci add_list network.vpn.dns=10.64.0.1 ;;
	pppoe) uci set network.pppoe=interface; uci set network.pppoe.peerdns=0 ;;
	file) uci set dhcp.@dnsmasq[0].resolvfile=/etc/my-resolv.conf ;;
	stopped) /etc/init.d/dnsproxy disable ;;
	doh) uci -q delete dnsproxy.servers.upstream; uci add_list dnsproxy.servers.upstream=https://dns.nextdns.io/abc ;;
	esac; done
	uci commit
}

G=https://dns.google/dns-query
# from, what the user chose there, how it's updated, what the card shows after that
t() {
	name="$1, $2, $3" up=$G
	new_box
	case "$1" in new) update ;; *) old_$1 ;; esac
	pick $(echo "$2" | tr + ' ')
	case "$2" in *doh*) up=https://dns.nextdns.io/abc ;; esac
	for i in 1 2 3; do
		$3
		is "$name, update $i" "$(card)" "$4"
		is "$name, update $i: asks" "$(u dnsproxy.servers.upstream)" "$up"
		is "$name, update $i: time servers by address" "$(u system.ntp.server | tr ' ' '\n' | grep -c '^162\.159\.200\.')" 2
		is "$name, update $i: log" "$(u system.@system[0].log_size) $(u dnsproxy.global.log_file)" "512 /dev/null"
		[ $3 = update_overlay ] && break
	done
}
t new nothing update encrypted
t new isp update provider
t new own update 'own 9.9.9.9'
t new doh update encrypted
t gn630v nothing update encrypted
t gn630v isp update provider
t gn630v off update provider
t gn630v own update 'own 9.9.9.9'
t gn630v doh update encrypted
for how in update update_overlay; do
	t sk nothing $how encrypted
	t sk own $how 'own 9.9.9.9'
	t sk wan $how provider
	t sk wan6 $how provider
	t sk peerdns $how provider
	for own in lan vpn pppoe file stopped; do t sk $own $how provider; done
	t sk phone $how encrypted
	t sk encrypted $how encrypted
	t sk encrypted+isp $how provider
	t sk encrypted+doh $how encrypted
done

# the list from before 0.7.0 is replaced
new_box; uci delete dnsproxy.servers.upstream
for s in quic://unfiltered.adguard-dns.com https://cloudflare-dns.com/dns-query; do uci add_list dnsproxy.servers.upstream=$s; done; uci commit
update; is "AdGuard first, as before" "$(u dnsproxy.servers.upstream)" $G
# once: picked again later, it is the user's
uci delete dnsproxy.servers.upstream; uci add_list dnsproxy.servers.upstream=tls://1.1.1.1; uci commit
update; is "an old server picked later" "$(u dnsproxy.servers.upstream)" tls://1.1.1.1
uci delete dnsproxy.servers.upstream; uci commit; update; is "no server at all" "$(u dnsproxy.servers.upstream)" $G

# IPv6 answers are filtered on a line without IPv6, once. After that it's the user's
filter=dhcp.@dnsmasq[0].filter_aaaa
new_box; update; is "IPv6 on: filter" "$(u $filter)" 0
uci set $filter=1; uci commit; update; is "filter switched on by the user" "$(u $filter)" 1
new_box; uci delete network.wan6; uci commit; update; is "IPv6 off: filter" "$(u $filter)" 1
uci set $filter=0; uci commit; update; is "filter switched off by the user" "$(u $filter)" 0
for tunnel in "network.six.proto=6in4" "network.six.ip6prefix=2001:db8::/48" "network.six.allowed_ips=::/0"; do
	new_box; uci delete network.wan6; uci set network.six=interface; uci set $tunnel; uci commit; update; is "IPv6 from elsewhere ($tunnel): filter" "$(u $filter)" 0
done
new_box; old_gn630v; uci set $filter=1; uci commit; update; is "filter switched on by the user in 0.7.0" "$(u $filter)" 1

# flow offloading is switched on once. "None" on the firewall page takes the option away, and packet steering can be
# cleared too. A box from 0.7.0 or 0.7.1 has had it
offload='firewall.@defaults[0].flow_offloading'
new_box; update; is "offload, new box" "$(u $offload)" 1
uci delete $offload; uci commit; update; is "offload None" "$(u $offload)" ""
new_box; old_gn630v; update; is "offload None and steering cleared in 0.7.1" "$(u $offload)" ""
new_box; uci set network.globals.packet_steering=1; uci commit; update; is "offload None, steering still set" "$(u $offload)" ""

# a bigger log is the user's, and so is a list of time servers without OpenWrt's
new_box; uci set system.@system[0].log_size=1024; uci commit; update; is "bigger log" "$(u system.@system[0].log_size)" 1024
new_box; uci delete system.ntp.server; uci add_list system.ntp.server=time.example; uci commit; update; is "own time server" "$(u system.ntp.server)" time.example

# up to 0.7.0 the phone network's zone was open; the other zones aren't ours to touch
printf "config zone\n\toption name 'lan'\n\toption input 'ACCEPT'\n\nconfig zone\n\toption name 'voice'\n\toption input 'ACCEPT'\n" > /etc/config/firewall
zone() { ( . "$W"/package/alphawrt-voice/root/etc/init.d/alphawrt-voice-zone; boot ); }
zone
is "zones: lan, phone" "$(u firewall.@zone[0].input) $(u firewall.@zone[1].input)" "ACCEPT DROP"
# a backup from then, restored later
uci set firewall.@zone[1].input=ACCEPT; uci commit firewall; zone
is "phone zone after a restore" "$(u firewall.@zone[1].input)" DROP

[ $fail = 0 ] && echo "ok: $n checks" || { echo "$fail of $n failed"; exit 1; }
