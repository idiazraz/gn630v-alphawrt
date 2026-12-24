#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
# Test the half-bridge handover (32-alphawrt-halfbridge) with the real netifd,
# dnsmasq, odhcpd and fw4 in OpenWrt containers. A veth to an "isp" namespace
# stands in for PPPoE, namespace "r" is the user's router (udhcpc/odhcp6c).
#   tools/test-halfbridge.sh          all parts, side by side (needs docker)
#   tools/test-halfbridge.sh outage   one part: lease, outage, redial, first, boot or ipv6
# The 30 s outage timer is cut to 6 s here.
set -u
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
	out=$(for p in lease outage redial first boot ipv6; do { sh "$0" $p 2>&1 || echo "FAIL part $p"; } | sed "s/^/$p: /" & done; wait)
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
docker cp -q "$HERE/$H/hotplug.d/iface/32-alphawrt-halfbridge" $n:/etc/hotplug.d/iface/ || exit 1
docker cp -q "$HERE/$H/uci-defaults/96_alphawrt_halfbridge" $n:/etc/hb-migrate || exit 1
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
flaps() { logread | grep -c 'alphawrt-halfbridge.*restarting'; }
# the handover is over: its lock is free and the dnsmasq that runs has read the
# range it wrote. On a slow machine that takes seconds after the state file
served() { local a=$(sed -n 's/^dhcp-range=.*set:[a-z]*,\([0-9.]*\),.*/\1/p' /tmp/dnsmasq*.d/alphawrt-halfbridge.conf 2>/dev/null | head -n 1) p=$(pidof dnsmasq)
	[ -n "$a" ] && [ -n "$p" ] && flock -n /var/lock/alphawrt-halfbridge true && logread | grep "dnsmasq-dhcp\[$p\]: DHCP, " | grep -qF " $a"; }
settle() { wait_for 'served && sleep 1 && served' 20; }
# one DHCP try, as mac $1: prints "ip mask router mtu", or nothing
ask() { settle; r ip link set r0 down; r ip link set r0 address $1; r ip link set r0 up; r ip addr flush dev r0; sleep 1; rm -f /tmp/lease
	/sbin/ip netns exec r /sbin/udhcpc -i r0 -n -q -t 8 -T 1 -O mtu -s /tmp/udhcpc.sh ${2:-} >/dev/null 2>&1; cat /tmp/lease 2>/dev/null; }
cat > /tmp/udhcpc.sh <<'S'
#!/bin/sh
[ "$1" = bound ] && echo "$ip ${mask:-$subnet} ${router:-none} ${mtu:-none}" > /tmp/lease
S
chmod +x /tmp/udhcpc.sh
ip netns add r; ip netns add isp
ip link add pon0 type veth peer name i0; ip link set i0 netns isp
ip link add lan1 type veth peer name r0; ip link set r0 netns r
ip link add lan2 type dummy
for x in r isp; do ip netns exec $x ip link set lo up; done
r ip link set r0 up
ip netns exec isp ip link set i0 up; ip netns exec isp ip addr add 198.51.100.1/32 dev i0
ip netns exec isp ip route add 100.64.0.0/16 dev i0
ip link set pon0 mtu 1480
uci batch >/dev/null <<U
delete network.@device[0].ports
add_list network.@device[0].ports=lan2
set network.@device[0].bridge_empty=1
delete network.globals.ula_prefix
set network.wan=interface
set network.wan.proto=static
set network.wan.device=pon0
set network.wan.ipaddr=$P/32
set network.wan.ip6prefix=2001:db8:1200::/56
set network.halfbridge=interface
set network.halfbridge.proto=static
set network.halfbridge.device=lan1
set network.halfbridge.ip6assign=64
set dhcp.halfbridge=dhcp
set dhcp.halfbridge.interface=halfbridge
set dhcp.halfbridge.dhcpv4=disabled
set dhcp.halfbridge.dhcpv6=server
set dhcp.halfbridge.ra=server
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
uci set alphawrt.setup=setup; uci set alphawrt.setup.mode=halfbridge
[ $part = first ] || uci set alphawrt.setup.hb_router=$MAC
uci commit alphawrt
[ $part = boot ] && uci set network.wan.auto=0 && uci commit network
sh /etc/hb-migrate
/etc/init.d/firewall restart >/dev/null 2>&1
ubus call network reload
/etc/init.d/odhcpd restart
mgmt() { r ip addr flush dev r0; r ip addr add 192.168.100.2/24 dev r0; r ping -c 1 -W 2 192.168.100.1 >/dev/null 2>&1; }

case $part in
lease)
	wait_for '[ -s /tmp/alphawrt-halfbridge ]' 15
	L=$(ask $MAC); ok "router gets the public address, real MTU ($L)" '[ "$(f 1) $(f 4)" = "$P 1480" ]'
	r ip addr add $P/30 dev r0; r ip route add default via $(f 3)
	ok "router reaches the internet" 'r ping -c 2 -W 2 198.51.100.1 >/dev/null'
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
	wait_for '[ -s /tmp/alphawrt-halfbridge ]' 15; settle
	n0=$(flaps); ifdown wan; sleep 2; ifup wan; wait_for '[ ! -e /tmp/alphawrt-halfbridge.down ]' 8; sleep 7
	ok "short redial, same address: port not restarted" '[ $(flaps) = $n0 ]'
	ok "route to the router is back" 'ip route show $P | grep -q lan1'
	uci set network.wan.ipaddr=$P2/32; uci commit network; ubus call network reload
	wait_for '[ "$(cat /tmp/alphawrt-halfbridge)" = $P2 ]' 15
	L=$(ask $MAC); ok "new address after a redial ($L)" '[ "$(f 1)" = $P2 ]'
	;;
outage)
	wait_for '[ -s /tmp/alphawrt-halfbridge ]' 15; settle; n0=$(flaps)
	ifdown wan; sleep 1
	ok "box reachable at once while down" 'wait_for mgmt 5'
	wait_for '[ "$(cat /tmp/alphawrt-halfbridge.down 2>/dev/null)" = told ]' 15; settle
	ok "long outage: port restarted once" '[ $(flaps) = $((n0+1)) ]'
	ok "box still reachable" 'wait_for mgmt 5'
	L=$(ask $MAC "-r $P"); ok "router gets no address ($L)" '[ -z "$L" ]'
	ifup wan; wait_for '[ $(flaps) = $((n0+2)) ]' 15; settle
	ok "back up: port restarted once" '[ $(flaps) = $((n0+2)) ]'
	L=$(ask $MAC); ok "router gets the address again ($L)" '[ "$(f 1)" = $P ]'
	;;
first)
	wait_for '[ -s /tmp/alphawrt-halfbridge ]' 15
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
ipv6)
	ok "old setting migrated" '[ "$(uci get network.halfbridge.ip6assign)" = 57 ]'
	cat > /tmp/v6.sh <<'S'
#!/bin/sh
[ -n "$PREFIXES" ] && echo "$PREFIXES ${RA_MTU:-none}" >> /tmp/v6
S
	chmod +x /tmp/v6.sh; sleep 6
	timeout 10 /sbin/ip netns exec r odhcp6c -s /tmp/v6.sh -N try -P 0 -t 5 r0 >/dev/null 2>&1
	ok "router gets a prefix and the MTU ($(tail -1 /tmp/v6))" 'grep -q "^2001:db8:1200:[0-9a-f:]*/6[0-3],.* 1480$" /tmp/v6'
	ok "the box LAN keeps a prefix" 'ip -6 addr show dev br-lan | grep -q 2001:db8:1200:80::1'
	;;
esac
[ $bad = 0 ] || { ip -4 addr show lan1; ip rule; ip route show table all | grep -v local; nft list table inet alphawrt_hb; r ip addr show r0; r ip neigh; cat /tmp/dnsmasq*.d/* 2>/dev/null; }
exit $bad
IN
