// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Ken Marfilla
// Copyright (C) 2026 Razman Zaidi
// Checks cwmp/config.uc's source order and OMCI / option 43 decoding.
// Run by run.sh under host ucode with the stubs.
'use strict';
let fs = require('fs');
const FX = getenv('CWMP_FIXTURE');
function hexs(s) { return hexenc(s); }
function pad(s, n) { while (length(s) < n) s += chr(0); return s; }
function load(fx, opt43) {
	fs.writefile(FX, sprintf('%J', fx));
	if (opt43 != null) fs.writefile('/tmp/cwmp/opt43', opt43); else fs.unlink('/tmp/cwmp/opt43');
	// fresh module each time: fixture is read at require time
	return require('cwmp.config').load();
}
let fails = 0;
function check(name, got, want) {
	if (got !== want) { fails++; print(sprintf('FAIL %s: got %J want %J\n', name, got, want)); }
	else print(sprintf('ok   %s\n', name));
}
fs.mkdir('/tmp/cwmp');

// 1. nothing anywhere: waits, no VLAN
let r = load({});
check('no source: ok false', r.ok, false);

// 2. OLT: ME 340 TCI 209 -> ME 137 0x0101 -> ME 157 0x0102 (URL across 2 parts) + ME 148 0x0103
let url = 'http://acs.example.net:7547/cwmp/a-long-path';
let me340 = hexs(chr(0, 0x01, 0x01, 0x00, 209));          // admin, ptr 0x0101, TCI 209
let me137 = hexs(chr(0x01, 0x03, 0x01, 0x02));            // security 0x0103, address 0x0102
let me157 = hexs(chr(2) + pad(substr(url, 0, 25), 25) + pad(substr(url, 25), 25));
let me148 = hexs(chr(1) + pad('acsuser', 25) + pad('acspass', 25));
let mib = [
	{ class_id: 340, entity_id: 0, data: me340 }, { class_id: 137, entity_id: 257, data: me137 },
	{ class_id: 157, entity_id: 258, data: me157 }, { class_id: 148, entity_id: 259, data: me148 },
];
r = load({ xpon: { mib } });
check('olt: ok', r.ok, true);
check('olt: vlan', r.mgmt?.vid, 209);
check('olt: url', r.acs.url, url);
check('olt: username', r.acs.username, 'acsuser');
check('olt: password', r.acs.password, 'acspass');
check('olt: source', r.source.acs, 'olt');
check('olt: synthetic mgmt wan', r.wans[0]?.name, '1_TR069_R_VID_209');

// 3. UCI (preset) wins over the OLT
r = load({ xpon: { mib }, uci: { cwmp: { main: { '.type': 'cwmp', vlan: '500', url: 'https://mine/acs' } } } });
check('uci: vlan wins', r.mgmt.vid, 500);
check('uci: url wins', r.acs.url, 'https://mine/acs');
check('uci: no olt login with own url', r.acs.username, '');

// 4. DHCP option 43, TR-069 sub-options (1 = URL), VLAN from the preset
let u43 = 'http://dhcp-acs/x';
r = load({ uci: { cwmp: { main: { '.type': 'cwmp', vlan: '209' } } } }, hexs(chr(2, 3) + 'ABC' + chr(1, length(u43)) + u43));
check('opt43 tlv: url', r.acs.url, u43);
check('opt43 tlv: source', r.source.acs, 'dhcp');

// 5. option 43 as a bare URL
r = load({ uci: { cwmp: { main: { '.type': 'cwmp', vlan: '209' } } } }, hexs('http://bare/acs'));
check('opt43 bare: url', r.acs.url, 'http://bare/acs');

// 6. VLAN known, no URL anywhere: ok (cwmp-net can bring up DHCP), URL empty
r = load({ uci: { cwmp: { main: { '.type': 'cwmp', vlan: '209' } } } });
check('vlan only: ok', r.ok, true);
check('vlan only: no url', r.acs.url, '');

// 7. ISP preset: last source for VLAN and URL; the OLT's VLAN still wins
fs.writefile(getenv('CWMP_ISP_JSON'), sprintf('%J', [ { id: 'unifi', tr069_vlan: 209, tr069_url: 'http://acs.isp/x' } ]));
let setup = { alphawrt: { setup: { '.type': 'setup', isp: 'unifi' } } };
r = load({ uci: setup });
check('preset: vlan', r.mgmt?.vid, 209);
check('preset: url', r.acs.url, 'http://acs.isp/x');
check('preset: source', r.source.acs, 'preset');
r = load({ uci: setup }, hexs('http://from-dhcp/acs'));
check('preset: dhcp url wins', r.acs.url, 'http://from-dhcp/acs');
r = load({ uci: setup, xpon: { mib } });
check('preset: olt vlan wins', r.mgmt.vid, 209);
check('preset: olt url+login win', r.acs.username, 'acsuser');

// 7b. an address that could carry anything else to curl counts as none
let evil = [ "http://acs/x'$(id>/tmp/cwmp/owned)'", 'http://acs/x"', 'http://acs/`id`', 'http://acs/ x', "http://acs/x\noutput = /tmp/cwmp/owned", 'http://acs/\\', 'file:///etc/shadow', '-o/tmp/x' ];
for (let e in evil) {
	r = load({ uci: setup }, hexs(chr(1, length(e)) + e));
	check(sprintf('bad dhcp url %J: next source', e), r.acs.url, 'http://acs.isp/x');
	r = load({ uci: { ...setup, cwmp: { main: { '.type': 'cwmp', url: e } } } });
	check(sprintf('bad url on the page %J: waits', e), r.ok, false);
	check('  and never used', r.acs.url == e, false);
}
for (let e in [ 'http://acs', 'https://acs.example.net:7547/cwmp/a?b=1&c=%20d', 'http://10.0.0.1:80?x', 'http://acs_1.example.net/a|b^c' ]) {
	r = load({ uci: setup }, hexs(chr(1, length(e)) + e));
	check('good url kept: ' + e, r.acs.url, e);
}
r = load({ uci: setup }, hexs(chr(1, 14) + " http://acs/x\n"));
check('blanks around an address are cut off', r.acs.url, 'http://acs/x');
for (let i, want in { '-5': 60, '1': 60, 'x': 3600, '0': 3600, '7200': 7200 }) {
	r = load({ uci: { ...setup, cwmp: { main: { '.type': 'cwmp', interval: i } } } });
	check(`interval ${i}`, r.periodic.interval, want);
}

// 8. cloned ONT model: its TR-069 identity, or none at all when not known
fs.writefile(getenv('CWMP_ONT_JSON'), sprintf('%J', [
	{ name: 'Huawei X', vendor_id: 'HWTC', equipment_id: 'HGX', hardware_version: 'H1', software_version_0: 'S1', tr069_id: null },
	{ name: 'Known Y', vendor_id: 'ABCD', equipment_id: 'Y1', hardware_version: 'H2', software_version_0: 'S2',
	  tr069_id: { manufacturer: 'Y Corp', oui: '00AABB', product_class: 'Y1', model: 'Y1' } } ]));
let xp = (v, e) => ({ xpon: { main: { '.type': 'agent', vendor_id: v, equipment_id: e, serial: v + '12345678' } } });
let vl = { cwmp: { main: { '.type': 'cwmp', vlan: '209' } } };
r = load({ uci: { ...vl, ...xp('HWTC', 'HGX') } });
check('clone, id unknown: not ok', r.ok, false);
check('clone, id unknown: no board id', r.id.manufacturer, null);
r = load({ uci: { ...vl, ...xp('ABCD', 'Y1') } });
check('clone, id known: ok', r.ok, true);
check('clone, id known: manufacturer', r.id.manufacturer, 'Y Corp');
check('clone, id known: OMCI serial', r.id.serial, 'ABCD12345678');
check('clone, id known: sw', r.id.software_version, 'S2');
r = load({ uci: { ...vl, ...xp('CWTC', 'GN630V') } });
check('own board: ok', r.ok, true);

fs.unlink('/tmp/cwmp/opt43');
exit(fails ? 1 : 0);
