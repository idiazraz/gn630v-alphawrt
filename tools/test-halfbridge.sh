#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
# Test the half-bridge handover (32-alphawrt-halfbridge) with the real netifd,
# dnsmasq, odhcpd and fw4 in OpenWrt containers. A veth to an "isp" namespace
# stands in for PPPoE, with an odhcpd of its own that delegates an IPv6 prefix to
# the box's wan6. Namespace "r" is the user's router (udhcpc/odhcp6c).
#   tools/test-halfbridge.sh          all parts, side by side (needs docker)
#   tools/test-halfbridge.sh outage   one part, see PARTS
# The 30 s outage timer is cut to 6 s here.
set -u
PARTS="lease outage redial first boot login ipv6 on off port sizes"
HERE=$(cd "$(dirname "$0")/.." && pwd)
IMG=alphawrt-hb-lab
# the native image: emulated, the parts take twice as long
case "$(uname -m)" in arm64|aarch64) TAG=armsr-armv8 PLAT=linux/aarch64_generic ;; *) TAG=x86-64 PLAT=linux/amd64 ;; esac
# only this step is tried again, see test-mesh.sh
for i in 1 2 3 0; do
	[ $i = 0 ] && { echo "FAIL no test image after 3 tries"; exit 1; }
	docker build -q -t $IMG --platform $PLAT --build-arg TAG=$TAG - >/dev/null <<'EOD' && break
ARG TAG
FROM openwrt/rootfs:$TAG
RUN mkdir -p /var/run /var/lock /tmp && apk update && apk add ip-full odhcp6c
EOD
	echo "test image: try $i failed" >&2; sleep 2
done
if [ $# = 0 ]; then
	out=$(for p in $PARTS; do { sh "$0" $p 2>&1 || echo "FAIL part $p"; } | sed "s/^/$p: /" & done; wait)
	echo "$out"
	! echo "$out" | grep -q FAIL
	exit
fi
n=alphawrt-hb-$1-$$
trap 'docker rm -f $n >/dev/null 2>&1' EXIT
# /proc/kmsg is the host's, one for all containers: when two logd are told of the
# same message, one gets it and the other hangs in its read until the next one,
# and with it every daemon that logs. So no kernel log here (a box has one logd).
docker run -d --name $n --platform $PLAT --privileged --network none $IMG \
	sh -c 'mount --bind /dev/null /proc/kmsg && exec /sbin/init' >/dev/null || exit 1
H=package/luci-app-alphawrt/root/etc
for f in 32-alphawrt-halfbridge 33-alphawrt-stale6; do docker cp -q "$HERE/$H/hotplug.d/iface/$f" $n:/etc/hotplug.d/iface/ || exit 1; done
for f in 96_alphawrt_halfbridge 98_alphawrt_halfbridge_ipv6; do docker cp -q "$HERE/$H/uci-defaults/$f" $n:/etc/update-$f || exit 1; done
docker cp -q "$HERE/package/alphawrt-ui/root/www/alphawrt/pages/setup.js" $n:/etc/ || exit 1
i=0; until docker exec $n ubus list network.interface.lan >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 30 ] && exit 1; sleep 1; done
docker exec -i $n sh -s "$1" <<'IN'
part=$1 bad=0
sed -i 's/sleep 30$/sleep 6/' /etc/hotplug.d/iface/32-alphawrt-halfbridge
# dnsmasq's jail needs a kernel call Docker's kernel may lack
sed -i 's/procd_add_jail/: procd_add_jail/' /etc/init.d/dnsmasq
P=100.64.9.21 P2=100.64.77.10 MAC=02:00:00:00:00:aa
ok() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; bad=1; logread | grep -iE 'halfbridge|dnsmasq-dhcp' | tail -25; fi; }
wait_for() { local i=0; while [ $i -lt $2 ]; do eval "$1" && return 0; sleep 1; i=$((i+1)); done; return 1; }
f() { echo $L | cut -d' ' -f$1; }
r() { ip netns exec r "$@"; }
isp() { ip netns exec isp "$@"; }
flaps() { logread | grep -c 'alphawrt-halfbridge.*restarting'; }
# the handover is over: its lock is free and the dnsmasq that runs has read the
# range it wrote. On a slow machine that takes seconds after the state file
served() { local a=$(sed -n 's/^dhcp-range=.*set:[a-z]*,\([0-9.]*\),.*/\1/p' /tmp/dnsmasq*.d/alphawrt-halfbridge.conf 2>/dev/null | head -n 1) p=$(pidof dnsmasq)
	[ -n "$a" ] && [ -n "$p" ] && flock -n /var/lock/alphawrt-halfbridge true && logread | grep "dnsmasq-dhcp\[$p\]: DHCP, " | grep -qF " $a"; }
settle() { wait_for 'served && sleep 1 && served' 20; }
# the router's port has its first address, and has restarted for it
started() { wait_for '[ $(flaps) = 1 ]' 20; settle; }
# one DHCP try, as mac $1: prints "ip mask router mtu", or nothing
R=r0
ask() { settle; r ip link set $R down; r ip link set $R address $1; r ip link set $R up; r ip addr flush dev $R; sleep 1; rm -f /tmp/lease
	/sbin/ip netns exec r /sbin/udhcpc -i $R -n -q -t 8 -T 1 ${2:--O mtu} -s /tmp/udhcpc.sh >/dev/null 2>&1; cat /tmp/lease 2>/dev/null; }
# the router's IPv6 on its port $1: asks for a /60 and prints "prefix,lifetimes mtu" of what it gets, and "online" when
# its own network reaches the internet with it
ask6() {
	rm -f /tmp/v6; r ip link set $1 down; r ip link set $1 up
	/sbin/ip netns exec r odhcp6c -s /tmp/v6.sh -N try -P 60 -t 5 $1 >/dev/null 2>&1 &
	wait_for '[ -s /tmp/v6 ]' 20
	local a=$(tail -1 /tmp/v6 2>/dev/null) pd; pd=${a%%::/*}::1
	[ -z "$a" ] || { r ip -6 addr add $pd/64 dev lo nodad; wait_for "r ping -6 -c 1 -W 1 -I $pd 2001:db8:1200::1 >/dev/null 2>&1" 5 && a="$a online"; }
	echo "$a"; kill $!; r ip -6 addr del $pd/64 dev lo 2>/dev/null
}
cat > /tmp/v6.sh <<'S'
#!/bin/sh
[ -n "$PREFIXES" ] && echo "$PREFIXES ${RA_MTU:-none}" >> /tmp/v6
S
chmod +x /tmp/v6.sh
# the public IPv6 address of a device, unless it's an old one
six() { ip -6 -o addr show dev $1 scope global -deprecated | awk '$4 ~ /^2001:/ { print $4 }'; }
wait6() { wait_for "[ -n \"\$(six $1)\" ]" 30; }
# devices with an old one, and what 33-alphawrt-stale6 refuses
old6() { ip -6 -o addr show scope global deprecated | awk '{ print $2, $4 }'; }
refused() { nft list table inet alphawrt_stale6 2>/dev/null | grep -o 'saddr.* meta'; }
cat > /tmp/udhcpc.sh <<'S'
#!/bin/sh
[ "$1" = bound ] && echo "$ip ${mask:-$subnet} ${router:-none} ${mtu:-none}" > /tmp/lease
S
chmod +x /tmp/udhcpc.sh
ip netns add r; ip netns add isp
ip link add pon0 type veth peer name i0; ip link set i0 netns isp
ip link add lan1 type veth peer name r0; ip link set r0 netns r
ip link add lan2 type dummy
ip link add lan3 type veth peer name r3; ip link set r3 netns r
for x in r isp; do ip netns exec $x ip link set lo up; done
r ip link set r0 up
isp ip link set i0 up; isp ip addr add 198.51.100.1/32 dev i0
isp ip route add 100.64.0.0/16 dev i0
isp ip addr add 2001:db8:1200::1/48 dev i0 nodad
ip link set pon0 mtu 1480
# the provider gives a /$1 when the box asks for more: 2001:db8:1200:100::/56
isp6() {
	mkdir -p /tmp/isp; [ -s /tmp/isp/pid ] && kill $(cat /tmp/isp/pid)
	cat > /tmp/isp/dhcp <<U
config dhcp 'i0'
	option interface 'i0'
	option ifname 'i0'
	option ra 'server'
	option ra_default '2'
	list ra_flags 'managed-config'
	option dhcpv6 'server'
	option dhcpv6_pd_min_len '$1'
U
	/sbin/ip netns exec isp odhcpd -u -f -c /tmp/isp >/dev/null 2>&1 &
	echo $! > /tmp/isp/pid
}
# STOP: the provider is silent (each of its router advertisements makes netifd set the addresses again), CONT: it goes on
quiet() { kill -$1 $(cat /tmp/isp/pid); }
isp6 56
# the router's port is $1, the others are on the LAN bridge
hb_port() {
	uci -q delete network.@device[0].ports
	for p in lan1 lan2 lan3; do [ $p = "$1" ] || uci add_list network.@device[0].ports=$p; done
	uci set network.halfbridge.device=$1
}
# half-bridge with the settings of 0.7.0, and what an update makes of them
hb_on() {
	uci batch >/dev/null <<U
set network.halfbridge=interface
set network.halfbridge.proto=static
set network.halfbridge.ip6assign=64
set dhcp.halfbridge=dhcp
set dhcp.halfbridge.interface=halfbridge
set dhcp.halfbridge.dhcpv4=disabled
set dhcp.halfbridge.dhcpv6=server
set dhcp.halfbridge.ra=server
set alphawrt.setup.mode=halfbridge
U
	hb_port lan1
	uci commit; update
}
# the first-boot scripts of an update
update() { for f in /etc/update-*; do sh $f; done; }
hb_off() {
	uci delete network.halfbridge; uci delete dhcp.halfbridge
	uci -q delete network.@device[0].ports; uci set network.@device[0].ports="lan1 lan2 lan3"
	uci set network.lan.ip6assign=60; uci -q delete network.lan.ip6hint
	uci set alphawrt.setup.mode=combo; uci commit
}
uci batch >/dev/null <<U
delete network.@device[0].ports
set network.@device[0].bridge_empty=1
set network.globals.ula_prefix=fd12:3456:789a::/48
set network.wan=interface
set network.wan.proto=static
set network.wan.device=pon0
set network.wan.ipaddr=$P/32
set network.wan6=interface
set network.wan6.proto=dhcpv6
set network.wan6.device=@wan
set network.wan6.reqprefix=48
add firewall zone
set firewall.@zone[-1].name=wan
set firewall.@zone[-1].network=wan
set firewall.@zone[-1].input=REJECT
set firewall.@zone[-1].output=ACCEPT
set firewall.@zone[-1].forward=REJECT
add firewall zone
set firewall.@zone[-1].name=halfbridge
set firewall.@zone[-1].network=halfbridge
set firewall.@zone[-1].input=ACCEPT
set firewall.@zone[-1].output=ACCEPT
set firewall.@zone[-1].forward=REJECT
add firewall forwarding
set firewall.@forwarding[-1].src=halfbridge
set firewall.@forwarding[-1].dest=wan
commit
U
touch /etc/config/alphawrt
uci set alphawrt.setup=setup; uci set alphawrt.setup.mode=combo
[ $part = first ] || uci set alphawrt.setup.hb_router=$MAC
case $part in
boot|login) uci set network.wan.auto=0 ;;
# wan6 on the line itself: its prefix is there before the port restarts, as from a provider that is quick
redial|outage) uci set network.wan6.device=pon0 ;;
esac
[ $part = on ] && uci set network.@device[0].ports="lan1 lan2 lan3" && uci commit || hb_on
# a login that is always refused, for the "login" part
cat > /lib/netifd/proto/refused.sh <<'U'
#!/bin/sh
. /lib/functions.sh
. ../netifd-proto.sh
init_proto "$@"
proto_refused_init_config() { :; }
proto_refused_setup() { sleep 1; proto_notify_error "$1" REFUSED; proto_setup_failed "$1"; }
proto_refused_teardown() { :; }
add_protocol refused
U
chmod +x /lib/netifd/proto/refused.sh
/etc/init.d/firewall restart >/dev/null 2>&1
if [ $part = login ]; then /etc/init.d/network restart; else ubus call network reload; fi
/etc/init.d/odhcpd restart
mgmt() { r ip addr flush dev r0; r ip addr add 192.168.100.2/24 dev r0; r ping -c 1 -W 2 192.168.100.1 >/dev/null 2>&1; }

case $part in
lease)
	started
	L=$(ask $MAC); ok "router gets the public address, real MTU ($L)" '[ "$(f 1) $(f 4)" = "$P 1480" ]'
	r ip addr add $P/30 dev r0; r ip route add default via $(f 3)
	ok "router reaches the internet" 'r ping -c 2 -W 2 198.51.100.1 >/dev/null'
	L=$(ask $MAC "-O router"); ok "the MTU too when it doesn't ask for it ($L)" '[ "$(f 4)" = 1480 ]'
	L=$(ask 02:00:00:00:00:bb); ok "laptop gets a management address ($L)" 'case "$(f 1) $(f 3)" in 192.168.100.1*" none") ;; *) false;; esac'
	uci set alphawrt.setup.mode=combo; uci commit alphawrt; ifdown wan; sleep 2; ifup wan
	clean() { ! nft list table inet alphawrt_hb >/dev/null 2>&1 && ! ls /tmp/alphawrt-halfbridge* >/dev/null 2>&1 && ! ip addr show lan1 | grep -q 192.168.100.1 && ! ip rule | grep -q 138; }
	ok "leaving the mode cleans up" 'wait_for clean 10'
	uci set alphawrt.setup.mode=halfbridge; uci commit alphawrt; ifup wan; wait_for '[ -s /tmp/alphawrt-halfbridge ]' 15; settle
	ip link add usb0 type dummy; uci set network.usbwan=interface; uci set network.usbwan.proto=static; uci set network.usbwan.device=usb0; uci set network.usbwan.ipaddr=172.20.10.2/28; uci commit network; ubus call network reload
	ok "USB backup gets a NAT of its own" 'wait_for "nft list table inet alphawrt_hb_usb 2>/dev/null | grep -q usb0" 8'
	uci set alphawrt.setup.mode=combo; uci commit alphawrt; ACTION=dhcp INTERFACE=halfbridge sh /etc/hotplug.d/iface/32-alphawrt-halfbridge
	ok "leaving the mode gives the WAN its address back" 'wait_for "ip addr show pon0 | grep -q $P" 10'
	ok "and takes the USB NAT away" '! nft list table inet alphawrt_hb_usb >/dev/null 2>&1'
	;;
redial)
	started
	wait6 lan1; n0=$(flaps); ifdown wan; sleep 2; ifup wan; wait_for '[ ! -e /tmp/alphawrt-halfbridge.down ]' 8; sleep 7
	ok "short redial, same address: port not restarted" '[ $(flaps) = $n0 ]'
	ok "route to the router is back" 'ip route show $P | grep -q lan1'
	dns=$(pidof dnsmasq); ip monitor address dev lan1 > /tmp/mon & sleep 1; ACTION=ifup INTERFACE=halfbridge sh /etc/hotplug.d/iface/32-alphawrt-halfbridge; kill $!
	ok "nothing changed: the port keeps its addresses" '! grep -q Deleted /tmp/mon'
	ok "and dnsmasq isn't restarted" '[ "$(pidof dnsmasq)" = "$dns" ]'
	quiet STOP; uci set network.wan.ipaddr=$P2/32; uci commit network; ubus call network reload
	wait_for '[ "$(cat /tmp/alphawrt-halfbridge)" = $P2 ]' 15; settle
	L=$(ask $MAC); ok "new address after a redial ($L)" '[ "$(f 1)" = $P2 ]'
	ok "the port still has IPv6 after its restart ($(six lan1))" '[ -n "$(six lan1)" ]'
	;;
outage)
	started; n0=$(flaps)
	ifdown wan; sleep 1
	ok "box reachable at once while down" 'wait_for mgmt 5'
	wait_for '[ "$(cat /tmp/alphawrt-halfbridge.down 2>/dev/null)" = told ]' 15; settle
	ok "long outage: port restarted once" '[ $(flaps) = $((n0+1)) ]'
	ok "box still reachable" 'wait_for mgmt 5'
	L=$(ask $MAC "-r $P"); ok "router gets no address ($L)" '[ -z "$L" ]'
	quiet STOP; ifup wan; wait_for '[ $(flaps) = $((n0+2)) ]' 15; settle
	ok "back up: port restarted once" '[ $(flaps) = $((n0+2)) ]'
	ok "the port still has IPv6 ($(six lan1))" '[ -n "$(six lan1)" ]'; quiet CONT
	L=$(ask $MAC); ok "router gets the address again ($L)" '[ "$(f 1)" = $P ]'
	L=$(ask6 r0); ok "and IPv6 ($L)" 'echo "$L" | grep -q "online$"'
	;;
first)
	started
	L=$(ask $MAC); ok "no pick: first device gets the address ($L)" '[ "$(f 1)" = $P ]'
	# a redial in the middle of the port restart of an outage
	ifdown wan; wait_for '[ "$(cat /tmp/alphawrt-halfbridge.down 2>/dev/null)" = told ]' 15; ifup wan; wait_for '[ ! -e /tmp/alphawrt-halfbridge.down ]' 15; settle
	ok "back up during the restart: route kept" 'ip route show $P | grep -q lan1'
	ok "table 138 kept" 'ip route show table 138 | grep -q "default via $P"'
	L=$(ask $MAC); ok "address served, not a management one ($L)" '[ "$(f 1)" = $P ]'
	ifdown wan; wait_for '[ "$(cat /tmp/alphawrt-halfbridge.down 2>/dev/null)" = told ]' 15
	L=$(ask 02:00:00:00:00:bb); ok "outage: laptop gets a management address ($L)" 'case "$(f 1) $(f 3)" in 192.168.100.1*" none") ;; *) false;; esac'
	;;
boot)
	wait_for '[ -e /tmp/alphawrt-halfbridge.down ]' 15
	ok "PPPoE never up: box reachable on the port" 'wait_for mgmt 8'
	wait_for '[ "$(cat /tmp/alphawrt-halfbridge.down 2>/dev/null)" = told ]' 15
	L=$(ask 02:00:00:00:00:bb); ok "laptop gets a management address ($L)" 'case "$(f 1)" in 192.168.100.1*) ;; *) false;; esac'
	ifup wan; wait_for '[ -s /tmp/alphawrt-halfbridge ]' 15
	L=$(ask $MAC); ok "first login: router gets the address ($L)" '[ "$(f 1)" = $P ]'
	;;
login)
	# the login takes a few seconds after a start, less than the outage timer
	wait_for '[ -e /tmp/alphawrt-halfbridge.down ]' 15; n0=$(flaps); ifup wan; wait_for '[ $(flaps) -gt $n0 ]' 20; sleep 5
	ok "first login: the port restarts once, so the router asks at once" '[ $(flaps) = $((n0+1)) ]'
	L=$(ask $MAC); ok "router gets the address ($L)" '[ "$(f 1)" = $P ]'
	# a line that drops and is refused at once while the scripts are busy with another interface: netifd keeps one
	# waiting event per interface, and "ifup-failed" takes the place of "ifdown"
	echo '[ "$INTERFACE" != busy ] || sleep 8' > /etc/hotplug.d/iface/00-busy
	ip link add busy0 type dummy; uci set network.busy=interface; uci set network.busy.proto=none; uci set network.busy.device=busy0; uci commit; ubus call network reload; sleep 1
	uci set network.wan.proto=refused; uci commit; ubus call network reload
	wait_for '[ "$(cat /tmp/alphawrt-halfbridge.down 2>/dev/null)" = told ]' 25; sleep 5
	L=$(ask $MAC "-r $P"); ok "login refused at once: router gets no address ($L)" '[ -z "$L" ]'
	;;
ipv6)
	ok "old setting migrated" '[ "$(uci get network.halfbridge.ip6assign)" = 57 ]'
	# Quick Setup's values in the words of `uci show`: $1 is the start of their line in setup.js, $2 the section
	quick() { grep "$1" /etc/setup.js | sed 's/^[^{]*{ *//; s/ *}.*//' | tr , '\n' | sed -n "s/^ *\([a-z0-9_]*\): \('.*'\)$/$2.\1=\2/p"; }
	{ quick "setOrAdd('network', 'halfbridge'," network.halfbridge; quick "setOrAdd('dhcp', 'halfbridge'," dhcp.halfbridge; quick "const HB_LAN6 =" network.lan; } > /tmp/quick
	uci show > /tmp/now; ok "an update gives what Quick Setup writes" '[ $(wc -l < /tmp/quick) = 11 ] && ! grep -vxFf /tmp/now /tmp/quick'
	wait6 lan1
	L=$(ask6 r0); ok "router gets a prefix and the MTU ($L)" 'echo "$L" | grep -q "^2001:db8:1200:[0-9a-f:]*/6[0-3],.* 1480 "'
	ok "its own network reaches the internet" 'echo "$L" | grep -q "online$"'
	ok "a /60 when it asks for one" 'echo "$L" | grep -q "::/60,"'
	ok "the provider's prefix only ($(cat /tmp/v6))" '! grep -q fd12: /tmp/v6'
	ok "it asks again within minutes" '[ "$(echo "$L" | cut -d, -f3)" -le 600 ]'
	ok "the box LAN keeps a prefix" '[ -n "$(six br-lan)" ]'
	ip link set pon0 mtu 1400; ifup wan; sleep 5; wait6 lan1
	# odhcpd starting before netifd has copied the MTU to the port
	echo 1500 > /proc/sys/net/ipv6/conf/lan1/mtu; /etc/init.d/odhcpd restart; sleep 2
	L=$(ask6 r0); ok "another MTU on the line: the router hears it ($L)" 'echo "$L" | grep -q " 1400 "'
	uci delete dhcp.halfbridge.prefix_filter; uci set dhcp.halfbridge.leasetime=1h; uci commit; update
	ok "an update keeps the user's own settings" '[ "$(uci get dhcp.halfbridge.leasetime)$(uci get dhcp.halfbridge.prefix_filter)" = 1h2000::/3 ]'
	# the provider gives a new prefix and lets the old one run out. Its client is paused, or it would undo this
	wait6 br-lan; kill -STOP $(pidof odhcp6c)
	ubus call network.interface notify_proto '{"interface":"wan6","action":0,"link-up":true,"keep":true,"ip6prefix":["2001:db8:1200:100::/56,0,3000","2001:db8:1201:100::/56,3000,3000"]}'
	wait_for 'six br-lan | grep -q 2001:db8:1201:' 10; sleep 2
	ok "traffic from an old prefix of the provider is refused ($(refused))" 'refused | grep -q 2001:db8:1200: && ! refused | grep -q 2001:db8:1201:'
	;;
on)
	# a box that runs in combo mode, with IPv6 up and a phone plugged in
	ip link add usb0 type dummy; uci set network.usbwan=interface; uci set network.usbwan.proto=static; uci set network.usbwan.device=usb0; uci set network.usbwan.ipaddr=172.20.10.2/28; uci commit; ubus call network reload
	wait6 br-lan; sleep 12   # wan6 comes up twice at first
	hb_on; reload_config; wait_for '[ -s /tmp/alphawrt-halfbridge.port ]' 10
	ok "mode turned on: the USB backup has its NAT" 'wait_for "nft list table inet alphawrt_hb_usb 2>/dev/null | grep -q usb0" 3'
	started; ok "the port restarts, so the router gives up its address from the home network" '[ $(flaps) = 1 ]'
	wait6 lan1; sleep 2; ok "the port gets public IPv6 ($(six lan1))" '[ -n "$(six lan1)" ]'
	ok "no old prefix is refused ($(refused))" '[ -z "$(refused)" ]'
	L=$(ask6 r0); ok "the router's own network has IPv6 ($L)" 'echo "$L" | grep -q "online$"'
	ok "the box LAN has it too" '[ -n "$(six br-lan)" ]'
	L=$(ask $MAC); ok "and the router its address ($L)" '[ "$(f 1)" = $P ]'
	;;
off)
	wait6 lan1; sleep 2
	hb_off; reload_config; ACTION=ifdown INTERFACE=halfbridge sh /etc/hotplug.d/iface/32-alphawrt-halfbridge
	sleep 5; wait6 br-lan; sleep 2
	ok "mode turned off: no old prefix on the port ($(old6 | xargs))" '! old6 | grep -q lan1'
	# as a device that was just plugged in: it was the router up to now, and knows a gateway that is gone
	a=$(six br-lan | cut -d/ -f1); r ip link set r0 down; r ip link set r0 up; sleep 5
	ok "the home network has IPv6 ($a)" 'wait_for "r ping -6 -c 1 -W 1 -I r0 2001:db8:1200::1 >/dev/null 2>&1" 30'
	# turned on again, and the box puts the old settings back while the port restarts. That calls no hb_apply
	cp -r /etc/config /tmp/combo; hb_on; reload_config; wait_for '[ -s /tmp/alphawrt-halfbridge.port ]' 10
	cp /tmp/combo/* /etc/config/; reload_config
	ok "mode undone while the port restarts: the WAN has its address" 'wait_for "ip addr show pon0 | grep -q $P" 15'
	ok "and nothing is left ($(ip -4 -o addr show lan1 | awk '{ print $4 }' | xargs))" '! ip -4 -o addr show lan1 | grep -q . && ! ls /tmp/alphawrt-halfbridge* /tmp/dnsmasq*.d/alphawrt-halfbridge.conf >/dev/null 2>&1 && ! nft list table inet alphawrt_hb >/dev/null 2>&1'
	;;
port)
	wait6 lan1; sleep 2
	hb_port lan3; uci commit; reload_config
	clean() { ! ip -o addr show dev lan1 | grep -v " fe80:" | grep -q inet && [ "$(cat /proc/sys/net/ipv4/conf/lan1/proxy_arp)" = 0 ] && ! ip route show table all | grep -q "dev lan1"; }
	ok "another port: nothing left on the old one" 'wait_for clean 15'
	wait6 lan3; ok "the new one has IPv6 ($(six lan3))" '[ -n "$(six lan3)" ]'
	r ip link set r0 down; L=$(ask6 r3); ok "the router's own network has IPv6 there ($L)" 'echo "$L" | grep -q "online$"'
	R=r3; L=$(ask $MAC); ok "and the router its address ($L)" '[ "$(f 1)" = $P ]'
	;;
sizes)
	# what a provider delegates: a /60 or /62 is enough for the router and the box's own LAN, a /64 is the router's
	for size in 60 62 64; do
		isp6 $size; ifup wan6
		wait_for '[ "$(ifstatus wan6 | jsonfilter -e "@[\"ipv6-prefix\"][0].mask")" = $size ]' 30; sleep 3
		if [ $size = 64 ]; then
			ok "/64: the port has it, not the box LAN ($(six lan1))" '[ -n "$(six lan1)" ] && [ -z "$(six br-lan)" ]'
		else
			L=$(ask6 r0); ok "/$size: the router's own network has IPv6 ($L)" 'echo "$L" | grep -q "online$"'
			ok "/$size: the box LAN has it too ($(six br-lan))" '[ -n "$(six br-lan)" ]'
		fi
	done
	;;
esac
[ $bad = 0 ] || { ip -4 addr show lan1; ip rule; ip route show table all | grep -v local; nft list table inet alphawrt_hb; r ip addr show r0; r ip neigh; cat /tmp/dnsmasq*.d/* 2>/dev/null; }
exit $bad
IN
