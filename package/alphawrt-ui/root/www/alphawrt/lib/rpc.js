// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * ubus over uhttpd's /ubus JSON-RPC, the uci reads on top of it, and the
 * login shared with LuCI.
 *
 * Shared login: LuCI's sysauth cookie is a ubus session id, and LuCI accepts
 * any session whose values hold a string "token" (its CSRF token) and a
 * username (dispatcher.uc session_retrieve). So after session.login we set a
 * token in our own session and write the cookie for /cgi-bin/luci/: Advanced
 * then opens without a second login. Checked on the box, 2026-10-27. The
 * other way round, the theme's menu-alphawrt.js stores LuCI's session under
 * KEY, so a login in Advanced opens the Simple UI too.
 */

const NULL_SID = '00000000000000000000000000000000';
const KEY = 'alphawrt-sid';
let sid = null, seq = 0;

try { sid = localStorage.getItem(KEY); } catch (e) {}

/* the session is gone: app.js asks for the password again (SESSION_LOST) */
export class AuthError extends Error {
	constructor() { super('You were logged out. Log in, then try again.'); }
}
/* no answer from the box at all: Wi-Fi off, laptop just woke up, box restarting */
export class OfflineError extends Error {
	constructor() { super('Can’t reach the box. Check that this device is connected to it, then try again.'); }
}
export const SESSION_LOST = 'alphawrt-session-lost';

/* ubus status codes (libubus) */
const UBUS = [ 'OK', 'Invalid command', 'Invalid argument', 'Method not found', 'Not found',
	'No data', 'Permission denied', 'Timeout', 'Not supported', 'Unknown error', 'Connection failed' ];

async function request(object, method, args, session, signal) {
	try {
		const res = await fetch('/ubus', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method: 'call', params: [ session || NULL_SID, object, method, args ] }),
			signal
		});
		return await res.json();
	}
	catch (e) { throw new OfflineError(); }
}

/* A refused call: is the session gone, or may this login just not make it?
 * Any live session may call session.access. One check for a burst of calls. */
let check = null;
const sessionLost = () => check ||= request('session', 'access', {}, sid).then(j => j.error?.code == -32002, () => false)
	.finally(() => { check = null; });

/* an AbortSignal that fires after ms */
export function within(ms) {
	const c = new AbortController();
	setTimeout(() => c.abort(), ms);
	return c.signal;
}

export async function call(object, method, args = {}, session = sid, signal) {
	const j = await request(object, method, args, session, signal);
	const [ code, data ] = j.result || [];
	/* -32002 "Access denied", or 6 from the call itself */
	if (j.error?.code == -32002 || code == 6) {
		if (session == sid && await sessionLost()) {
			dispatchEvent(new Event(SESSION_LOST));
			throw new AuthError();
		}
		throw new Error(`${object}.${method}: permission denied`);
	}
	if (j.error)
		throw new Error(`${object}.${method}: ${j.error.message}`);
	if (code != 0)
		throw new Error(`${object}.${method}: ${UBUS[code] || code}`);
	return data ?? {};
}

/* call(), but a missing object or failed call gives `fallback` (for optional
 * services). Not when the box didn't answer or wants a login: a page must not
 * read that as "no light" or "no settings". */
export const maybe = (object, method, args, fallback = {}) =>
	call(object, method, args, sid, within(20000)).catch(e => { if (e instanceof AuthError || e instanceof OfflineError) throw e; return fallback; });

export const loggedIn = () => !!sid;

function setCookie(value, maxAge) {
	const name = location.protocol == 'https:' ? 'sysauth_https' : 'sysauth_http';
	document.cookie = `${name}=${value}; path=/cgi-bin/luci/; SameSite=Strict${maxAge != null ? `; Max-Age=${maxAge}` : ''}${location.protocol == 'https:' ? '; Secure' : ''}`;
}

export async function login(password) {
	/* an hour without a call, as LuCI: ubus's own 5 minutes end while someone
	 * fills in Quick Setup, which makes no calls */
	const r = await call('session', 'login', { username: 'root', password, timeout: 3600 }, NULL_SID)
		.catch(e => { if (e instanceof OfflineError) throw e; return null; });
	if (!r?.ubus_rpc_session)
		return false;
	sid = r.ubus_rpc_session;
	const token = [ ...crypto.getRandomValues(new Uint8Array(16)) ].map(b => b.toString(16).padStart(2, '0')).join('');
	await call('session', 'set', { values: { token } }).catch(() => {});
	try { localStorage.setItem(KEY, sid); } catch (e) {}
	setCookie(sid);
	return true;
}

export async function logout() {
	await call('session', 'destroy', {}).catch(() => {});
	forget();
}

export function forget() {
	sid = null;
	try { localStorage.removeItem(KEY); } catch (e) {}
	setCookie('', 0);
}

/*
 * uci: load({ network, wireless }) style reads. get('network', 'wan', 'device'),
 * get('dhcp', '@dnsmasq[0]', 'server'), sections('network', 'device').
 */
const store = {};

export const uci = {
	async load(...configs) {
		await Promise.all(configs.map(c => maybe('uci', 'get', { config: c }, { values: {} })
			.then(r => { store[c] = r.values || {}; })));
	},
	sections(config, type) {
		return Object.values(store[config] || {})
			.filter(s => !type || s['.type'] == type)
			.sort((a, b) => a['.index'] - b['.index']);
	},
	get(config, section, option) {
		const m = /^@(.+)\[(-?\d+)\]$/.exec(section);
		const s = m ? this.sections(config, m[1]).at(+m[2]) : store[config]?.[section];
		return option ? s?.[option] : s;
	}
};

export const list = v => v == null ? [] : Array.isArray(v) ? v : String(v).split(/\s+/).filter(Boolean);

export const sessionId = () => sid;

/* a host hint's name without the local domain ("tv.lan" -> "tv") */
export const hintName = x => x?.name?.replace(/\..*$/, '');

/* MACs of the devices on the LAN ports (alphawrt.traffic now) the box knows an
 * IPv4 address of. One with its own fixed address has no DHCP lease to be found
 * by; what has no IPv4 address, such as a switch itself, isn't a device to list. */
export const cabled = (traffic, hints) => (traffic.ports || []).flatMap(p => p.macs.map(m => m.toUpperCase()))
	.filter(m => hints[m]?.ipaddrs?.length);

/* upload a file to the box through cgi-io (the same way LuCI's ui.uploadFile does) */
export async function upload(path, file) {
	const body = new FormData();
	body.append('sessionid', sid);
	body.append('filename', path);
	body.append('filemode', '0600');
	body.append('filedata', file);
	const r = await fetch('/cgi-bin/cgi-upload', { method: 'POST', body });
	if (r.status == 403) throw new AuthError('upload: access denied');
	if (!r.ok) throw new Error(`Upload failed (${r.status})`);
	return r.json();
}
