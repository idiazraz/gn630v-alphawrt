// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
'use strict';

/*
 * Shared by the AlphaWRT mesh pieces: the AP agent (/usr/libexec/alphawrt/mesh-ap),
 * the main box's endpoint (/www/cgi-bin/alphawrt-mesh) and the rpcd backend
 * (alphawrt.mesh). Traffic rates are bits per second, worked out from byte
 * counters against the previous reading kept in /tmp.
 */

import { readfile, writefile, lsdir, open, popen } from 'fs';
import { sha256 } from 'digest';

const RATES = '/tmp/alphawrt-mesh-rates.json';
export const DIR = '/tmp/alphawrt-mesh', PAIR = DIR + '/pair-until', REKEY = DIR + '/rekey-until', WINDOW = 120;
export const LED = '/usr/libexec/alphawrt/mesh-led';
/* the link speed test's iperf3 port on the main box (not 5201, which a user's own iperf3 may hold) */
export const SPEED_PORT = 5202;
/* Note: always /…$/s on input. Without the s flag ucode's $ also matches before
 * a newline, so "<a MAC>\n<a shell command>" would pass as a MAC. OpenWrt
 * 25.12's ucode reads the flag the other way round: no mesh there. */
if (match("a\nb", /^a$/s)) die('alphawrt-mesh needs a newer ucode: in this one, line breaks get past its checks');
export const MAC = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/s;
export const IPV4 = /^([0-9]{1,3}\.){3}[0-9]{1,3}$/s;

function now() {
	let c = clock(true);
	return c[0] + c[1] / 1e9;
}
/* seconds since the start: the box has no clock battery, so the internet's time
 * can move its clock by days in the middle of a pairing window */
export const uptime = () => clock(true)[0];

/* a JSON file. null when it isn't there or was cut short (json() would end the script) */
export function jread(path) {
	try { return json(readfile(path) || 'null'); } catch (e) { return null; }
}

/* [ down, up ] in bit/s for a counter pair, against the last reading of key */
let cache, fresh = {};
export function rate(key, down_bytes, up_bytes) {
	cache ??= jread(RATES) || {};
	let t = now(), p = cache[key], r = [ 0, 0 ];
	fresh[key] = [ down_bytes, up_bytes, t ];
	if (p && t > p[2] && down_bytes >= p[0] && up_bytes >= p[1])
		r = [ int((down_bytes - p[0]) * 8 / (t - p[2])), int((up_bytes - p[1]) * 8 / (t - p[2])) ];
	return r;
}
/* only what was read this time is kept, so gone clients drop out */
export function save_rates() {
	writefile(RATES, sprintf('%J', fresh));
}

function num(path) {
	let v = trim(readfile(path) || '');
	return v == '' ? null : +v;
}
/* the real port under a stacked device: pon0.621 -> pon0 */
export function root(dev) {
	for (let i = 0; dev && i < 4; i++) {
		let low = filter(lsdir(`/sys/class/net/${dev}`) || [], f => match(f, /^lower_/));
		if (length(low) != 1) break;
		dev = substr(low[0], 6);
	}
	return dev;
}

/* Byte counters of a port: a Wi-Fi port's station counters, else its MAC's
 * (ethtool eth-mac group), then the switch MIB, then the netdev's. With the
 * PPE (and bridger) forwarding in hardware the netdev counters miss nearly
 * all traffic (PLAN.md, offload tests).
 * Note: same reader as the Simple UI's alphawrt.traffic; keep them alike. */
export function stats(dev) {
	if (!match(dev || '', /^[A-Za-z0-9_.-]+$/s)) return { rx: 0, tx: 0 };
	/* Wi-Fi: the netdev counters miss offloaded frames too (they read 0 on
	 * the GN630V); the radio's per-station byte counts don't */
	if (readfile(`/sys/class/net/${dev}/phy80211/name`)) {
		let p = popen(`iw dev ${dev} station dump 2>/dev/null`), out = p ? p.read('all') : '', rx = 0, tx = 0, n = 0;
		p?.close();
		for (let m in match(out, /rx bytes:\s*([0-9]+)/g) || []) { rx += +m[1]; n++; }
		for (let m in match(out, /tx bytes:\s*([0-9]+)/g) || []) tx += +m[1];
		if (n) return { rx, tx };
	}
	let p = popen(`ethtool -S ${dev} --all-groups 2>/dev/null; ethtool -S ${dev} 2>/dev/null`), out = p ? p.read('all') : '';
	p?.close();
	for (let k in [ [ 'OctetsReceivedOK', 'OctetsTransmittedOK' ], [ 'RxGoodBytes', 'TxBytes' ] ]) {
		let rx = match(out, regexp(k[0] + ': *([0-9]+)')), tx = match(out, regexp(k[1] + ': *([0-9]+)'));
		if (rx && tx) return { rx: +rx[1], tx: +tx[1] };
	}
	return { rx: num(`/sys/class/net/${dev}/statistics/rx_bytes`) || 0, tx: num(`/sys/class/net/${dev}/statistics/tx_bytes`) || 0 };
}
export function speed(dev) {
	let s = num(`/sys/class/net/${dev}/speed`);
	return s > 0 ? s : null;
}
/* a port's [ down, up ]: what it receives comes down from upstream */
export function port_rate(dev) {
	let s = stats(dev);
	return rate('if:' + dev, s.rx, s.tx);
}

/* Wi-Fi clients of every AP interface: mac, band, signal, [ down, up ] */
export function clients(ubus) {
	let out = [];
	for (let obj in ubus.list() || []) {
		if (!match(obj, /^hostapd\./)) continue;
		let st = ubus.call(obj, 'get_status') || {}, cl = ubus.call(obj, 'get_clients')?.clients || {};
		let band = st.freq > 4900 ? (st.freq > 5925 ? '6g' : '5g') : '2g';
		for (let mac, c in cl) {
			let b = c.bytes || {};
			/* the AP receives the client's upload */
			push(out, { mac: lc(mac), band, signal: c.signal, rate: rate('sta:' + mac, b.tx || 0, b.rx || 0) });
		}
	}
	return out;
}

/* Bridge forwarding table from sysfs: [ { mac, port, local } ], port = interface name */
export function fdb(br) {
	let names = {};
	for (let p in lsdir(`/sys/class/net/${br}/brif`) || [])
		names[hex(replace(trim(readfile(`/sys/class/net/${br}/brif/${p}/port_no`) || ''), /^0x/, ''))] = p;
	let raw = readfile(`/sys/class/net/${br}/brforward`) || '', out = [];
	/* struct __fdb_entry: mac[6], port_no, is_local, ageing_timer u32, port_hi, pad, unused u16 */
	for (let i = 0; i + 16 <= length(raw); i += 16) {
		let m = [];
		for (let j = 0; j < 6; j++) push(m, sprintf('%02x', ord(raw, i + j)));
		push(out, { mac: join(':', m), port: names[ord(raw, i + 6) | (ord(raw, i + 12) << 8)], local: ord(raw, i + 7) == 1 });
	}
	return out;
}

/* who really sent a request to this web server: { mac, port } on br-lan, or null
 * when that can't be told. What a box says in its report proves nothing, and
 * neither does the ARP table: a sender can put another box's MAC next to its own
 * address there. So the bridge notes the MAC and the port of every packet to the
 * web server's address (self) for a minute; the first request after a boot only
 * turns that on. Two senders on one connection: somebody took it over.
 * routed: a box on a cable that routes (another access point, a home server)
 * may have passed it on for a Wi-Fi device, with its own MAC. Access points
 * send with a TTL of 255 (mesh-ap), the highest there is, and every router on
 * the way takes one off. Those up to 0.7.0 send with 64: they look routed too.
 * Limit: 1000 connections a minute from a LAN device fill the lists, and nobody
 * new gets in while that lasts. */
export function sender(addr, sport, self) {
	let p = popen('nft -j list table bridge alphawrt_mesh 2>/dev/null'), out = p.read('all'), set = {};
	p.close();
	for (let x in out ? json(out).nftables : []) if (x.set) set[x.set.name] = x.set.elem || [];
	if (index(set.to || [], self) < 0) {
		let rules = set.to ? `add element bridge alphawrt_mesh to { ${self} }` : `table bridge alphawrt_mesh {
	set to { type ipv4_addr; elements = { ${self} }; }
	set from { type ipv4_addr . inet_service . ether_addr . ifname; size 1024; flags dynamic,timeout; timeout 1m; }
	set routed { type ipv4_addr . inet_service; size 1024; flags dynamic,timeout; timeout 1m; }
	chain input { type filter hook input priority filter; policy accept;
		ip daddr @to tcp dport { 80, 443 } update @from { ip saddr . tcp sport . ether saddr . iifname }
		ip daddr @to tcp dport { 80, 443 } ip ttl != 255 update @routed { ip saddr . tcp sport }
	}
}`;
		if (match(self || '', /^[0-9.]+$/s) && system(`nft -f - <<'EOF'\n${rules}\nEOF\n`) != 0)
			system('logger -t alphawrt-mesh "no bridge rules on this kernel: new access points cannot join"');
		return null;
	}
	let mine = l => filter(map(l || [], e => e.elem?.val?.concat || []), v => v[0] == addr && v[1] == +sport), hit = mine(set.from);
	return length(hit) == 1 && length(set.from) < 1024 && length(set.routed) < 1024
		? { mac: hit[0][2], port: hit[0][3], routed: length(mine(set.routed)) > 0 } : null;
}
/* is this device on an access point's Wi-Fi, as that one last reported? A full
 * list may have left it out, and so may a report cut short: then nobody new gets in.
 * Limit: one that moves between two APs in step with their reports isn't seen */
export const AIR_MAX = 512;
export function on_air(mac) {
	for (let f in lsdir(DIR) || []) {
		if (!match(f, /^[0-9a-f]{12}\.json$/s)) continue;
		let a = jread(`${DIR}/${f}`), air = a?.air || [];
		if (!a || length(air) >= AIR_MAX || index(air, mac) >= 0 || length(filter(a?.clients || [], x => x.mac == mac))) return true;
	}
	return false;
}
/* has every access point said who is on its Wi-Fi since this time? Then on_air
 * can be trusted. Not the one that asks (id: its entry from before a reset). A report is up to 6 s old when it gets here. At once without
 * access points; after 30 s in any case (one can be switched off) */
export function settled(c, since, id) {
	let now = time(), all = true;
	if (now - since >= 30) return true;
	c.foreach('alphawrt', 'meshpeer', s => {
		if (s.token && s.id != id && !(jread(`${DIR}/${replace(s.id || '', /:/g, '')}.json`)?.seen >= since + 6)) all = false;
	});
	return all;
}
/* the wireless link between boxes, and the Wi-Fi ports devices use: known by
 * the kernel's own mark too, for an owner can give an interface any name */
export const bh_port = p => !!match(p || '', /^bh(0(\.sta[0-9]+)?|sta)$/s);
export const wifi_port = p => !bh_port(p) && (!!match(p || '', /^(phy|wlan|ra|rai|rax|apcli)/) || !!readfile(`/sys/class/net/${root(p)}/phy80211/name`));

/* The port toward the default gateway on br-lan: { gw, mac, port } or null */
export function uplink(ubus) {
	let st = ubus.call('network.interface.lan', 'status') || {}, gw;
	for (let r in st.route || [])
		if (r.target == '0.0.0.0' && r.mask == 0) gw = r.nexthop;
	if (!gw || !match(gw, IPV4)) return null;
	let mac, find = () => {
		for (let l in split(readfile('/proc/net/arp') || '', '\n')) {
			let f = split(trim(l), /\s+/);
			if (f[0] == gw && f[5] == 'br-lan' && f[3] != '00:00:00:00:00:00') return lc(f[3]);
		}
	};
	mac = find();
	if (!mac) {
		system(`ping -c 1 -W 1 ${gw} >/dev/null 2>&1`);
		mac = find();
	}
	if (!mac) return { gw };
	for (let e in fdb('br-lan'))
		if (e.mac == mac && !e.local) return { gw, mac, port: e.port };
	return { gw, mac };
}

/* the box's id in the mesh: its base MAC (eth0). Not br-lan's: with no fixed
 * macaddr the bridge takes its lowest port MAC, which becomes the backhaul
 * station's (bhsta) once it joins, and the main box then listed the AP twice. */
export function box_id() {
	for (let d in [ 'eth0', 'br-lan' ]) {
		let m = lc(trim(readfile(`/sys/class/net/${d}/address`) || ''));
		if (match(m, /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/s) && m != '00:00:00:00:00:00') return m;
	}
	return '';
}

/* the access points the owner forgot: a cable alone doesn't let one back in,
 * it waits on the Mesh page. on: true adds id, false drops it */
export function forgot(c, id, on) {
	let l = c.get('alphawrt', 'mesh', 'forgot') || [], is = index(l, id) >= 0;
	if (on == null || on == is) return is;
	c.get('alphawrt', 'mesh') || c.set('alphawrt', 'mesh', 'mesh');
	l = filter(type(l) == 'array' ? l : [ l ], x => x != id);
	on && push(l, id);
	length(l) ? c.set('alphawrt', 'mesh', 'forgot', l) : c.delete('alphawrt', 'mesh', 'forgot');
	return on;
}

/* A box just let in: for 5 minutes, and only to the device that asked then (mac),
 * the main box answers with what it tells no one later: the firmware key and the
 * root password hash. The token alone doesn't get them: an access point sends it
 * with every report, to whatever answers as its gateway. */
export const new_file = id => `${DIR}/fresh-${replace(id, /:/g, '')}.json`;
export function newcomer(id, mac) {
	writefile(new_file(id), sprintf('%J', { until: uptime() + 300, mac }));
}

export function rand_hex(n) {
	let f = open('/dev/urandom'), r = f.read(n), out = '';
	f.close();
	for (let i = 0; i < n; i++) out += sprintf('%02x', ord(r, i));
	return out;
}

/* the proof that a firmware offer comes from the main box this access point
 * joined: key is what it gave then, nonce is the access point's own and new
 * every round (an old offer can't be played back). All fields have a fixed length. */
export function fw_sig(key, nonce, fw) {
	return sha256(key + sha256(`${key}${nonce}${fw.id}${fw.sha256}${fw.go === true ? 1 : 0}`));
}

/* seconds left in this box's pairing window (WPS button or "Add access point"),
 * or in REKEY: an access point's, after WPS was held on it, for a new fw_sig key */
export function pair_left(file) {
	let t = +(trim(readfile(file ?? PAIR) || '') || 0) - uptime();
	return t > 0 ? t : 0;
}

/* set a uci section to type and values (null deletes); true if anything changed */
export function ensure(c, conf, sec, stype, vals) {
	let ch = false;
	if (c.get(conf, sec) != stype) { c.set(conf, sec, stype); ch = true; }
	for (let k, v in vals) {
		let cur = c.get(conf, sec, k);
		if (v == null ? cur == null : type(v) == 'array' ? type(cur) == 'array' && join(' ', cur) == join(' ', v) : cur == v) continue;
		v == null ? c.delete(conf, sec, k) : c.set(conf, sec, k, v);
		ch = true;
	}
	return ch;
}

/* the main box's DHCP server says it is one (option 224, sent to who asks for
 * it: mesh-auto), and doesn't go quiet because another box's server answered.
 * True if changed */
export function advertise(c, on) {
	if (!c.get('dhcp', 'lan')) return false;
	let mark = '224,AlphaWRT', old = c.get('dhcp', 'lan', 'dhcp_option') ?? [];
	if (type(old) != 'array') old = [ old ];
	let l = filter(old, x => x != mark);
	on && push(l, mark);
	return ensure(c, 'dhcp', 'lan', 'dhcp', { dhcp_option: length(l) ? l : null, ...(on ? { force: '1' } : {}) });
}

const lan_ap = s => s.mode == 'ap' && (s.network == 'lan' || type(s.network) == 'array' && index(s.network, 'lan') >= 0);

export function radio5(c) {
	let r;
	c.foreach('wireless', 'wifi-device', s => { if (!r && s.band == '5g') r = s['.name']; });
	return r;
}

/* Every box: 802.11k neighbour reports and 802.11v BSS transition on the
 * LAN Wi-Fi, unless set by hand. ft true/false: 802.11r (fast roaming) on or
 * off, null: left as is (an AP copies it from the main box). OpenWrt makes
 * the mobility domain from the SSID and the FT key from it and the password,
 * so every box with the same Wi-Fi gets the same ones. Main box:
 * the hidden 5 GHz backhaul (multi-AP, 4addr) and its 5 GHz LAN Wi-Fi handing
 * the backhaul out by WPS while a pairing window is open. True if changed. */
/* one agent round now, after a change it acts on (an AP approved or
 * forgotten, a setting, the guest network made): on the main box the agent
 * runs once, at start */
export function kick() {
	system('(sleep 1; /usr/libexec/alphawrt/mesh-ap) </dev/null >/dev/null 2>&1 &');
}

/* Guest Wi-Fi on the access points: guest frames cross br-lan between the
 * boxes tagged with this VLAN, over cable or the wireless link alike. Each
 * box puts br-lan.<vid> in its guest bridge; only the main box has an
 * address, DHCP and the guest firewall there, so an AP's guests are the main
 * box's guests. */
export const GUEST_VID = '3999';
export function guest_vlan(c, on) {
	let dev = `br-lan.${GUEST_VID}`, ch = on
		? ensure(c, 'network', 'alphawrt_gvlan', 'device', { type: '8021q', ifname: 'br-lan', vid: GUEST_VID, name: dev })
		: !!c.get('network', 'alphawrt_gvlan') && (c.delete('network', 'alphawrt_gvlan'), true);
	/* the guest bridge: br-lan.<vid> a port of it or not */
	let br = c.get('network', 'guest', 'device');
	c.foreach('network', 'device', s => {
		if (s.type != 'bridge' || s.name != br) return;
		let ports = filter(type(s.ports) == 'array' ? s.ports : s.ports ? split(s.ports, ' ') : [], p => p != dev);
		if (on) push(ports, dev);
		if (join(' ', ports) == join(' ', type(s.ports) == 'array' ? s.ports : s.ports ? split(s.ports, ' ') : [])) return;
		length(ports) ? c.set('network', s['.name'], 'ports', ports) : c.delete('network', s['.name'], 'ports');
		ch = true;
	});
	return ch;
}

export function wifi_main(c, main, ft) {
	let ch = false, radio = radio5(c);
	c.foreach('wireless', 'wifi-iface', s => {
		if (!lan_ap(s) || s['.name'] == 'alphawrt_bh') return;
		let v = { ieee80211k: s.ieee80211k ?? '1', bss_transition: s.bss_transition ?? '1' };
		if (ft != null) v.ieee80211r = ft ? '1' : null;
		if (main && radio && s.device == radio && !match(s['.name'], /^extra[1-4]_/))
			v = { ...v, multi_ap: '2', wps_pushbutton: '1',
				multi_ap_backhaul_ssid: c.get('alphawrt', 'mesh', 'bh_ssid'), multi_ap_backhaul_key: c.get('alphawrt', 'mesh', 'bh_key') };
		ch = ensure(c, 'wireless', s['.name'], 'wifi-iface', v) || ch;
	});
	return ch;
}

/* the main box's backhaul name and key, made once */
export function bh_creds(c) {
	if (!match(c.get('alphawrt', 'mesh', 'bh_key') || '', /^[0-9a-f]{32}$/s)) {
		c.get('alphawrt', 'mesh') || c.set('alphawrt', 'mesh', 'mesh');
		c.set('alphawrt', 'mesh', 'bh_ssid', 'AlphaWRT-mesh-' + rand_hex(2));
		c.set('alphawrt', 'mesh', 'bh_key', rand_hex(16));
		c.commit('alphawrt');
	}
	return { ssid: c.get('alphawrt', 'mesh', 'bh_ssid'), key: c.get('alphawrt', 'mesh', 'bh_key') };
}

/* the backhaul interfaces' addresses of their own: the factory Wi-Fi address is the same on
 * every box and on both bands, so a bh0 without a macaddr takes the parent's BSSID as well,
 * and with bh0 in br-lan that address becomes the bridge's own: its frames to the gateway end
 * in bh0, and every frame from the other side is logged as the bridge's own. A macaddr set by
 * hand stays; otherwise one locally administered address per interface, made once and kept. */
export function bh_mac(c, sta) {
	let sec = sta ? 'alphawrt_bhsta' : 'alphawrt_bh';
	let opt = sta ? 'bh_mac_sta' : 'bh_mac';
	let m = lc(trim(c.get('wireless', sec, 'macaddr') || ''));
	if (match(m, MAC)) return m;
	m = lc(trim(c.get('alphawrt', 'mesh', opt) || ''));
	if (match(m, MAC)) return m;
	let f = open('/dev/urandom'), b = f.read(6);
	f.close();
	m = sprintf('%02x', (ord(b, 0) & 0xfc) | 2);
	for (let i = 1; i < 6; i++) m += sprintf(':%02x', ord(b, i));
	c.get('alphawrt', 'mesh') || c.set('alphawrt', 'mesh', 'mesh');
	c.set('alphawrt', 'mesh', opt, m);
	c.commit('alphawrt');
	return m;
}

/* the hidden backhaul BSS other boxes join over 5 GHz (main box, and APs that are online) */
export function bh_bss(c, cr, on) {
	let radio = radio5(c);
	if (!radio || !cr?.ssid) return false;
	return ensure(c, 'wireless', 'alphawrt_bh', 'wifi-iface', { device: radio, mode: 'ap', network: 'lan', ifname: 'bh0',
		macaddr: bh_mac(c), ssid: cr.ssid, key: cr.key, encryption: 'psk2+ccmp', hidden: '1', multi_ap: '1', wds: '1', disabled: on ? '0' : '1' });
}

/* an AP's wireless link to the backhaul; encryption 'wps' while it pairs */
export function bh_sta(c, cr, on) {
	let radio = radio5(c);
	if (!radio || !cr?.ssid) return false;
	return ensure(c, 'wireless', 'alphawrt_bhsta', 'wifi-iface', { device: radio, mode: 'sta', network: 'lan', ifname: 'bhsta',
		macaddr: bh_mac(c, true), ssid: cr.ssid, key: cr.key, encryption: cr.encryption || 'psk2+ccmp', multi_ap: '1', wds: '1', disabled: on ? '0' : '1' });
}

/* hostapd objects of this box's LAN Wi-Fi (not the backhaul) */
export function bss(ubus, band5) {
	let out = [];
	for (let o in ubus.list() || []) {
		if (!match(o, /^hostapd\./) || o == 'hostapd.bh0') continue;
		if (band5 && !((ubus.call(o, 'get_status') || {}).freq > 4900)) continue;
		push(out, o);
	}
	return out;
}

/* 802.11k: this box's own neighbour report entries [ bssid, ssid, nr ] */
export function nr_own(ubus) {
	let out = [];
	for (let o in bss(ubus)) {
		let v = ubus.call(o, 'rrm_nr_get_own')?.value;
		if (type(v) == 'array' && length(v) == 3) push(out, v);
	}
	return out;
}
/* tell each Wi-Fi of this box about the other boxes' Wi-Fi with the same name */
export function nr_set(ubus, list) {
	for (let o in bss(ubus)) {
		let own = ubus.call(o, 'rrm_nr_get_own')?.value;
		if (own) ubus.call(o, 'rrm_nr_set', { list: filter(list, e => e[0] != own[0] && e[1] == own[1]) });
	}
}
export const nr_ok = e => type(e) == 'array' && length(e) == 3 && match(e[0] || '', MAC) && type(e[1]) == 'string' && length(e[1]) <= 64 && match(e[2] || '', /^[0-9a-f]{2,128}$/s);

/* What the WPS button makes of this box: 'main' (it runs the network: set up
 * as router/combo/half-bridge, or fibre or WAN up), 'ap' (AP mode already, or
 * a fresh box without a line), 'none' (bridge mode) */
export function role(c, ubus) {
	let mode = c.get('alphawrt', 'setup', 'mode');
	if (mode == 'ap') return 'ap';
	if (mode == 'bridge') return 'none';
	if (mode) return 'main';
	if (trim(readfile('/sys/class/net/pon0/carrier') || '') == '1' || (ubus.call('network.interface.wan', 'status') || {}).up) return 'main';
	return 'ap';
}

/* A fresh box to AP mode, the same settings as Quick Setup's AP choice:
 * DHCP client named AlphaWRT-<model>-<MAC4>, backup 192.168.254.1, no DHCP
 * server, every LAN port bridged, WAN and guest Wi-Fi off. */
export function apmode(c, board) {
	let model = replace(pop(split(board?.model || 'Router', ' ')) || 'Router', /[^A-Za-z0-9-]/g, '');
	let mac4 = uc(substr(replace(box_id(), /:/g, ''), -4)) || '0000';
	ensure(c, 'network', 'lan', 'interface', { proto: 'dhcp', hostname: `AlphaWRT-${model}-${mac4}` });
	ensure(c, 'network', 'apbackup', 'interface', { proto: 'static', device: 'br-lan', ipaddr: '192.168.254.1', netmask: '255.255.255.0' });
	if (c.get('dhcp', 'lan')) ensure(c, 'dhcp', 'lan', 'dhcp', { ignore: '1', dhcpv6: 'disabled', ra: 'disabled' });
	let ports = sort(filter(lsdir('/sys/class/net') || [], n => match(n, /^lan[0-9]+$/s)));
	/* STP too, as mesh-ap does: one network reload instead of two */
	c.foreach('network', 'device', s => {
		if (s.name != 'br-lan') return;
		if (length(ports)) c.set('network', s['.name'], 'ports', ports);
		ensure(c, 'network', s['.name'], 'device', { stp: '1', forward_delay: '4' });
		ensure(c, 'alphawrt', 'meshap', 'meshap', { stp: '1' });
	});
	for (let i in [ 'wan', 'wan6' ]) if (c.get('network', i)) c.set('network', i, 'disabled', '1');
	c.foreach('wireless', 'wifi-iface', s => { if (s.network == 'guest') c.set('wireless', s['.name'], 'disabled', '1'); });
	ensure(c, 'alphawrt', 'setup', 'setup', { mode: 'ap', done: '1' });
	for (let f in [ 'network', 'dhcp', 'wireless', 'alphawrt' ]) c.commit(f);
}
