#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
# Test the AlphaWRT mesh (alphawrt-mesh) and the AP-mode hotspot block in two
# OpenWrt containers on one Docker network:
#
#   main (uhttpd + /cgi-bin/alphawrt-mesh, router mode)
#     |  eth0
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
#
#   tools/test-mesh.sh        (needs docker; pulls openwrt/rootfs:x86-64)
set -u
HERE=$(cd "$(dirname "$0")/.." && pwd)
IMG=openwrt/rootfs:x86-64
NET=alphawrt-mesh-test
D="docker exec"
fail=0
# no pkill in the OpenWrt rootfs
killpair() { $D $1 sh -c 'for p in /proc/[0-9]*; do grep -q mesh-pair $p/cmdline 2>/dev/null && kill ${p#/proc/}; done; true'; }
ok() { echo "PASS $1"; }
bad() { echo "FAIL $1"; fail=1; }

cleanup() { docker rm -f mesh-main mesh-ap >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; }
[ -n "${KEEP:-}" ] || trap cleanup EXIT
cleanup
docker network create $NET >/dev/null
for n in main ap; do
	docker run -d --name mesh-$n --hostname mesh-$n --privileged --platform linux/amd64 --network $NET \
		-v "$HERE/package:/src:ro" $IMG sleep 3600 >/dev/null
	$D mesh-$n sh -c 'mkdir -p /var/run /tmp; apk update >/dev/null 2>&1; apk add ip-full >/dev/null 2>&1; cp -r /src/alphawrt-mesh/root/* /src/alphawrt-antitether/root/* /; touch /etc/config/alphawrt /etc/config/wireless /etc/config/network /etc/config/dhcp; ubusd >/dev/null 2>&1 &'
done
MAIN=$($D mesh-main sh -c "ip -4 -o addr show eth0 | awk '{print \$4}' | cut -d/ -f1")

# main: router mode, Wi-Fi to hand out, hotspot block on, uhttpd with the CGI
$D mesh-main sh -c '
	apk add uhttpd >/dev/null 2>&1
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
	/usr/libexec/alphawrt/mesh-ap
	uhttpd -p 0.0.0.0:80 -h /www -x /cgi-bin -t 20'
[ "$($D mesh-main uci -q get wireless.default_radio1.multi_ap)$($D mesh-main uci -q get wireless.default_radio1.wps_pushbutton)" = 21 ] \
	&& [ -n "$($D mesh-main uci -q get wireless.default_radio1.multi_ap_backhaul_key)" ] && ok "main: 5 GHz Wi-Fi hands out the backhaul by WPS" || bad "main WPS settings"
[ "$($D mesh-main uci -q get wireless.alphawrt_bh.multi_ap)$($D mesh-main uci -q get wireless.alphawrt_bh.hidden)$($D mesh-main uci -q get wireless.alphawrt_bh.device)" = 11radio1 ] \
	&& ok "main: hidden 5 GHz backhaul" || bad "main backhaul: $($D mesh-main uci show wireless.alphawrt_bh)"
[ "$($D mesh-main uci -q get wireless.default_radio0.ieee80211k)$($D mesh-main uci -q get wireless.default_radio0.bss_transition)" = 11 ] \
	&& [ -z "$($D mesh-main uci -q get wireless.default_radio0.ieee80211r)" ] && ok "802.11k/v on, 802.11r not" || bad "11k/v"
[ "$($D mesh-main uci -q get wireless.default_radio0.multi_ap)" = "" ] && ok "2.4 GHz Wi-Fi not in WPS pairing" || bad "2.4 multi_ap" 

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
RPC='let m = loadfile("/usr/share/rpcd/ucode/alphawrt.mesh")()["alphawrt.mesh"];'
pend=$($D mesh-main ucode -e "$RPC print(m.status.call({}).pending);")
echo "$pend" | grep -q "$($D mesh-ap cat /sys/class/net/br-lan/address)" && ok "main lists it as waiting" || bad "pending list: $pend"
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
st=$(run_ap); echo "$st" | grep -q '"state": "ok"' && ok "cabled AP approved by itself" || bad "auto-approve: $st"
TOK2=$($D mesh-ap uci get alphawrt.meshap.token)
r=$($D mesh-ap sh -c "echo '{\"id\":\"$ID\",\"token\":\"$TOK2\",\"link\":\"cable\",\"nopass\":true}' > /tmp/np.json; uclient-fetch -q -O - --post-file=/tmp/np.json http://$MAIN/cgi-bin/alphawrt-mesh")
echo "$r" | grep -q '"state": "ok"' && ! echo "$r" | grep -q 'abcdefgh' && ok "a box approved for its cable never gets the root password hash" || bad "root hash leak: $(echo $r | grep -o '"root[^,]*')"
run_ap >/dev/null

# 2c. a wireless AP: pending outside the pairing window, approved inside it
post() { $D mesh-ap sh -c "echo '{\"id\":\"02:00:00:00:00:77\",\"token\":\"77777777777777777777777777777777\",\"link\":\"wireless\",\"pair\":$1}' > /tmp/w.json; uclient-fetch -q -O - --post-file=/tmp/w.json http://$MAIN/cgi-bin/alphawrt-mesh"; }
post true | grep -q pending && ok "wireless AP waits outside the window" || bad "wireless outside window"
r=$($D mesh-main ucode -e "$RPC print(m.pair.call({}));")
sleep 1
[ "$($D mesh-main ucode -e "$RPC print(m.status.call({}).pair);")" -gt 100 ] && ok "Add access point opens a 120 s window" || bad "pair: $r"
post false | grep -q pending && ok "a box not pairing still waits" || bad "pair:false approved"
post true | grep -q '"state": "ok"' && ok "wireless AP approved inside the window" || bad "wireless in window"
killpair mesh-main; $D mesh-main rm -f /tmp/alphawrt-mesh/pair-until
$D mesh-main ucode -e "$RPC m.forget.call({ args: { id: '02:00:00:00:00:77' } });"

# 3. Mesh status on main: the AP with its client and traffic
s=$($D mesh-main ucode -e "$RPC print(m.status.call({}));")
echo "$s" | grep -q '"online": true' && ok "AP online on the Mesh page" || bad "status: $s"
echo "$s" | grep -q 'aa:bb:cc:00:00:01' && ok "AP's Wi-Fi client listed" || bad "client: $s"
echo "$s" | grep -Eq '"rate": \[ [1-9][0-9]+, [1-9][0-9]+ \]' && ok "client traffic rates" || bad "rates: $s"

# 4. backup address: the AP's own side reaches it, the uplink side doesn't
$D mesh-ap ip netns exec cli ping -c 1 -W 2 192.168.254.1 >/dev/null && ok "backup IP from the AP's own port" || bad "backup IP local"
$D mesh-main sh -c 'ip addr add 192.168.254.30/24 dev eth0'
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

# 6. daisy chain: B and C both report; A sees B and C on wired ports, B sees C
$D mesh-main sh -c 'T=$(date +%s)
	for x in a b c; do uci set alphawrt.ap_0000000000$x$x=meshpeer; uci set alphawrt.ap_0000000000$x$x.id=00:00:00:00:00:$x$x; uci set alphawrt.ap_0000000000$x$x.token=x; done; uci commit alphawrt
	echo "{\"id\":\"00:00:00:00:00:aa\",\"seen\":$T,\"down\":[\"00:00:00:00:00:bb\",\"00:00:00:00:00:cc\"]}" > /tmp/alphawrt-mesh/0000000000aa.json
	echo "{\"id\":\"00:00:00:00:00:bb\",\"seen\":$T,\"down\":[\"00:00:00:00:00:cc\"]}" > /tmp/alphawrt-mesh/0000000000bb.json
	echo "{\"id\":\"00:00:00:00:00:cc\",\"seen\":$T,\"down\":[]}" > /tmp/alphawrt-mesh/0000000000cc.json'
p=$($D mesh-main ucode -e "$RPC for (let a in m.status.call({}).aps) print(a.id, ' > ', a.parent ?? 'main', '\n');")
echo "$p" | grep -q "aa > main" && echo "$p" | grep -q "bb > 00:00:00:00:00:aa" && echo "$p" | grep -q "cc > 00:00:00:00:00:bb" \
	&& ok "daisy chain: main > A > B > C" || bad "chain parents: $p"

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

# 9. leaving AP mode: STP off again, wireless link removed
$D mesh-ap sh -c 'uci set alphawrt.setup.mode=router; uci commit alphawrt; /usr/libexec/alphawrt/mesh-ap'
[ "$($D mesh-ap cat /sys/class/net/br-lan/bridge/stp_state)" = 0 ] && [ -z "$($D mesh-ap uci -q get network.brlan.stp)" ] \
	&& [ -z "$($D mesh-ap uci -q get wireless.alphawrt_bhsta)" ] && ok "leaving AP mode: STP off, wireless link gone" || bad "leave AP"

[ $fail = 0 ] && echo "ALL PASS" || echo "SOME FAILED"
exit $fail
