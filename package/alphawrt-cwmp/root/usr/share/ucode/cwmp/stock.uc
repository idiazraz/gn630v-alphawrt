// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Ken Marfilla
// Copyright (C) 2026 Razman Zaidi
// cwmp/stock.uc: the TR-069 (CWMP) settings and DeviceId of the stock
// firmware, read from the stock partitions AlphaWRT never writes.
//
//   romfile (gzip XML)   <Cwmp><Entry>: ACS URL and credentials, connection
//                        request, periodic inform, data model (CwmpTR181);
//                        <GPON><ONU>: serial; <Wan>: the WAN connections,
//                        including the TR069 management connection
//   reservearea          production-line block: ProductClass and OUI, the
//                        64-byte fields 0x80 and 0x40 before the serial
//   kernel (bank A)      HDR2 firmware header: customer software version
//
// Manufacturer and HardwareVersion live in bank A's
// /usr/etc/deviceParaStatic.conf, inside an LZMA squashfs the AlphaWRT kernel
// cannot mount, so they are constants here.
//
// load() only accepts the shape that has been tested: a TR-098 data model and
// a TR069 WAN entry that is tagged, routed and DHCP-addressed. Anything else
// returns ok: false with the reason, and the client stays off.

'use strict';

let fs = require('fs');

const MANUFACTURER = 'SKYWORTH';
const HARDWARE_VERSION = 'V1.0';

function mtd(name) {
	for (let l in split(fs.readfile('/proc/mtd') ?? '', '\n')) {
		let m = match(l, /^mtd([0-9]+): [0-9a-f]+ [0-9a-f]+ "([^"]+)"/);
		if (m && m[2] == name) return '/dev/mtd' + m[1] + 'ro';
	}
	return null;
}

function unesc(s) {
	s = replace(s ?? '', /&lt;/g, '<');
	s = replace(s, /&gt;/g, '>');
	s = replace(s, /&quot;/g, '"');
	s = replace(s, /&apos;/g, "'");
	return replace(s, /&amp;/g, '&');
}

function attrs(tag) {
	let a = {};
	for (let m in match(tag, /([A-Za-z0-9_]+)="([^"]*)"/g) ?? [])
		a[m[1]] = unesc(m[2]);
	return a;
}

function section(xml, name) {
	let i = index(xml, '<' + name + '>');
	if (i < 0) return null;
	let j = index(substr(xml, i), '</' + name + '>');
	return j < 0 ? null : substr(xml, i, j);
}

// attributes of the first <tag .../> inside <name>
function entry(xml, name, tag) {
	let s = section(xml, name);
	let m = s ? match(s, regexp('<' + tag + '[0-9]*[[:space:]]([^>]*)/?>')) : null;
	return m ? attrs(m[1]) : {};
}

function printable(s) {
	let m = match(s ?? '', /^([ -~]+)/);
	return m ? m[1] : '';
}

function read_romfile() {
	let dev = mtd('romfile');
	if (!dev) return null;
	let p = fs.popen(sprintf("gunzip -c < '%s' 2>/dev/null", dev));
	let xml = p.read('all');
	p.close();
	return length(xml) ? xml : null;
}

// Note: reading all 2 MB of reservearea takes about 4.5 s on the NAND, so
// the result is kept in RAM for the boot (it never changes)
const PB_CACHE = '/tmp/cwmp/production.json';

function production_block(serial) {
	let dev = mtd('reservearea');
	if (!dev || !serial) return {};
	let c = json(fs.readfile(PB_CACHE) || 'null');
	if (c?.serial == serial) return c.pb;
	let f = fs.open(dev);
	let d = f.read('all');
	f.close();
	let i = index(d, serial), pb = {};
	if (i >= 0x80) {
		let pc = printable(substr(d, i - 0x80, 64));
		let oui = printable(substr(d, i - 0x40, 64));
		pb = {
			product_class: length(pc) ? pc : null,
			oui: match(oui, /^[0-9A-F]{6}$/s) ? oui : null,
		};
	}
	fs.mkdir('/tmp/cwmp');
	let w = fs.open(PB_CACHE, 'w', 0600);
	if (w) { w.write(sprintf('%J', { serial, pb })); w.close(); }
	return pb;
}

function bank_a_version() {
	let dev = mtd('kernel');
	if (!dev) return null;
	let f = fs.open(dev);
	let h = f.read(256);
	f.close();
	if (substr(h, 0, 4) != 'HDR2') return null;
	// NUL-separated fields: build string (7.3.x_vNNN), customer version, model.
	// Regexes stop at NUL, so split first.
	for (let fld in split(h, '\0')) {
		let v = trim(printable(fld));
		if (match(v, /^V[0-9]+(\.[0-9]+)+$/s)) return v;
	}
	return null;
}

// The stock WAN connections: one per <Entry> under each <PVCn> in <Wan>.
function wans(xml) {
	let s = section(xml, 'Wan');
	if (!s) return [];
	let out = [];
	for (let m in match(s, /<Entry[0-9]*[[:space:]]([^>]*)\/?>/g) ?? []) {
		let a = attrs(m[1]);
		if (a.Active != 'Yes' || !a.ServiceList) continue;
		push(out, {
			service: a.ServiceList,
			mode: a.WanMode,              // Route | Bridge
			link: a.LinkMode,             // linkIP | linkPPP
			addressing: a.ISP,            // 0 DHCP, 1 static, 2 PPPoE, 3 bridge
			vlan_mode: a.VLANMode,
			vid: +(a.VLANID ?? '0'),
			mtu: +(a.MTU ?? '0') || null,
			ifidx: +(a.IFIdx ?? '0'),
			wan_index: +(a.tr69_wanidx ?? '0'),
			entry_index: +(a.tr69_entryidx ?? '0'),
			// the stock connection name: <IFIdx>_<service>_<R|B>_VID_<vlan>
			name: sprintf('%d_%s_%s_VID_%d', +(a.IFIdx ?? '0'), a.ServiceList, substr(a.WanMode ?? '?', 0, 1), +(a.VLANID ?? '0')),
		});
	}
	return out;
}

// Returns { ok, error, acs, connreq, periodic, id, wans, mgmt }
function load() {
	let xml = read_romfile();
	if (!xml) return { ok: false, error: 'cannot read the stock romfile' };
	let c = entry(xml, 'Cwmp', 'Entry');
	let g = entry(xml, 'GPON', 'ONU');
	let serial = g.SerialNumber ?? '';
	let pb = production_block(serial);
	let w = wans(xml);
	let mgmt = filter(w, (x) => x.service == 'TR069')[0];
	let r = {
		ok: true, error: null,
		acs: { url: c.acsUrl ?? '', username: c.acsUserName ?? '', password: c.acsPassword ?? '' },
		connreq: {
			username: c.conReqUserName ?? '', password: c.conReqPassword ?? '',
			port: +(c.conReqPort ?? '7547') || 7547, path: c.conReqPath ?? '/tr69',
		},
		periodic: { enable: (c.periodActive ?? 'Yes') == 'Yes', interval: +(c.periodInterval ?? '3600') || 3600 },
		id: {
			manufacturer: MANUFACTURER,
			oui: pb.oui ?? '',
			product_class: pb.product_class ?? '',
			serial,
			model: pb.product_class ?? '',
			hardware_version: HARDWARE_VERSION,
			software_version: bank_a_version() ?? '',
		},
		wans: w,
		mgmt,
	};
	let fail = (e) => { r.ok = false; r.error = e; return r; };
	if (c.CwmpTR181 != 'No')
		return fail('the stock data model is TR-181; only TR-098 is supported');
	let missing = filter(['acs.url', 'acs.username', 'id.oui', 'id.product_class', 'id.serial', 'id.software_version'],
		(k) => { let p = split(k, '.'); return r[p[0]][p[1]] == ''; });
	if (length(missing))
		return fail('missing from stock: ' + join(', ', missing));
	if (!mgmt)
		return fail('the stock firmware has no TR069 WAN connection');
	if (mgmt.mode != 'Route' || mgmt.link != 'linkIP' || mgmt.addressing != '0' || mgmt.vlan_mode != 'TAG' || mgmt.vid < 1 || mgmt.vid > 4094)
		return fail(sprintf('unsupported stock TR069 connection (%s %s, addressing %s, VLAN %s %d); only tagged, routed DHCP is supported',
			mgmt.mode, mgmt.link, mgmt.addressing, mgmt.vlan_mode, mgmt.vid));
	return r;
}

// Public, secret-free view for the LuCI page.
function summary(r) {
	return {
		ok: r?.ok ?? false, error: r?.error,
		acs: { url: r?.acs?.url, username: r?.acs?.username },
		connreq: { username: r?.connreq?.username, port: r?.connreq?.port, path: r?.connreq?.path },
		periodic: r?.periodic,
		id: r?.id,
		mgmt: r?.mgmt ? { vid: r.mgmt.vid, mtu: r.mgmt.mtu, name: r.mgmt.name } : null,
	};
}

return { load, summary, mtd };
