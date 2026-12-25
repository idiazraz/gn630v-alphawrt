#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Ken Marfilla
# Copyright (C) 2026 Razman Zaidi
# Host test for alphawrt-cwmp: config sources, then a full session against
# mock_acs.py (every RPC type; the refused ones must fault). Needs host ucode
# with fs/math/socket (OpenWrt staging_dir/hostpkg), python3 and curl.
#   UCODE_LIB=.../staging_dir/hostpkg/lib/ucode sh test/run.sh
set -e
T=$(cd "$(dirname "$0")" && pwd); R="$T/../root"
UC="${UCODE:-$(dirname "$UCODE_LIB")/../bin/ucode}"
L="-L $T/stubs -L $R/usr/share/ucode -L $UCODE_LIB"
export CWMP_FIXTURE=$(mktemp)
export CWMP_ISP_JSON=$(mktemp)
export CWMP_ONT_JSON=$(mktemp)

echo "== config sources"
"$UC" $L "$T/config_test.uc"

echo "== session against mock ACS"
OWNED=/tmp/cwmp/owned-$$   # what a line break in the login would make curl write
cat > "$CWMP_FIXTURE" <<J
{"uci":{"cwmp":{"main":{".type":"cwmp","enabled":"1","vlan":"209","username":"a\\"b","password":"p\nurl = http://127.0.0.1:18089/x\noutput = $OWNED\n#"}}},
 "ubus":{"network.interface.tr069 status":{"up":true,"ipv4-address":[{"address":"127.0.0.1"}]}},
 "xpon":{"ploam":{"state":5},"telemetry":{"rx_power_nw":20000,"tx_power_nw":2000000,"temp_mc":45000,"voltage_uv":3300000,"bias_ua":12000}}}
J
rm -f /tmp/cwmp/refused.json
python3 -u "$T/mock_acs.py" 18089 > /tmp/cwmp-mock.out 2>&1 & M=$!
sleep 1
CWMP_URL=http://127.0.0.1:18089/acs "$UC" $L "$R/usr/sbin/cwmpd" --once 2>/dev/null || true
sleep 1; kill $M
out=/tmp/cwmp-mock.out; bad=0
want() { grep -q -- "$2" "$out" && echo "ok   $1" || { echo "FAIL $1"; bad=1; }; }
want 'session ran to the end'      '=== session end (204)'
! [ -e "$OWNED" ] && echo "ok   a line break in the login adds no curl option" || { echo "FAIL curl option injected"; bad=1; }
want 'optics in GPV'               'RXPower</Name><Value xsi:type="xsd:int">-17.0'
want 'SPV refused (9003/9008)'     '<FaultCode>9008</FaultCode>'
for r in GPV GPA SPV; do want "flood of names refused: $r" "reply to \[$r flood (refused)\] -> Fault"; done
want 'flood of names refused (9004)' '<FaultCode>9004</FaultCode>'
want 'Download refused (9001)'     'reply to \[Download (refused)\] -> Fault'
want 'Reboot refused'              'reply to \[Reboot (refused)\] -> Fault'
want 'FactoryReset refused'        'reply to \[FactoryReset (refused)\] -> Fault'
want 'AddObject refused'           'reply to \[AddObject (refused)\] -> Fault'
want 'no XML parse errors' '=== reply' ; ! grep -q 'XML PARSE ERROR' "$out" || { echo "FAIL xml"; bad=1; }
out=/tmp/cwmp/refused.json
want 'refusals logged: SPV names'  'PeriodicInformInterval'
want 'refusals logged: Reboot'     '"method": "Reboot"'
! grep -q hunter2 "$out" && echo "ok   refusal log has no values" || { echo "FAIL refusal log has values"; bad=1; }
out=/tmp/cwmp/rpc.log
want 'exchange log: has the requests' '@example.invalid/fw.bin</URL>'
! grep -q 'hunter2\|setssid\|fileuser\|filepass\|urluser\|urlpass' "$out" && echo "ok   exchange log: no set values, no file server login" || { echo "FAIL secrets in the exchange log"; bad=1; }

echo "== a reply that breaks off"
python3 -u "$T/mock_acs.py" 18089 cut > /tmp/cwmp-mock.out 2>&1 & M=$!
sleep 1
if CWMP_URL=http://127.0.0.1:18089/acs "$UC" $L "$R/usr/sbin/cwmpd" --once 2>/dev/null
then echo "FAIL counts as a good session"; bad=1; else echo "ok   the session failed"; fi
sleep 1; kill $M
out=/tmp/cwmp-mock.out
want 'and got no answer'           'reply to \[Inform\]'
! grep -q 'reply to \[GetRPC\|reply to \[GPN' "$out" || { echo "FAIL answered half a request"; bad=1; }
rm -f "$CWMP_FIXTURE" "$CWMP_ISP_JSON" "$CWMP_ONT_JSON"
exit $bad
