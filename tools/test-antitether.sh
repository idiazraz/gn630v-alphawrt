#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
# Test alphawrt-antitether's table on a Linux host (as root, needs nft, ip,
# ping, jsonfilter optional):
#
#   lan 192.168.1.50 -- br-lan 192.168.1.1 rtr 203.0.113.1 -- wan 203.0.113.10
#
# rtr forwards and loads the table `antitether render` prints. The LAN
# client pings the WAN host with TTL 64 and 128 (its own traffic: passes)
# and 63 and 127 (shared through it: dropped, its MAC listed), over IPv4
# and IPv6. Then a packet from the WAN side with TTL 63 must still pass.
#
#   sudo tools/test-antitether.sh
set -u
HERE=$(cd "$(dirname "$0")/.." && pwd)
AT="$HERE/package/alphawrt-antitether/root/usr/libexec/alphawrt/antitether"
fail=0

cleanup() { for n in at_lan at_rtr at_wan; do ip netns del $n 2>/dev/null; done; }
trap cleanup EXIT
cleanup
for n in at_lan at_rtr at_wan; do ip netns add $n; ip -n $n link set lo up; done
ip link add l0 netns at_lan type veth peer name l1 netns at_rtr
ip link add w0 netns at_wan type veth peer name w1 netns at_rtr
R="ip netns exec at_rtr"
$R ip link add br-lan type bridge
$R ip link set l1 master br-lan
for i in l1 br-lan w1; do $R ip link set $i up; done
$R ip addr add 192.168.1.1/24 dev br-lan
$R ip addr add fd00:1::1/64 dev br-lan nodad
$R ip addr add 203.0.113.1/24 dev w1
$R ip addr add fd00:2::1/64 dev w1 nodad
$R sysctl -qw net.ipv4.ip_forward=1 net.ipv6.conf.all.forwarding=1
ip -n at_lan link set l0 up
ip -n at_lan addr add 192.168.1.50/24 dev l0
ip -n at_lan addr add fd00:1::50/64 dev l0 nodad
ip -n at_lan route add default via 192.168.1.1
ip -n at_lan -6 route add default via fd00:1::1
ip -n at_wan link set w0 up
ip -n at_wan addr add 203.0.113.10/24 dev w0
ip -n at_wan addr add fd00:2::10/64 dev w0 nodad
ip -n at_wan route add default via 203.0.113.1
ip -n at_wan -6 route add default via fd00:2::1

DEVS="br-lan br-guest" sh "$AT" render | $R nft -f - || { echo "FAIL: table didn't load"; exit 1; }

# expect <pass|drop> <description> <command...>
expect() {
	local want=$1 what=$2 got
	shift 2
	if "$@" >/dev/null 2>&1; then got=pass; else got=drop; fi
	if [ $got = $want ]; then echo "ok   $what: $got"; else echo "FAIL $what: $got, wanted $want"; fail=1; fi
}
L="ip netns exec at_lan ping -c1 -W1"
expect pass "IPv4 TTL 64 (own)" $L -t 64 203.0.113.10
expect pass "IPv4 TTL 128 (own, Windows)" $L -t 128 203.0.113.10
expect drop "IPv4 TTL 63 (shared)" $L -t 63 203.0.113.10
expect drop "IPv4 TTL 127 (shared from Windows)" $L -t 127 203.0.113.10
expect pass "IPv6 hop limit 64 (own)" ip netns exec at_lan ping -6 -c1 -W1 -t 64 fd00:2::10
expect drop "IPv6 hop limit 63 (shared)" ip netns exec at_lan ping -6 -c1 -W1 -t 63 fd00:2::10
expect pass "LAN to the box itself, TTL 63 (not forwarded)" $L -t 63 192.168.1.1
expect pass "WAN to LAN, TTL 63 (only LAN ingress counts)" ip netns exec at_wan ping -c1 -W1 -t 63 192.168.1.50

mac=$(ip -n at_lan link show l0 | awk '/ether/ {print $2}')
if $R nft list set inet alphawrt_antitether sharers | grep -q "$mac"; then echo "ok   sharer listed: $mac"; else echo "FAIL sharer $mac not in the set"; fail=1; fi
n=$($R nft list counter inet alphawrt_antitether dropped | awk '/packets/ {print $2}')
[ "$n" -ge 3 ] && echo "ok   dropped counter: $n" || { echo "FAIL dropped counter: $n"; fail=1; }

# clear empties the list, also in AP mode, where the table is in the bridge family
at() { $R sh -c 'uci() { [ "$3" = alphawrt.setup.mode ] && echo '$1'; }; at=$1; set -- $2; . "$at"' - "$AT" $2; }
DEVS=br-lan UPLINK=w1 at ap render | $R nft -f - || { echo "FAIL AP mode table didn't load"; fail=1; }
$R nft add element bridge alphawrt_antitether sharers "{ 02:00:00:00:00:01 }"
at ap clear
$R nft list set bridge alphawrt_antitether sharers | grep -q 02:00:00:00:00:01 && { echo "FAIL clear in AP mode"; fail=1; } || echo "ok   clear in AP mode"
$R nft list set inet alphawrt_antitether sharers | grep -q "$mac" || { echo "FAIL AP mode cleared the router table"; fail=1; }
at combo clear
$R nft list set inet alphawrt_antitether sharers | grep -q "$mac" && { echo "FAIL clear"; fail=1; } || echo "ok   clear"

[ $fail = 0 ] && echo PASS || echo FAILED
exit $fail
