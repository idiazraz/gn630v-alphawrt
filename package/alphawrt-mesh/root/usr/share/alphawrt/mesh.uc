// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
'use strict';

/*
 * Shared by the AlphaWRT mesh pieces: the AP agent (/usr/libexec/alphawrt/mesh-ap),
 * the main box's endpoint (/www/cgi-bin/alphawrt-mesh) and the rpcd backend
 * (alphawrt.mesh). Traffic rates are bits per second, worked out from byte
 * counters against the previous reading kept in /tmp.
 */

import { readfile, writefile, lsdir } from 'fs';

const RATES = '/tmp/alphawrt-mesh-rates.json';
export const MAC = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/;
export const IPV4 = /^([0-9]{1,3}\.){3}[0-9]{1,3}$/;

function now() {
	let c = clock(true);
	return c[0] + c[1] / 1e9;
}

/* [ down, up ] in bit/s for a counter pair, against the last reading of key */
let cache, fresh = {};
export function rate(key, down_bytes, up_bytes) {
	cache ??= json(readfile(RATES) || '{}') || {};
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
export function stats(dev) {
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

export const wifi_port = p => !!match(p || '', /^(phy|wlan|ra|rai|rax|apcli)/);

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

/* br-lan's own MAC: the box's id in the mesh */
export function box_id() {
	return lc(trim(readfile('/sys/class/net/br-lan/address') || ''));
}
