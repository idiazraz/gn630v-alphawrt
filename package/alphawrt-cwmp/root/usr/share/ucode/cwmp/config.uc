// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Ken Marfilla
// Copyright (C) 2026 Razman Zaidi
// cwmp/config.uc: the TR-069 settings cwmpd, cwmp-net and the connection-
// request listener run with, merged from every source the box has. For each
// value the first source that has it wins:
//
//   1. UCI cwmp.main      url, username, password, vlan, connreq_username,
//                         connreq_password, interval: the TR-069 page
//   2. stock romfile      the stock firmware's own settings (cwmp/stock.uc),
//                         when this box still has them (ISP-supplied GN630V)
//   3. OMCI               what the OLT wrote: ME 340 (TR-069 management
//                         server) gives the VLAN and points through ME 137 to
//                         ME 157 (ACS URL) and ME 148 (ACS login)
//   4. DHCP option 43     sub-option 1 (ACS URL) on the TR-069 VLAN, saved by
//                         /etc/udhcpc.user.d/cwmp
//   5. the ISP preset     tr069_vlan / tr069_url in isp.json, for the provider
//                         Quick Setup was run with (alphawrt.setup.isp). Last,
//                         so a stock URL keeps its stock login.
//
// A URL that isn't a plain http(s) address counts as none, whoever sent it: it
// goes to curl, and the OLT, the ISP's DHCP server and a stock romfile aren't
// the owner.
//
// load() returns the shape cwmp/stock.uc's load() has, plus `source`. ok is
// false only when no source gives a TR-069 VLAN; a missing ACS URL is left to
// cwmpd, which waits for one.

'use strict';

let fs = require('fs');
let uci = require('uci');
// Note: every check here relies on the regex s flag. OpenWrt 25.12's ucode reads
// it the other way round, and a line break would get past them.
if (match("a\nb", /^a$/s)) die('alphawrt-cwmp needs a newer ucode: in this one, line breaks get past its checks');

let stock = require('cwmp.stock');

const RUN = '/tmp/cwmp';

// up to the first NUL (regexes stop at NUL, so index() it)
function cstr(s) {
	s ??= '';
	let i = index(s, chr(0));
	return trim(i < 0 ? s : substr(s, 0, i));
}

function bytes(o) {
	return hexdec(o?.data ?? '') ?? '';
}

function u16(b, i) {
	return ord(b, i) * 256 + ord(b, i + 1);
}

function mib() {
	try { return require('xpon').omci_mib_list(0) ?? []; } catch (e) {}
	try { return require('omci').mib_list(0) ?? []; } catch (e) {}
	return [];
}

// ME 340 attrs: admin state (1), ACS network address -> ME 137 (2), associated
// tag TCI (2). ME 137: security -> ME 148 (2), address -> ME 157 (2). ME 157:
// part count (1), then 25-byte parts. ME 148: scheme (1), username (25),
// password (25), ...
function omci() {
	let by = {}, tr;
	for (let o in mib()) {
		by[o.class_id + ':' + o.entity_id] = o;
		if (o.class_id == 340 && !tr) tr = o;
	}
	let b = bytes(tr);
	if (length(b) < 5) return {};
	let r = {}, vid = u16(b, 3) & 0xfff;
	if (vid > 0 && vid < 4095) r.vid = vid;
	let na = bytes(by['137:' + u16(b, 1)]);
	if (length(na) >= 4) {
		let ls = bytes(by['157:' + u16(na, 2)]), sec = bytes(by['148:' + u16(na, 0)]);
		if (length(ls)) {
			let url = '';
			for (let i = 0; i < ord(ls, 0) && i < 15; i++)
				url += substr(ls, 1 + i * 25, 25);
			r.url = cstr(url);
		}
		if (length(sec) >= 51) {
			r.username = cstr(substr(sec, 1, 25));
			r.password = cstr(substr(sec, 26, 25));
		}
	}
	return r;
}

// option 43 as udhcpc hands it over (hex): TR-069 sub-options, or a bare URL
function opt43() {
	let b = hexdec(trim(fs.readfile(RUN + '/opt43') ?? '')) ?? '';
	if (match(b, /^https?:\/\//s))
		return { url: cstr(b) };
	for (let i = 0; i + 1 < length(b); i += 2 + ord(b, i + 1))
		if (ord(b, i) == 1)
			return { url: cstr(substr(b, i + 2, ord(b, i + 1))) };
	return {};
}

function board_id() {
	let model = trim(fs.readfile('/tmp/sysinfo/model') ?? '');
	let mac = uc(replace(trim(fs.readfile('/sys/class/net/eth0/address') ?? ''), /:/g, ''));
	let rel = match(fs.readfile('/etc/openwrt_release') ?? '', /DISTRIB_RELEASE='([^']*)'/);
	let c = uci.cursor();
	return {
		manufacturer: split(model, ' ')[0] ?? '',
		oui: substr(mac, 0, 6),
		product_class: model, model,
		serial: c.get('xpon', 'main', 'serial') ?? c.get('omci', 'main', 'serial') ?? '',
		hardware_version: '', software_version: rel ? rel[1] : '',
	};
}

// The ONT model the box answers the OLT as, from ont.json, when it is another
// vendor's (TIME -> its Huawei). Its tr069_id, when known, is what the ACS
// sees; when not known the board's own identity must not be sent either.
function cloned_ont() {
	let c = uci.cursor();
	let eq = c.get('xpon', 'main', 'equipment_id') ?? c.get('omci', 'main', 'equipment_id');
	let vid = c.get('xpon', 'main', 'vendor_id') ?? c.get('omci', 'main', 'vendor_id');
	for (let t in json(fs.readfile(getenv('CWMP_ONT_JSON') ?? '/usr/share/alphawrt/ont.json') || '[]') ?? [])
		if (eq && t.equipment_id == eq && t.vendor_id == vid && exists(t, 'tr069_id'))
			return t;
	return null;
}

function preset() {
	let isp = uci.cursor().get('alphawrt', 'setup', 'isp');
	for (let p in json(fs.readfile(getenv('CWMP_ISP_JSON') ?? '/usr/share/alphawrt/isp.json') || '[]') ?? [])
		if (isp && p.id == isp)
			return { vid: p.tr069_vlan, url: p.tr069_url };
	return {};
}

function acs_url(s) {
	s = trim(s ?? '');
	return match(s, /^https?:\/\/[A-Za-z0-9._-]+(:[0-9]{1,5})?([\/?][A-Za-z0-9._~:\/?#@!$&()*+,;=%|^-]*)?$/s) ? s : null;
}

function first(...v) {
	for (let x in v)
		if (x != null && x != '')
			return x;
	return null;
}

function load() {
	let u = uci.cursor().get_all('cwmp', 'main') ?? {};
	let s = stock.load();
	let st = s.ok ? s : {};
	let o = omci(), d = opt43(), p = preset();
	let bad = u.url && !acs_url(u.url);
	for (let x in [ u, st.acs, o, d, p ]) if (x) x.url = acs_url(x.url);

	let vid = first(+u.vlan || null, st.mgmt?.vid, o.vid, p.vid);
	// the ACS login goes with the URL's source; UCI's fills in where that has none
	let src = u.url ? 'setting' : st.acs?.url ? 'stock' : o.url ? 'olt' : d.url ? 'dhcp' : p.url ? 'preset' : null;
	let a = { setting: u, stock: st.acs, olt: o, dhcp: d, preset: p }[src] ?? {};
	let r = {
		ok: vid != null, error: vid != null ? null : 'no TR-069 VLAN: not set here, not in the stock settings, the OLT\'s (OMCI ME 340) or the ISP preset',
		source: {
			vlan: u.vlan ? 'setting' : st.mgmt ? 'stock' : o.vid ? 'olt' : p.vid ? 'preset' : null,
			acs: src,
			stock_error: s.ok ? null : s.error,
		},
		acs: {
			url: a.url ?? '',
			username: first(a.username, u.username) ?? '',
			password: first(a.password, u.password) ?? '',
		},
		connreq: {
			username: first(u.connreq_username, st.connreq?.username) ?? '',
			password: first(u.connreq_password, st.connreq?.password) ?? '',
			port: st.connreq?.port ?? 7547, path: st.connreq?.path ?? '/tr69',
		},
		periodic: { enable: st.periodic?.enable ?? true, interval: max(first(+u.interval || null, +st.periodic?.interval || null) ?? 3600, 60) },
		id: s.id ?? {},
		wans: st.wans ?? [],
		mgmt: st.mgmt,
	};
	if (r.ok && bad) {
		r.ok = false;
		r.error = 'the ACS URL set on the TR-069 page is not an http:// or https:// address';
	}
	let t = cloned_ont();
	if (t?.tr069_id) {
		// the cloned model's own TR-069 identity; the serial stays the OMCI one
		r.id = { ...t.tr069_id, serial: board_id().serial,
			hardware_version: t.hardware_version, software_version: t.software_version_0 };
	} else if (t) {
		r.id = {};
		r.ok = false;
		r.error = sprintf('the box answers the OLT as a %s, whose TR-069 identity is not known yet; not sending this board\'s own', t.name);
	} else {
		// the stock identity where the stock bank has one, else the board's own
		let b = board_id();
		for (let k, v in b)
			if (!r.id[k]) r.id[k] = v;
	}
	if (!r.mgmt && vid != null) {
		r.mgmt = { service: 'TR069', mode: 'Route', link: 'linkIP', addressing: '0', vlan_mode: 'TAG', vid,
			mtu: null, ifidx: 1, wan_index: 1, entry_index: 1, name: sprintf('1_TR069_R_VID_%d', vid) };
		push(r.wans, r.mgmt);
	}
	return r;
}

// Public, secret-free view for the web page.
function summary(r) {
	let v = stock.summary(r);
	v.source = r?.source;
	return v;
}

return { load, summary, mtd: stock.mtd };
