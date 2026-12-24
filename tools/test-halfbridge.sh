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
PARTS="lease outage redial first boot login ipv6"
HERE=$(cd "$(dirname "$0")/.." && pwd)
IMG=alphawrt-hb-lab
# the native image: emulated, the parts take twice as long
case "$(uname -m)" in arm64|aarch64) TAG=armsr-armv8 PLAT=linux/aarch64_generic ;; *) TAG=x86-64 PLAT=linux/amd64 ;; esac
docker build -q -t $IMG --platform $PLAT --build-arg TAG=$TAG - >/dev/null <<'EOD' || exit 1
ARG TAG
FROM openwrt/rootfs:$TAG
RUN mkdir -p /var/run /var/lock /tmp && apk update && apk add ip-full odhcp6c
# every container's logd would read the host's one kernel log: one of them can hang on it, and what logs then with it
RUN printf '#!/bin/sh\nmount --bind /dev/null /proc/kmsg\n' > /etc/rc.d/S11nokmsg && chmod +x /etc/rc.d/S11nokmsg
EOD
if [ $# = 0 ]; then
	out=$(for p in $PARTS; do { sh "$0" $p 2>&1 || echo "FAIL part $p"; } | sed "s/^/$p: /" & done; wait)
	echo "$out"
	! echo "$out" | grep -q FAIL
	exit
fi
n=alphawrt-hb-$1-$$
trap 'docker rm -f $n >/dev/null 2>&1' EXIT
docker run -d --name $n --platform $PLAT --privileged --network none $IMG /sbin/init >/dev/null || exit 1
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
ok() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; bad=1; fi; }
wait_for() { local i=0; while [ $i -lt $2 ]; do eval "$1" && return 0; sleep 1; i=$((i+1)); done; return 1; }
f() { echo $L | cut -d' ' -f$1; }
r() { ip netns exec r "$@"; }
isp() { ip netns exec isp "$@"; }
flaps() { logread | grep -c 'alphawrt-halfbridge.*restarting'; }
# the router's port has its first address, and has restarted for it
started() { wait_for '[ $(flaps) = 1 ]' 20; sleep 4; }
# one DHCP try, as mac $1: prints "ip mask router mtu", or nothing
ask() { r ip link set r0 down; r ip link set r0 address $1; r ip link set r0 up; r ip addr flush dev r0; sleep 1; rm -f /tmp/lease
	/sbin/ip netns exec r /sbin/udhcpc -i r0 -n -q -t 8 -T 1 ${2:--O mtu} -s /tmp/udhcpc.sh >/dev/null 2>&1; cat /tmp/lease 2>/dev/null; }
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
set network.halfbridge.device=lan1
U
	uci commit; sh /etc/hb-migrate
}
uci batch >/dev/null <<U
delete network.@device[0].ports
add_list network.@device[0].ports=lan2
set network.@device[0].bridge_empty=1
delete network.globals.ula_prefix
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
uci set alphawrt.setup=setup; uci set alphawrt.setup.mode=halfbridge
[ $part = first ] || uci set alphawrt.setup.hb_router=$MAC
case $part in
boot|login) uci set network.wan.auto=0 ;;
# wan6 on the line itself: its prefix is there before the port restarts, as from a provider that is quick
redial|outage) uci set network.wan6.device=pon0 ;;
esac
hb_on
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
	L=$(ask 02:00:00:00:00:bb); ok "laptop gets a management address ($L)" 'case "$(f 1) $(f 3)" in 192.168.100.1*" none") ;; *) false;; esac'
	uci set alphawrt.setup.mode=combo; uci commit alphawrt; ifdown wan; sleep 2; ifup wan; sleep 2
	ok "leaving the mode cleans up" '! nft list table inet alphawrt_hb >/dev/null 2>&1 && ! ls /tmp/alphawrt-halfbridge* >/dev/null 2>&1 && ! ip addr show lan1 | grep -q 192.168.100.1 && ! ip rule | grep -q 138'
	uci set alphawrt.setup.mode=halfbridge; uci commit alphawrt; ifup wan; wait_for '[ -s /tmp/alphawrt-halfbridge ]' 8; sleep 2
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
	wait_for '[ "$(cat /tmp/alphawrt-halfbridge)" = $P2 ]' 8; sleep 5
	L=$(ask $MAC); ok "new address after a redial ($L)" '[ "$(f 1)" = $P2 ]'
	ok "the port still has IPv6 after its restart ($(six lan1))" '[ -n "$(six lan1)" ]'
	;;
outage)
	started; n0=$(flaps)
	ifdown wan; sleep 1
	ok "box reachable at once while down" 'wait_for mgmt 5'
	wait_for '[ "$(cat /tmp/alphawrt-halfbridge.down 2>/dev/null)" = told ]' 12; sleep 5
	ok "long outage: port restarted once" '[ $(flaps) = $((n0+1)) ]'
	ok "box still reachable" 'wait_for mgmt 5'
	L=$(ask $MAC "-r $P"); ok "router gets no address ($L)" '[ -z "$L" ]'
	quiet STOP; ifup wan; wait_for '[ $(flaps) = $((n0+2)) ]' 8; sleep 5
	ok "back up: port restarted once" '[ $(flaps) = $((n0+2)) ]'
	ok "the port still has IPv6 ($(six lan1))" '[ -n "$(six lan1)" ]'; quiet CONT
	L=$(ask $MAC); ok "router gets the address again ($L)" '[ "$(f 1)" = $P ]'
	L=$(ask6 r0); ok "and IPv6 ($L)" 'echo "$L" | grep -q "online$"'
	;;
first)
	started
	L=$(ask $MAC); ok "no pick: first device gets the address ($L)" '[ "$(f 1)" = $P ]'
	# a redial in the middle of the port restart of an outage
	ifdown wan; wait_for '[ "$(cat /tmp/alphawrt-halfbridge.down 2>/dev/null)" = told ]' 12; ifup wan; sleep 9; wait_for 'ip route show table 138 | grep -q default' 10
	ok "back up during the restart: route kept" 'ip route show $P | grep -q lan1'
	ok "table 138 kept" 'ip route show table 138 | grep -q "default via $P"'
	L=$(ask $MAC); ok "address served, not a management one ($L)" '[ "$(f 1)" = $P ]'
	ifdown wan; wait_for '[ "$(cat /tmp/alphawrt-halfbridge.down 2>/dev/null)" = told ]' 12; sleep 5
	L=$(ask 02:00:00:00:00:bb); ok "outage: laptop gets a management address ($L)" 'case "$(f 1) $(f 3)" in 192.168.100.1*" none") ;; *) false;; esac'
	;;
boot)
	wait_for '[ -e /tmp/alphawrt-halfbridge.down ]' 15
	ok "PPPoE never up: box reachable on the port" 'wait_for mgmt 8'
	wait_for '[ "$(cat /tmp/alphawrt-halfbridge.down 2>/dev/null)" = told ]' 12; sleep 5
	L=$(ask 02:00:00:00:00:bb); ok "laptop gets a management address ($L)" 'case "$(f 1)" in 192.168.100.1*) ;; *) false;; esac'
	ifup wan; wait_for '[ -s /tmp/alphawrt-halfbridge ]' 8; sleep 5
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
	wait6 lan1
	L=$(ask6 r0); ok "router gets a prefix and the MTU ($L)" 'echo "$L" | grep -q "^2001:db8:1200:[0-9a-f:]*/6[0-3],.* 1480 "'
	ok "its own network reaches the internet" 'echo "$L" | grep -q "online$"'
	ok "the box LAN keeps a prefix" '[ -n "$(six br-lan)" ]'
	;;
esac
[ $bad = 0 ] || { ip -4 addr show lan1; ip rule; ip route show table all | grep -v local; nft list table inet alphawrt_hb; r ip addr show r0; r ip neigh; logread | grep -iE 'halfbridge|dnsmasq-dhcp' | tail -15; cat /tmp/dnsmasq*.d/* 2>/dev/null; }
exit $bad
IN
