// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * Saving uci changes. ops: [ 'set', config, section, values ] |
 * [ 'unset', config, section, option ] | [ 'add', config, type, values, name? ] |
 * [ 'remove', config, section ].
 *
 * With rollback (the default) the box undoes the change by itself if this
 * page can't confirm it within 30 s, as LuCI's Save & Apply does: nothing
 * can lock you out. Wi-Fi saves pass rollback: false, because a browser on
 * the Wi-Fi it just changed can never confirm, and the user has the new
 * name and password on screen.
 */
import { call, maybe, limit, sessionId, AuthError, NetError } from './rpc.js';
import { busy, toast } from './ui.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
/* a request caught by the restart of the box's network can hang for minutes */
const soon = p => Promise.race([ p, sleep(4000).then(() => { throw new NetError('The box isn’t answering.'); }) ]);

/* this login's unsaved changes: { settings file: list of changes } */
const unsaved = async () => Object.fromEntries(Object.entries((await call('uci', 'changes')).changes || {}).filter(([ , c ]) => c.length));
/* a mark for such a list, to know it again: its length and a checksum, because there are passwords in it */
const mark = list => `${list.length}:${[ ...JSON.stringify(list) ].reduce((n, c) => (n * 31 + c.charCodeAt()) & 0xffffff, 0)}`;
/* which of these files ({ file: mark }) have the marked changes among the unsaved ones, whatever came after them. No mark: any change */
const still = async files => { const now = await unsaved(); return Object.keys(files).filter(f => now[f] && (!files[f] || mark(now[f].slice(0, parseInt(files[f]))) == files[f])); };
/* take them off. The box refuses that while anybody's change waits for its confirm */
const drop = async files => {
	for (const config of await still(files))
		await call('uci', 'revert', { config }).catch(e => { if (e instanceof AuthError || e instanceof NetError || /Permission denied/.test(e.message)) throw e; });
};
/* and for good. They got there only just now, and wait? Then the box undoes them, and they are among the unsaved ones again */
const off = async files => {
	do await drop(files);
	while (await call('uci', 'rollback').then(() => true, e => { if (!/No data|Permission denied/.test(e.message)) throw e; }));
};
/* the part of that which may still be under way when a save is over */
let tidying = Promise.resolve();
/* an apply of this page got no answer: it can still get there */
let loose = false;
const tidy = p => { tidying = Promise.allSettled([ tidying, p ]); return p; };

/* the files of a save that is running, and its login. Still noted when that login
 * saves again? Then the page was closed half-way, or lost the box for good */
const RUNNING = 'alphawrt-saving';
let mynote;
/* an empty one only takes the place of this page's own: another tab may have noted its save since */
const note = files => { try { if (Object.keys(files).length || localStorage.getItem(RUNNING) == mynote) localStorage.setItem(RUNNING, mynote = JSON.stringify([ sessionId(), files ])); } catch (e) {} };
const noted = () => { try { const [ sid, files ] = JSON.parse(localStorage.getItem(RUNNING)); return sid == sessionId() ? files : {}; } catch (e) { return {}; } };

/* the settings in these files as this login sees them. A section without a name of its own can get another number when it's saved */
const states = async files => Object.fromEntries(await Promise.all(files.map(async config => [ config,
	JSON.stringify(Object.values((await call('uci', 'get', { config }).catch(e => { if (/: Not found/.test(e.message)) return {}; throw e; })).values || {})
		.map(s => ({ ...s, '.index': 0, '.name': s['.anonymous'] ? '' : s['.name'] }))) ])));

/* true: it stays. false: the box undid it. Throws when it didn't go in, or, with e.unsure, when nobody can tell */
export async function save(ops, { rollback = true, timeout = 30, what = 'Saving your settings' } = {}) {
	const configs = [ ...new Set(ops.map(o => o[1])) ], login = sessionId();
	/* rpcd has room for one unconfirmed change and refuses a second one. (An apply without rollback it answers with OK then,
	 * does nothing, and never undoes the first one. So without rollback the confirm goes along with it) */
	const taken = e => { throw /Permission denied/.test(e.message) ? new Error('The box is still busy with another change. Try again in a minute or two.') : e; };
	const b = busy(what, rollback ? `If this page can’t reach the box afterwards, the old settings come back by themselves within ${timeout} seconds.` : 'Devices on Wi-Fi reconnect in a few seconds.');
	try {
		/* a revert that is still on its way would take off what this save stages */
		await tidying;
		/* a change of this login still waits (its page was closed)? This page reaches the box, so it stays */
		const settle = () => call('uci', 'confirm').catch(e => /No data/.test(e.message) || taken(e));
		await settle();
		/* and one the box has undone since would go in with this save */
		await drop(noted()).catch(taken);
		const was = await states(configs);
		/* what to take off if this goes wrong: until we know better, whatever is in these files */
		let ours = Object.fromEntries(configs.map(f => [ f, '' ]));
		note(ours);

		let mine, want, sent, answered = false;
		try {
			for (const [ op, config, section, arg, name ] of ops) {
				if (op == 'set') {
					try {
						await call('uci', 'set', { config, section, values: arg });
					} catch (e) {
						if (name && String(e.message || '').includes('Not found')) {
							await call('uci', 'add', { config, type: name, name: section, values: arg });
						} else {
							throw e;
						}
					}
				}
				else if (op == 'unset') await maybe('uci', 'delete', { config, section, option: arg });   // not there: fine
				else if (op == 'add') await call('uci', 'add', { config, type: section, values: arg, ...(name ? { name } : {}) });
				else if (op == 'remove') await call('uci', 'delete', { config, section });
			}
			/* everything that goes in now, also what this login has left unsaved in Advanced */
			mine = Object.fromEntries(Object.entries(await unsaved()).map(([ f, list ]) => [ f, mark(list) ]));
			/* every value was already what it is set to, or it's by a change that waits */
			if (!Object.keys(mine).length) {
				await settle();
				note({});
				return true;
			}
			ours = Object.fromEntries(Object.entries(mine).filter(([ f ]) => configs.includes(f)));
			want = await states(Object.keys(mine));
			/* undone, all of it is among the unsaved ones again */
			note(rollback ? mine : ours);
			sent = Date.now();
			const going = call('uci', 'apply', { rollback: true, timeout }, undefined, rollback ? null : [ 'uci', 'confirm', {} ]);
			going.then(() => { answered = true; }, e => { loose ||= e instanceof NetError; });
			/* no answer: it may have gone in all the same, the questions below tell */
			await (rollback ? soon(going) : going).catch(e => rollback && e instanceof NetError || taken(e));
		}
		catch (e) {
			/* take off what we staged, so the next save starts clean. No answer to that either? Then it's noted, and that save does it.
			 * Limit: a step or revert that got no answer in 20 s can still get there after this, and then counts for the next save */
			if (!(e instanceof AuthError)) {
				note(ours);
				/* (off() would also undo a change made in Advanced that waits for its confirm) */
				await (loose ? off : drop)(ours).then(() => note({}), () => {});
			}
			throw e;
		}
		if (!rollback) {
			note({});
			return true;
		}

		const changed = Object.keys(mine).filter(f => want[f] != was[f]);
		/* did it stay? null: can't tell yet, 0: it didn't, and it's off already */
		let ok = null;
		/* has the change got there? null: not yet, false: not in time */
		let there = null;
		const ask = async () => {
			const inTime = Date.now() - sent < timeout * 1000;
			/* a confirm says nothing before that: the apply was answered, or it's no longer among the unsaved ones */
			if (there == null) {
				const gone = answered || !(await still(mine)).length;
				there ??= gone || (inTime ? null : false);
			}
			/* an answer that comes when it's all over has nothing to do any more */
			if (there == null || ok != null) return null;
			if (!there) {
				await tidy(off(mine));
				return 0;
			}
			/* OK, asked for in time: it stays. Anything else ("No data", or "Permission denied" while somebody else's change
			 * waits, or an OK after the time ran out, which was for another page's change): nothing of ours is left to confirm */
			if (await call('uci', 'confirm').then(() => inTime, e => { if (/No data|Permission denied/.test(e.message)) return false; throw e; })) return true;
			/* undone, it's among the unsaved ones again. Another page may have taken it off there since: then the settings
			 * aren't what they were going to be. A list set to what it was already counts as a change, but tells nothing here */
			if ((await still(mine)).length) return false;
			const is = await states(Object.keys(mine));
			/* another login since: nobody can confirm it any more */
			return sessionId() == login && (!changed.length || changed.some(f => is[f] == want[f]));
		};
		/* services restart first; then confirm, or the box rolls back. Ask again after 4 s without an answer, and take
		 * whichever answer comes. The box gets 20 s more to answer, and the time this device sleeps doesn't count */
		for (let left = (timeout + 20) * 1000; ok == null && left > 0;) {
			const t = Date.now();
			await sleep(2000);
			/* the question before this one may have been answered by now */
			try { if (ok == null) await soon(ask().then(yes => { ok ??= yes; })); }
			catch (e) { if (e instanceof AuthError && !sessionId()) throw e; }
			left -= Math.min(Math.abs(Date.now() - t), 6000);
		}
		if (ok == null) {
			ok = 0;
			throw Object.assign(new NetError('The box isn’t answering, so this page can’t tell if the change stayed. Reload it once this device is back on its network.'), { unsure: true });
		}
		/* undone: off the unsaved ones, or the next save of anything brings it back. Not possible now? Then it stays noted, and that save does it */
		await (ok === false ? soon(tidy(drop(mine))) : Promise.resolve()).then(() => note({}), () => {});
		return !!ok;
	}
	finally { b.close(); }
}

/* the box was asked to restart, or to install firmware or a backup: wait for it, then
 * reload. It goes down while it answers, so most answers say nothing. Only an ended login,
 * or exit code 1 (refused, or a backup that didn't go in), mean that it isn't going to */
export async function awaitReconnect(b, asked, first = 30000) {
	const no = await Promise.race([ sleep(first), new Promise(stop => asked.then(r => r.code == 1 && stop(new Error(r.stderr)), e => e instanceof AuthError && stop(e))) ]);
	if (no) {
		b.close();
		if (!(no instanceof AuthError)) toast('bad', `That didn’t work: ${no.message}`);
		return;
	}
	for (;;) {
		try {
			const r = await fetch(`/alphawrt/favicon.svg?${Date.now()}`, { cache: 'no-store', signal: limit(5000) });
			if (r.ok) return location.reload();
		} catch (e) {}
		b.text('Still waiting for the box to come back…');
		await sleep(5000);
	}
}
