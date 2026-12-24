// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
// Self-check for the line.js port: node ui/check-line.mjs (run from the package dir)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import line from '../root/www/alphawrt/lib/line.js';
import { uci, ip4Ok, ipOk, keptFor, call, login, sessionId, onLogout, upload, cabled } from '../root/www/alphawrt/lib/rpc.js';
import { online } from '../root/www/alphawrt/lib/online.js';
import { newer } from '../root/www/alphawrt/lib/update.js';

const nw = dbm => Math.pow(10, dbm / 10) * 1e6;
const ln = { counters: {}, thr: { sf: 5, sd: 9, rxMin: -28, rxMax: -8 }, history: [], events: [] };

let v = line.verdict({ state: 5, bosa_rx_power_nw: nw(-19.4) }, ln, 'combo', true);
assert.equal(v.level, 'ok');
assert.equal(v.text, 'Light -19.4 dBm, no line errors in the last 15 minutes.');

assert.equal(line.verdict({ state: 1, bosa_rx_power_nw: 0 }, ln, 'combo', false).title, 'No light from the fibre');
assert.equal(line.verdict({ state: 5, bosa_rx_power_nw: nw(-29) }, ln, 'combo', true).title, 'Light too weak');

const said = { ...ln, events: [ '2026-10-27 21:14:07 ISP says: Authentication failed' ] };
v = line.verdict({ state: 5, bosa_rx_power_nw: nw(-19.4) }, said, 'combo', false);
assert.equal(v.title, 'Fibre OK, the ISP refused the login');
assert.match(v.text, /at 2026-10-27 21:14:07, saying: "Authentication failed"/);

assert.equal(line.verdict({ state: 5, bosa_rx_power_nw: nw(-19.4), bosa_temperature_mc: 90000 }, ln, 'combo', true).text,
	'The optics are at 90 °C. Give the box more air.');
console.log('line.js port: ok');

/* "now" is the box's latest sample, not the browser clock (a bridge-mode box is often a day behind) */
const t0 = Date.now() / 1000 - 30 * 3600;
const hist = { ...ln, history: [ [ t0, 5, nw(-19), null, null, null, 0, 0, 0, 0, 0, 0 ], [ t0 + 600, 5, nw(-19), null, null, null, 0, 0, 3, 0, 0, 0 ] ],
	counters: { hec_uncorrectable: 5, hec_corrected_1bit: 0, hec_corrected_2bit: 0, rx_crc_errors: 0, bip_errors: 0, lof: 0 } };
assert.equal(line.now(hist), t0 + 600);
assert.equal(line.errors(hist, 900).hecu, 5, 'counts errors on the box clock even when the browser is 30 h ahead');
console.log('line.js box clock: ok');

/* CRC errors with BIP 0 over counted frames: damaged before the fibre, not a fibre fault */
const crc = { ...ln, history: [ [ t0, 5, nw(-18), null, null, null, 0, 0, 0, 0, 0, 0, 0, 0, null, null, 1000 ] ],
	counters: { hec_uncorrectable: 0, hec_corrected_1bit: 0, hec_corrected_2bit: 0, rx_crc_errors: 40, bip_errors: 0, lof: 0, rx_frames: 501000 } };
v = line.verdict({ state: 5, bosa_rx_power_nw: nw(-18) }, crc, 'combo', true);
assert.equal(v.title, 'Clean fibre, frames failing their checksum');
assert.match(v.text, /^40 frames .*\(BIP 0 over 500000 frames/);
/* the same CRC with BIP errors is still a line fault */
v = line.verdict({ state: 5, bosa_rx_power_nw: nw(-18) }, { ...crc, counters: { ...crc.counters, bip_errors: 1e6 } }, 'combo', true);
assert.notEqual(v.title, 'Clean fibre, frames failing their checksum');
console.log('line.js clean-fibre CRC: ok');

/* the internet is down: only a PPPoE line has a login to check */
const box = files => { globalThis.fetch = async (u, o) => ({ ok: true, headers: new Headers({ 'content-type': 'application/json' }),
	json: async () => ({ result: [ 0, { values: files[JSON.parse(o.body).params[3].config] } ] }) }); };
const wan = async proto => {
	box({ network: { wan: { proto } } });
	await uci.load('network');
	return line.verdict({ state: 5, bosa_rx_power_nw: nw(-19.4) }, ln, 'combo', false).title;
};
assert.equal(await wan('pppoe'), 'Fibre OK, Internet login failed');
assert.equal(await wan('dhcp'), 'Fibre OK, no Internet address yet');
console.log('line.js login advice: ok');

for (const [ tag, have, is ] of [ [ 'v0.7.1', '0.7.0', true ], [ 'v0.7.0', '0.7.0', false ], [ 'v0.7.0', '0.7.0-test8', true ], [ 'v0.7.0', '0.7.1-test1', false ],
	[ 'v0.10.0', '0.9.3', true ], [ 'v0.6.9', '0.7.0', false ], [ 'nightly', '0.7.0', false ], [ 'v0.8.0', undefined, false ] ])
	assert.equal(newer(tag, have), is, `${tag} against ${have}`);
console.log('update.js versions: ok');

/* what dnsmasq would refuse to start with */
for (const ip of [ '192.168.1.50', '8.8.8.8', '10.0.0.0', '255.255.255.255' ]) assert(ip4Ok(ip) && ipOk(ip), ip);
for (const ip of [ '8.8.8.888', '300.1.1.1', '192.168.01.50', '1.2.3', '1.2.3.4.5', '1.2.3.4.', '.1.2.3.4', '1.2.3.4\n', '1..2.3', '1234', '1:2', ':', '1:::::2', '::1]/[::1', '8.8.8.8#53', 'nas', '' ])
	assert(!ip4Ok(ip) && !ipOk(ip), JSON.stringify(ip));
for (const ip of [ '::1', '2606:4700:4700::1111', 'FE80::1' ]) assert(!ip4Ok(ip) && ipOk(ip), ip);
box({ dhcp: { a: { '.type': 'host', name: 'nas', mac: [ 'aa:bb:cc:00:00:01' ], ip: '192.168.1.50' } } });
await uci.load('dhcp');
assert.equal(keptFor('192.168.1.50', 'AA:BB:CC:00:00:02')?.name, 'nas');
assert.equal(keptFor('192.168.1.50', 'AA:BB:CC:00:00:01'), undefined, 'its own address');
assert.equal(keptFor('192.168.1.51', 'AA:BB:CC:00:00:02'), undefined);
console.log('rpc.js addresses: ok');

/* Advanced has its own copy of the verdict (LuCI can't load modules): the same line must get the same words on both */
String.prototype.format = function(...a) { return this.replace(/%(?:\.(\d))?([sdf%])/g, (m, p, t) => t == '%' ? t : t == 's' ? a.shift() : (+a.shift()).toFixed(t == 'd' ? 0 : p ?? 6)); };
const luci = new Function('baseclass', 'rpc', 'uci', '_', 'L', readFileSync(new URL('../../luci-app-alphawrt/htdocs/luci-static/resources/alphawrt/line.js', import.meta.url), 'utf8'))(
	{ extend: o => o }, { declare: () => () => {} }, uci, s => s, { toArray: x => x == null ? [] : [ x ].flat() });
let n = 0;
for (const [ device, proto ] of [ [ 'pon0', 'pppoe' ], [ 'lan1', 'dhcp' ], [ 'wan', 'dhcp' ] ]) for (const setup of [ '', 'combo', 'router', 'bridge', 'halfbridge' ]) {
	box({ network: { wan: { '.name': 'wan', device, proto }, halfbridge: { '.name': 'halfbridge', device: 'lan2' } }, alphawrt: { setup: { '.name': 'setup', '.type': 'setup', mode: setup } } });
	await uci.load('network', 'alphawrt');
	assert.deepEqual(luci.mode(), line.mode(), `mode, WAN on ${device}, set up as ${setup}`);
	for (const state of [ 1, 5, 7 ]) for (const dbm of [ -40, -29, -26, -19, -5 ]) for (const up of [ true, false ]) for (const temp of [ 45, 90 ])
		for (const c of [ {}, { hec_uncorrectable: 5 }, { rx_crc_errors: 40 }, { rx_crc_errors: 40, bip_errors: 1e6 }, { bip_errors: 9 }, { lof: 2 } ]) {
			const args = [ { state, bosa_rx_power_nw: nw(dbm), bosa_temperature_mc: temp * 1000 }, { ...crc, events: up ? [] : said.events, counters: { ...crc.counters, rx_crc_errors: 0, ...c } }, line.mode()[0], up ];
			assert.deepEqual({ ...luci.verdict(...args) }, { ...line.verdict(...args) }, `verdict for ${JSON.stringify(args)}`);
			n++;
		}
}
console.log(`Advanced says the same: ok (${n} line states)`);

/* on or only known: a lease alone doesn't count */
const T = { ports: [ { port: 'lan1', macs: [ 'aa:00:00:00:00:01' ] } ] }, M = { aps: [
	{ online: true, ip: '192.168.1.2', clients: [ { mac: 'aa:00:00:00:00:02' } ], down: [ 'aa:00:00:00:00:03' ] },
	{ online: false, ip: '192.168.1.3', clients: [ { mac: 'aa:00:00:00:00:04' } ], down: [ 'aa:00:00:00:00:05' ] } ] };
let on = online(T, M, [ 'aa:00:00:00:00:06' ]);
assert.deepEqual([ 1, 2, 3, 4, 5, 6, 7 ].map(i => on(`AA:00:00:00:00:0${i}`, `192.168.1.10${i}`)), [ true, true, true, false, false, true, false ]);
assert.deepEqual([ '192.168.1.2', '192.168.1.3', '203.0.113.5', undefined ].map(ip => on('AA:00:00:00:00:09', ip)), [ true, false, false, false ], 'an online access point, one that is off, an old lease, a blocked device that is away');
on = online(T, {}, [], { address: '100.72.3.4' });
assert.deepEqual([ '100.72.3.4', '192.168.100.120', '192.168.1.9' ].map(ip => on('AA:00:00:00:00:09', ip)), [ true, true, false ], 'half-bridge: the router, a laptop on its port, an old lease');
assert.equal(online({ ports: [], flows: [ 'aa:00:00:00:00:09' ] }, {}, [])('AA:00:00:00:00:09', '192.168.1.9'), true, 'all its traffic in hardware');
on = online({}, {}, []);
assert.deepEqual([ '192.168.1.9', undefined ].map(ip => on('AA:00:00:00:00:09', ip)), [ true, false ], 'the ports are not known');
assert.deepEqual(cabled(T, { 'AA:00:00:00:00:01': { ipaddrs: [ '192.168.1.50' ] } }), [ 'AA:00:00:00:00:01' ]);
assert.deepEqual(cabled(T, {}), [], 'a switch');
console.log('devices that are on: ok');

/* the login ends while a page asks three things at once: app.js hears it once. It goes on with a newer login from another tab, if there is one */
const kv = {}, answer = a => { globalThis.fetch = async () => ({ ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => a }); };
globalThis.localStorage = { getItem: k => kv[k] ?? null, setItem: (k, v) => { kv[k] = v; }, removeItem: k => { delete kv[k]; } };
globalThis.document = { cookie: '' };
globalThis.location = { protocol: 'http:' };
let heard = 0;
onLogout(() => heard++);
answer({ result: [ 0, { ubus_rpc_session: 'old' } ] });
assert.equal(await login('x'), true);
kv['alphawrt-sid'] = 'newer';
answer({ error: { code: -32002, message: 'Access denied' } });
const ask = () => Promise.allSettled([ 1, 2, 3 ].map(() => call('system', 'board'))).then(a => assert.ok(a.every(r => r.status == 'rejected')));
await ask();
assert.deepEqual([ heard, sessionId(), kv ], [ 1, 'newer', { 'alphawrt-sid': 'newer' } ], 'a newer login is there');
await ask();
assert.deepEqual([ heard, sessionId(), kv ], [ 2, null, {} ], 'no login left');
/* an upload the box refused is answered with 200 */
const ok = globalThis.fetch;
globalThis.fetch = async (url, o) => /upload/.test(url) ? { ok: true, json: async () => ({ message: 'Unable to write file', failure: [ 28, 'No space' ] }) } : ok(url, o);
await assert.rejects(upload('/tmp/x', new Blob([ 'x' ])), /logged out/);
answer({ result: [ 0, {} ] });
const up = globalThis.fetch;
globalThis.fetch = async (url, o) => /upload/.test(url) ? { ok: true, json: async () => ({ message: 'Unable to write file', failure: [ 28, 'No space' ] }) } : up(url, o);
await assert.rejects(upload('/tmp/x', new Blob([ 'x' ])), /Unable to write file/);
console.log('rpc.js ended login: ok');
