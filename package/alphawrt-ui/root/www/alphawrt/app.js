// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * App shell: login, the hash router (#/home, #/wifi …), the sidebar (laptop)
 * and dock (phone), and the page lifecycle. Each page is an ES module in
 * pages/ exporting { title, render(main, ctx) }; render may return a function
 * that runs every 5 s while the page is open and the tab is visible.
 */
import { h, icon, logo, alert, toast, MODES } from './lib/ui.js';
import { call, login, logout, loggedIn, onLogout, uci, readClock, AuthError, NetError } from './lib/rpc.js';

const LUCI = '/cgi-bin/luci/';
/* [ id, label, icon, group ]: the menu is grouped so the everyday pages come first */
const NAV = [
	[ 'home', 'Home', 'home' ],
	[ 'wifi', 'Wi-Fi', 'wifi' ],
	[ 'devices', 'Devices', 'devices' ],
	[ 'speedtest', 'Speed test', 'speed' ],
	[ 'fibre', 'Fibre', 'fibre', 'Connection' ],
	[ 'network', 'Network', 'globe', 'Connection' ],
	[ 'mesh', 'Mesh', 'mesh', 'Connection' ],
	[ 'pihole', 'Pi-hole', 'block', 'Extras' ],
	[ 'vpn', 'VPN', 'vpn', 'Extras' ],
	[ 'tether', 'Mobile', 'mobile', 'Extras' ],
	[ 'phone', 'Phone', 'phone', 'Extras' ],
	[ 'homelab', 'Home lab', 'box', 'Extras' ],
	[ 'system', 'System', 'system', 'This box' ]
];
/* menu items with a small heading before each new group */
const grouped = (list, item) => list.flatMap((n, i) => [
	n[3] && n[3] != list[i - 1]?.[3] && h('li', { class: 'menu-title pt-4 pb-1 text-xs' }, n[3]),
	item(n)
]);
const DOCK = [ 'home', 'wifi', 'devices', 'more' ];
const PAGES = [ 'home', 'fibre', 'wifi', 'devices', 'mesh', 'network', 'system', 'homelab', 'vpn', 'phone', 'tether', 'pihole', 'speedtest', 'setup' ];

const app = document.getElementById('app');
let shown = 0;

/* the Phone page only on boards with a TEL port (alphawrt-voice sets alphawrt.board.voice),
 * Mobile only with a USB port (92_alphawrt_tether sets alphawrt.board.usb) */
/* no Fibre page where the fibre isn't used: Router mode (WAN on a port) and mesh AP */
const noFibre = () => [ 'router', 'ap' ].includes(uci.get('alphawrt', 'setup', 'mode'));
/* no Network page on a mesh AP: address, DHCP, DNS, login and forwards are the main box's */
const noNetwork = () => uci.get('alphawrt', 'setup', 'mode') == 'ap';
const nav = () => NAV.filter(n => (n[0] != 'fibre' || !noFibre()) && (n[0] != 'network' || !noNetwork()) && (n[0] != 'phone' || uci.get('alphawrt', 'board', 'voice') == '1') && (n[0] != 'tether' || uci.get('alphawrt', 'board', 'usb') == '1') && (n[0] != 'wifi' || hasWifi())
	/* the Mesh page needs Wi-Fi, and has nothing to show in bridge mode */
	&& (n[0] != 'mesh' || hasWifi() && uci.get('alphawrt', 'setup', 'mode') != 'bridge'));
/* the Wi-Fi page only on boards with a radio (the GN630E has none); the dock shows Fibre in its place */
const hasWifi = () => uci.sections('wireless', 'wifi-device').length > 0;
const dock = () => hasWifi() ? DOCK : DOCK.map(id => id == 'wifi' ? (noNetwork() ? 'system' : noFibre() ? 'network' : 'fibre') : id);

/* light/dark: Auto (follow the system), Light, Dark; stored per browser and
 * shared with LuCI's header button (same key, same origin) */
const THEMES = { '': [ 'Auto', 'auto' ], light: [ 'Light', 'sun' ], dark: [ 'Dark', 'moon' ] }, NEXT = { '': 'light', light: 'dark', dark: '' };
const getTheme = () => { try { return localStorage.getItem('alphawrt-theme') || ''; } catch (e) { return ''; } };
function themeButton(cls) {
	const draw = b => b.replaceChildren(icon(THEMES[getTheme()][1]), h('span', { class: cls ? null : 'sr-only' }, `Theme: ${THEMES[getTheme()][0]}`));
	const b = h('button', { type: 'button', 'data-theme-button': '', class: cls || 'btn btn-ghost btn-sm btn-square', title: 'Light or dark', onclick: () => {
		const t = NEXT[getTheme()];
		try { t ? localStorage.setItem('alphawrt-theme', t) : localStorage.removeItem('alphawrt-theme'); } catch (e) {}
		if (t) document.documentElement.dataset.theme = t == 'dark' ? 'alphawrt-dark' : 'alphawrt';
		else delete document.documentElement.dataset.theme;
		document.querySelectorAll('[data-theme-button]').forEach(x => x.dispatchEvent(new Event('redraw')));
	} });
	b.addEventListener('redraw', () => draw(b));
	draw(b);
	return b;
}

function route() {
	const page = (location.hash.match(/^#\/([\w-]+)/) || [])[1] || 'home';
	return page == 'fibre' && noFibre() || page == 'network' && noNetwork() ? 'home' : page;
}

/* the sidebar's top line: which box this is, its mode, and whether it's online */
let board = null;
async function boxLine(el) {
	const mode = uci.get('alphawrt', 'setup', 'mode') || 'combo';
	const [ b, wan ] = await Promise.all([ board ||= call('system', 'board').catch(() => { board = null; return {}; }),
		mode == 'bridge' || mode == 'ap' ? null : call('network.interface', 'status', { interface: 'wan' }).catch(() => null) ]);
	const model = (b.model || '').replace(/^\S+\s+/, ''), short = (MODES[mode] || mode).replace(/ \(.*/, '');
	el.replaceChildren(h('span', {}, [ model, short ].filter(Boolean).join(' · ')),
		wan ? h('span', { class: wan.up ? 'text-success' : 'text-warning' }, ' · ● ', wan.up ? 'online' : 'offline') : '');
}

function shell(page, main) {
	const link = ([ id, label, ic ], cls) => h('a', { href: `#/${id}`, class: cls, 'aria-current': id == page ? 'page' : null }, icon(ic), label);
	const who = h('div', { class: 'text-xs opacity-60 mt-1 min-h-4' });
	boxLine(who);
	const quiet = 'inline-flex items-center gap-1 opacity-70 hover:opacity-100';
	return h('div', { class: 'lg:flex' },
		h('aside', { class: 'hidden lg:flex flex-col w-60 shrink-0 h-dvh sticky top-0 bg-base-200 border-r border-base-300 px-3 py-5' },
			h('a', { href: '#/home', class: 'block px-3 mb-5' }, logo('h-8 w-auto'), who),
			h('ul', { class: 'menu w-full gap-0.5 p-0 text-[0.95rem] overflow-y-auto flex-nowrap' }, grouped(nav(), n => h('li', {}, link(n, n[0] == page ? 'menu-active' : null)))),
			h('div', { class: 'mt-auto pt-4 px-3 flex flex-wrap gap-x-4 gap-y-1 text-sm' },
				themeButton(quiet),
				h('a', { href: LUCI, class: quiet }, 'Advanced'),
				h('a', { href: '#/logout', class: quiet }, 'Log out'))),
		h('div', { class: 'flex-1 min-w-0' },
			h('header', { class: 'lg:hidden sticky top-0 z-10 flex items-center h-14 px-4 bg-base-100 border-b border-base-300' },
				h('a', { href: '#/home' }, logo('h-7 w-auto')),
				h('a', { href: '#/setup', class: 'btn btn-ghost btn-sm ml-auto text-primary' }, icon('wand'), 'Quick Setup'),
				h('span', { class: '-mr-2' }, themeButton())),
			main),
		h('nav', { class: 'dock lg:hidden bg-base-100 border-t border-base-300', 'aria-label': 'Main' }, dock().map(id => {
			const [ , label, ic ] = NAV.find(n => n[0] == id) || [ 'more', 'More', 'more' ];
			const on = id == page || (id == 'more' && !dock().includes(page));
			return h('a', { href: `#/${id}`, class: on ? 'dock-active text-primary' : null, 'aria-current': on ? 'page' : null },
				icon(ic), h('span', { class: 'dock-label' }, label));
		})));
}

/* the password form; done runs once the box has accepted it */
function loginForm(title, text, done) {
	const pw = h('input', { type: 'password', name: 'password', class: 'grow min-w-0', autocomplete: 'current-password', autofocus: true });
	const error = h('div'), btn = h('button', { class: 'btn btn-primary' }, 'Log in');
	const form = h('form', { class: 'card bg-base-100 border border-base-300 w-full max-w-sm' },
		h('div', { class: 'card-body gap-4' },
			logo('h-9 w-auto self-center mb-2'),
			h('h1', { class: 'text-xl font-bold text-center' }, title),
			text && h('p', { class: 'text-sm opacity-80' }, text),
			h('fieldset', { class: 'fieldset' },
				h('legend', { class: 'fieldset-legend' }, 'Password'),
				h('label', { class: 'input w-full' }, pw,
					h('button', { type: 'button', class: 'btn btn-ghost btn-xs btn-square -mr-2', 'aria-label': 'Show or hide password',
						onclick: () => { pw.type = pw.type == 'password' ? 'text' : 'password'; } }, icon('eye', 'size-4'))),
				h('p', { class: 'label text-xs whitespace-normal' }, 'The same password as Advanced settings and SSH (user “root”).')),
			error, btn));
	form.addEventListener('submit', async e => {
		e.preventDefault();
		btn.classList.add('btn-disabled');
		const ok = await login(pw.value).catch(e => e.message);
		btn.classList.remove('btn-disabled');
		if (ok === true) return done();
		error.replaceChildren(h('div', { role: 'alert', class: 'alert alert-error alert-soft text-sm' }, icon('bad'), ok ? `${ok} Try again in a moment.` : 'That password didn’t work.'));
		pw.select();
	});
	return form;
}

const loginView = () => h('main', { class: 'min-h-dvh grid place-items-center p-4' }, loginForm('Log in to this box', null, () => {
	sessionStorage.removeItem('alphawrt-setup-offered');	// each login offers Quick Setup until it's done
	start().catch(fail);
}));

/* what is typed on the page and not saved yet stays when the login ends: then
 * the password is asked over it. On Quick Setup most choices are buttons, so
 * there everything counts; its first run keeps the answers by itself. */
let drawn = false, typed = false, asking = null;
document.addEventListener('input', () => { typed = true; });
const unsaved = () => drawn && (route() == 'setup' ? uci.get('alphawrt', 'setup', 'done') == '1' : typed);
function askAgain() {
	const at = location.hash;
	asking = h('dialog', { class: 'modal' }, h('div', { class: 'modal-box p-0 max-w-sm' },
		loginForm('You’ve been logged out', 'Log in, then save again: what you typed is still here.', () => {
			asking.remove();
			asking = null;
			if (location.hash != at) show();
		})));
	/* it stays until the login: a browser lets a page refuse the first Esc (or Back on a phone), not the second */
	asking.addEventListener('cancel', e => e.preventDefault());
	asking.addEventListener('close', e => e.target.isConnected && e.target.showModal());
	document.body.append(asking);
	asking.showModal();
}

/* More (phone): everything the dock has no room for */
const more = {
	title: 'More',
	render(main) {
		main.append(h('h1', { class: 'text-2xl font-bold' }, 'More'),
			h('ul', { class: 'menu w-full bg-base-100 rounded-box border border-base-300 text-base' },
				grouped(nav().filter(n => !dock().includes(n[0])), ([ id, label, ic ]) => h('li', {}, h('a', { href: `#/${id}` }, icon(ic), label))),
				h('li', {}, h('a', { href: LUCI }, icon('external'), 'Advanced settings (LuCI)')),
				h('li', {}, h('a', { href: '#/logout' }, icon('logout'), 'Log out'))));
	}
};

/* a page not built yet: send the user to the LuCI equivalent */
const later = (title, path) => ({
	title,
	render(main) {
		main.append(h('h1', { class: 'text-2xl font-bold' }, title),
			h('div', { class: 'card bg-base-100 border border-base-300' }, h('div', { class: 'card-body' },
				h('p', {}, 'This page is coming to the simple pages soon. Until then it’s in Advanced settings.'),
				h('div', { class: 'card-actions' }, h('a', { href: LUCI + path, class: 'btn btn-primary btn-sm' }, `Open ${title} in Advanced`, icon('external', 'size-4'))))));
	}
});
const LATER = {};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const noAnswer = () => alert('warn', 'The box isn’t answering', 'Trying again every few seconds…');
const wentWrong = e => h('div', { role: 'alert', class: 'alert alert-error alert-soft' }, icon('bad'), `Something went wrong: ${e.message}`);

/* no answer while a page was being drawn: wait for the box, then load all of it
 * again (it may come back with other firmware) */
async function waitForBox(main, mine) {
	main.prepend(noAnswer());
	while (mine == shown) {
		await sleep(5000);
		const up = await Promise.race([ call('system', 'board').then(() => true, e => !(e instanceof NetError)), sleep(8000) ]);
		if (up && mine == shown) return location.reload();
	}
}

/* run the page's refresh every 5 s, one at a time (a slow answer must not pile
 * up) and only while the page is open. A refresh that fails is tried again. */
async function refresh(tick, main, mine) {
	let note = null;
	for (;;) {
		await sleep(5000);
		if (mine != shown) return;
		if (document.hidden || asking) continue;
		try {
			/* a request the box never answers must not end the refreshing */
			await Promise.race([ tick(), new Promise((_, no) => setTimeout(no, 20000, new NetError('no answer in 20 s'))) ]);
			note?.remove();
		} catch (e) {
			if (e instanceof AuthError) continue;   // onLogout has it: another page, or this one goes on after the login
			console.error(e);
			note?.remove();
			main.prepend(note = e instanceof NetError ? noAnswer() : wentWrong(e));
		}
	}
}

async function show() {
	const mine = ++shown, page = route();
	readClock();
	drawn = typed = false;
	if (page == 'logout') {
		await logout();
		location.hash = '#/home';
		return app.replaceChildren(loginView());
	}

	const main = h('main', { class: 'mx-auto max-w-5xl px-4 pt-4 pb-28 lg:px-8 lg:py-8 space-y-4', id: 'main' });
	const spinner = h('span', { class: 'loading loading-spinner loading-md text-primary block mx-auto my-16', 'aria-label': 'Loading' });
	main.append(spinner);
	app.replaceChildren(shell(page, main));
	try {
		const mod = page == 'more' ? more : LATER[page] || (await import(`./pages/${PAGES.includes(page) ? page : 'home'}.js`)
			.catch(async e => { await call('system', 'board'); throw e; })).default;   // not loaded: no answer, or a broken page?
		/* another page was opened meanwhile */
		if (mine != shown) return;
		document.title = `${mod.title} · AlphaWRT`;
		const tick = await mod.render(main, { uci, call });
		spinner.remove();
		if (mine != shown) return;
		drawn = true;
		if (typeof tick == 'function') await refresh(tick, main, mine);
	}
	catch (e) {
		spinner.remove();
		if (mine == shown) e instanceof NetError ? waitForBox(main, mine) : fail(e);
	}
}

/* the page behind the login view stops refreshing itself */
onLogout(async () => {
	const keep = unsaved(), mine = keep ? shown : ++shown;
	/* a restart ends every login. After an update this page's files are gone too: load the new ones */
	const id = await fetch('/alphawrt/build.txt', { cache: 'no-store' }).then(r => r.ok ? r.text() : '').catch(() => '');
	if (id && !import.meta.url.includes(`/b/${id.trim()}/`)) return location.reload();
	if (mine != shown) return;
	if (keep) return loggedIn() || asking || askAgain();
	/* an open dialog would hide the login view. Not the one that waits for a restart: the page reloads itself after it */
	for (const d of document.querySelectorAll('dialog[open]')) if (d.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close();
	loggedIn() ? show() : app.replaceChildren(loginView());
});

function fail(e) {
	if (e instanceof AuthError) return;
	console.error(e);
	document.getElementById('main')?.append(wentWrong(e));
}

/*
 * A bridge-mode box has no Internet, so no NTP: its clock drifts or restarts
 * from the last saved time (often a day off), and event times go wrong. Set it
 * from this browser when it's more than 5 minutes off, as LuCI's "Sync with
 * browser" button does. system.info's localtime is the box's local time in
 * epoch seconds, so compare it with the browser's local time; setLocaltime
 * takes UTC epoch seconds.
 */
async function syncClock() {
	if (uci.get('alphawrt', 'setup', 'mode') != 'bridge') return;
	const box = (await call('system', 'info').catch(() => ({}))).localtime, now = Math.floor(Date.now() / 1000);
	if (box && Math.abs(box - (now - new Date().getTimezoneOffset() * 60)) > 300)
		await call('luci', 'setLocaltime', { localtime: now }).catch(() => {});
}

async function start() {
	/* first run: Quick Setup, as the stock firmware does (once per tab, so Home stays reachable) */
	try { await uci.load('alphawrt', 'wireless'); }
	catch (e) {
		if (!(e instanceof NetError)) throw e;
		const main = h('main', { class: 'mx-auto max-w-xl p-4' });
		app.replaceChildren(main);
		return waitForBox(main, shown);
	}
	syncClock();
	/* a reload after setup's restart lands here: Quick Setup only opens from its button */
	if (uci.get('alphawrt', 'setup', 'done') == '1' && route() == 'setup') return location.hash = '#/home';
	if (uci.get('alphawrt', 'setup', 'done') == '0' && !sessionStorage.getItem('alphawrt-setup-offered')) {
		sessionStorage.setItem('alphawrt-setup-offered', '1');
		if (location.hash != '#/setup') return location.hash = '#/setup';   // the hashchange draws it
	}
	show();
}

addEventListener('hashchange', () => loggedIn() && show());
/* a button whose request failed, and that says nothing about it itself */
addEventListener('unhandledrejection', ({ reason: e }) => {
	if (!(e instanceof AuthError)) toast('bad', e instanceof NetError ? e.message : `Something went wrong: ${e?.message || e}`);
});
/* a new or reset box has no password: straight in, Quick Setup asks for one */
(loggedIn() ? Promise.resolve(true) : login('').catch(() => false))
	.then(ok => ok === true ? start() : app.replaceChildren(loginView())).catch(fail);
