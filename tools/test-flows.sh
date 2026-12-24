#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
# alphawrt.traffic's list of devices with a connection in the flowtable, from a
# made-up neighbour table and connection list. In an OpenWrt container:
#
#   docker run --rm -v "$PWD:/w:ro" openwrt/rootfs:x86-64 sh /w/tools/test-flows.sh
[ -f /.dockerenv ] || { echo "run it in a container"; exit 1; }
W=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p /tmp/bin
cat > /tmp/bin/ip <<'E'
#!/bin/sh
cat <<N
192.168.1.50 lladdr aa:00:00:00:00:01 STALE
192.168.1.51 lladdr aa:00:00:00:00:02 REACHABLE
192.168.1.52 FAILED
2001:db8:0:1::5 lladdr aa:00:00:00:00:03 STALE
fe80::1 lladdr aa:00:00:00:00:04 router STALE
2001:db8:1:2:3:4:5:6 lladdr aa:00:00:00:00:05 STALE
192.168.1.55 lladdr aa:00:00:00:00:06 STALE
N
E
chmod +x /tmp/bin/ip
cat > /tmp/conntrack <<'E'
ipv4     2 tcp      6 src=192.168.1.50 dst=203.0.113.5 sport=5000 dport=443 packets=9 bytes=9 src=203.0.113.5 dst=100.64.0.2 sport=443 dport=5000 packets=9 bytes=9 [HW_OFFLOAD] mark=0 zone=0 use=3
ipv4     2 tcp      6 7440 ESTABLISHED src=192.168.1.51 dst=203.0.113.5 sport=5001 dport=443 src=203.0.113.5 dst=100.64.0.2 sport=443 dport=5001 [ASSURED] mark=0 zone=0 use=2
ipv6     10 udp      17 src=2001:0db8:0000:0001:0000:0000:0000:0005 dst=2001:0db8:0009:0000:0000:0000:0000:0001 sport=1 dport=443 src=2001:0db8:0009:0000:0000:0000:0000:0001 dst=2001:0db8:0000:0001:0000:0000:0000:0005 sport=443 dport=1 [OFFLOAD] mark=0 zone=0 use=3
ipv6     10 udp      17 src=2001:0db8:0001:0002:0003:0004:0005:0006 dst=2001:0db8:0009:0000:0000:0000:0000:0001 sport=1 dport=443 src=2001:0db8:0009:0000:0000:0000:0000:0001 dst=2001:0db8:0001:0002:0003:0004:0005:0006 sport=443 dport=1 [OFFLOAD] mark=0 zone=0 use=3
ipv4     2 tcp      6 src=203.0.113.9 dst=100.64.0.2 sport=7 dport=80 src=192.168.1.55 dst=203.0.113.9 sport=80 dport=7 [OFFLOAD] mark=0 zone=0 use=3
E
{
	sed -e '/^return {/,$d' -e 's|/proc/net/nf_conntrack|/tmp/conntrack|' "$W/package/alphawrt-ui/root/usr/share/rpcd/ucode/alphawrt.traffic"
	echo "print(join(' ', sort(flows())), '\\n');"
} > /tmp/flows.uc
got=$(PATH=/tmp/bin:$PATH ucode /tmp/flows.uc)
want="aa:00:00:00:00:01 aa:00:00:00:00:03 aa:00:00:00:00:05 aa:00:00:00:00:06"
[ "$got" = "$want" ] && echo "flows: ok" || { echo "FAIL flows: \"$got\" instead of \"$want\""; exit 1; }
