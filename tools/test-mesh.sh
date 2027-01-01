#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
# Test the AlphaWRT mesh (alphawrt-mesh) and the AP-mode hotspot block in two
# OpenWrt containers on one Docker network:
#
#   main (uhttpd + /cgi-bin/alphawrt-mesh, router mode)
#     |  br-lan = eth0 + phy0-ap0, lan2, lan3 (namespaces n201-n203)
#   ap   br-lan = eth0 (uplink) + veth -- cli namespace (a Wi-Fi/LAN client)
#
# A fake netifd/hostapd on the AP's ubus gives the gateway and one Wi-Fi
# client. Checks: AP waits for approval, main approves (rpcd plugin), AP gets
# main's Wi-Fi and hotspot setting, the Mesh status lists the AP with traffic,
# the backup address 192.168.254.1 answers the AP's own side only, and the
# bridge hotspot block drops TTL 63 from the client but not from the uplink.
# Test6: AP name from network.lan.hostname, LAN bounce after switching to AP
# mode, STP, cabled APs approved by themselves (and the toggle), the pairing
# window (wireless AP approved only inside it), backhaul credentials and
# 802.11k/v + WPS settings, neighbour lists, root password for a box without
# one, the WPS button hook, role and AP-mode switch of a fresh box.
# 0.7.1: what the main box refuses (a newline in the id, web pages, Wi-Fi
# clients claiming a cable, also by way of a router or between two reports, two
# senders on one connection, a 17th box), the wait before a box joins, a full waiting list, a web page as the main
# box's answer, and signed firmware offers.
#
#   tools/test-mesh.sh        (needs docker; pulls openwrt/rootfs:x86-64)
#   tools/test-mesh.sh sync   one part only: sync, net or join. Each has its own
#                             two containers, so all three run at the same time.
set -u
HERE=$(cd "$(dirname "$0")/.." && pwd)
IMG=alphawrt-lab
# only this step is tried again: apk has crashed in it (exit 139) with an image
# and packages that worked a minute later. Each try starts from the clean image.
# Note: not pinned to one snapshot: its packages leave the feed within weeks, and
# newer ones bring a second libubox and libubus next to the image's own
for i in 1 2 3 0; do
	[ $i = 0 ] && { echo "FAIL no test image after 3 tries"; exit 1; }
	docker build -q -t $IMG --platform linux/amd64 - >/dev/null <<'EOF' && break
FROM openwrt/rootfs:x86-64
RUN mkdir -p /var/run /tmp && apk update && apk add ip-full uhttpd
EOF
	echo "test image: try $i failed" >&2; sleep 2
done
if [ $# = 0 ]; then
	out=$(for p in sync net join; do { sh "$0" $p 2>&1 || echo "FAIL part $p"; } | sed "s/^/$p: /" & done; wait)
	echo "$out"
	! echo "$out" | grep -q FAIL
	exit
fi
PART=$1
NET=alphawrt-mesh-$PART
# docker exec in this part's containers: $D [-d|-i] mesh-main|mesh-ap command...
dx() { o=; case $1 in -*) o=$1; shift ;; esac; c=$1; shift; docker exec $o $c-$PART "$@"; }
D=dx
fail=0
# no pkill in the OpenWrt rootfs
killpair() { $D $1 sh -c 'for p in /proc/[0-9]*; do grep -q mesh-pair $p/cmdline 2>/dev/null && kill ${p#/proc/}; done; true'; }
ok() { echo "PASS $1"; }
bad() { echo "FAIL $1"; fail=1; }

cleanup() { docker rm -f mesh-main-$PART mesh-ap-$PART >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; }
[ -n "${KEEP:-}" ] || trap cleanup EXIT
cleanup
docker network create $NET >/dev/null
for n in main ap; do
	# --init reaps finished background jobs, as procd does on a box: a dead
	# mesh-fw left behind still counts as running for pgrep
	docker run -d --init --name mesh-$n-$PART --hostname mesh-$n --privileged --platform linux/amd64 --network $NET \
		-v "$HERE/package:/src:ro" $IMG sleep 3600 >/dev/null
	$D mesh-$n sh -c 'cp -r /src/alphawrt-mesh/root/* /src/alphawrt-antitether/root/* /; touch /etc/config/alphawrt /etc/config/wireless /etc/config/network /etc/config/dhcp; ubusd >/dev/null 2>&1 &'
done
MAIN=$($D mesh-main sh -c "ip -4 -o addr show eth0 | awk '{print \$4}' | cut -d/ -f1")

# main: router mode, Wi-Fi to hand out, hotspot block on, uhttpd with the CGI
$D mesh-main sh -c '
	uci set alphawrt.setup=setup; uci set alphawrt.setup.mode=combo
	uci set alphawrt.mesh=mesh; uci set alphawrt.mesh.enabled=1; uci set alphawrt.mesh.autoapprove=0
	uci set alphawrt.antitether=antitether; uci set alphawrt.antitether.enabled=1; uci commit alphawrt
	uci set wireless.radio0=wifi-device; uci set wireless.radio0.band=2g
	uci set wireless.radio1=wifi-device; uci set wireless.radio1.band=5g
	uci set wireless.default_radio0=wifi-iface; uci set wireless.default_radio0.device=radio0; uci set wireless.default_radio0.mode=ap
	uci set wireless.default_radio0.network=lan; uci set wireless.default_radio0.ssid="Rumah Sewa"; uci set wireless.default_radio0.key=sewa12345; uci set wireless.default_radio0.encryption=sae-mixed
	uci set wireless.default_radio1=wifi-iface; uci set wireless.default_radio1.device=radio1; uci set wireless.default_radio1.mode=ap
	uci set wireless.default_radio1.network=lan; uci set wireless.default_radio1.ssid="Rumah Sewa 5G"; uci set wireless.default_radio1.key=sewa12345; uci set wireless.default_radio1.encryption=sae-mixed
	uci commit wireless
	sed -i "s#^root:[^:]*:#root:\\\$1\\\$abcdefgh\\\$0123456789abcdefghijkl:#" /etc/shadow
	# a br-lan of its own: the endpoint looks up who sent a request there
	A=$(ip -4 -o addr show eth0 | awk "{print \$4}"); P=${A#*/}; N=${A%.*}
	ip addr flush dev eth0; ip link add br-lan type bridge
	ip link set br-lan address $(cat /sys/class/net/eth0/address)
	ip link set eth0 master br-lan; ip link set br-lan up; ip addr add $A dev br-lan
	i=201; for p in phy0-ap0 lan2 lan3; do
		ip netns add n$i; ip link add w0 netns n$i type veth peer name $p
		ip link set $p master br-lan; ip link set $p up
		ip -n n$i link set lo up; ip -n n$i link set w0 up; ip -n n$i addr add $N.$i/$P dev w0
		ip netns exec n$i sh -c "echo 255 > /proc/sys/net/ipv4/ip_default_ttl"; i=$((i + 1))   # as mesh-ap does
	done
	ip -n n202 link set w0 address aa:bb:cc:00:00:01
	cat > /tmp/fake.uc <<EOF
import { connect } from "ubus";
import * as uloop from "uloop";
uloop.init();
let u = connect();
u.publish("system", { board: { call: () => ({ model: "Test box" }) } });
uloop.run();
EOF
	ucode /tmp/fake.uc >/dev/null 2>&1 &
	/usr/libexec/alphawrt/mesh-ap
	uhttpd -p 0.0.0.0:80 -h /www -x /cgi-bin -t 20'

# ap: AP mode, br-lan over eth0, a client namespace, fake netifd + hostapd
$D mesh-ap sh -c "
	uci set alphawrt.setup=setup; uci set alphawrt.setup.mode=ap; uci commit alphawrt
	uci set wireless.radio0=wifi-device; uci set wireless.radio0.band=2g
	uci set wireless.radio1=wifi-device; uci set wireless.radio1.band=5g
	uci set wireless.default_radio0=wifi-iface; uci set wireless.default_radio0.device=radio0; uci set wireless.default_radio0.mode=ap
	uci set wireless.default_radio0.network=lan; uci set wireless.default_radio0.ssid='AlphaWRT GN630V 2.4G'; uci set wireless.default_radio0.key=12345678
	uci set wireless.default_radio1=wifi-iface; uci set wireless.default_radio1.device=radio1; uci set wireless.default_radio1.mode=ap
	uci set wireless.default_radio1.network=lan; uci set wireless.default_radio1.ssid='AlphaWRT GN630V 5G'; uci set wireless.default_radio1.key=12345678
	uci commit wireless
	uci set network.lan=interface; uci set network.lan.proto=dhcp; uci set network.lan.hostname=AlphaWRT-GN630V-4D36
	uci set network.brlan=device; uci set network.brlan.name=br-lan; uci set network.brlan.type=bridge; uci commit network
	A=\$(ip -4 -o addr show eth0 | awk '{print \$4}')
	ip addr flush dev eth0
	ip link add br-lan type bridge
	ip link set eth0 master br-lan; ip link set br-lan up
	ip addr add \$A dev br-lan
	ip addr add 192.168.254.1/24 dev br-lan
	ip netns add air; ip link add w0 netns air type veth peer name phy0-ap0
	ip link set phy0-ap0 master br-lan; ip link set phy0-ap0 up; ip -n air link set w0 up
	ip -n air link set w0 address aa:bb:cc:00:00:09; ip -n air addr add 192.168.254.9/24 dev w0
	ip netns add cli; ip link add c0 netns cli type veth peer name lan1
	ip link set lan1 master br-lan; ip link set lan1 up
	ip -n cli link set c0 up; ip -n cli link set lo up
	ip -n cli addr add \${A%.*}.200/\${A#*/} dev c0
	ip -n cli addr add 192.168.254.20/24 dev c0
	echo ok"
CLI=$($D mesh-ap sh -c "ip -n cli -4 -o addr show c0 | awk '{print \$4}' | head -1 | cut -d/ -f1")
$D mesh-ap sh -c "cat > /tmp/fake.uc <<'EOF'
import { connect } from 'ubus';
import * as uloop from 'uloop';
import { open } from 'fs';
uloop.init();
let u = connect(), n = 0;
u.publish('network.interface.lan', { status: { call: () => ({ up: true,
	route: [ { target: '0.0.0.0', mask: 0, nexthop: '$MAIN' } ], 'ipv4-address': [ { address: 'ap' } ] }) } });
u.publish('system', { board: { call: () => ({ model: 'Test box', release: { version: '0.7.1' } }) }, info: { call: () => ({ uptime: 100 }) } });
u.publish('hostapd.phy0-ap0', {
	rrm_nr_get_own: { call: () => ({ value: [ '02:00:00:00:00:01', 'Rumah Sewa', '0000cd' ] }) },
	rrm_nr_set: { args: { list: [] }, call: r => { let f = open('/tmp/nr-set.json', 'w'); f.write(sprintf('%J', r.args.list)); f.close(); return null; } },
	get_status: { call: () => ({ freq: 2437 }) },
	get_clients: { call: () => { n++; return { clients: { 'aa:bb:cc:00:00:01': { signal: -51, bytes: { rx: n * 125000, tx: n * 1250000 } } } }; } } });
uloop.run();
EOF
ucode /tmp/fake.uc >/dev/null 2>&1 &
sleep 1"

run_ap() { $D mesh-ap /usr/libexec/alphawrt/mesh-ap; $D mesh-ap cat /tmp/alphawrt-mesh-ap.json; }
RPC='let m = loadfile("/usr/share/rpcd/ucode/alphawrt.mesh")()["alphawrt.mesh"];'
ID=$($D mesh-ap cat /sys/class/net/eth0/address)
# past the wait for the other APs' reports (30 s at most)
aged() { $D mesh-main sh -c 'sed -i "s/\"since\": [0-9]*/\"since\": 1/" /tmp/alphawrt-mesh/pending/*.json' 2>/dev/null; }
waiting() { $D mesh-main cat "/tmp/alphawrt-mesh/pending/$1.json" 2>/dev/null; }
# the parts that start from an AP already on the network
joined() {
	$D mesh-main ucode -e "$RPC m.set.call({ args: { autoapprove: true } });"
	run_ap >/dev/null; sleep 9   # STP: a port forwards 2 x 4 s after it comes up
	run_ap >/dev/null; run_ap >/dev/null; aged; run_ap | grep -q '"state": "ok"' || bad "$PART: the AP didn't join"
}

if [ $PART = sync ]; then
[ "$($D mesh-main uci -q get wireless.default_radio1.multi_ap)$($D mesh-main uci -q get wireless.default_radio1.wps_pushbutton)" = 21 ] \
	&& [ -n "$($D mesh-main uci -q get wireless.default_radio1.multi_ap_backhaul_key)" ] && ok "main: 5 GHz Wi-Fi hands out the backhaul by WPS" || bad "main WPS settings"
[ "$($D mesh-main uci -q get wireless.alphawrt_bh.multi_ap)$($D mesh-main uci -q get wireless.alphawrt_bh.hidden)$($D mesh-main uci -q get wireless.alphawrt_bh.device)" = 11radio1 ] \
	&& ok "main: hidden 5 GHz backhaul" || bad "main backhaul: $($D mesh-main uci show wireless.alphawrt_bh)"
[ "$($D mesh-main uci -q get wireless.default_radio0.ieee80211k)$($D mesh-main uci -q get wireless.default_radio0.bss_transition)" = 11 ] \
	&& [ -z "$($D mesh-main uci -q get wireless.default_radio0.ieee80211r)" ] && ok "802.11k/v on, 802.11r not" || bad "11k/v"
[ "$($D mesh-main uci -q get wireless.default_radio0.multi_ap)" = "" ] && ok "2.4 GHz Wi-Fi not in WPS pairing" || bad "2.4 multi_ap"

# 0. first round after switching to AP mode: LAN ports bounced ~3 s, STP on
$D mesh-ap sh -c 'echo "{\"state\":\"off\"}" > /tmp/alphawrt-mesh-ap.json'
t=$(date +%s); run_ap >/dev/null; t=$(( $(date +%s) - t ))
[ $t -ge 3 ] && [ "$($D mesh-ap cat /sys/class/net/lan1/operstate)" != down ] && ok "LAN ports bounced after the switch (${t}s)" || bad "bounce (${t}s)"
[ "$($D mesh-ap cat /sys/class/net/br-lan/bridge/stp_state)" != 0 ] && [ "$($D mesh-ap uci -q get network.brlan.stp)" = 1 ] && ok "STP on br-lan in AP mode" || bad "STP"
t=$(date +%s); run_ap >/dev/null; t=$(( $(date +%s) - t ))
[ $t -lt 3 ] && ok "no bounce on later rounds" || bad "bounced again (${t}s)"
sleep 9   # STP: a port forwards 2 x 4 s after it comes up

# 1. unknown AP: pending on both sides; uplink found as eth0
st=$(run_ap)
echo "$st" | grep -q '"state": "pending"' && ok "AP waits for approval" || bad "AP pending: $st"
echo "$st" | grep -q '"port": "eth0"' && ok "uplink port found (eth0)" || bad "uplink: $st"
run_ap >/dev/null   # the first request after a boot only turns on the watch for who sends what
pend=$($D mesh-main ucode -e "$RPC print(m.status.call({}).pending);")
echo "$pend" | grep -q "$($D mesh-ap cat /sys/class/net/br-lan/address)" && ok "main lists it as waiting, at once: no other AP to hear from" || bad "pending list: $pend"
ID=$($D mesh-ap cat /sys/class/net/br-lan/address)
echo "$pend" | grep -q 'AlphaWRT-GN630V-4D36' && ok "AP named by network.lan.hostname" || bad "AP name: $pend"

# 2. a wrong token is refused once approved; approve, then AP syncs
$D mesh-main ucode -e "$RPC print(m.approve.call({ args: { id: '$ID' } }));" | grep -q true && ok "approve" || bad "approve"
run_ap >/dev/null; sleep 2; st=$(run_ap)
echo "$st" | grep -q '"state": "ok"' && ok "AP joined" || bad "AP state: $st"
[ "$($D mesh-ap uci get wireless.default_radio0.ssid)" = "Rumah Sewa" ] && [ "$($D mesh-ap uci get wireless.default_radio1.ssid)" = "Rumah Sewa 5G" ] \
	&& [ "$($D mesh-ap uci get wireless.default_radio0.key)" = sewa12345 ] && ok "AP took main's Wi-Fi by band" || bad "Wi-Fi sync"
[ "$($D mesh-ap uci get alphawrt.antitether.enabled)" = 1 ] && ok "AP took the hotspot block setting" || bad "antitether sync"
BH=$($D mesh-main uci get alphawrt.mesh.bh_key)
[ "$($D mesh-ap uci -q get wireless.alphawrt_bhsta.key)" = "$BH" ] && [ "$($D mesh-ap uci -q get wireless.alphawrt_bhsta.disabled)" = 1 ] \
	&& [ "$($D mesh-ap uci -q get wireless.alphawrt_bhsta.multi_ap)$($D mesh-ap uci -q get wireless.alphawrt_bhsta.wds)" = 11 ] \
	&& ok "AP keeps the backhaul key, wireless link off while cabled" || bad "AP bhsta: $($D mesh-ap uci show wireless.alphawrt_bhsta)"
[ "$($D mesh-ap uci -q get wireless.alphawrt_bh.key)" = "$BH" ] && [ "$($D mesh-ap uci -q get wireless.alphawrt_bh.disabled)" = 0 ] \
	&& [ "$($D mesh-ap uci get wireless.default_radio1.ssid)" = "Rumah Sewa 5G" ] && ok "AP offers the backhaul to the next box" || bad "AP bh: $($D mesh-ap uci show wireless.alphawrt_bh)"
# bh0 and bhsta each get an address of their own: an mt7915 PHY without a macaddr clones the
# parent BSSID, and with bh0 in br-lan that becomes the bridge's own address
_bh0=$($D mesh-main uci -q get wireless.alphawrt_bh.macaddr)
_bh0a=$($D mesh-ap uci -q get wireless.alphawrt_bh.macaddr)
_bhsa=$($D mesh-ap uci -q get wireless.alphawrt_bhsta.macaddr)
[ -n "$_bh0" ] && [ -n "$_bh0a" ] && [ -n "$_bhsa" ] && [ "$_bh0" != "$_bh0a" ] && [ "$_bh0a" != "$_bhsa" ] \
	&& [ "$_bh0" != "$($D mesh-main cat /sys/class/net/eth0/address)" ] && [ "$_bhsa" != "$($D mesh-ap cat /sys/class/net/eth0/address)" ] \
	&& ok "bh0 and bhsta each get their own macaddr" || bad "main bh0=$_bh0 ap bh0=$_bh0a ap bhsta=$_bhsa"
# made once, kept in the mesh config; a macaddr set by hand is left alone
[ "$_bh0" = "$($D mesh-main uci -q get alphawrt.mesh.bh_mac)" ] && [ "$_bh0a" = "$($D mesh-ap uci -q get alphawrt.mesh.bh_mac)" ] \
	&& [ "$_bhsa" = "$($D mesh-ap uci -q get alphawrt.mesh.bh_mac_sta)" ] \
	&& ok "backhaul macaddr made once" || bad "saved: main=$($D mesh-main uci -q get alphawrt.mesh.bh_mac) ap=$($D mesh-ap uci -q get alphawrt.mesh.bh_mac)$($D mesh-ap uci -q get alphawrt.mesh.bh_mac_sta)"
if [ -n "$_bhsa" ]; then
	$D mesh-ap sh -c 'uci set wireless.alphawrt_bhsta.macaddr=02:aa:bb:cc:dd:ee; uci commit wireless'; run_ap >/dev/null
	[ "$($D mesh-ap uci -q get wireless.alphawrt_bhsta.macaddr)" = "02:aa:bb:cc:dd:ee" ] && ok "AP: a macaddr set by hand is kept" || bad "hand-set bhsta macaddr was overwritten"
	$D mesh-ap sh -c "uci set wireless.alphawrt_bhsta.macaddr=$_bhsa; uci commit wireless"
fi
# 802.11r: on once an AP is approved, copied to the AP; off on both with the toggle
$D mesh-main /usr/libexec/alphawrt/mesh-ap >/dev/null; run_ap >/dev/null
r1="$($D mesh-main uci -q get wireless.default_radio0.ieee80211r)$($D mesh-main uci -q get wireless.default_radio1.ieee80211r)$($D mesh-ap uci -q get wireless.default_radio0.ieee80211r)$($D mesh-ap uci -q get wireless.default_radio1.ieee80211r)"
$D mesh-main ucode -e "$RPC m.set.call({ args: { ft: false } });"; $D mesh-main /usr/libexec/alphawrt/mesh-ap >/dev/null; run_ap >/dev/null
r0="$($D mesh-main uci -q get wireless.default_radio0.ieee80211r)$($D mesh-ap uci -q get wireless.default_radio1.ieee80211r)"
$D mesh-main ucode -e "$RPC m.set.call({ args: { ft: true } });"; $D mesh-main /usr/libexec/alphawrt/mesh-ap >/dev/null; run_ap >/dev/null
[ "$r1" = 1111 ] && [ -z "$r0" ] && ok "802.11r on with an approved AP and copied to it; toggle turns it off on both" || bad "11r: on=$r1 off=$r0"
# extra Wi-Fi names: copied to the AP by name, not offered for WPS, removed when the main box drops them
$D mesh-main sh -c 'uci set wireless.extra1_5g=wifi-iface; uci set wireless.extra1_5g.device=radio1; uci set wireless.extra1_5g.mode=ap; uci set wireless.extra1_5g.network=lan; uci set wireless.extra1_5g.ssid=Tamu; uci set wireless.extra1_5g.key=tamu12345; uci set wireless.extra1_5g.encryption=psk2; uci commit wireless'
$D mesh-main /usr/libexec/alphawrt/mesh-ap >/dev/null; run_ap >/dev/null
x1="$($D mesh-ap uci -q get wireless.extra1_5g.ssid)/$($D mesh-ap uci -q get wireless.extra1_5g.device)/$($D mesh-ap uci -q get wireless.default_radio1.ssid)/$($D mesh-main uci -q get wireless.extra1_5g.wps_pushbutton)"
run_ap >/dev/null; x2=$($D mesh-ap cat /tmp/alphawrt-mesh-ap.json | grep -o '"synced": [a-z]*')
$D mesh-main sh -c 'uci delete wireless.extra1_5g; uci commit wireless'; run_ap >/dev/null
x3=$($D mesh-ap uci -q get wireless.extra1_5g)
[ "$x1" = "Tamu/radio1/Rumah Sewa 5G/" ] && [ "$x2" = '"synced": false' ] && [ -z "$x3" ] && ok "extra Wi-Fi names copied to the AP (not WPS), steady, removed with the main box's" || bad "extras: $x1 | $x2 | $x3"
# guest Wi-Fi over the mesh: the main box's guest bridge gets br-lan.3999, the AP
# a guest bridge with only that VLAN (no address) and the same guest Wi-Fi
$D mesh-main sh -c 'uci set network.guest_dev=device; uci set network.guest_dev.type=bridge; uci set network.guest_dev.name=br-guest
	uci set network.guest=interface; uci set network.guest.proto=static; uci set network.guest.device=br-guest; uci set network.guest.ipaddr=192.168.3.1/24
	uci set wireless.guest_5g=wifi-iface; uci set wireless.guest_5g.device=radio1; uci set wireless.guest_5g.mode=ap; uci set wireless.guest_5g.network=guest
	uci set wireless.guest_5g.ssid=Rumah-Guest; uci set wireless.guest_5g.key=guest1234; uci set wireless.guest_5g.encryption=sae-mixed; uci set wireless.guest_5g.isolate=1
	uci commit network; uci commit wireless'
$D mesh-ap sh -c 'uci set network.guest=interface; uci set network.guest.proto=static; uci set network.guest.ipaddr=192.168.3.1/24; uci commit network'
$D mesh-main /usr/libexec/alphawrt/mesh-ap >/dev/null; run_ap >/dev/null
g1="$($D mesh-main uci -q get network.guest_dev.ports)|$($D mesh-main uci -q get network.alphawrt_gvlan.vid)|$($D mesh-ap uci -q get network.guest.proto)$($D mesh-ap uci -q get network.guest.ipaddr)|$($D mesh-ap uci -q get network.guest_dev.ports)|$($D mesh-ap uci -q get wireless.guest_5g.ssid)/$($D mesh-ap uci -q get wireless.guest_5g.network)/$($D mesh-ap uci -q get wireless.guest_5g.isolate)|$($D mesh-ap uci -q get wireless.guest_2g)"
run_ap >/dev/null; g2=$($D mesh-ap cat /tmp/alphawrt-mesh-ap.json | grep -o '"synced": [a-z]*')
$D mesh-main sh -c 'uci delete network.guest; uci delete network.guest_dev; uci delete wireless.guest_5g; uci commit network; uci commit wireless'
$D mesh-main /usr/libexec/alphawrt/mesh-ap >/dev/null; run_ap >/dev/null
g3="$($D mesh-main uci -q get network.alphawrt_gvlan)$($D mesh-ap uci -q get network.alphawrt_gvlan)$($D mesh-ap uci -q get network.guest)$($D mesh-ap uci -q get wireless.guest_5g)"
[ "$g1" = "br-lan.3999|3999|none|br-lan.3999|Rumah-Guest/guest/1|" ] && [ "$g2" = '"synced": false' ] && [ -z "$g3" ] \
	&& ok "guest Wi-Fi reaches the AP over VLAN 3999 (no address there), steady, gone when the main box drops it" || bad "guest: $g1 | $g2 | $g3"
$D mesh-ap grep -q '^root:\$1\$abcdefgh' /etc/shadow && ok "AP without a password took main's" || bad "root hash: $($D mesh-ap grep ^root: /etc/shadow | cut -c1-12)"
$D mesh-main sh -c 'echo "{\"id\":\"02:00:00:00:00:99\",\"seen\":$(date +%s),\"nr\":[[\"02:00:00:00:00:99\",\"Rumah Sewa\",\"0000ab\"],[\"02:00:00:00:00:98\",\"Other\",\"0000ef\"]]}" > /tmp/alphawrt-mesh/020000000099.json'
run_ap >/dev/null
nr=$($D mesh-ap cat /tmp/nr-set.json 2>/dev/null)
echo "$nr" | grep -q '02:00:00:00:00:99' && ! echo "$nr" | grep -q '02:00:00:00:00:01' && ! echo "$nr" | grep -q 'Other' \
	&& ok "802.11k neighbour list from the other boxes" || bad "nr: $nr"
$D mesh-main rm -f /tmp/alphawrt-mesh/020000000099.json
$D mesh-ap sh -c 'uci set alphawrt.meshap.token=00000000000000000000000000000000; uci commit alphawrt'
st=$(run_ap); echo "$st" | grep -q '"state": "denied"' && ok "wrong token refused" || bad "token: $st"
$D mesh-ap sh -c 'uci delete alphawrt.meshap.token; uci commit alphawrt'
$D mesh-main ucode -e "$RPC m.forget.call({ args: { id: '$ID' } });"
run_ap >/dev/null
$D mesh-main ucode -e "$RPC m.approve.call({ args: { id: '$ID' } });" >/dev/null
run_ap >/dev/null; sleep 2; run_ap >/dev/null

# 2b. cabled AP approved by itself once the toggle is on (default)
$D mesh-main ucode -e "$RPC m.forget.call({ args: { id: '$ID' } });"
$D mesh-ap sh -c 'uci delete alphawrt.meshap.token; uci commit alphawrt'
$D mesh-main ucode -e "$RPC m.set.call({ args: { autoapprove: true } });"
[ "$($D mesh-main uci get alphawrt.mesh.enabled)" = 1 ] && ok "set autoapprove leaves enabled alone" || bad "set enabled"
st=$(run_ap); echo "$st" | grep -q '"state": "ok"' && ok "the first cabled AP is approved by itself, at once" || bad "auto-approve: $st"
TOK2=$($D mesh-ap uci get alphawrt.meshap.token)
r=$($D mesh-ap sh -c "echo '{\"id\":\"$ID\",\"token\":\"$TOK2\",\"link\":\"cable\",\"nopass\":true}' > /tmp/np.json; uclient-fetch -q -O - --post-file=/tmp/np.json http://$MAIN/cgi-bin/alphawrt-mesh")
echo "$r" | grep -q '"state": "ok"' && ! echo "$r" | grep -q 'abcdefgh' && ok "a box approved for its cable never gets the root password hash" || bad "root hash leak: $(echo $r | grep -o '"root[^,]*')"
$D mesh-main ucode -e "$RPC print(m.status.call({}).aps);" | grep -q '"nopass": true' && ok "the Mesh page knows an AP has no password" || bad "nopass in status"
$D mesh-main ucode -e "$RPC m.forget.call({ args: { id: '$ID' } });"
run_ap >/dev/null; aged; run_ap | grep -q '"state": "pending"' && ok "a forgotten AP waits, even on a cable" || bad "forgotten AP came back by itself"
$D mesh-main ucode -e "$RPC m.approve.call({ args: { id: '$ID' } });" >/dev/null
run_ap | grep -q '"state": "ok"' && [ -z "$($D mesh-main uci -q get alphawrt.mesh.forgot)" ] && ok "approving it lets it back in" || bad "forgotten AP not approved"
$D mesh-main ucode -e "$RPC m.forget.call({ args: { id: '$ID' } }); m.set.call({ args: { autoapprove: true } });"
run_ap >/dev/null; aged; run_ap >/dev/null

# 2c. a wireless AP: pending outside the pairing window, approved inside it
post() { $D mesh-ap sh -c "echo '{\"id\":\"02:00:00:00:00:77\",\"token\":\"77777777777777777777777777777777\",\"link\":\"wireless\",\"pair\":$1}' > /tmp/w.json; uclient-fetch -q -O - --post-file=/tmp/w.json http://$MAIN/cgi-bin/alphawrt-mesh"; }
post true | grep -q pending && ok "wireless AP waits outside the window" || bad "wireless outside window"
r=$($D mesh-main ucode -e "$RPC print(m.pair.call({}));")
sleep 1
[ "$($D mesh-main ucode -e "$RPC print(m.status.call({}).pair);")" -gt 100 ] && ok "Add access point opens a 120 s window" || bad "pair: $r"
post false | grep -q pending && ok "a box not pairing still waits" || bad "pair:false approved"
post true | grep -q pending && aged && post true | grep -q '"state": "ok"' && ok "wireless AP approved inside the window, after 30 s" || bad "wireless in window"
killpair mesh-main; $D mesh-main rm -f /tmp/alphawrt-mesh/pair-until
$D mesh-main ucode -e "$RPC m.forget.call({ args: { id: '02:00:00:00:00:77' } });"

# 3. Mesh status on main: the AP with its client and traffic
$D mesh-ap ip netns exec air ping -c 1 -W 2 192.168.254.1 >/dev/null; run_ap >/dev/null
a=$($D mesh-main sh -c 'grep -ho "\"air\": \[[^]]*\]" /tmp/alphawrt-mesh/*.json')
[ "$a" = '"air": [ "aa:bb:cc:00:00:09" ]' ] && ok "the AP reports who was on its Wi-Fi, not who is on its cables" || bad "air: $a"
s=$($D mesh-main ucode -e "$RPC print(m.status.call({}));")
echo "$s" | grep -q '"online": true' && ok "AP online on the Mesh page" || bad "status: $s"
echo "$s" | grep -q 'aa:bb:cc:00:00:01' && ok "AP's Wi-Fi client listed" || bad "client: $s"
echo "$s" | grep -Eq '"rate": \[ [1-9][0-9]+, [1-9][0-9]+ \]' && ok "client traffic rates" || bad "rates: $s"

# 6. daisy chain: B and C both report; A sees B and C on wired ports, B sees C
$D mesh-main sh -c 'T=$(date +%s)
	for x in a b c; do uci set alphawrt.ap_0000000000$x$x=meshpeer; uci set alphawrt.ap_0000000000$x$x.id=00:00:00:00:00:$x$x; uci set alphawrt.ap_0000000000$x$x.token=x; done; uci commit alphawrt
	echo "{\"id\":\"00:00:00:00:00:aa\",\"seen\":$T,\"down\":[\"00:00:00:00:00:bb\",\"00:00:00:00:00:cc\"]}" > /tmp/alphawrt-mesh/0000000000aa.json
	echo "{\"id\":\"00:00:00:00:00:bb\",\"seen\":$T,\"down\":[\"00:00:00:00:00:cc\"]}" > /tmp/alphawrt-mesh/0000000000bb.json
	echo "{\"id\":\"00:00:00:00:00:cc\",\"seen\":$T,\"down\":[]}" > /tmp/alphawrt-mesh/0000000000cc.json'
p=$($D mesh-main ucode -e "$RPC for (let a in m.status.call({}).aps) print(a.id, ' > ', a.parent ?? 'main', '\n');")
echo "$p" | grep -q "aa > main" && echo "$p" | grep -q "bb > 00:00:00:00:00:aa" && echo "$p" | grep -q "cc > 00:00:00:00:00:bb" \
	&& ok "daisy chain: main > A > B > C" || bad "chain parents: $p"

# 6b. link speed test: one at a time, each with a server of its own
$D mesh-main sh -c 'printf "#!/bin/sh\nexec sleep 60\n" > /usr/bin/iperf3; chmod +x /usr/bin/iperf3'
sp() { $D mesh-main ucode -e "$RPC print(m.speedtest.call({ args: { id: '00:00:00:00:00:$1' } }), '\n');"; sleep 1; $D mesh-main cat /var/run/alphawrt-mesh-iperf3.pid; }
r1=$(sp aa); r2=$(sp bb); $D mesh-main sh -c 'echo "{\"state\":\"done\",\"at\":$(date +%s)}" > /tmp/alphawrt-mesh/speed-0000000000aa.json'; r3=$(sp bb)
P1=$(echo "$r1" | tail -1); P3=$(echo "$r3" | tail -1)
echo "$r1" | grep -q '"ok": true' && echo "$r2" | grep -q '"busy"' && echo "$r3" | grep -q '"ok": true' && [ "$P1" != "$P3" ] && ! $D mesh-main test -d "/proc/$P1" && $D mesh-main test -d "/proc/$P3" \
	&& ok "link speed test: one at a time, with a fresh server" || bad "speed test: $r1 | $r2 | $r3"
# 6c. a state file cut short doesn't stop the agent
$D mesh-ap sh -c 'printf "{\"state\":" > /tmp/alphawrt-mesh-ap.json; printf "{" > /tmp/alphawrt-mesh-rates.json'
run_ap 2>&1 | grep -q '"state": "ok"' && ok "a state file cut short: the round goes on" || bad "cut state file"

# 7. WPS button: a short press does nothing (and stops client WPS); a 5 s hold pairs
$D mesh-ap sh -c 'ACTION=released SEEN=1 /etc/rc.wps/10-alphawrt-mesh; echo $?' | grep -qx 0 && sleep 1 \
	&& ! $D mesh-ap test -e /tmp/alphawrt-mesh/pair-until && ok "short WPS press: nothing" || bad "short press"
$D mesh-ap sh -c 'ACTION=timeout SEEN=5 /etc/rc.wps/10-alphawrt-mesh'; sleep 2
$D mesh-ap test -e /tmp/alphawrt-mesh/pair-until && ok "5 s WPS hold opens the pairing window" || bad "hold"
run_ap | grep -q '"state": "ok"' && sleep 3 && ! $D mesh-ap test -e /tmp/alphawrt-mesh/pair-until && ok "AP pairing ends when it is online" || bad "pair end"
killpair mesh-ap

# 8. role and AP mode for a fresh box (a copy of the config)
$D mesh-ap sh -c 'rm -rf /tmp/cfg; cp -r /etc/config /tmp/cfg
	uci -c /tmp/cfg delete alphawrt.setup.mode; uci -c /tmp/cfg set network.lan.proto=static; uci -c /tmp/cfg set network.lan.ipaddr=192.168.1.1
	uci -c /tmp/cfg set dhcp.lan=dhcp; uci -c /tmp/cfg set network.wan=interface; uci -c /tmp/cfg set wireless.guest=wifi-iface; uci -c /tmp/cfg set wireless.guest.network=guest
	uci -c /tmp/cfg commit'
r=$($D mesh-ap ucode -e 'import * as m from "/usr/share/alphawrt/mesh.uc"; import { cursor } from "uci"; import { connect } from "ubus";
	let c = cursor("/tmp/cfg"); print(m.role(c, connect()), " "); m.apmode(c, { model: "Skyworth GN630V" });
	c = cursor("/tmp/cfg"); print(join(" ", [ c.get("network","lan","proto"), c.get("network","lan","hostname"), c.get("network","apbackup","ipaddr"),
		c.get("dhcp","lan","ignore"), c.get("network","wan","disabled"), c.get("wireless","guest","disabled"), c.get("alphawrt","setup","mode"), c.get("alphawrt","setup","done") ]));')
echo "$r" | grep -Eq '^ap dhcp AlphaWRT-GN630V-[0-9A-F]{4} 192.168.254.1 1 1 1 ap 1$' && ok "fresh box: role ap, switched to AP mode" || bad "apmode: $r"
r=$($D mesh-main ucode -e 'import * as m from "/usr/share/alphawrt/mesh.uc"; import { cursor } from "uci"; import { connect } from "ubus"; print(m.role(cursor(), connect()));')
[ "$r" = main ] && ok "router/combo box: role main" || bad "role main: $r"

# 8b. port byte counters: the MAC's eth-mac group, then the switch MIB, then /sys
$D mesh-ap sh -c 'cat > /usr/bin/ethtool <<"EOS"
#!/bin/sh
case "$2" in
pon0) [ "$3" = --all-groups ] && printf "Standard stats for pon0:\neth-mac-FramesTransmittedOK: 5\neth-mac-OctetsTransmittedOK: 2000\neth-mac-OctetsReceivedOK: 9000\n" ;;
lan9) [ -z "$3" ] && printf "NIC statistics:\n     TxBytes: 300\n     TxUnicast: 3\n     RxGoodBytes: 700\n" ;;
esac
EOS
chmod +x /usr/bin/ethtool'
r=$($D mesh-ap ucode -e 'import * as m from "/usr/share/alphawrt/mesh.uc"; let a = m.stats("pon0"), b = m.stats("lan9"), c = m.stats("lan1"), d = m.stats("x;y"); print(a.rx, " ", a.tx, " ", b.rx, " ", b.tx, " ", c.rx > 0, " ", d.rx);')
[ "$r" = "9000 2000 700 300 true 0" ] && ok "port counters: eth-mac, switch MIB, /sys fallback" || bad "stats: $r"
$D mesh-ap rm -f /usr/bin/ethtool

# 8b3. an approved box whose id changed is matched by its token: one entry, moved
TOK=$($D mesh-ap uci get alphawrt.meshap.token); OLD=$($D mesh-main sh -c "uci show alphawrt | grep -F \"token='$TOK'\" | cut -d. -f2")
r=$($D mesh-ap sh -c "echo '{\"id\":\"02:00:00:00:00:99\",\"token\":\"$TOK\",\"link\":\"cable\"}' > /tmp/m.json; uclient-fetch -q -O - --post-file=/tmp/m.json http://$MAIN/cgi-bin/alphawrt-mesh")
n=$($D mesh-main sh -c "uci show alphawrt | grep -cF \"token='$TOK'\"")
echo "$r" | grep -q '"state": "ok"' && [ "$n" = 1 ] && [ -n "$($D mesh-main uci -q get alphawrt.ap_020000000099)" ] && [ -z "$($D mesh-main uci -q get alphawrt.$OLD)" ] \
	&& ok "id changed, same token: entry moved, no duplicate" || bad "token move: n=$n old=$OLD $(echo $r | head -c 80)"
# move it back so later steps see the AP under its own id
run_ap >/dev/null

# 8c. the box id is the base MAC, even when the bridge's MAC moves (bhsta joining)
E0=$($D mesh-ap cat /sys/class/net/eth0/address); BRM=$($D mesh-ap cat /sys/class/net/br-lan/address)
$D mesh-ap ip link set br-lan address 02:00:00:00:00:01
r=$($D mesh-ap ucode -e 'import * as m from "/usr/share/alphawrt/mesh.uc"; print(m.box_id());')
$D mesh-ap ip link set br-lan address "$BRM"
[ "$r" = "$E0" ] && ok "box id stays the base MAC when br-lan's MAC changes" || bad "box id: $r (eth0 $E0)"

# 9. leaving AP mode: STP off again, wireless link and the main box's guest network removed
$D mesh-ap sh -c 'uci set network.guest_dev=device; uci set network.guest_dev.type=bridge; uci set network.guest_dev.name=br-guest; uci set network.guest=interface; uci set network.guest.proto=none; uci set network.guest.device=br-guest; uci commit network
	uci set wireless.guest_5g=wifi-iface; uci set wireless.guest_5g.network=guest; uci commit wireless'
$D mesh-ap sh -c 'uci set alphawrt.setup.mode=router; uci commit alphawrt; /usr/libexec/alphawrt/mesh-ap'
[ "$($D mesh-ap cat /sys/class/net/br-lan/bridge/stp_state)" = 0 ] && [ -z "$($D mesh-ap uci -q get network.brlan.stp)" ] \
	&& [ -z "$($D mesh-ap uci -q get wireless.alphawrt_bhsta)" ] && ok "leaving AP mode: STP off, wireless link gone" || bad "leave AP"
[ -z "$($D mesh-ap uci -q get network.guest)$($D mesh-ap uci -q get network.guest_dev)$($D mesh-ap uci -q get wireless.guest_5g)" ] && ok "leaving AP mode: the main box's guest network gone" || bad "leave AP: guest"
fi

if [ $PART = net ]; then
joined
# 4. backup address: the AP's own side reaches it, the uplink side doesn't
$D mesh-ap ip netns exec cli ping -c 1 -W 2 192.168.254.1 >/dev/null && ok "backup IP from the AP's own port" || bad "backup IP local"
$D mesh-main sh -c 'ip addr add 192.168.254.30/24 dev br-lan'
$D mesh-main ping -c 1 -W 2 192.168.254.1 >/dev/null && bad "backup IP leaked to the uplink" || ok "backup IP not answered on the uplink"

# 5. AP-mode hotspot block: bridged, so 64 passes and 63 drops; uplink exempt.
# Docker Desktop drops frames from MACs it didn't hand out, so the uplink for
# this part is a namespace on the AP's own bridge (port up0).
$D mesh-ap sh -c "ip netns add upn; ip link add u0 netns upn type veth peer name up0
	ip link set up0 master br-lan; ip link set up0 up; ip -n upn link set u0 up
	ip -n upn addr add 10.99.0.1/24 dev u0; ip -n cli addr add 10.99.0.50/24 dev c0
	echo up0 > /tmp/alphawrt-uplink; /usr/libexec/alphawrt/antitether apply"
sleep 9   # STP forward delay on the new port
$D mesh-ap nft list table bridge alphawrt_antitether >/dev/null 2>&1 && ok "bridge hotspot table loaded" || bad "bridge table"
$D mesh-ap ip netns exec cli ping -c 1 -W 2 -t 64 10.99.0.1 >/dev/null && ok "client TTL 64 passes" || bad "TTL 64 from client"
$D mesh-ap ip netns exec cli ping -c 1 -W 2 -t 63 10.99.0.1 >/dev/null && bad "client TTL 63 passed" || ok "client TTL 63 dropped (shared)"
$D mesh-ap ip netns exec upn ping -c 1 -W 2 -t 63 10.99.0.50 >/dev/null && ok "TTL 63 from the uplink passes" || bad "uplink TTL 63"
$D mesh-ap /usr/libexec/alphawrt/antitether status | grep -q '"loaded": true' && ok "status reports loaded" || bad "status"

# 8b2. gateway lost: the wireless link waits 180 s while the last uplink cable
# still has link (main box restarting), 15 s once that cable is gone
bhs() { $D mesh-ap uci -q get wireless.alphawrt_bhsta.disabled; }
gwoff() { $D mesh-ap sh -c "ip route add blackhole $MAIN/32 2>/dev/null; ip neigh flush dev br-lan"; }
gwon() { $D mesh-ap ip route del blackhole $MAIN/32 2>/dev/null; }
wset() { $D mesh-ap sh -c "echo \"\$(( \$(date +%s) - $1 )) $2\" > /tmp/alphawrt-mesh-wired"; }
bh0s() { $D mesh-ap uci -q get wireless.alphawrt_bh.disabled; }
gwoff; wset 30 eth0; run_ap >/dev/null; r1=$(bhs); b1=$(bh0s)
wset 200 eth0; gwoff; run_ap >/dev/null; r2=$(bhs); b2=$(bh0s); $D mesh-ap sh -c 'echo $(( $(date +%s) - 70 )) > /tmp/alphawrt-mesh-lastup'; gwoff; run_ap >/dev/null; b3=$(bh0s)
$D mesh-ap uci set wireless.alphawrt_bhsta.disabled=1; $D mesh-ap uci commit wireless
wset 30 lan9; gwoff; run_ap >/dev/null; r3=$(bhs)
gwon; run_ap >/dev/null; r4=$(bhs)
[ "$r1$r2$r3$r4" = "1001" ] && [ "$b1$b2$b3" = "001" ] && ok "wireless link: waits 180 s while the cable has link, 15 s without; own backhaul off only after a minute with no way up; cable wins" || bad "failover timing: $r1$r2$r3$r4 (want 1001), bh0 $b1$b2$b3 (want 001)"

# 8b4. a port that gets link while the wireless link is up is held (nothing
# forwarded through it) and probed up to 14 s: frames from the boxes behind
# the wireless link on it turn the wireless link off; none, it's let go
hset() { $D mesh-ap sh -c "echo '{\"seen\":{\"${1:-eth0}\":\"x\"},\"held\":{},\"key\":\"\"}' > /tmp/alphawrt-mesh-hold.json"; }
held() { $D mesh-ap nft list chain bridge alphawrt_hold block 2>/dev/null | grep -c "iifname.*${1:-eth0}.*drop"; }
$D mesh-ap sh -c 'uci set wireless.alphawrt_bhsta.disabled=0; uci commit wireless; n=$(date +%s); echo "$((n-200)) eth0 $((n-200)) 1" > /tmp/alphawrt-mesh-wired'
MM=$($D mesh-main sh -c "cat /sys/class/net/br-lan/address 2>/dev/null || cat /sys/class/net/eth0/address")
APIP=$($D mesh-ap sh -c "ip -4 -o addr show br-lan | awk '{print \$4}' | cut -d/ -f1 | head -1")
# the main box's frames show on the held port: wireless link off, port still held
hset; gwoff; $D -d mesh-ap /usr/libexec/alphawrt/mesh-ap; sleep 3; h1=$(held)
$D mesh-ap nft add element bridge alphawrt_hold up "{ $MM }"; $D mesh-main ping -c 3 -W 1 $APIP >/dev/null 2>&1; sleep 2
s1=$(bhs); h2=$(held)
# bhsta gone (disabled, no netdev): the hold ends on the next round
gwoff; run_ap >/dev/null; h3=$(held)
# lan1 (to box B, downstream): nothing from behind the wireless link shows,
# so it's let go after ~14 s and the wireless link stays
$D mesh-ap sh -c 'uci set wireless.alphawrt_bhsta.disabled=0; uci commit wireless'
hset lan1; gwoff; t=$(date +%s); run_ap >/dev/null; t=$(( $(date +%s) - t )); h4=$(held lan1); s4=$(bhs)
gwon; run_ap >/dev/null; s5=$(bhs)
[ "$h1$s1$h2$h3$h4$s4$s5" = "1110001" ] && [ $t -ge 12 ] && ok "cable while wireless: port held and probed; main's frames turn the wireless link off; none in ${t}s lets it go" || bad "hold: $h1$s1$h2$h3$h4$s4$s5 (want 1110001), ${t}s"
fi

if [ $PART = join ]; then
# a box nobody set up: an access point only where a main box says it is one
$D mesh-main sh -c 'uci set dhcp.lan=dhcp; uci add_list dhcp.lan.dhcp_option=6,1.1.1.1; uci commit dhcp; /usr/libexec/alphawrt/mesh-ap; /usr/libexec/alphawrt/mesh-ap'
[ "$($D mesh-main uci get dhcp.lan.dhcp_option)/$($D mesh-main uci get dhcp.lan.force)" = "6,1.1.1.1 224,AlphaWRT/1" ] && ok "main box: its DHCP server says what it is, own options kept" || bad "advertise: $($D mesh-main uci show dhcp.lan)"
auto() { $D mesh-ap sh -c "cp -r /etc/config /tmp/keep; cp /etc/shadow /tmp/shadow.keep; sed -i 's/^root:[^:]*:/root::/' /etc/shadow
	uci delete alphawrt.setup.mode; uci set alphawrt.setup.done=0; uci commit alphawrt; printf '#!/bin/sh\nopt224=$1 /usr/libexec/alphawrt/mesh-auto bound\n' > /tmp/udhcpc; printf '#!/bin/sh\n:\n' > /tmp/reload_config; chmod +x /tmp/udhcpc /tmp/reload_config
	PATH=/tmp:\$PATH timeout 6 /usr/libexec/alphawrt/mesh-auto; uci -q get alphawrt.setup.mode; uci -q get network.brlan.stp
	rm -rf /etc/config; mv /tmp/keep /etc/config; cp /tmp/shadow.keep /etc/shadow" | tr '\n' ' '; }
a0=$(auto ''); a1=$(auto 416c706861575254)
[ "$a0/$a1" = "/ap 1 " ] && ok "a new box: another maker's router changes nothing, an AlphaWRT main box makes it an access point" || bad "mesh-auto: '$a0' '$a1'"
joined
# nothing in a report is taken on trust. jpost <box> [namespace] [address]: post
# the JSON on stdin, again if it never got out (an AP tries again after 10 s too)
jpost() { $D -i mesh-$1 sh -c "cat > /tmp/x.json; for i in 1 2 3; do ${2:+ip netns exec $2 }uclient-fetch -q -O - --post-file=/tmp/x.json http://${3:-$MAIN}/cgi-bin/alphawrt-mesh && break; sleep 1; done"; }
# up to 0.7.0 this ran the second line as root
r=$(jpost ap <<'EOF'
{"id":"aa:bb:cc:dd:ee:ff\nid > /tmp/PWNED #","token":"77777777777777777777777777777777","link":"cable"}
EOF
)
echo "$r" | grep -q '"state": "error"' && ! $D mesh-main test -e /tmp/PWNED && ! $D mesh-main uci show alphawrt | grep -q PWNED \
	&& ok "a second line in the id is refused, not run" || bad "newline in id: $r $($D mesh-main cat /tmp/PWNED 2>/dev/null)"
r=$(jpost ap <<'EOF'
{"id":"02:00:00:00:02:04","token":"77777777777777777777777777777777\nx","link":"cable"}
EOF
)
echo "$r" | grep -q '"state": "error"' && ok "a second line in the token is refused" || bad "newline in token: $r"
# a web page open on a LAN computer sends an Origin; an AP doesn't
hpost() { $D mesh-ap sh -c "B='{\"id\":\"02:00:00:00:02:05\",\"token\":\"77777777777777777777777777777777\",\"link\":\"wireless\"}'
	{ printf 'POST /cgi-bin/alphawrt-mesh HTTP/1.1\r\nHost: $MAIN\r\n${1}Content-Type: text/plain\r\nContent-Length: %d\r\nConnection: close\r\n\r\n%s' \${#B} \"\$B\"; sleep 1; } | nc $MAIN 80"; }
hpost '' | grep -q '"state": "pending"' && hpost 'Origin: http://evil.example\r\n' | grep -q '"state": "error"' && hpost 'Origin: null\r\n' | grep -q '"state": "error"' \
	&& ok "a web page can't post to the main box" || bad "Origin: $(hpost 'Origin: null\r\n' | tail -1)"
claim() { echo "{\"id\":\"02:00:00:00:02:0$1\",\"token\":\"7777777777777777777777777777777$1\",\"link\":\"cable\"}" | jpost main n20$1 | grep -o '"state": "[a-z]*"'; }
W='"state": "pending"'
r0="$(claim 1)$(claim 2)$(claim 3)"; aged; r1=$(claim 1); r2=$(claim 2); r3=$(claim 3)
[ "$r0$r1$r2$r3" = "$W$W$W$W$W\"state\": \"ok\"" ] && [ -z "$(waiting 020000000201)$(waiting 020000000202)" ] \
	&& ok "claiming a cable: refused from this box's Wi-Fi and from an AP's client, taken from a LAN port after 30 s" || bad "claims: $r0 then $r1 $r2 $r3"
$D mesh-main ucode -e "$RPC m.forget.call({ args: { id: '02:00:00:00:02:03' } });"
$D mesh-main uci -q delete alphawrt.mesh.forgot
# on this box's Wi-Fi, but by way of a box on a cable that routes (n203, as every
# OpenWrt and many a home server does): comes in on lan3 with that one's MAC
listed() { $D mesh-main ucode -e "$RPC let s = m.status.call({}); print(s.old, ' ', join(' ', map(s.pending, p => p.id)));"; }
$D mesh-main sh -c "ip netns exec n203 sh -c 'echo 1 > /proc/sys/net/ipv4/ip_forward'
	ip netns exec n201 sh -c 'for i in all w0; do echo 0 > /proc/sys/net/ipv4/conf/\$i/accept_redirects; done'
	ip -n n201 route add $MAIN/32 via ${MAIN%.*}.203"
$D mesh-main sh -c 'rm -f /tmp/alphawrt-mesh/pending/*'; o0=$(listed); r0=$(claim 1); aged; r1=$(claim 1); o1=$(listed)
$D mesh-main nft list set bridge alphawrt_mesh from | grep -q "${MAIN%.*}\.201 .*\"lan3\"" || bad "the routed post didn't come in on lan3"
[ "$o0$r0$r1$o1" = "false $W${W}true " ] && [ -z "$(waiting 020000000201)" ] && ok "by way of a router on a cable: refused, and the page tells about older boxes" || bad "routed: $o0 $r0 $r1 $o1"
# the same while this box pairs: that's when an AP gets the root password hash
window() { $D mesh-main sh -c "echo \$((\$(cut -d. -f1 /proc/uptime) + $1)) > /tmp/alphawrt-mesh/pair-until"; }
pclaim() { echo "{\"id\":\"02:00:00:00:02:0$1\",\"token\":\"7777777777777777777777777777777$1\",\"link\":\"wireless\",\"pair\":true,\"nopass\":true}" | jpost main n20$1 | grep -oE '"state": "[a-z]*"|abcdefgh'; }
window 100; r0=$(pclaim 1); r1=$(pclaim 3); aged; r2=$(pclaim 1)
[ "$r0$r1$r2" = "$W$W$W" ] && ok "in the pairing window: nobody by way of a router, nobody before the wait" || bad "pairing: $r0 $r1 $r2"
$D mesh-main sh -c "ip -n n201 route del $MAIN/32; ip netns add n204; ip link add w0 netns n204 type veth peer name bh0.sta1; ip link set bh0.sta1 master br-lan; ip link set bh0.sta1 up
	ip -n n204 link set lo up; ip -n n204 link set w0 up; ip -n n204 addr add ${MAIN%.*}.204/16 dev w0; ip netns exec n204 sh -c 'echo 255 > /proc/sys/net/ipv4/ip_default_ttl'"
r=$(pclaim 4); echo "$r" | grep -q '"ok"' && echo "$r" | grep -q abcdefgh && ok "a box on the backhaul joins at once and gets the root password hash" || bad "backhaul pairing: $r"
# that box was reset: another token. Only while both are pairing, and its old entry goes
reset() { echo "{\"id\":\"02:00:00:00:02:04\",\"token\":\"88888888888888888888888888888888\",\"link\":\"$1\",\"pair\":$2}" | jpost main n204 | grep -oE '"state": "[a-z]*"'; }
$D mesh-main sh -c 'uci set alphawrt.ap_020000000204.keyed=1; uci commit alphawrt'
sold() { $D mesh-main sed -i "s/\"seen\": [0-9]*/\"seen\": 5/" /tmp/alphawrt-mesh/020000000204.json; }
r0=$(reset cable false); r1=$(reset wireless true); window -1; r2=$(reset wireless true); r3=$(pclaim 4)
[ "$r0$r1$r2$r3" = '"state": "denied""state": "ok""state": "ok""state": "denied"' ] && [ -z "$($D mesh-main uci -q get alphawrt.ap_020000000204.keyed)" ] \
	&& ok "an access point that was reset joins again while pairing, and only then" || bad "reset AP: $r0 $r1 $r2 $r3"
# on a cable it comes back by itself once the old one is gone, without the password hash
back() { echo '{"id":"02:00:00:00:02:04","token":"99999999999999999999999999999999","link":"cable","nopass":true}' | jpost main n204 | grep -oE '"state": "[a-z]*"|abcdefgh'; }
sold; r0=$(back); aged; r1=$(back)
[ "$r0$r1" = "$W$W" ] && ok "over the wireless link it waits, once any box was forgotten" || bad "reset over the link: $r0 $r1"
$D mesh-main sh -c 'uci delete alphawrt.mesh.bh_ask; uci commit alphawrt'; r1=$(back)
[ "$r0$r1" = '"state": "pending""state": "ok"' ] && [ "$($D mesh-main uci get alphawrt.ap_020000000204.auto)" = 1 ] && ok "a reset access point on a cable joins again by itself" || bad "reset on a cable: $r0 $r1"
window -1; $D mesh-main sh -c 'uci delete alphawrt.ap_020000000204; uci commit alphawrt; rm -f /tmp/alphawrt-mesh/pending/*'
# a device that was on an AP's Wi-Fi between two reports: in its air list, not in clients
M3=$($D mesh-main ip -n n203 -o link show w0 | sed 's/.*ether \([0-9a-f:]*\).*/\1/'); F=/tmp/alphawrt-mesh/$(echo "$ID" | tr -d :).json
claim 3 >/dev/null; aged; $D mesh-main sed -i "s/\"air\": \[[^]]*\]/\"air\": [ \"$M3\" ]/" $F
o=$(listed); r0=$(claim 3); $D mesh-main sed -i 's/"air": \[[^]]*\]/"air": [ ]/' $F; o2=$(listed); r1=$(claim 3)
[ "${o#* }$r0" = "$W" ] && [ "${o2#* }$r1" = '02:00:00:00:02:03"state": "ok"' ] && ok "a short visit to an AP's Wi-Fi: not listed, not let in" || bad "air: $o $r0 $o2 $r1"
$D mesh-main ucode -e "$RPC m.forget.call({ args: { id: '02:00:00:00:02:03' } });"
$D mesh-main sh -c 'uci -q delete alphawrt.mesh.forgot; uci commit alphawrt'
claim 3 >/dev/null; aged; $D mesh-main ucode -e "import { readfile, writefile } from 'fs'; let a = json(readfile('$F')); a.air = []; for (let i = 0; i < 512; i++) push(a.air, sprintf('02:00:00:01:%02x:%02x', i >> 8, i & 255)); writefile('$F', sprintf('%J', a));"
o=$(listed); r0=$(claim 3); run_ap >/dev/null
[ "${o#* }$r0" = "$W" ] && ok "an AP's list of Wi-Fi devices is full: nobody new gets in" || bad "full air list: $o $r0"
# a Wi-Fi port under a name of the owner's: the kernel marks it (phy80211)
$D mesh-main sh -c 'mkdir -p /tmp/fk/phy80211; echo phy0 > /tmp/fk/phy80211/name; mount --bind /tmp/fk $(readlink -f /sys/class/net/lan3)'
aged; o=$(listed); r0=$(claim 3); $D mesh-main sh -c 'umount $(readlink -f /sys/class/net/lan3)'; r1=$(claim 3)
[ "$r0$r1" = "$W"'"state": "ok"' ] && ok "a Wi-Fi port is one under any name" || bad "renamed Wi-Fi port: $o $r0 $r1"
$D mesh-main ucode -e "$RPC m.forget.call({ args: { id: '02:00:00:00:02:03' } });"
# asking this box under another of its addresses doesn't make it forget who sent what
$D mesh-main sh -c 'uci -q delete alphawrt.mesh.forgot; uci commit alphawrt; ip addr add 10.77.0.1/24 dev br-lan; ip -n n203 route add 10.77.0.1/32 dev w0'
echo '{"id":"02:00:00:00:02:06","token":"77777777777777777777777777777776","link":"cable"}' | jpost main n203 10.77.0.1 >/dev/null
claim 3 >/dev/null; [ -n "$(waiting 020000000203)" ] && ok "a post to another address of this box doesn't reset the check" || bad "second address"
$D mesh-main sh -c 'rm -f /tmp/alphawrt-mesh/pending/*; for i in $(seq 10 26); do uci set alphawrt.ap_dummy$i=meshpeer; uci set alphawrt.ap_dummy$i.id=02:00:00:00:03:$i; done; uci commit alphawrt'
claim 3 >/dev/null; aged; r=$(claim 3)
$D mesh-main sh -c 'for i in $(seq 10 26); do uci delete alphawrt.ap_dummy$i; done; uci commit alphawrt'
[ "$r" = "$W" ] && ok "past 16 boxes a new one waits for approval" || bad "peer limit: $r"
# a connection two senders took part in (one took it over, with the other's
# address): neither is believed. slow <digit> [second sender's MAC]: n203 posts
# the body 2 s after the headers, the other one's packets come in between
M1=$($D mesh-main ip -n n201 -o link show w0 | sed 's/.*ether \([0-9a-f:]*\).*/\1/'); A3=$($D mesh-main sh -c "ip -n n203 -4 -o addr show w0 | awk '{print \$4}' | cut -d/ -f1")
slow() { $D mesh-main sh -c "B='{\"id\":\"02:00:00:00:02:0$1\",\"token\":\"7777777777777777777777777777777$1\",\"link\":\"cable\"}'
	{ printf 'POST /cgi-bin/alphawrt-mesh HTTP/1.1\r\nHost: x\r\nContent-Length: %d\r\nConnection: close\r\n\r\n' \${#B}; sleep 2; printf %s \"\$B\"; sleep 1; } | ip netns exec n203 nc $MAIN 80 >/dev/null &
	sleep 1; [ -z '${2:-}' ] || for p in \$(nft list set bridge alphawrt_mesh from | sed -n 's/.*[ ]$A3 \. \([0-9]*\) .*/\1/p'); do
		nft add element bridge alphawrt_mesh from \"{ $A3 . \$p . ${2:-} . \\\"phy0-ap0\\\" }\"; done; wait"; }
slow 8; slow 9 "$M1"
$D mesh-main sh -c "echo 64 > /tmp/ttl; ip netns exec n203 sh -c 'cat /tmp/ttl > /proc/sys/net/ipv4/ip_default_ttl'"; slow 5; $D mesh-main ip netns exec n203 sh -c 'echo 255 > /proc/sys/net/ipv4/ip_default_ttl'
[ -z "$(waiting 020000000205)" ] && ok "an access point up to 0.7.0 isn't listed" || bad "TTL 64 listed"
[ -n "$(waiting 020000000208)" ] && [ -z "$(waiting 020000000209)" ] && ok "a connection with two senders isn't listed" || bad "taken-over connection: alone $(waiting 020000000208), two $(waiting 020000000209)"
# the place on the waiting list belongs to the box that took it
take() { echo "{\"id\":\"02:00:00:00:02:03\",\"token\":\"$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2$2\",\"link\":\"wireless\"}" | jpost main n20$1 >/dev/null; waiting 020000000203 | grep -o '"token": "[0-9a-f]'; }
$D mesh-main rm -f /tmp/alphawrt-mesh/pending/020000000203.json
t1=$(take 3 a); t2=$(take 1 b); t3=$(take 3 c)
$D mesh-main sh -c 'sed -i "s/\"seen\": [0-9]*/\"seen\": $(($(date +%s) - 100))/" /tmp/alphawrt-mesh/pending/020000000203.json'; t4=$(take 1 d); t5=$(take 3 e)
[ "$t1$t2$t3$t4$t5" = '"token": "a"token": "a"token": "a"token": "a"token": "e' ] && ok "nobody takes over a waiting box's place, until it's quiet for a minute" || bad "waiting place: $t1 $t2 $t3 $t4 $t5"
# 16 boxes that went quiet, or date from before the clock was set, don't fill it
$D mesh-main sh -c 'n=$(date +%s); for i in $(seq 10 26); do s=$((n - 400)); [ $((i % 2)) = 0 ] && s=$((n + 90000)); echo "{\"id\":\"02:00:00:00:04:$i\",\"token\":\"x\",\"seen\":$s}" > /tmp/alphawrt-mesh/pending/0200000004$i.json; done'
slow 7
[ -n "$(waiting 020000000207)" ] && [ "$($D mesh-main ls /tmp/alphawrt-mesh/pending | grep -c ^0200000004)" = 0 ] && ok "boxes gone quiet leave the waiting list" || bad "full waiting list: $($D mesh-main ls /tmp/alphawrt-mesh/pending | tr '\n' ' ')"
# another maker's router answers any address with a web page
$D mesh-main sh -c 'cp -p /www/cgi-bin/alphawrt-mesh /tmp/mesh.cgi; printf "#!/bin/sh\nprintf \"Content-Type: text/html\\r\\n\\r\\n<html>Log in</html>\"\n" > /www/cgi-bin/alphawrt-mesh'
$D mesh-ap sh -c 'echo "{}" > /tmp/alphawrt-mesh-ap.json'; r=$(run_ap 2>&1); $D mesh-main sh -c 'cat /tmp/mesh.cgi > /www/cgi-bin/alphawrt-mesh'
echo "$r" | grep -q '"state": "none"' && run_ap | grep -q '"state": "ok"' && ok "a web page for an answer: no main box there, and the round ends" || bad "HTML answer: $r"

# firmware offers: installed only with the main box's signature
S=ap_$(echo "$ID" | tr -d :)
key() { $D mesh-ap uci -q get alphawrt.meshap.fwkey; }
mainkey() { $D mesh-main uci -q get alphawrt.$S.fwkey; }
keyed() { $D mesh-main uci -q get alphawrt.$S.keyed; }
offer() { $D mesh-main ucode -e "$RPC print(m.fw_offer.call({ args: { $1 } }));"; }
fwst() { $D mesh-ap sh -c 'grep -o "\"state\": \"[a-z]*\"" /tmp/alphawrt-mesh-fw.json 2>/dev/null' | cut -d'"' -f4; }
flashed() { $D mesh-ap sh -c 'cat /tmp/flashed 2>/dev/null' | grep -c .; }
# up to 6 s for the AP to have fetched and checked the offer
fetched() { for i in 1 2 3 4 5 6; do [ "$(fwst)" = downloading ] || break; sleep 1; done; fwst; }
# the AP holds the file the main box offers
same() { [ "$($D mesh-main sha256sum /tmp/firmware.bin | cut -c1-64)" = "$($D mesh-ap sha256sum /tmp/alphawrt-mesh-fw.bin 2>/dev/null | cut -c1-64)" ]; }
$D mesh-ap sh -c 'printf "#!/bin/sh\n[ \"\$1\" = --test ] || echo \"\$1\" >> /tmp/flashed\n" > /sbin/sysupgrade; chmod +x /sbin/sysupgrade'
$D mesh-main sh -c 'head -c 300000 /dev/urandom > /tmp/firmware.bin'
K1=$(key)
[ ${#K1} = 32 ] && [ "$K1" = "$(mainkey)" ] && [ "$(keyed)" = 1 ] && ok "AP got its firmware key when it joined" || bad "key: ap ${#K1} chars, keyed=$(keyed)"
TOK=$($D mesh-ap uci get alphawrt.meshap.token)
r=$(echo "{\"id\":\"$ID\",\"token\":\"$TOK\",\"link\":\"cable\",\"wantkey\":true}" | jpost ap)
echo "$r" | grep -q '"fwkey": null' && [ "$K1" = "$(mainkey)" ] && ok "the key isn't told twice, not even to the AP's token" || bad "key told again"
# the key and the root password hash only for a box just let in, from its own MAC
AM=$($D mesh-ap cat /sys/class/net/br-lan/address)
fresh() { $D mesh-main ucode -e "import * as mesh from '/usr/share/alphawrt/mesh.uc'; mesh.newcomer('$ID', '$1');"; }
want() { echo "{\"id\":\"$ID\",\"token\":\"$TOK\",\"link\":\"cable\",\"wantkey\":true,\"nopass\":${1:-true}}" | jpost ${2:-ap} ${3:-} | grep -oE '"fwkey": "|abcdefgh' | tr -d '": \n'; }
$D mesh-main sh -c "uci -q delete alphawrt.$S.keyed; uci -q delete alphawrt.$S.auto; uci commit alphawrt; rm -f /tmp/alphawrt-mesh/fresh-*"
w0=$(want); fresh "$AM"; w1=$(want true main n203); w2=$(want); w3=$(want false); w4=$(want)
[ "$w0/$w1/$w2/$w3/$w4" = "//fwkeyabcdefghabcdefgh/fwkey/fwkey" ] && ok "key and password hash: only just after joining, only to that box, the hash never again once it has a password" || bad "fresh: $w0/$w1/$w2/$w3/$w4"
$D mesh-main sh -c 'sed -i "s/\"until\": [0-9]*/\"until\": 1/" /tmp/alphawrt-mesh/fresh-*'; w5=$(want)
[ -z "$w5" ] && [ -z "$($D mesh-main sh -c 'ls /tmp/alphawrt-mesh/fresh-* 2>/dev/null')" ] && ok "and not after 5 minutes" || bad "fresh over: $w5"
window 100; w6=$(want); $D mesh-main sh -c 'echo 0 > /tmp/alphawrt-mesh/pair-until'
[ "$w6" = fwkey ] && ok "pairing gives the key, not the password hash" || bad "pairing again: $w6"
$D mesh-main sh -c "uci set alphawrt.$S.keyed=1; uci set alphawrt.$S.fwkey=$K1; uci commit alphawrt"
# Forget: a new key for the link between the boxes, or a question first
bhk() { $D mesh-main uci -q get alphawrt.mesh.bh_key; }
dummy() { $D mesh-main sh -c "uci set alphawrt.ap_0200000005$1=meshpeer; uci set alphawrt.ap_0200000005$1.id=02:00:00:00:05:$1; uci set alphawrt.ap_0200000005$1.token=x; uci commit alphawrt"; }
forget() { $D mesh-main ucode -e "$RPC print(m.forget.call({ args: { id: '02:00:00:00:05:$1' } }));"; sleep 3; }
dummy 01; dummy 02; run_ap >/dev/null; b0=$(bhk); f1=$(forget 01); b1=$(bhk)
echo "$f1" | grep -q '02:00:00:00:05:02' && [ "$b0" = "$b1" ] && ok "Forget names the access points that may need the wireless link, and keeps its key" || bad "forget, one left: $f1 $b0 $b1"
$D mesh-main sh -c 'uci set alphawrt.mesh.autoapprove=1; uci commit alphawrt; rm -f /tmp/alphawrt-mesh/pending/*'
late() { echo '{"id":"02:00:00:00:02:0a","token":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","link":"cable"}' | jpost main n204 | grep -o '"state": "[a-z]*"'; }
late >/dev/null; aged; l1=$(late); $D mesh-main sh -c 'uci delete alphawrt.mesh.bh_ask; uci commit alphawrt'; l2=$(late)
[ "$l1$l2" = "$W"'"state": "ok"' ] && ok "once a box was forgotten, nobody gets in by itself over that link" || bad "over the link: $l1 $l2"
$D mesh-main sh -c 'uci delete alphawrt.ap_02000000020a; uci commit alphawrt'
run_ap >/dev/null; f2=$(forget 02); b2=$(bhk); run_ap >/dev/null
[ ${#b2} = 32 ] && [ "$b2" != "$b1" ] && [ "$($D mesh-main uci get wireless.alphawrt_bh.key)$($D mesh-main uci get wireless.default_radio1.multi_ap_backhaul_key)$($D mesh-ap uci get wireless.alphawrt_bhsta.key)" = "$b2$b2$b2" ] \
	&& ok "no other one needs it: Forget changes the key, and the cabled AP takes the new one" || bad "forget, none left: $f2 $b1 $b2"
$D mesh-main ucode -e "$RPC m.rekey.call({});"; sleep 3; b3=$(bhk)
[ ${#b3} = 32 ] && [ "$b3" != "$b2" ] && ok "the key can be changed anyway" || bad "rekey: $b2 $b3"
run_ap >/dev/null; offer '' | grep -q '"ok": true' || bad "fw_offer"
r=$(echo "{\"id\":\"$ID\",\"token\":\"$TOK\",\"link\":\"cable\"}" | jpost ap)
echo "$r" | grep -q '"path": "/cgi-bin/alphawrt-mesh?fw=' && ! echo "$r" | grep -q '"sig"' && ok "an AP on 0.7.0 still gets its offer" || bad "offer without nonce: $(echo "$r" | grep -o '"fw": {[^}]*}')"
# somebody else answering as the main box: another key, or none
$D mesh-ap sh -c 'uci set alphawrt.meshap.fwkey=00000000000000000000000000000000; uci commit alphawrt'
run_ap >/dev/null; s1=$(fwst); run_ap >/dev/null; offer 'go: true' >/dev/null; run_ap >/dev/null; s2=$(fwst)
$D mesh-main sh -c "uci delete alphawrt.$S.fwkey; uci commit alphawrt"; offer '' >/dev/null; run_ap >/dev/null; s3=$(fwst); run_ap >/dev/null
[ "$s1/$s2/$s3" = failed/failed/failed ] && ! $D mesh-ap test -e /tmp/alphawrt-mesh-fw.bin && ok "offer with a wrong signature or none: not fetched" || bad "forged offer: $s1/$s2/$s3"
r=$($D mesh-main ucode -e "$RPC print(m.fw_status.call({}));")
echo "$r" | grep -q 'hold WPS' && ok "the System page says what to do about it" || bad "refusal text: $r"
# WPS held on the AP first, then on the main box: a new key, offers work again
$D mesh-ap sh -c 'ACTION=timeout SEEN=5 /etc/rc.wps/10-alphawrt-mesh'; sleep 1; run_ap >/dev/null; k0=$(key)
$D mesh-main ucode -e "$RPC m.pair.call({});"; sleep 1; run_ap >/dev/null; K2=$(key); run_ap >/dev/null; sleep 2
killpair mesh-main; killpair mesh-ap; $D mesh-main sh -c 'echo 0 > /tmp/alphawrt-mesh/pair-until'; run_ap >/dev/null
[ "$k0" = 00000000000000000000000000000000 ] && [ ${#K2} = 32 ] && [ "$K2" != "$k0" ] && [ "$K2" != "$K1" ] && [ "$K2" = "$(mainkey)" ] && [ "$(keyed)" = 1 ] \
	&& ok "WPS on both boxes: a new key, the old one kept until then" || bad "re-pair: $k0 > $K2, keyed=$(keyed)"
offer '' >/dev/null; run_ap >/dev/null; s1=$(fetched); same && s1=$s1+; offer 'cancel: true' >/dev/null; run_ap >/dev/null
[ "$s1" = ready+ ] && ! $D mesh-ap test -e /tmp/alphawrt-mesh-fw.bin && ok "signed offer fetched and checked; withdrawn, it frees the memory" || bad "signed offer: $s1"
offer '' >/dev/null; run_ap >/dev/null; s1=$(fetched); run_ap >/dev/null; offer 'go: true' >/dev/null; run_ap >/dev/null; s2=$(fwst); sleep 17
[ "$s1/$s2/$(flashed)" = ready/installing/1 ] && same && ok "installed on go, and only that one" || bad "install: $s1/$s2/$(flashed)"
fi

# mesh-ap takes this lock itself: a caller that holds it hangs both, and the access point drops out
grep -rlE '^[^#]*lock[^#]*/var/lock/alphawrt-mesh-ap' "$(dirname "$0")/../package/alphawrt-mesh/root" | grep -v '/mesh-ap$' >&2 && bad "something holds mesh-ap's lock while it runs mesh-ap" || ok "nothing but mesh-ap takes its lock"

[ $fail = 0 ] && echo "ALL PASS" || echo "SOME FAILED"
exit $fail
