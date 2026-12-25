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

/* the login ended: an hour without a request, or the box restarted. Whoever
 * asked, and whatever it does with the error, app.js asks for the password, or
 * goes on with the newer login if there is one from another tab or Advanced */
export class AuthError extends Error { constructor() { super(sid ? 'You’ve logged in again somewhere else. Please try that once more.' : 'You’ve been logged out. Log in again.'); } }
let ended = () => {};
export const onLogout = f => { ended = f; };
const loggedOut = session => {
	if (session && session == sid) {
		let now = null;
		try { now = localStorage.getItem(KEY); } catch (e) {}
		if (now && now != sid) sid = now;
		else forget();
		ended();
	}
	return new AuthError();
};
/* no answer at all: the box is restarting, or this device left its network */
export class NetError extends Error {}

/* gives up on a request after so many ms. (AbortSignal.timeout() needs iOS 16) */
export const limit = ms => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };

/* the box's own time, in epoch seconds: without Internet its clock can be days off, and its records with it */
let skew = 0;
export const boxNow = () => (Date.now() + skew) / 1000;
export const readClock = () => fetch('/alphawrt/favicon.svg', { method: 'HEAD', cache: 'no-store' })
	.then(r => { skew = Date.parse(r.headers.get('date')) - Date.now() || 0; }, () => {});

/* ubus status codes (libubus) */
const UBUS = [ 'OK', 'Invalid command', 'Invalid argument', 'Method not found', 'Not found',
	'No data', 'Permission denied', 'Timeout', 'Not supported', 'Unknown error', 'Connection failed' ];

/* and: [ object, method, args ] for the box to do right after it, in the same request, so nothing gets in between */
export async function call(object, method, args = {}, session = sid, and) {
	const ask = (...what) => ({ jsonrpc: '2.0', id: ++seq, method: 'call', params: [ session || NULL_SID, ...what ] });
	let j;
	try {
		const res = await fetch('/ubus', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(and ? [ ask(object, method, args), ask(...and) ] : ask(object, method, args)),
			/* settings answer at once. An answer that got lost can keep a page waiting for minutes */
			signal: object == 'uci' ? limit(20000) : null
		});
		/* the box always answers 200 and JSON; another router at this address doesn't */
		if (!res.ok || !/json/.test(res.headers.get('content-type'))) throw new TypeError(res.status);
		j = await res.json();
		if (and) j = j.find(r => r.error || r.result[0]) || j[0];
	}
	catch (e) { throw e instanceof SyntaxError ? e : new NetError('The box isn’t answering.'); }
	/* -32002 "Access denied": no session, or it expired */
	if (j.error)
		throw j.error.code == -32002 ? loggedOut(session) : new Error(`${object}.${method}: ${j.error.message}`);
	const [ code, data ] = j.result;
	if (code != 0)
		throw new Error(`${object}.${method}: ${UBUS[code] || code}`);
	return data ?? {};
}

/* call(), but a missing object or failed call gives `fallback` (for optional
 * services). No answer says nothing about the service, so that still throws. */
export const maybe = (object, method, args, fallback = {}) =>
	call(object, method, args).catch(e => { if (e instanceof AuthError || e instanceof NetError) throw e; return fallback; });

export const loggedIn = () => !!sid;

function setCookie(value, maxAge) {
	const name = location.protocol == 'https:' ? 'sysauth_https' : 'sysauth_http';
	document.cookie = `${name}=${value}; path=/cgi-bin/luci/; SameSite=Strict${maxAge != null ? `; Max-Age=${maxAge}` : ''}${location.protocol == 'https:' ? '; Secure' : ''}`;
}

export async function login(password) {
	/* an hour, as Advanced settings: the default of 5 minutes ran out during Quick Setup */
	const r = await call('session', 'login', { username: 'root', password, timeout: 3600 }, NULL_SID).catch(e => { if (e instanceof NetError) throw e; return null; });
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

/* an empty-password login only works while root has no password */
export async function noPassword() {
	const probe = await call('session', 'login', { username: 'root', password: '' }, NULL_SID).catch(() => null);
	if (probe?.ubus_rpc_session) call('session', 'destroy', {}, probe.ubus_rpc_session).catch(() => {});
	return !!probe?.ubus_rpc_session;
}

/* a WAN address nobody outside can reach: private, or shared by the provider (CGNAT, 100.64.0.0/10) */
export const natted = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip);
/* and not by the provider: this box is plugged into another router */
export const routerInFront = ip => natted(ip) && !/^100\./.test(ip) && uci.get('alphawrt', 'setup', 'mode') == 'router';

/*
 * Addresses typed by hand. Strict, because one bad address in its settings,
 * or one address kept for two devices, stops dnsmasq: no DNS and no DHCP
 * for the whole network. ipOk also takes IPv6, as the browser reads it.
 */
export const ip4Ok = ip => /^((25[0-5]|(2[0-4]|1\d|[1-9]|)\d)\.?\b){4}$/.test(ip);
const num = ip => ip.split('.').reduce((n, o) => n * 256 + +o, 0) | 0;
/* this box's address and whether an address is on its network; needs uci 'network' loaded */
export const lanIp = () => String(list(uci.get('network', 'lan', 'ipaddr'))[0] || '').split('/')[0];
export const onLan = ip => {
	const p = String(list(uci.get('network', 'lan', 'ipaddr'))[0] || '').split('/')[1];
	return !((num(ip) ^ num(lanIp())) & (p ? -1 << 32 - p : num(uci.get('network', 'lan', 'netmask') || '255.255.255.0')));
};
export const ipOk = ip => {
	try { return ip4Ok(ip) || (/^[0-9a-f:]+$/i.test(ip) && !!new URL(`http://[${ip}]/`)); }
	catch (e) { return false; }
};
/* a full host name in lower case (home.example.com), as ddns_name_ok in the box's backend reads it */
export const hostOk = n => n.length < 254 && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+(?=[^.]*[a-z])[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(n);
/* what the box says about its dynamic DNS name; null on a build without ddns-scripts */
export const ddnsStatus = () => maybe('alphawrt', 'ddns_status', {}, null).then(st => st?.installed ? st : null);
/* the other device this address is already kept for, if any */
export const keptFor = (ip, mac) => uci.sections('dhcp', 'host').find(s => s.ip == ip && !list(s.mac).some(m => m.toUpperCase() == mac));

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
	const r = await fetch('/cgi-bin/cgi-upload', { method: 'POST', body }).catch(() => { throw new NetError('The box isn’t answering.'); });
	if (!r.ok) throw new Error(`Upload failed (${r.status})`);
	const up = await r.json();
	/* a refused or failed upload is a 200 too. If it's because the login has ended, this next call says so */
	if (up.failure) {
		await call('system', 'board');
		throw new Error(`Upload failed: ${up.message}`);
	}
	return up;
}
