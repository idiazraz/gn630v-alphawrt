// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
// save() in lib/apply.js against a model of rpcd: what the page says has to be
// what the box did. Run: node ui/check-save.mjs [www/alphawrt folder]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const R = new URL(process.argv[2] ? `file://${process.argv[2]}/` : '../root/www/alphawrt/', import.meta.url);
/* a clock of its own: it only goes on when nobody has anything left to do, so nothing waits for real and every run is the same */
let now = 0, box, trace;
const timers = [], at = (ms, f) => { timers.push([ now + ms, f ]); }, wait = ms => new Promise(r => at(ms, r));
const tick = () => {
	const next = timers.reduce((a, t) => a && a[0] <= t[0] ? a : t, null);
	if (!next) return;
	timers.splice(timers.indexOf(next), 1);
	now = next[0];
	next[1]();
};
/* node finishes all promises between two of these */
(function run() { for (let i = 0; i < 200; i++) setImmediate(tick); setImmediate(run); })();
Date.now = () => now;
/* while the device sleeps its timers wait and requests get lost */
const asleep = () => box?.sleep && box.t != null && now - box.t > box.sleep[0] && now - box.t < box.sleep[1];
const awake = async () => { while (asleep()) await wait(box.t + box.sleep[1] - now); };
/* a tab in the background: its timers and answers wait until it's opened again, or for ever if it was closed */
let tab = 0;
const shut = {}, open = t => shut[t];
/* leave the tab as soon as its change is in. Gives back what opens it again */
const leave = async () => { while (!box.pending) await wait(20); let again; shut[tab++] = new Promise(r => { again = r; }); return again; };
globalThis.setTimeout = (f, ms, ...a) => { const t = tab; at(ms, async () => { await awake(); await open(t); f(...a); }); };
AbortSignal.timeout = ms => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };

const el = () => ({ setAttribute() {}, append() {}, addEventListener() {}, style: {}, classList: { add() {} }, close() {}, remove() {}, showModal() {}, replaceChildren() {} });
globalThis.document = { getElementById: el, createElement: el, createElementNS: el, body: el(), documentElement: { dataset: {} }, cookie: '' };
globalThis.location = { protocol: 'http:' };
const kv = { 'alphawrt-sid': 's' };
globalThis.localStorage = { getItem: k => kv[k] ?? null, setItem: (k, v) => { kv[k] = v; }, removeItem: k => { delete kv[k]; } };

/* rpcd: a change is staged, applied, then confirmed or undone; undone, it's staged again as it was, unless
 * its login has ended. While one waits for its confirm, another is refused, or without rollback answered
 * with OK and left staged, and the one that waits isn't undone any more. Reverts are refused then too.
 * staged: { login: { file: the values set, the last one counts } }. A file has one value here, and a "+" at its end for
 * every change somebody made in Advanced to something else in that file: '+' and a number, no two are the same */
const put = (v, x) => x[0] == '+' ? v + '+' : Array.isArray(x) ? x : x + /\+*$/.exec(v)[0];
const seen = (mine, c) => (mine[c] ?? []).reduce(put, box.live[c] ?? '');
/* the calls a login may use. Another one is answered like an ended login */
const acl = JSON.parse(readFileSync(new URL('../root/usr/share/rpcd/acl.d/alphawrt-ui.json', import.meta.url)))['alphawrt-ui'], may = [ ...acl.read.ubus.uci, ...acl.write.ubus.uci ];
const rpcd = {
	set: (a, mine) => { const v = seen(mine, a.config); if (put(v, a.values) != v) (mine[a.config] ??= []).push(a.values); return 0; },
	delete: () => 4,
	rollback: (a, mine, sid) => !box.pending ? 5 : box.pending.sid != sid ? 6 : (box.pending.undo(), 0),
	get: (a, mine) => [ 0, { values: { lan: { '.name': 'lan', v: seen(mine, a.config) } } } ],
	revert: (a, mine) => box.pending ? 6 : (delete mine[a.config], 0),
	changes: (a, mine) => [ 0, { changes: Object.fromEntries(Object.entries(mine).map(([ c, l ]) => [ c, l.map(v => [ 'set', 'x', JSON.stringify(v) ]) ])) } ],
	apply(a, mine, sid) {
		const b = box, old = { ...b.live }, was = structuredClone(mine);
		const id = { sid, undo: () => { b.pending = null; if (!id.stays) { b.live = old; if (b.staged[sid]) Object.assign(b.staged[sid], was); } } };
		if (b.pending) return a.rollback ? 6 : (b.pending.stays = true, 0);
		if (!Object.keys(mine).length) return 5;
		b.sent = true;
		Object.assign(b, { live: { ...old, ...last(mine) }, t: now, pending: a.rollback ? id : null });
		b.staged[sid] = {};
		if (!a.rollback) return 0;
		at(a.timeout * 1000, () => { if (b.pending == id) id.undo(); });
		return 0;
	},
	confirm: (a, mine, sid) => !box.pending ? 5 : box.pending.sid != sid ? 6 : (box.pending = null, 0)
};
const last = mine => Object.fromEntries(Object.keys(mine).map(c => [ c, seen(mine, c) ]));
/* a box with the login "s" */
const fresh = b => { kv['alphawrt-sid'] = 's'; box = { live: { network: 'old' }, net: quick, ...b, staged: { s: { ...b?.staged } } }; };
const quick = () => [ 20, 20 ];
/* a request on its way: how long it takes to get there and its answer to come back, or null: lost */
const trip = b => b.trip ? b.trip() : b.t == null ? [ 20, 20 ] : b.net(now - b.t) || [ 0, null ];   // the network can only go away once a change is in
globalThis.fetch = async (url, o) => {
	const asks = JSON.parse(o.body), calls = [ asks ].flat().map(c => c.params), [ sid, , method ] = calls[0], t = tab, b = box, [ there, back ] = trip(b), lost = () => { throw new TypeError('Failed to fetch'); };
	/* one kind of request { method: value }, or with a list one after the other. lost: it doesn't get there; mute: its answer
	 * doesn't come back; hung: nobody hears of either; late: it gets there after so many ms; slow: its answer takes so many ms */
	const how = k => { const x = b[k]?.[method]; return Array.isArray(x) ? x.shift() : x; }, late = how('late') ?? there, slow = how('slow') ?? back;
	const never = how('lost'), hung = how('hung'), mute = how('mute');
	if (back == null || never) {
		if (trace) console.log(`${now / 1000} s: ${method} fails at once`);
		lost();
	}
	let gone = false;
	const given = new Promise((_, no) => o.signal?.addEventListener('abort', () => { gone = true; no(new DOMException('', 'TimeoutError')); }));
	return Promise.race([ given, (async () => {
		await wait(late);
		/* given up before it got there: mostly the browser has closed the connection, but it may be on its way already.
		 * (Not a "set" or a "revert": save() can't do anything about one that comes after it has given up and tidied up) */
		if (gone && !b.stray?.(method)) return;
		const r = calls.map(([ , , m, a ], i) => b.staged[sid] && may.includes(m) ? { result: [ i && b.fail || rpcd[m](a, b.staged[sid], sid) ].flat() } : { error: { code: -32002, message: 'Access denied' } }), slept = asleep(), asked = now;
		if (trace) at(0, () => console.log(`${(asked - late) / 1000} s, there at ${asked / 1000}: ${JSON.stringify(calls.map(c => c.slice(2)))} -> ${JSON.stringify(r)}, back at ${(asked + slow) / 1000}`));
		if (hung) await new Promise(() => {});
		await wait(slow);
		await awake();
		await open(t);
		if (slept || asleep() || mute) lost();
		return { ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => Array.isArray(asks) ? r : r[0] };
	})() ]);
};

const { save } = await import(new URL('lib/apply.js', R)), { call } = await import(new URL('lib/rpc.js', R));
/* true: saved, false: undone, null: the page can't tell */
const told = (...a) => save(...a).catch(e => { if (e.unsure) return null; throw e; });
const cases = {
	'a fast box': [ quick, true ],
	'every answer takes 5 s': [ () => [ 100, 4900 ], true ],
	'the network is away for 9 s, held requests arrive late': [ t => t < 9000 ? [ 9000 - t, 50 ] : [ 20, 20 ], true ],
	'the first confirm gets through, its answer doesn’t': [ t => t < 4000 ? [ 50, 60000 ] : [ 20, 20 ], true ],
	'back just in time': [ t => t < 27000 ? null : [ 20, 20 ], true ],
	'back after the box undid it': [ t => t < 33000 ? null : [ 20, 20 ], false ],
	'held requests arrive after the box undid it': [ t => t < 31000 ? [ 31000 - t, 50 ] : [ 20, 20 ], false ],
	'never back': [ () => null, false, null, null ],
	'the first confirm gets through, its answer doesn’t, and never back': [ t => t < 4000 ? [ 50, 60000 ] : null, true, null, null ],
	'the phone locks right after Save, for a minute': [ quick, false, [ 1000, 61000 ] ],
	'the phone locks after the confirm': [ () => [ 20, 3000 ], true, [ 4500, 61000 ] ],
	'the answer gets lost, the phone locks, and its Wi-Fi needs 8 s to come back': [ t => t < 4500 ? [ 20, 400000 ] : t < 69000 ? null : [ 20, 20 ], true, [ 4500, 61000 ] ]
};
await Promise.resolve();
for (const [ name, [ net, want, sleep, says = want ] ] of Object.entries(cases)) {
	fresh({ net, sleep });
	const said = await told([ [ 'set', 'network', 'lan', 'new' ] ]);
	await wait(35000);
	const kept = box.live.network == 'new';
	assert.equal(kept, want, `${name}: the model itself`);
	assert.equal(said, says, `${name}: the page says ${said ? 'saved' : said == null ? 'it can’t tell' : 'undone'}, the box ${kept ? 'kept' : 'undid'} the change`);
	/* what the box undid stays undone when something else is saved */
	box.net = quick;
	box.sleep = null;
	await save([ [ 'set', 'dhcp', 'x', 'y' ] ]);
	assert.equal(box.live.network, want ? 'new' : 'old', `${name}: the next save brought the undone change back`);
}

/* the page is closed right after Save, before it could confirm */
fresh();
save([ [ 'set', 'network', 'lan', 'new' ] ]);
await leave();
await wait(35000);
assert.deepEqual([ box.live.network, box.staged.s.network ], [ 'old', [ 'new' ] ], 'closed page: the model itself');
assert.equal(await save([ [ 'set', 'dhcp', 'x', 'y' ] ]), true);
assert.deepEqual(box.live, { network: 'old', dhcp: 'y' }, 'the next save brought back the change of a closed page');

/* or half-way, before all of it was even staged */
fresh();
{
	const at = 'network', ops = [ [ 'set', at, 'lan', 'new' ], [ 'set', 'wireless', 'x', 'w' ] ];
	save(ops);
	while (!box.staged.s[at]) await wait(5);
	shut[tab++] = new Promise(() => {});
	await wait(1000);
	assert.deepEqual(box.staged.s, { network: [ 'new' ] }, 'closed half-way: the model itself');
	assert.equal(await save([ [ 'set', 'dhcp', 'x', 'y' ] ]), true);
	assert.deepEqual(box.live, { network: 'old', dhcp: 'y' }, 'half a save of a closed page went in with the next one');
}
/* or just when it goes in without the safety net, and that never gets there: what was unsaved in Advanced before stays */
fresh({ staged: { firewall: [ 'edit' ] }, late: { apply: 1e9 } });
save([ [ 'set', 'network', 'lan', 'new' ] ], { rollback: false });
await wait(1000);
shut[tab++] = new Promise(() => {});
box.late = null;
assert.equal(await save([ [ 'set', 'dhcp', 'x', 'y' ] ]), true);
assert.deepEqual(box.live, { network: 'old', firewall: 'edit', dhcp: 'y' }, 'a page closed during a save without the safety net');

/* closed and opened again within the 30 s: the page reaches the box, so the change stays, also before a save without the safety net */
for (const rollback of [ true, false ]) {
	fresh();
	save([ [ 'set', 'network', 'lan', 'new' ] ]);
	await leave();
	assert.equal(await save([ [ 'set', 'dhcp', 'x', 'y' ] ], { rollback }), true);
	await wait(35000);
	assert.deepEqual([ box.live, box.staged.s ], [ { network: 'new', dhcp: 'y' }, {} ], `opened again, rollback ${rollback}: the page says saved, the box didn't do it`);
}

/* something left unsaved in Advanced goes in with a save and cuts the page off: undone once, not with every save from then on */
fresh({ staged: { network: [ 'bad' ] }, net: t => t < 31000 ? null : [ 20, 20 ] });
assert.equal(await save([ [ 'set', 'dhcp', 'x', 'y' ] ]), false);
box.net = quick;
assert.equal(await save([ [ 'set', 'dhcp', 'x', 'y' ] ]), true);
assert.deepEqual(box.live, { network: 'old', dhcp: 'y' }, 'a change the box undid stays among the unsaved ones');

/* the same, and this device is away until the page gives up */
fresh({ staged: { network: [ 'bad' ] }, net: t => t < 60000 ? null : [ 20, 20 ] });
assert.equal(await told([ [ 'set', 'dhcp', 'x', 'y' ] ]), null);
box.net = quick;
assert.equal(await save([ [ 'set', 'dhcp', 'x', 'y' ] ]), true);
assert.deepEqual(box.live, { network: 'old', dhcp: 'y' }, 'what cut this device off goes in with every save');

/* the tab is in the background from right after Save, and something else happens to this login before it's back */
for (const [ name, meanwhile, want ] of [
	[ 'nothing', () => wait(35000), false ],
	[ 'another tab saves in time', () => save([ [ 'set', 'dhcp', 'x', 'y' ] ]), true ],
	[ 'another tab saves in time, and one of the settings again', () => save([ [ 'set', 'wireless', 'x', 'v' ] ]), true ],
	[ 'another tab saves after the box undid it', async () => { await wait(35000); await save([ [ 'set', 'dhcp', 'x', 'y' ] ]); }, false ],
	[ 'another tab’s change is waiting', async () => { await wait(35000); save([ [ 'set', 'dhcp', 'x', 'y' ] ]); while (!box.pending) await wait(20); }, false ],
	[ 'somebody else’s change is waiting', async () => { await wait(35000); box.pending = { sid: 'other' }; }, false ],
	[ 'its unsaved changes are reverted in Advanced', async () => { await wait(35000); box.staged.s = {}; }, false ],
	[ 'it has logged in again elsewhere', async () => { box.staged = { new: {} }; kv['alphawrt-sid'] = 'new'; }, false ]
]) {
	/* a list set to what it is already is staged all the same */
	fresh({ live: { network: 'old', firewall: [ 1 ] } });
	const said = save([ [ 'set', 'network', 'lan', 'new' ], [ 'set', 'firewall', 'x', [ 1 ] ], [ 'set', 'wireless', 'x', 'w' ] ]), back = await leave();
	await meanwhile();
	back();
	assert.equal(await said, want, `in the background, ${name}: the page says ${want ? 'undone' : 'saved'}`);
	if (box.pending?.sid == 'other') {
		box.pending = null;
		await save([ [ 'set', 'dhcp', 'x', 'y' ] ]);
	}
	await wait(35000);
	assert.equal(box.live.network, want ? 'new' : 'old', `in the background, ${name}: the model itself`);
	assert.equal(box.staged.s?.network, undefined, `in the background, ${name}: still among the unsaved ones`);
	/* back to the first login */
	fresh();
	await call('uci', 'changes').catch(() => {});
}

/* the connection drops just when the page takes the undone change off: no later save may bring it back */
fresh({ net: t => t < 33000 ? null : [ 20, 20 ], lost: { revert: true } });
assert.equal(await save([ [ 'set', 'network', 'lan', 'new' ] ]), false);
await assert.rejects(save([ [ 'set', 'dhcp', 'x', 'y' ] ]), /isn’t answering/);
Object.assign(box, { lost: null, net: quick });
assert.equal(await save([ [ 'set', 'dhcp', 'x', 'y' ] ]), true);
assert.deepEqual(box.live, { network: 'old', dhcp: 'y' }, 'an undone change came back after its revert got lost');

/* the apply gets lost, or only its answer does, with or without word of it, or it gets there late */
for (const [ how, want ] of [ [ { lost: { apply: true } }, false ], [ { mute: { apply: true } }, true ], [ { hung: { apply: true } }, true ], [ { late: { apply: 9000 } }, true ], [ { late: { apply: 70000 } }, false ] ]) {
	const name = `apply: ${JSON.stringify(how)}`;
	fresh(how);
	assert.equal(await save([ [ 'set', 'network', 'lan', 'new' ] ]), want, name);
	await wait(75000);
	assert.deepEqual([ box.live.network, box.staged.s ], [ want ? 'new' : 'old', {} ], `${name}: the model itself`);
}

/* what somebody leaves unsaved in Advanced later on isn't ours: it stays, and goes in with the next save as always */
for (const [ name, first ] of [
	[ 'after a save whose answer got lost', async () => {
		Object.assign(box, { mute: { apply: true } });
		await assert.rejects(save([ [ 'set', 'network', 'lan', 'new' ] ], { rollback: false }), /isn’t answering/);
	} ],
	[ 'after that, and nothing got through for a while', async () => {
		Object.assign(box, { mute: { apply: true }, net: () => null });
		await assert.rejects(save([ [ 'set', 'network', 'lan', 'new' ] ], { rollback: false }), /isn’t answering/);
	} ],
	[ 'after a page was closed and another one kept its change', async () => {
		save([ [ 'set', 'network', 'lan', 'new' ] ]);
		await leave();
		assert.equal(await save([ [ 'set', 'dhcp', 'x', 'y' ] ]), true);
	} ]
]) {
	fresh();
	await first();
	assert.equal(box.live.network, 'new', `${name}: the model itself`);
	Object.assign(box, { mute: null, net: quick });
	box.staged.s.network = [ 'edit' ];
	assert.equal(await save([ [ 'set', 'dhcp', 'x', 'z' ] ]), true);
	assert.deepEqual(box.live, { network: 'edit', dhcp: 'z' }, `${name}: an unsaved change of somebody else's is gone`);
}
/* also when this tab wakes up only then. It may say "undone" here (it can't tell), but takes nothing away */
fresh();
{
	const said = save([ [ 'set', 'network', 'lan', 'new' ] ]), back = await leave();
	assert.equal(await save([ [ 'set', 'dhcp', 'x', 'y' ] ]), true);
	box.staged.s.network = [ 'edit' ];
	back();
	await said;
	assert.deepEqual([ box.live.network, box.staged.s ], [ 'new', { network: [ 'edit' ] } ], 'a tab that woke up threw away an unsaved change that isn’t its own');
}
/* but on top of an undone change it goes with it */
fresh();
save([ [ 'set', 'network', 'lan', 'new' ] ]);
await leave();
await wait(35000);
box.staged.s.network.push('edit');
assert.equal(await save([ [ 'set', 'dhcp', 'x', 'y' ] ]), true);
assert.deepEqual(box.live, { network: 'old', dhcp: 'y' }, 'an undone change came back with an edit on top of it');

/* a save that never got in takes only its own changes off, not what was unsaved in Advanced before it */
for (const [ how, rollback ] of [ [ { lost: { apply: [ true ] } }, false ], [ { lost: { get: [ false, true ] } }, true ], [ { lost: { changes: [ false, true ] } }, true ], [ { lost: { set: [ true ] } }, true ] ]) {
	fresh({ staged: { firewall: [ 'edit' ] }, ...how });
	await assert.rejects(save([ [ 'set', 'network', 'lan', 'new' ] ], { rollback }), /isn’t answering/);
	assert.deepEqual([ box.live, box.staged.s ], [ { network: 'old' }, { firewall: [ 'edit' ] } ], `${JSON.stringify(how)}: after the failed save`);
	assert.equal(await save([ [ 'set', 'dhcp', 'x', 'y' ] ]), true);
	assert.deepEqual(box.live, { network: 'old', firewall: 'edit', dhcp: 'y' }, `${JSON.stringify(how)}: an unsaved change made in Advanced before a failed save is gone`);
}

/* the answer to the revert of an undone change takes its time, and the user tries again: it may not take off what goes in now */
for (const lost of [ false, true ]) for (let ms = 4000; ms < (lost ? 9000 : 6500); ms += 100) {
	fresh({ net: t => t < 33000 ? null : [ 150, 150 ], late: { revert: [ ms ] }, lost: { apply: [ lost ] } });
	const both = [ [ 'set', 'network', 'lan', 'new' ], [ 'set', 'dhcp', 'x', 'y' ] ];
	assert.equal(await save(both), false);
	box.net = () => [ 150, 150 ];
	assert.equal(await save(both), true);
	assert.deepEqual([ box.live, box.staged.s ], [ { network: 'new', dhcp: 'y' }, {} ], `a revert ${ms} ms late took off half of the next save${lost ? ', after a lost apply' : ''}`);
}

/* the apply gets there late, and the answers that were asked for meanwhile come even later */
for (let late = 3500; late < 36000; late += 500) for (const method of [ 'confirm', 'changes', 'get' ]) for (const ms of [ 500, 1500, 3500, 6000 ]) {
	const name = `apply ${late} ms late, answers to ${method} after ${ms} ms`;
	fresh({ late: { apply: [ late ] }, slow: { [method]: [ 20, 20, ...Array(30).fill(ms) ] } });
	const said = await told([ [ 'set', 'network', 'lan', 'new' ] ]);
	await wait(75000);
	assert.equal(box.live.network, said ? 'new' : 'old', `${name}: the page says ${said ? 'saved' : 'undone'}`);
	box.slow = null;
	await save([ [ 'set', 'dhcp', 'x', 'y' ] ]);
	assert.equal(box.live.network, said ? 'new' : 'old', `${name}: the next save brought it back`);
}

/* it gets there just when the page has waited long enough, although the browser had given it up: what the page says stays true, also after the next save */
for (const [ from, to, step, slow ] of [ [ 29900, 32600, 10 ], ...[ 4100, 4700, 5300, 5900 ].map(ms => [ 30000, 41000, 100, ms ]) ]) for (let late = from; late < to; late += step) {
	const name = `apply ${late} ms late${slow ? `, answers after ${slow} ms` : ''}`;
	fresh({ late: { apply: [ late ] }, slow: { changes: [ 20, 20, ...Array(slow ? 30 : 0).fill(slow) ] }, stray: () => true });
	const said = await told([ [ 'set', 'network', 'lan', 'new' ], [ 'set', 'dhcp', 'x', 'y' ] ]);
	box.slow = null;
	await wait(75000);
	assert.equal(await save([ [ 'set', 'system', 'x', 'z' ] ]), true);
	if (said != null) assert.deepEqual(box.live, said ? { network: 'new', dhcp: 'y', system: 'z' } : { network: 'old', system: 'z' }, `${name}: the page says ${said ? 'saved' : 'undone'}`);
}

/* the browser gave up on an apply, the page can't tell, and it gets there during the next try. (Right between two of its steps, for 40 ms
 * here, half of it goes in with the save after that: a limit) */
for (let late = 59700; late < 60500; late += 20) for (const lost of [ null, { get: [ 0, 0, 0, 0, 0, 0, true ] } ]) if (late < 59950 || late > 59980) {
	const name = `apply gets there during the next try, ${late}${lost ? ', which fails' : ''}`, both = [ [ 'set', 'network', 'lan', 'new' ], [ 'set', 'dhcp', 'x', 'y' ] ];
	fresh({ late: { apply: [ late ] }, stray: () => true, net: () => null, lost });
	box.trip = () => now - t0 < 1000 || now - t0 > 59900 ? [ 20, 20 ] : [ 0, null ];
	const t0 = now;
	assert.equal(await told(both), null, name);
	while (now - t0 < 60000) await wait(20);
	const said = await save(both).catch(e => e);
	Object.assign(box, { lost: null, trip: () => [ 20, 20 ] });
	await wait(75000);
	assert.equal(box.live.network, said === true ? 'new' : 'old', `${name}: the page says ${said}`);
	assert.equal(await save([ [ 'set', 'system', 'x', 'z' ] ]), true, name);
	assert.deepEqual(box.live, said === true ? { network: 'new', dhcp: 'y', system: 'z' } : { network: 'old', system: 'z' }, `${name}: the page says ${said}`);
}

/* the answer to an old question comes when the next save is under way: it may not touch that */
for (let slow = 4000; slow < 12000; slow += 50) {
	fresh({ lost: { apply: [ true ] }, slow: { changes: [ 20, 20, ...Array(12).fill(20), slow, slow - 2000 ] }, net: () => [ 60, 60 ], stray: () => true });
	const both = [ [ 'set', 'network', 'lan', 'new' ], [ 'set', 'dhcp', 'x', 'y' ] ];
	box.t = now;   // the model's network counts from here: every request takes 60 ms each way
	assert.equal(await told(both), false);
	assert.equal(await save(both), true);
	assert.deepEqual([ box.live, box.staged.s ], [ { network: 'new', dhcp: 'y' }, {} ], `an answer after ${slow} ms took off half of the next save`);
}

/* a step that gets no answer stops the save; an option that isn't there doesn't */
fresh({ lost: { delete: true } });
const both = [ [ 'set', 'network', 'lan', 'new' ], [ 'unset', 'network', 'lan', 'x' ] ];
await assert.rejects(save(both), /isn’t answering/);
assert.deepEqual([ box.live, box.staged.s ], [ { network: 'old' }, {} ], 'half a save went in');
box.lost = null;
assert.equal(await save(both), true);
assert.equal(box.live.network, 'new');
/* and nothing to change is fine too */
assert.equal(await save(both), true);

/* somebody else's change is waiting for its confirm */
for (const rollback of [ true, false ]) {
	fresh({ pending: { sid: 'other' } });
	await assert.rejects(save([ [ 'set', 'dhcp', 'x', 'y' ] ], { rollback }), /busy with another change/);
	assert.deepEqual([ box.staged.s, !!box.pending ], [ {}, true ], 'a refused save leaves its change behind, or takes the other one its safety net');
}

/* also when that starts just after this page has made sure nobody's is, and has to take off an undone one first */
fresh();
save([ [ 'set', 'network', 'lan', 'new' ] ]);
await leave();
await wait(35000);
{
	let n = 0;
	box.trip = () => { if (++n == 3) box.pending = { sid: 'other' }; return [ 20, 20 ]; };
	await assert.rejects(save([ [ 'set', 'dhcp', 'x', 'y' ] ]), /busy with another change/);
	box.pending = null;
	assert.equal(await save([ [ 'set', 'dhcp', 'x', 'y' ] ]), true);
	assert.deepEqual(box.live, { network: 'old', dhcp: 'y' }, 'an undone change came back because its revert was refused');
}

/* a list set to what it is already is a change to the box, but there's nothing to compare afterwards */
fresh({ live: { network: 'old', firewall: [ 1 ] }, net: t => t < 4000 ? [ 50, 60000 ] : [ 20, 20 ] });
assert.equal(await save([ [ 'set', 'firewall', 'x', [ 1 ] ] ]), true);

/* without the safety net it's only saved once the box has confirmed it too */
fresh({ fail: 7 });
await assert.rejects(save([ [ 'set', 'network', 'lan', 'new' ] ], { rollback: false }), /Timeout/);

/* and at random: requests and answers that are slow or get lost, the network away for a while, somebody else's change, another
 * tab, and changes left unsaved in Advanced before, during and after. What the page says has to be true in the end, nothing may
 * come back with a later save, and nobody else's change may get lost. RUNS=100000 for more, SEED=n to start there; with RUNS=1 it lists the requests */
const random = seed => () => {   // mulberry32
	let t = seed = seed + 0x6D2B79F5 | 0;
	t = Math.imul(t ^ t >>> 15, t | 1);
	t ^= t + Math.imul(t ^ t >>> 7, t | 61);
	return ((t ^ t >>> 14) >>> 0) / 2 ** 32;
};
const { save: tab2 } = await import(new URL('lib/apply.js?another-tab', R));
const result = p => p.then(ok => ok, e => e.unsure ? null : e), first = +process.env.SEED || 1, runs = +process.env.RUNS || 3000, tally = {};
let tabs = 0;
for (let seed = first; seed < first + runs; seed++) {
	trace = runs == 1;
	const r = random(seed), chance = p => r() < p, upto = ms => Math.round(r() * ms), t0 = now;
	const faults = chance(.3) ? 0 : r() * .4, slow = upto(12000), away = chance(.6) ? upto(40000) : Infinity, short = chance(.5), back = away + upto(short ? 8000 : 60000);
	const through = t => t > away && t < back ? back + upto(3000) : t;
	let good = false;
	timers.length = 0;
	fresh({ live: { network: 'old', firewall: 'f' }, stray: method => !good && ![ 'set', 'revert' ].includes(method) && chance(.5), trip: () => {
		if (good) return [ 20, 20 ];
		const t = now - t0;
		if (t > away && t < back && chance(.5)) return [ 0, null ];
		let there = upto(60), back2 = upto(60);
		if (chance(faults)) [ there, back2 ] = [ [ 0, null ], [ there, 1e6 ], [ 1e6, 20 ], [ upto(slow), back2 ], [ there, upto(slow) ], [ upto(slow), upto(slow) ] ][upto(5)];
		if (back2 == null) return [ 0, null ];
		const got = through(t + there);
		return [ got - t, through(got + back2) - got ];
	} });
	let edit = 0;
	const advanced = file => (box.staged.s[file] ??= []).push(`+${++edit}`), log = [];
	const before = chance(.3), other = chance(.1), second = !other && chance(.2), how = { rollback: chance(.8), timeout: chance(.2) ? 90 : 30 }, ops = [ [ 'set', 'network', 'lan', 'new' ], ...(chance(.5) ? [ [ 'set', 'dhcp', 'x', 'y' ] ] : []) ];
	if (before) advanced('firewall');
	if (other) at(upto(30000), () => { if (!box.pending) { const id = box.pending = { sid: 'other' }; at(upto(30000), () => { if (box.pending == id) box.pending = null; }); } });
	let said2;
	/* the other tab may start as soon as this one's change is in */
	if (second) (async () => { while (!box.sent) await wait(20); await wait(upto(45000)); if (good) return; tabs++; said2 = await result(tab2([ [ 'set', 'wireless', 'x', 'w' ] ])); })();
	const said = await result(save(ops, how)), took = now - t0;
	let last = said, after = null;
	if (chance(.3)) advanced(after = chance(.5) ? 'network' : 'firewall');
	if (said !== true && !second && chance(.4)) { await wait(upto(6000)); last = await result(save(ops, how)); }
	await wait(upto(30000));
	good = true;
	await wait(120000);
	const why = `seed ${seed}: the page said ${[ said, last, said2 ].map(x => x?.message ?? x).join(', ')}; ${JSON.stringify(box.live)}`, kept = box.live.network.startsWith('new');
	for (const x of [ said, last, said2 ]) if (x instanceof Error) assert.match(x.message, /isn’t answering|busy with another change/, why);
	if (last === true || last === false) assert.equal(kept, last, why);
	else if (how.rollback && last && said) assert.ok(!kept, `${why}: failed, but it went in`);
	if (said2 === true || said2 === false) assert.equal(!!box.live.wireless, said2, `${why}: the other tab`);
	if (!faults && !other && !second && (away == Infinity || short)) assert.ok(said || said === undefined, `${why}: undone for nothing`);
	assert.ok(took < (how.timeout + 170) * 1000, `${why}: took ${took / 1000} s`);
	assert.equal(await save([ [ 'set', 'system', 'x', 'z' ] ]), true, `${why}: a later save`);
	assert.equal(box.live.network.startsWith('new'), kept, `${why}: changed with a later save`);
	assert.deepEqual([ box.live.system, box.staged.s ], [ 'z', {} ], `${why}: left unsaved`);
	const edits = (before ? 1 : 0) + (after == 'firewall' ? 1 : 0);
	/* (a save the box undid takes what was unsaved in Advanced with it, also the other tab's) */
	if (said === true ? said2 === undefined || said2 === true : said && last && !second) assert.equal(box.live.firewall.length - 1, edits, `${why}: an unsaved change made in Advanced is gone`);
	const k = [ said, last ].map(x => x === true ? 'saved' : x === false ? 'undone' : x === null ? 'unsure' : 'failed').join(', then ');
	tally[k] = (tally[k] || 0) + 1;
}
if (process.env.RUNS) console.log(tally, `the other tab: ${tabs}`);
assert.ok(tabs || runs < 100, 'the other tab never ran');
console.log('save(): ok');
process.exit(0);
