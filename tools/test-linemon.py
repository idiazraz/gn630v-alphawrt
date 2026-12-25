#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Razman Zaidi
"""Replay a scripted fibre line through alphawrt-linemon in an OpenWrt container.

Every pass of the monitor gets its own made-up driver state, log and WAN status;
the events and the LED changes it makes must be the ones below. The kernel lines
are the upstream driver's own (net/xpon with kernel-patches/): when a message
there changes, change it here too.

    python3 tools/test-linemon.py [another usr folder]     (needs docker, ~30 s)
"""
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else \
    Path(__file__).resolve().parents[1] / "package/luci-app-alphawrt/root/usr"
OLD = "2026-12-21 23:00:00 an event from before the reboot"
EVENTS = """\
1 monitor started
5 light is weak: -34.0 dBm
8 light is weak: -28.0 dBm
11 fibre: registered (O5), light -19.2 dBm
16 internet login failed: AUTH_FAILED
16 ISP says: Login failed; `id` $(id) "x"
19 internet login failed: AUTH_FAILED CONNECT_FAILED
19 ISP says: You are already logged in
23 internet: up
39 line errors: uncorrectable HEC/BIP/LOF/CRC now 3 0 0 9 (was 0 0 0 0 15 min ago)
44 line errors: uncorrectable HEC/BIP/LOF/CRC now 3 90000000 0 9 (was 3 0 0 9 16 min ago)
61 signal fail (SF): bit error rate 6e-04 in the last minute, past the ISP's 1e-5 alarm
91 bit error rate back under the ISP's 1e-9 SD alarm
121 upstream stall: 1564 bytes stuck on pon0, nothing sent for 30 s
122 upstream moving again
126 fibre: registration lost (O6), no light
127 internet: down
129 fibre: registered (O5), light -19.2 dBm
131 internet: up
133 the ISP's OLT dropped the registration (Deactivate_ONU-ID); registering again
133 internet: down
135 fibre: registered (O5), light -19.2 dBm
137 internet: no answer from the ISP since the fibre registered; restarting the fibre link
140 fibre: registration lost (O3), light -19.2 dBm
141 fibre: registered (O5), light -19.2 dBm
143 the OLT re-ranged the box in service, EqD changed by -64 (fibre path changed?)
143 power failing: dying gasp sent to the ISP
143 fibre: light but no registration for 120 s; restarted the fibre link (as a reboot would)
143 internet: up
145 fibre: stopped by the ISP (O7, Disable_SN), light -19.2 dBm
145 internet: down
147 internet: up
150 internet: down
158 fibre: registered (O5), light -19.2 dBm
158 internet: up
182 light is weak: -27.0 dBm
192 light is weak: -27.0 dBm
192 monitor started"""
# pass, PON, LOS, Internet: on, off, blink or dev:<the interface it follows>
LEDS = """\
1 off blink off
9 on off off
23 on off dev:pppoe-wan
126 off blink dev:pppoe-wan
127 off blink off
129 on off off
131 on off dev:pppoe-wan
133 on off off
143 on off dev:pppoe-wan
145 off blink off
147 off off dev:pppoe-wan
150 off off dev:usb0
153 off off off
155 off blink off
158 on off dev:pppoe-wan"""

now, passes, log, uptime = 1797900000, 0, [], 10.0
line = dict(agent=True, state=1, rx=100, wan={"up": False}, usb=None, mode="combo", hec=0, bip=0, crc=0, q=(0, 0), tx=0, low=0x38)
UP = {"up": True, "l3_device": "pppoe-wan", "route": [{"target": "0.0.0.0", "nexthop": "10.1.1.1"}]}


def down(*codes):
    return {"up": False, "errors": [{"code": c} for c in codes]}


def kernel(msg):
    global uptime
    uptime += 1.5
    log.append(f"Tue Dec 22 12:00:00 2026 [{now + 2}.120] kern.info kernel: [{uptime:12.6f}] airoha-eth 1fb50000.ethernet: xpon0: {msg}")


def pppd(msg, after=0):
    log.append(f"Tue Dec 22 12:00:00 2026 [{now + after}.500] daemon.notice pppd[99]: {msg}")


def run(count, wait=0, **change):
    """count passes, 2 s apart, the first one wait seconds late"""
    global now, passes
    line.update(change)
    now += wait
    for _ in range(count):
        now, passes = now + 2, passes + 1
        d = Path(f"p/{passes}")
        (d / "q").mkdir(parents=True)
        anig = bytearray(40)
        anig[7], anig[8], anig[13], anig[14] = 5, 9, line["low"], 0x10
        optics = {} if line["rx"] is None else {"rx_power_nw": line["rx"], "tx_power_nw": 1500000, "bias_ua": 9000, "temp_mc": 45000}
        for name, text in {
            **({"ploam": json.dumps({"ploam": {"state": line["state"]}}), "tele": json.dumps({"telemetry": optics})} if line["agent"] else {}),
            "anig": json.dumps({"object": {"data": anig.hex()}}), "wan": json.dumps(line["wan"]),
            "log": "\n".join(log), "now": now, "uptime": f"{uptime:.2f} 0.00", "mode": line["mode"], "tx": line["tx"], "fec": "corr_cw=7 uncorr_cw=8",
            "counters": f"rx_frames=5 bip={line['bip']} crc_err={line['crc']} lof=0 hec_uc={line['hec']} phy_frames={passes * 16000}",
            "q/0": line["q"][0], "q/1": line["q"][1], **({"usbwan": json.dumps(line["usb"])} if line["usb"] else {}),
        }.items():
            (d / name).write_text(f"{text}\n")


def scenario():
    run(3)                                                   # no fibre: about -40 dBm
    run(1, rx=None)                                          # the light can't be read
    run(2, rx=400, state=2); run(1, rx=300); run(1, rx=1584); run(1, rx=1585); run(1, rx=1586)  # around -28 dBm
    kernel("GPON O5 operational (ONU-ID=16)"); run(2, rx=12000, state=5); run(3)
    pppd('Remote message: Login failed; `id` $(id) "x"'); run(3, wan=down("AUTH_FAILED"))
    pppd("Remote message: You are already logged in"); run(2, wan=down("AUTH_FAILED", "USER_REQUEST", "CONNECT_FAILED"))
    run(2, wan=down("USER_REQUEST"))
    pppd("Remote message: Welcome"); run(12, wan=UP, tx=5)
    run(4, hec=3, crc=9, tx=6); run(2, wait=900)             # errors: at most one event per 15 min
    run(3); run(30, wait=1000, bip=90000000); run(32)        # bit errors past both alarms, then none
    run(15, q=(1500, 64), tx=77); run(1); run(2, q=(0, 0), tx=78)  # nothing sent for 30 s
    run(2, agent=False)                                      # no answer from the agent: no event, same LEDs
    run(1, agent=True, state=6, rx=100); run(2, state=1, wan=down())  # fibre unplugged: the driver logs nothing
    kernel("GPON O5 operational (ONU-ID=16)"); run(2, state=5, rx=12000); run(2, wan=UP)
    kernel("GPON Deactivate_ONU-ID (msg_onu=17 my_onu=16 state=O5)")   # somebody else's
    kernel("GPON Deactivate_ONU-ID (msg_onu=16 my_onu=16 state=O5)"); run(2, state=2, wan=down())
    kernel("GPON O5 operational (ONU-ID=16)"); run(2, state=5)
    for i in range(3):
        pppd("Timeout waiting for PADO packets", after=5 + i)
    run(3, wait=70); run(1, state=3)                         # registered, but no answer: one fibre restart
    kernel("GPON O5 operational (ONU-ID=16)"); run(2, state=5)
    kernel("GPON O5 EqD adjustment: eqd=5 delta=-64")
    kernel("dying-gasp interrupt, gasp sent")
    kernel("light but no registration for 120 s (state 2), restarting the PON (restart 1)"); run(2, wan=UP)
    kernel("GPON Disable_SN denied (mode=0xff match=0)"); run(2, state=7, wan=down())
    run(3, mode="router", wan=UP); run(3, mode="ap", wan=down(), usb={"up": True, "l3_device": "usb0"})
    run(2, usb={"up": False}); run(3, mode="bridge", usb={"up": True, "l3_device": "usb0"})
    kernel("GPON O5 operational (ONU-ID=16)"); run(3, mode="combo", state=5, wan=UP, usb=None)
    run(30, rx=1995, low=0x36); run(1, rx=1996); run(1, rx=1994)  # the OLT's own limit, -27 dBm


SHOW = 'while IFS= read -r l; do printf "%s\\n" "$l"; done < /t/cur/$f\n'
STUBS = {
    "ubus": """case "$*" in *usbwan*) f=usbwan ;; *network.interface*) f=wan ;; *ploam*) f=ploam ;; *telemetry*) f=tele ;; *mib_get*) f=anig ;;
*) echo "$*" >> /t/calls; exit 0 ;; esac
[ -f /t/cur/$f ] || exit 4
""" + SHOW,
    "logread": 'while [ $# -gt 0 ]; do [ "$1" = -e ] && p=$2; shift; done; exec grep -- "$p" /t/cur/log\n',
    "uci": 'case "$*" in *setup.mode) f=mode ;; *wan.proto) echo pppoe; exit 0 ;; *) exit 1 ;; esac\n' + SHOW,
    "fsync": 'echo "$1" >> /t/synced\n',
    "ping": 'echo "3 packets transmitted, 3 packets received, 0% packet loss"; echo "round-trip min/avg/max = 1.1/2.5/3.0 ms"\n',
    "date": 'read -r n < /t/n; case "$1" in +%s) read -r t < /t/cur/now; echo $t ;; *) echo "pass $n" ;; esac\n',
    # the end of a pass: note the LEDs, go to the next one or stop the monitor
    "sleep": """read -r n < /t/n; s=
for l in green:status-6 red:alarm-10 green:wan-online-1; do
	cd /t/sys/class/leds/$l; read -r t < trigger; read -r b < brightness
	case "$t" in netdev) read -r d < device_name; s="$s dev:$d" ;; timer) s="$s blink" ;; *) [ "$b" = 0 ] && s="$s off" || s="$s on" ;; esac
done
echo "$n$s" >> /t/leds; n=$((n + 1)); [ -d /w/p/$n ] || { kill $PPID; exit 0; }
echo $n > /t/n; ln -sfn /w/p/$n /t/cur
""",
}
RUN = """
S=/t/sys/class; mkdir -p $S/xpon/xpon0 $S/net/pon0/statistics; ln -s /w/p/1 /t/cur; echo 1 > /t/n; : > /t/xpon.agent
for l in green:status-6 red:alarm-10 green:wan-online-1; do mkdir -p $S/leds/$l; echo 255 > $S/leds/$l/max_brightness; done
ln -s /t/cur $S/xpon/xpon0/hw; ln -s /t/cur/tx $S/net/pon0/statistics/tx_packets
for i in 0 1; do mkdir -p $S/net/pon0/queues/tx-$i/byte_queue_limits; ln -s /t/cur/q/$i $S/net/pon0/queues/tx-$i/byte_queue_limits/inflight; done
for f in sbin/alphawrt-linemon libexec/alphawrt-counters; do
	sed 's#/sys/#/t/sys/#g; s#/etc/alphawrt#/t/etc#g; s#^D=.*#D=/t/run#; s#/proc/uptime#/t/cur/uptime#; s#/usr/libexec/alphawrt-counters#/t/alphawrt-counters#g; s#/usr/share/rpcd/ucode/xpon.agent#/t/xpon.agent#' /usr-src/$f > /t/${f#*/}
done
chmod +x /t/alphawrt-*; PATH=/w/b:$PATH; mkdir -p /t/etc; cat /w/old > /t/etc/events.log
sh /t/alphawrt-linemon 2>/dev/null
wc -l < /t/run/line.hist > /t/hist; cp /t/leds /t/leds1
sh /t/alphawrt-linemon 2>/dev/null	# restarted by procd: must not report the same driver lines again
cat /t/etc/events.log; echo ==; cat /t/leds1; echo ==; cat /t/calls; echo ==; cat /t/hist; echo ==; grep -c '^/t/etc/events.log$' /t/synced; echo ==
sed -n '/^json_lines()/,/^}/p' /usr-src/libexec/rpcd/alphawrt > /t/json; . /t/json; echo 'C:\\new \\" \\' >> /t/etc/events.log; json_lines /t/etc/events.log
"""


def main():
    image = os.environ.get("IMAGE", "openwrt/rootfs:x86-64-v25.12.6")
    with tempfile.TemporaryDirectory() as tmp:
        os.chdir(tmp)
        scenario()
        Path("b").mkdir()
        for name, text in STUBS.items():
            Path("b", name).write_text("#!/bin/sh\n" + text)
            Path("b", name).chmod(0o755)
        Path("run.sh").write_text(RUN)
        Path("old").write_text(OLD + "\n")
        out = subprocess.run(["docker", "run", "--rm", "--platform", "linux/amd64", "-v", f"{tmp}:/w:ro", "-v", f"{ROOT}:/usr-src:ro",
                              image, "sh", "/w/run.sh"], capture_output=True, text=True)
        os.chdir("/")
    if out.stdout.count("==\n") != 5:
        sys.exit(f"the monitor did not run: {out.stdout[-500:]}{out.stderr[-500:]}")
    events, leds, calls, history, synced, page = out.stdout.split("==\n")
    try:    # as the pages get them; messages from the provider hold quotes and backslashes
        page = [re.sub(r"^pass ", "", e).rstrip() for e in json.loads(f"[{page}]")]
    except ValueError as e:
        page = [str(e)]
    events = [re.sub(r"^pass ", "", e).rstrip() for e in events.splitlines()]
    changes = []
    for l in leds.splitlines():
        if not changes or l.split(" ", 1)[1] != changes[-1].split(" ", 1)[1]:
            changes.append(l)
    bad = 0
    for what, got, want in (("events", events, [OLD] + EVENTS.splitlines()), ("LEDs", changes, LEDS.splitlines()),
                            ("fibre restarts", calls.splitlines(), ['call xpon.agent re_register {"device":0}']),
                            ("history lines", [history.strip()], [str((passes + 29) // 30)]),
                            ("events put on the flash at once", [synced.strip()], [str(len(EVENTS.splitlines()))]),
                            ("events for the pages", page, events + ['C:\\new \\" \\'])):
        if got == want:
            print(f"ok   {what} ({len(got)})")
            continue
        bad = 1
        print(f"FAIL {what}")
        for l in got:
            if l not in want:
                print("  got   ", l)
        for l in want:
            if l not in got:
                print("  wanted", l)
    return bad


sys.exit(main())
