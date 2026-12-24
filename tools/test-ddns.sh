#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
# The dynamic DNS backend (rpcd alphawrt ddns_set and ddns_status): what it
# refuses, what it writes for ddns-scripts, and how it reads that one's log.
# Needs OpenWrt's uci and jshn, and replaces /etc/config/ddns, so only in a
# container:
#
#   docker run --rm -v "$PWD:/w:ro" openwrt/rootfs:x86-64 sh /w/tools/test-ddns.sh
[ -f /.dockerenv ] || { echo "this replaces /etc/config/ddns: run it in a container"; exit 1; }
W=$(cd "$(dirname "$0")/.." && pwd)
R=$W/package/luci-app-alphawrt/root/usr/libexec/rpcd/alphawrt
fail=0 n=0
is() { n=$((n + 1)); [ "$2" = "$3" ] || { fail=$((fail + 1)); echo "FAIL $1: \"$2\" instead of \"$3\""; }; }
u() { uci -q get "ddns.$1"; }
set_() { echo "$1" | sh $R call ddns_set; }
st() { sh $R call ddns_status | jsonfilter -e "@.$1"; }
no() { is "refused: $1" "$(set_ "$2" | jsonfilter -e @.ok)" false; is "nothing written: $1" "$(md5sum < /etc/config/ddns)" "$was"; }
yes() { is "saved: $1" "$(set_ "$2" | jsonfilter -e @.ok)" true; }

mkdir -p /var/lock /var/run/ddns /var/log/ddns /usr/lib/ddns /usr/share/ddns/default /tmp/.uci
is "not in this build" "$(st installed)" false
# stand-ins for ddns-scripts; the service notes what it's asked
printf '#!/bin/sh\n' > /usr/lib/ddns/dynamic_dns_updater.sh
printf '#!/bin/sh\necho "$*" >> /tmp/calls\n' > /etc/init.d/ddns
chmod +x /usr/lib/ddns/dynamic_dns_updater.sh /etc/init.d/ddns
touch /usr/share/ddns/default/duckdns.org.json /usr/share/ddns/default/dynu.com.json /usr/share/ddns/default/cloudflare.com-v4.json
# one made in Advanced settings
printf "config service 'mine'\n\toption enabled '1'\n\toption service_name 'duckdns.org'\n\toption password 'other'\n" > /etc/config/ddns

was=$(md5sum < /etc/config/ddns)
no "no JSON" 'x'
no "empty" '{}'
no "provider" '{"enabled":true,"provider":"x","name":"a.example.com","secret":"k"}'
no "no secret" '{"enabled":true,"provider":"duckdns","name":"a.duckdns.org"}'
for bad in 'a' '-a.duckdns.org' 'a..duckdns.org' 'a.b.duckdns.org' 'duckdns.org' 'a.example.com' 'A.duckdns.org' 'a;id.duckdns.org' '$(id).duckdns.org' 'a.duckdns.org\nx' 'a b.duckdns.org' \
	aaaaaaaaaabbbbbbbbbbccccccccccddddddddddeeeeeeeeeeffffffffffgggg.duckdns.org; do
	no "name $bad" "{\"enabled\":true,\"provider\":\"duckdns\",\"name\":\"$bad\",\"secret\":\"k\"}"
done
for bad in "k'x" 'k x' 'k\nx' 'k$x' 'k\\x' 'k&x'; do
	no "token $bad" "{\"enabled\":true,\"provider\":\"cloudflare\",\"name\":\"a.example.com\",\"zone\":\"example.com\",\"secret\":\"$bad\"}"
done
for bad in "k'x" 'k x' 'k\nx' 'k\\x' 'k`x' 'k\"x' 'ké' 'k$x' 'k&x' 'k%x'; do
	no "password $bad" "{\"enabled\":true,\"provider\":\"dynu\",\"name\":\"a.dynu.net\",\"username\":\"me\",\"secret\":\"$bad\"}"
done
no "username" '{"enabled":true,"provider":"dynu","name":"a.dynu.net","username":"me;id","secret":"k"}'
no "other domain" '{"enabled":true,"provider":"cloudflare","name":"a.badexample.com","zone":"example.com","secret":"k"}'
is "service not touched" "$(cat /tmp/calls 2>/dev/null)" ""

yes duckdns '{"enabled":true,"provider":"duckdns","name":"home.duckdns.org","secret":"tok-1"}'
is "duckdns" "$(u alphawrt) $(u alphawrt.service_name) $(u alphawrt.domain) $(u alphawrt.lookup_host) $(u alphawrt.password)" "service duckdns.org home home.duckdns.org tok-1"
is "https and wan" "$(u alphawrt.use_https) $(u alphawrt.cacert) $(u alphawrt.ip_source) $(u alphawrt.ip_network) $(u alphawrt.enabled)" "1 /etc/ssl/certs/ca-certificates.crt network wan 1"
is "service restarted, ours only" "$(tr '\n' , < /tmp/calls)" "enabled,stop alphawrt,start alphawrt,"
is "status" "$(st provider) $(st name) $(st secret) $(st enabled) $(st error)" "duckdns home.duckdns.org true true "
is "secret stays in the box" "$(sh $R call ddns_status | grep -c tok-1)" 0
yes "without the secret" '{"enabled":true,"provider":"duckdns","name":"two.duckdns.org","secret":""}'
is "secret kept" "$(u alphawrt.domain) $(u alphawrt.password)" "two tok-1"
was=$(md5sum < /etc/config/ddns)
no "a saved secret for another provider" '{"enabled":true,"provider":"dynu","name":"a.dynu.net","username":"me","secret":""}'
yes cloudflare '{"enabled":true,"provider":"cloudflare","name":"vpn.home.example.com","zone":"example.com","secret":"cf_T-2"}'
is "cloudflare" "$(u alphawrt.domain) $(u alphawrt.username) $(u alphawrt.use_api_check) $(st zone) [$(st username)]" "vpn.home@example.com Bearer 1 example.com []"
yes "the domain itself" '{"enabled":true,"provider":"cloudflare","name":"example.com","zone":"example.com","secret":""}'
is "the domain itself" "$(u alphawrt.domain) $(st zone)" "example.com example.com"
yes dynu '{"enabled":true,"provider":"dynu","name":"me.dynu.net","username":"me@x.org","secret":"p.w~_-1"}'
is "dynu" "$(u alphawrt.password) $(u alphawrt.use_api_check) $(st username)" 'p.w~_-1 0 me@x.org'

# the log, in ddns-scripts 2.8.7's words
L=/var/log/ddns/alphawrt.log
log() { printf ' 101010  note : PID 1 started at 2026-12-25\n' > $L; printf '%s\n' "$@" >> $L; }
says() { is "log: $1" "$(st error)" "$2"; }
echo 1 > /var/run/ddns/alphawrt.update; echo 203.0.113.9 > /var/run/ddns/alphawrt.ip
log '       : DDNS Provider answered:good 203.0.113.9' "  info : Update successful - IP '203.0.113.9' send"; says good ""
is "address and time" "$(st address) $([ "$(st last)" -ge 0 ] && echo ok)" "203.0.113.9 ok"
log '       : DDNS Provider answered:badauth' "  info : Update successful - IP '203.0.113.9' send"; says badauth auth
is "a refused update isn't one" "$(st last)" ""
log '       : DDNS Provider answered:nohost' "  info : Forced update successful - IP: '203.0.113.9' send"; says nohost name
log '       : DDNS Provider answered:KO' ' ERROR : IP update not accepted by DDNS Provider'; says KO auth
log '       : DDNS Provider answered:' 'OK'; says "answer on its own line" ""
log " ERROR : cURL Error: '6'"; says "no connection" net
log " ERROR : cURL Error: '6'" '       : DDNS Provider answered:OK' "  info : Update successful - IP '203.0.113.9' send"; says "over it" ""
log '  WARN : CloudFlare reported an error:'; says cloudflare auth
log "  WARN : Could not detect 'zone id' for domain.tld: 'example.com'"; says zone zone
log "  WARN : Could not detect 'record id' for host.domain.tld: 'a.example.com'"; says record record
log "  WARN : Could not detect 'record id' for host.domain.tld: 'a.example.com'" "  WARN : Get registered/public IP for 'a.example.com' failed - retry 1/0 in 60 seconds"; says "no record, so no such name" record
log " ERROR : BusyBox nslookup error: '1'" "  WARN : Get registered/public IP for 'home.duckdns.org' failed - retry 1/0 in 60 seconds"; says "no such name, and no address on the WAN here" noaddr
log "  WARN : Get registered/public IP for 'home.duckdns.org' failed - retry 1/0 in 60 seconds" "       : Registered IP '203.0.113.9' detected"; says "found it" ""
log " ERROR : No or private or invalid IP '100.64.1.2' given! Please check your configuration"; says CGNAT private

: > /tmp/calls
yes off '{"enabled":false}'
is "off" "$(u alphawrt.enabled) $(u alphawrt.password | wc -c) $(st enabled) $(cat /tmp/calls)" "0 8 false stop alphawrt"
is "the other section" "$(u mine.enabled) $(u mine.password)" "1 other"
echo "$((n - fail))/$n checks OK"
[ $fail = 0 ]
