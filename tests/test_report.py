# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
"""The downloadable report must not hold a secret or an identifier.

Runs alphawrt-report on a made-up box full of made-up secrets, in its settings
and in its logs, and fails if one of them is in the report. Then again on a box
without most commands, and on one whose settings can't be read.

Run: python3 tests/test_report.py   (no dependencies; uses busybox's awk and grep, as the boxes do, if it's there)
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "package/luci-app-alphawrt/root/usr/libexec/alphawrt-report"
BUSYBOX = shutil.which("busybox")

# none of these may be in the report, in any case
SECRETS = """
Kampung Rahsia 5G|KampungTamu|wifi-Pass word!9|it's"a\\key|guestpass77|8charkey
tmuser77@unifi|tmuser77|pppPassw0rd|rosli@time|0123456789@unifibiz
CWTC1A2B3C4D|1a2b3c4d|435754431a2b3c4d|43 57 54 43 1a 2b 3c 4d|43:57:54:43:1a:2b:3c:4d|ZTEGC0FFEE12|5a544547c0ffee12
PLOAM12345|504c4f414d3132333435|LOIDabc999|4c4f4944616263393939|REGID55501
+60312345678|60312345678|sipSecret1|sip-login-9|Puan Aminah|acsuser1|acsPass22|crUser33|crPass44
wIsPrIvAtEkEyAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1=|pReShArEdKeYbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2=|PeErPuBlIcKeYcccccccccccccccccccccccccc3=
Aminah Phone|rumahku.duckdns.org|rumahku|ddnsToken-55aa|ddnsuser|tskey-auth-kZ9xQ2CNTRL-abcdef|eyJhbGciOiJIUzI1NiJ9.eyJhIjoiMSJ9
f00dfacef00dfacef00dfacef00dface|deadbeefdeadbeefdeadbeefdeadbeef|cafebabecafebabecafebabecafebabe|AlphaWRT-mesh-9f3e
aa:bb:cc:11:22:33|aabbcc112233|aa-bb-cc-11-22-33|aabb.cc11.2233|a8:bb:cc:ff:fe:11:22:33|a8bb:ccff:fe11:2233|bb:cc:ff:fe
de:ad:be:00:00:01|dead:be00|02:11:22:33:44:55|021122334455|66:77:88:99:aa:bb
203.0.113.77|198.51.100.9|60.48.1.2|203-0-113-77|2001:db8:1234|2001:d08|fd12:3456
Aminah-iPhone|LG-TV-Bilik|Rosli-Laptop|Kedai-Main|Dapur-AP|Bilik-AP|old-tablet|NAS-Rosli|lama-printer
secret-video-site.com|my-shop.com.my|SER1ALUSB99|oneTimePw|unknown-user-x|eapuser@corp|Jiran Punya|rootpwhash
11112222333344445555666677778888|SHA256:q1W2e3R4t5Y6u7I8o9P0aSdFgHjKlZxCvBnM1234567|privatepath|crontoken1|0198765432|VPNNODE1|rosli_vpn
secret-shop.tv|clinic-kl.gov.uk|corp-rosli.de|other-corp.jp|Tetamu-iPhone|Tetamu-iPad|ROSLI-DISK|Aminah's iPhone|Encik Rosli
""".strip().replace("\n", "|").split("|")

UCI = r"""
alphawrt.setup=setup
alphawrt.setup.mode='combo'
alphawrt.setup.isp='unifi'
alphawrt.mesh=mesh
alphawrt.mesh.enabled='1'
alphawrt.mesh.bh_ssid='AlphaWRT-mesh-9f3e'
alphawrt.mesh.bh_key='f00dfacef00dfacef00dfacef00dface'
alphawrt.ap_021122334455=meshpeer
alphawrt.ap_021122334455.id='02:11:22:33:44:55'
alphawrt.ap_021122334455.token='deadbeefdeadbeefdeadbeefdeadbeef'
alphawrt.ap_021122334455.fwkey='cafebabecafebabecafebabecafebabe'
alphawrt.ap_021122334455.name='Dapur-AP'
network.lan=interface
network.lan.device='br-lan'
network.lan.proto='static'
network.lan.ipaddr='192.168.1.1/24'
network.@device[0]=device
network.@device[0].name='br-lan'
network.@device[0].type='bridge'
network.@device[0].ports='lan1' 'lan2'
network.@device[0].macaddr='de:ad:be:00:00:01'
network.wan=interface
network.wan.proto='pppoe'
network.wan.device='pon0.500'
network.wan.username='tmuser77@unifi'
network.wan.password='pppPassw0rd'
network.rosli_vpn=interface
network.rosli_vpn.proto='none'
network.wg0=interface
network.wg0.proto='wireguard'
network.wg0.private_key='wIsPrIvAtEkEyAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1='
network.@wireguard_wg0[0]=wireguard_wg0
network.@wireguard_wg0[0].description='Aminah Phone'
network.@wireguard_wg0[0].public_key='PeErPuBlIcKeYcccccccccccccccccccccccccc3='
network.@wireguard_wg0[0].preshared_key='pReShArEdKeYbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2='
network.@wireguard_wg0[0].endpoint_host='rumahku.duckdns.org'
wireless.radio1=wifi-device
wireless.radio1.band='5g'
wireless.radio1.channel='36'
wireless.radio1.macaddr='de:ad:be:00:00:01'
wireless.default_radio1=wifi-iface
wireless.default_radio1.ssid='Kampung Rahsia 5G'
wireless.default_radio1.key='wifi-Pass word!9'
wireless.default_radio1.encryption='sae-mixed'
wireless.guest_5g=wifi-iface
wireless.guest_5g.ssid='KampungTamu'
wireless.guest_5g.key='it'\''s"a\key'
wireless.guest_2g=wifi-iface
wireless.guest_2g.key='guestpass77'
wireless.extra1_2g=wifi-iface
wireless.extra1_2g.sae_password='8charkey'
omci.main=omci
omci.main.enabled='1'
omci.main.serial='CWTC1A2B3C4D'
omci.main.password='PLOAM12345'
omci.main.loid='LOIDabc999'
omci.main.registration_id='REGID55501'
omci.main.olt_profile='auto'
voice.main=voice
voice.main.user='+60312345678'
voice.main.auth_user='sip-login-9'
voice.main.password='sipSecret1'
voice.main.display='Puan Aminah'
cwmp.main=cwmp
cwmp.main.enabled='1'
cwmp.main.username='acsuser1'
cwmp.main.password='acsPass22'
cwmp.main.connreq_username='crUser33'
cwmp.main.connreq_password='crPass44'
ddns.home=service
ddns.home.lookup_host='rumahku.duckdns.org'
ddns.home.domain='rumahku.duckdns.org'
ddns.home.username='ddnsuser'
ddns.home.password='ddnsToken-55aa'
tailscale.settings=settings
tailscale.settings.auth_key='tskey-auth-kZ9xQ2CNTRL-abcdef'
cloudflared.config=cloudflared
cloudflared.config.token='eyJhbGciOiJIUzI1NiJ9.eyJhIjoiMSJ9'
dhcp.@host[0]=host
dhcp.@host[0].name='NAS-Rosli'
dhcp.@host[0].mac='aa:bb:cc:11:22:33'
dhcp.lan=dhcp
dhcp.lan.start='100'
dhcp.lan.leasetime='12h'
firewall.@defaults[0]=defaults
firewall.@defaults[0].flow_offloading_hw='1'
firewall.@zone[0]=zone
firewall.@zone[0].name='lan'
firewall.@redirect[0]=redirect
firewall.@redirect[0].name='Rosli-Laptop'
system.@system[0]=system
system.@system[0].hostname='Kedai-Main'
system.led_lan1=led
system.led_lan1.name='lan1'
system.led_power=led
system.led_power.name='power'
system.led_lan1.sysfs='green:lan1'
dhcp.@dnsmasq[0]=dnsmasq
dhcp.@dnsmasq[0].logqueries='1'
dhcp.@dnsmasq[0].server='/corp-rosli.de/10.1.1.1'
""".lstrip()

LOG = [
    "daemon.info pppd[812]: Plugin pppoe.so loaded.",
    "daemon.notice pppd[812]: PAP authentication succeeded for tmuser77@unifi",
    'daemon.debug pppd[812]: sent [PAP AuthReq id=0x1 user="tmuser77" password="pppPassw0rd"]',
    'daemon.debug pppd[812]: rcvd [CHAP Challenge id=0x1 <11112222333344445555666677778888>, name = "rosli@time"]',
    "daemon.warn pppd[812]: Timeout waiting for PADO packets",
    "daemon.notice pppd[812]: Remote message: Welcome 0123456789@unifibiz",
    "daemon.notice pppd[812]: local  IP address 203.0.113.77",
    "daemon.notice pppd[812]: Connect: pppoe-wan <--> pon0.500 peer AA:BB:CC:11:22:33",
    "daemon.notice pppd[812]: local  LL address fe80::a8bb:ccff:fe11:2233",
    "daemon.notice netifd: wan6 (99): got prefix 2001:db8:1234:5600::/56 via fe80::a8bb:ccff:fe11:2233, dns ::ffff:198.51.100.9",
    "daemon.notice netifd: ula fd12:3456:789a::1 gw 192.168.1.1",
    "daemon.info dnsmasq-dhcp[1]: DHCPDISCOVER(br-lan) aa:bb:cc:11:22:33 no address available",
    "daemon.info dnsmasq-dhcp[1]: DHCPACK(br-lan) 192.168.1.50 aa:bb:cc:11:22:33 Aminah-iPhone",
    "daemon.info dnsmasq-dhcp[1]: DHCPACK(br-lan) 192.168.1.51 66:77:88:99:aa:bb old-tablet",
    "daemon.info dnsmasq-dhcp[1]: DHCPREPLY(br-lan) 2001:db8:1234:5600::5 00:01:00:01:2a:bb:cc:dd:aa:bb:cc:11:22:33 lama-printer",
    "daemon.warn dnsmasq-dhcp[1]: not giving name LG-TV-Bilik to the DHCP lease of 192.168.1.52 because the name exists in /etc/hosts",
    "daemon.info dnsmasq[1]: query[A] secret-video-site.com from 192.168.1.50",
    "daemon.warn dnsmasq[1]: possible DNS-rebind attack detected: my-shop.com.my",
    "daemon.info dnsmasq[1]: using nameserver 60.48.1.2#53 for domain my-shop.com.my",
    "daemon.info dnsmasq[1]: 41 192.168.1.50/5231 query[A] secret-shop.tv from 192.168.1.50",
    "daemon.info dnsmasq[1]: 41 192.168.1.50/5231 forwarded secret-shop.tv to 60.48.1.2",
    "daemon.info dnsmasq[1]: 41 192.168.1.50/5231 cached clinic-kl.gov.uk is NXDOMAIN",
    "daemon.info dnsmasq[1]: reply clinic-kl.gov.uk is 198.51.100.9",
    "daemon.info dnsmasq[1]: started, version 2.93 cachesize 1000",
    "daemon.info dnsmasq[1]: using nameserver 10.1.1.1#53 for domain corp-rosli.de",
    "daemon.info dnsmasq[1]: using nameserver 10.1.1.2#53 for domain other-corp.jp (no DNSSEC)",
    "daemon.info dnsmasq-dhcp[1]: 123 option: 12 hostname  Tetamu-iPhone",
    "daemon.warn dnsmasq-dhcp[1]: Ignoring domain other-corp.jp for DHCP host name Tetamu-iPad",
    "kern.info kernel: [   43.100000] BTRFS: device label ROSLI-DISK devid 1 transid 9 /dev/sda1",
    "kern.info kernel: [   44.100000] usb 1-1: Product: Aminah's iPhone",
    "kern.info kernel: [   45.100000] br-lan: port 1(lan1) entered blocking state",
    'daemon.debug pppd[812]: rcvd [CHAP Success id=0x1 "Welcome Encik Rosli A/C 8812"]',
    "daemon.notice pppd[812]: CHAP authentication succeeded: Welcome Encik Rosli",
    "daemon.notice hostapd: phy1-ap0: AP-STA-CONNECTED aa:bb:cc:11:22:33 auth_alg=sae",
    "daemon.info hostapd: phy1-ap0: STA aa:bb:cc:11:22:33 WPA: pairwise key handshake completed (RSN)",
    "daemon.info hostapd: phy1-ap0: STA 66:77:88:99:aa:bb IEEE 802.1X: authenticated identity 'eapuser@corp'",
    'daemon.notice wpa_supplicant[5]: bhsta: Trying to associate with 02:11:22:33:44:55 (SSID="Jiran Punya" freq=5180 MHz)',
    "daemon.err hostapd: WPA PSK: wifi-Pass word!9 for Kampung Rahsia 5G",
    "daemon.err hostapd: Line 9: wpa_passphrase=it's\"a\\key",
    "authpriv.notice dropbear[7]: Pubkey auth succeeded for 'root' with ssh-ed25519 key SHA256:q1W2e3R4t5Y6u7I8o9P0aSdFgHjKlZxCvBnM1234567 from 192.168.1.50:5231",
    "authpriv.warn dropbear[7]: Login attempt for nonexistent user 'unknown-user-x' from 198.51.100.9:4411",
    "authpriv.info uhttpd[8]: accepted login password: oneTimePw on /admin for root from 198.51.100.9",
    "daemon.notice xpon-agent: serial 43 57 54 43 1a 2b 3c 4d hex 435754431a2b3c4d sn 1A2B3C4D reg 504c4f414d3132333435 loid 4c4f4944616263393939",
    "daemon.notice omci-agent: other ONU ZTEGC0FFEE12 / 0x5a544547C0FFEE12 seen",
    "user.notice alphawrt-mesh: AP 021122334455 aa-bb-cc-11-22-33 aabb.cc11.2233 at http://admin:rootpwhash@203.0.113.77/privatepath?token=deadbeefdeadbeefdeadbeefdeadbeef",
    "user.notice alphawrt-linemon: caller 0198765432 peer PeErPuBlIcKeYcccccccccccccccccccccccccc3= host ptr-203-0-113-77.example.net",
    "kern.info kernel: [   40.100000] airoha-eth 1fb50000.ethernet: xpon0: GPON O5 operational (ONU-ID=16)",
    "kern.info kernel: [   41.100000] usb 1-1: SerialNumber: SER1ALUSB99",
    "kern.info kernel: [   42.100000] DROP IN=br-lan MAC=de:ad:be:00:00:01:aa:bb:cc:11:22:33:08:00 SRC=192.168.1.50 DST=198.51.100.9 LEN=60",
    "daemon.notice netifd: Interface 'rosli_vpn' is now up",
    "daemon.info hostapd: phy1-ap0: STA aabbcc112233 deauthenticated, sip:aa:bb:cc:11:22:33 66:77:88:99:aa:bb:443",
    "cron.info crond[9]: USER root pid 77 cmd curl http://x/crontoken1",
    "daemon.err tailscaled[10]: magicsock: node VPNNODE1 online",
    "daemon.info baresip[11]: call from 0198765432",
]
KEPT = """
Timeout waiting for PADO packets
GPON O5 operational (ONU-ID=16)
no address available
1fb50000.ethernet
network.wan.proto='pppoe'
firewall.@defaults[0].flow_offloading_hw='1'
network.@device[0].ports='lan1' 'lan2'
"code": "AUTH_FAILED"
"uptime": 4321
internet login failed: AUTH_FAILED
192.168.1.50
0% pppd
MemAvailable:     200000 kB
8 lines from other programs left out
lan1 carrier=1 speed=100 mtu=1500
"bosa_rx_power_nw": 12000
port 1(lan1) entered blocking state
started, version 2.93
using nameserver 10.1.1.1#53 for domain 
""".strip().split("\n")

JSON = {
    "board": '{\n\t"kernel": "6.18.68",\n\t"hostname": "Kedai-Main",\n\t"model": "Skyworth GN630V",\n\t"release": {\n\t\t"version": "0.7.2"\n\t}\n}',
    "dump": '{\n\t"interface": [\n\t\t{\n\t\t\t"interface": "wan",\n\t\t\t"up": false,\n\t\t\t"uptime": 4321,\n\t\t\t"proto": "pppoe",\n\t\t\t"ipv4-address": [\n\t\t\t\t{\n'
            '\t\t\t\t\t"address": "203.0.113.77",\n\t\t\t\t\t"mask": 32\n\t\t\t\t}\n\t\t\t],\n\t\t\t"ipv6-address": [\n\t\t\t\t\t"address": "2001:d08:1:2:a8bb:ccff:fe11:2233"\n\t\t\t],\n'
            '\t\t\t"errors": [\n\t\t\t\t{\n\t\t\t\t\t"subsystem": "pppoe",\n\t\t\t\t\t"code": "AUTH_FAILED"\n\t\t\t\t}\n\t\t\t],\n\t\t\t"data": {\n\t\t\t\t"hostname": "Kedai-Main"\n\t\t\t}\n\t\t}\n\t]\n}',
    "wireless": '{\n\t"radio1": {\n\t\t"up": true,\n\t\t"config": {\n\t\t\t"channel": "36"\n\t\t},\n\t\t"interfaces": [\n\t\t\t{\n\t\t\t\t"ifname": "phy1-ap0",\n\t\t\t\t"config": {\n'
                '\t\t\t\t\t"ssid": "Kampung Rahsia 5G",\n\t\t\t\t\t"encryption": "sae-mixed",\n\t\t\t\t\t"key": "wifi-Pass word!9"\n',
    "mesh": '{\n\t"role": "main",\n\t"name": "Kedai-Main",\n\t"aps": [\n\t\t{\n\t\t\t"id": "02:11:22:33:44:55",\n\t\t\t"name": "Bilik-AP",\n\t\t\t"online": true,\n\t\t\t"clients": [\n\t\t\t\t"mac": "aa:bb:cc:11:22:33"\n',
    "fibre": '{\n\t"status": {\n\t\t"state": 5,\n\t\t"serial": "CWTC1A2B3C4D",\n\t\t"olt_vendor": "ZTEG",\n\t\t"bosa_rx_power_nw": 12000\n\t}\n}',
    "serial": '{\n\t"config": {\n\t\t"value": "CWTC1A2B3C4D",\n\t\t"source": 5\n\t}\n}',
}
SHOW = {
    "ubus": 'case "$*" in *board*) f=board ;; *dump*) f=dump ;; *wireless*) f=wireless ;; *mesh*) f=mesh ;; *fibre*status*) f=fibre ;; *serial*) f=serial ;; *) exit 4 ;; esac\ncat "$T/$f"\n',
    "uci": '[ -n "$2" ] && { grep "^$2[.]" "$T/uci"; exit; }\ncat "$T/uci"\n',
    "logread": 'cat "$T/log"\n',
    "dmesg": 'sed -n "s/.*kernel: //p" "$T/log"\n',
    "top": 'echo "Mem: 1K used"; echo "CPU:   3% usr"; echo "  PID  PPID USER     STAT   VSZ %VSZ %CPU COMMAND"\n'
           'echo "  812     1 root     S <   1234   1%   0% /usr/sbin/pppd user tmuser77@unifi password pppPassw0rd"\n',
    "ip": 'case "$*" in *link*) echo "2: eth0: <UP> mtu 1500"; echo "    link/ether de:ad:be:00:00:01 brd ff:ff:ff:ff:ff:ff";;\n'
          '*-6*) echo "2001:db8:1234:5600::/64 dev br-lan"; echo "default via fe80::a8bb:ccff:fe11:2233 dev pppoe-wan" ;; *) echo "default via 198.51.100.9 dev pppoe-wan src 203.0.113.77" ;; esac\n',
    "iwinfo": 'case "$2" in assoclist) echo "AA:BB:CC:11:22:33  -50 dBm / -90 dBm (SNR 40)  10 ms ago" ;;\n'
              '*) printf \'phy1-ap0  ESSID: "Kampung Rahsia 5G"\\n          Access Point: DE:AD:BE:00:00:01\\n          Mode: Master  Channel: 36 (5.180 GHz)\\n\' ;; esac\n',
}


def report(box, commands):
    """what the script says on a box with these commands"""
    bin_ = box / "bin"
    shutil.rmtree(bin_, ignore_errors=True)
    bin_.mkdir()
    if BUSYBOX:
        for a in "awk grep sed cat tail head tr cut ls date df".split():
            (bin_ / a).symlink_to(BUSYBOX)
        if shutil.which("timeout"):
            (bin_ / "timeout").symlink_to(shutil.which("timeout"))
        path = f"{bin_}"    # not busybox's sh and timeout: some builds never look at the commands below
    else:
        path = f"{bin_}:/usr/bin:/bin"
    for name, text in SHOW.items():
        if name in commands or not BUSYBOX:
            (bin_ / name).write_text(f"#!/bin/sh\nT='{box}'\n" + (text if name in commands else "exit 1\n"))
            (bin_ / name).chmod(0o755)
    text = re.sub(r"(?<![\w.}*])/(sys|proc|tmp|etc)/", lambda m: f"{box}/{m[1]}/", SCRIPT.read_text())
    (box / "report").write_text(text)
    r = subprocess.run(["/bin/sh", str(box / "report")], capture_output=True, env={"PATH": path}, timeout=60)
    return r.stdout.decode("latin-1")


def main():
    bad = 0

    def check(ok, what):
        nonlocal bad
        if not ok:
            bad = 1
            print("FAIL", what)

    with tempfile.TemporaryDirectory() as tmp:
        box = Path(tmp)
        for name, text in {
            **JSON, "uci": UCI, "log": "\n".join("Tue Dec 22 12:00:00 2026 " + l for l in LOG) + "\n",
            "sys/class/net/lan1/carrier": "1", "sys/class/net/lan1/speed": "100", "sys/class/net/lan1/mtu": "1500",
            "proc/uptime": "4321.00 8000.00", "proc/loadavg": "0.10 0.20 0.30 1/99 1234",
            "proc/meminfo": "MemTotal:       500000 kB\nMemAvailable:     200000 kB", "proc/sys/kernel/hostname": "Kedai-Main",
            "sys/class/net/eth0/address": "de:ad:be:00:00:01", "etc/hosts": "127.0.0.1 localhost",
            "tmp/dhcp.leases": "1797900000 aa:bb:cc:11:22:33 192.168.1.50 Aminah-iPhone 01:aa:bb:cc:11:22:33\n1797900000 66:77:88:99:aa:bb 192.168.1.52 LG-TV-Bilik *",
            "tmp/alphawrt/events.log": "2026-12-22 11:00:00 internet login failed: AUTH_FAILED\n2026-12-22 11:00:01 ISP says: tmuser77@unifi is already logged in from 203.0.113.77",
            "sys/fs/pstore/dmesg-ramoops-0": "<4>[   99.1] Unable to handle kernel paging request, station aa:bb:cc:11:22:33",
        }.items():
            (box / name).parent.mkdir(parents=True, exist_ok=True)
            (box / name).write_text(text + ("" if text.endswith("\n") else "\n"))

        t = time.time()
        full = report(box, SHOW)
        took = time.time() - t
        if "-v" in sys.argv:
            print(full)
        # the fixture has them all, or this proves nothing
        given = "\n".join(p.read_text().lower() for p in box.rglob("*") if p.is_file() and "bin" not in p.parts)
        for s in SECRETS:
            check(s.lower() not in full.lower(), f"in the report: {s}")
        missing = [s for s in SECRETS if s.lower() not in given and s.lower().replace("'", "'\\''") not in given]
        # other ways to write what the fixture holds
        check(set(missing) <= {"43:57:54:43:1a:2b:3c:4d", "a8:bb:cc:ff:fe:11:22:33", "bb:cc:ff:fe", "dead:be00"}, f"not in the fixture: {missing}")
        for s in KEPT:
            check(s in full, f"missing in the report: {s}")
        macs = set(re.findall(r"(?:AP-STA-CONNECTED|DHCPDISCOVER\(br-lan\)) (mac-\d+)", full))
        check(len(macs) == 1, f"one device, one placeholder: {macs}")

        # a long log is cut, and in a time a slow box can live with
        (box / "log").write_text("".join(f"Tue Dec 22 12:00:00 2026 {l}\n" for l in LOG) * 2000)
        t = time.time()
        long = report(box, SHOW)
        check(len(long) < 160000 and time.time() - t < 20, f"too long: {len(long)} bytes, {time.time() - t:.0f} s")
        check(not [s for s in SECRETS if s.lower() in long.lower()], "a secret in the long report")

        # another model: hardly any command
        bare = report(box, [ "uci" ])
        check("== System log ==" in bare and not [s for s in SECRETS if s.lower() in bare.lower()], "the report of a box without its commands")
        # without the settings nobody knows what to take out
        none = report(box, [k for k in SHOW if k != "uci"])
        check("no report" in none and len(none) < 200, f"a report without the settings: {none[:300]}")
    if not bad:
        print(f"report: ok ({len(SECRETS)} secrets, {len(full)} bytes, {took:.1f} s)")
    return bad


sys.exit(main())
