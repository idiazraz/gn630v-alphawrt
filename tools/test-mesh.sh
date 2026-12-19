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
#
#   tools/test-mesh.sh        (needs docker; pulls openwrt/rootfs:x86-64)
set -u
HERE=$(cd "$(dirname "$0")/.." && pwd)
IMG=openwrt/rootfs:x86-64
NET=alphawrt-mesh-test
D="docker exec"
fail=0
ok() { echo "PASS $1"; }
bad() { echo "FAIL $1"; fail=1; }

cleanup() { docker rm -f mesh-main mesh-ap >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1; }
[ -n "${KEEP:-}" ] || trap cleanup EXIT
cleanup
docker network create $NET >/dev/null
for n in main ap; do
	docker run -d --name mesh-$n --hostname mesh-$n --privileged --platform linux/amd64 --network $NET \
		-v "$HERE/package:/src:ro" $IMG sleep 3600 >/dev/null
	$D mesh-$n sh -c 'mkdir -p /var/run /tmp; apk update >/dev/null 2>&1; apk add ip-full >/dev/null 2>&1; cp -r /src/alphawrt-mesh/root/* /src/alphawrt-antitether/root/* /; touch /etc/config/alphawrt /etc/config/wireless; ubusd >/dev/null 2>&1 &'
done
MAIN=$($D mesh-main sh -c "ip -4 -o addr show eth0 | awk '{print \$4}' | cut -d/ -f1")

# main: router mode, Wi-Fi to hand out, hotspot block on, uhttpd with the CGI
$D mesh-main sh -c '
	apk add uhttpd >/dev/null 2>&1
	uci set alphawrt.setup=setup; uci set alphawrt.setup.mode=combo
	uci set alphawrt.mesh=mesh; uci set alphawrt.mesh.enabled=1
	uci set alphawrt.antitether=antitether; uci set alphawrt.antitether.enabled=1; uci commit alphawrt
	uci set wireless.radio0=wifi-device; uci set wireless.radio0.band=2g
	uci set wireless.radio1=wifi-device; uci set wireless.radio1.band=5g
	uci set wireless.default_radio0=wifi-iface; uci set wireless.default_radio0.device=radio0; uci set wireless.default_radio0.mode=ap
	uci set wireless.default_radio0.network=lan; uci set wireless.default_radio0.ssid="Rumah Sewa"; uci set wireless.default_radio0.key=sewa12345; uci set wireless.default_radio0.encryption=sae-mixed
	uci set wireless.default_radio1=wifi-iface; uci set wireless.default_radio1.device=radio1; uci set wireless.default_radio1.mode=ap
	uci set wireless.default_radio1.network=lan; uci set wireless.default_radio1.ssid="Rumah Sewa 5G"; uci set wireless.default_radio1.key=sewa12345; uci set wireless.default_radio1.encryption=sae-mixed
	uci commit wireless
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
uloop.init();
let u = connect(), n = 0;
u.publish('network.interface.lan', { status: { call: () => ({ up: true,
	route: [ { target: '0.0.0.0', mask: 0, nexthop: '$MAIN' } ], 'ipv4-address': [ { address: 'ap' } ] }) } });
u.publish('hostapd.phy0-ap0', {
	get_status: { call: () => ({ freq: 2437 }) },
	get_clients: { call: () => { n++; return { clients: { 'aa:bb:cc:00:00:01': { signal: -51, bytes: { rx: n * 125000, tx: n * 1250000 } } } }; } } });
uloop.run();
EOF
ucode /tmp/fake.uc >/dev/null 2>&1 &
sleep 1"

run_ap() { $D mesh-ap /usr/libexec/alphawrt/mesh-ap; $D mesh-ap cat /tmp/alphawrt-mesh-ap.json; }

# 1. unknown AP: pending on both sides; uplink found as eth0
st=$(run_ap)
echo "$st" | grep -q '"state": "pending"' && ok "AP waits for approval" || bad "AP pending: $st"
echo "$st" | grep -q '"port": "eth0"' && ok "uplink port found (eth0)" || bad "uplink: $st"
RPC='let m = loadfile("/usr/share/rpcd/ucode/alphawrt.mesh")()["alphawrt.mesh"];'
pend=$($D mesh-main ucode -e "$RPC print(m.status.call({}).pending);")
echo "$pend" | grep -q "$($D mesh-ap cat /sys/class/net/br-lan/address)" && ok "main lists it as waiting" || bad "pending list: $pend"
ID=$($D mesh-ap cat /sys/class/net/br-lan/address)

# 2. a wrong token is refused once approved; approve, then AP syncs
$D mesh-main ucode -e "$RPC print(m.approve.call({ args: { id: '$ID' } }));" | grep -q true && ok "approve" || bad "approve"
run_ap >/dev/null; sleep 2; st=$(run_ap)
echo "$st" | grep -q '"state": "ok"' && ok "AP joined" || bad "AP state: $st"
[ "$($D mesh-ap uci get wireless.default_radio0.ssid)" = "Rumah Sewa" ] && [ "$($D mesh-ap uci get wireless.default_radio1.ssid)" = "Rumah Sewa 5G" ] \
	&& [ "$($D mesh-ap uci get wireless.default_radio0.key)" = sewa12345 ] && ok "AP took main's Wi-Fi by band" || bad "Wi-Fi sync"
[ "$($D mesh-ap uci get alphawrt.antitether.enabled)" = 1 ] && ok "AP took the hotspot block setting" || bad "antitether sync"
$D mesh-ap sh -c 'uci set alphawrt.meshap.token=00000000000000000000000000000000; uci commit alphawrt'
st=$(run_ap); echo "$st" | grep -q '"state": "denied"' && ok "wrong token refused" || bad "token: $st"
$D mesh-ap sh -c 'uci delete alphawrt.meshap.token; uci commit alphawrt'
$D mesh-main ucode -e "$RPC m.forget.call({ args: { id: '$ID' } });"
run_ap >/dev/null
$D mesh-main ucode -e "$RPC m.approve.call({ args: { id: '$ID' } });" >/dev/null
run_ap >/dev/null; sleep 2; run_ap >/dev/null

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

[ $fail = 0 ] && echo "ALL PASS" || echo "SOME FAILED"
exit $fail
