// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * Mesh: the main box and the AlphaWRT boxes in AP mode under it, as a tree
 * (Internet -> this box -> APs, daisy chains nested), with live download and
 * upload per link and per Wi-Fi client. New APs wait here for approval.
 * On a box in AP mode: how it's connected, and a link to the main box.
 * "Add access point" opens the same 120 s pairing window as holding WPS 5 s.
 * Backend: rpcd alphawrt.mesh (alphawrt-mesh package), refreshed every 5 s.
 */
import { h, icon, badge, alert, rows, card, toast, modal, toggle, portName, redraw } from '../lib/ui.js';
import { call, maybe, hintName } from '../lib/rpc.js';

/* bit/s, as people read it on speed tests */
function rate(b) {
	if (!b) return '0';
	return b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} kbps` : `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} Mbps`;
}
const traffic = (r, cls = '') => h('span', { class: `inline-flex gap-3 tabular-nums text-sm ${cls}` },
	h('span', { title: 'Download' }, '↓ ', rate(r?.[0])), h('span', { title: 'Upload' }, '↑ ', rate(r?.[1])));
const sum = list => list.reduce((a, c) => [ a[0] + (c.rate?.[0] || 0), a[1] + (c.rate?.[1] || 0) ], [ 0, 0 ]);
const BANDS = { '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz' };
const ago = s => s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;

/* device lists the user opened, by box: a refresh redraws them */
const opened = new Set();

export default {
	title: 'Mesh',

	async render(main) {
		const body = h('div', { class: 'space-y-4' });
		main.append(h('div', {},
			h('h1', { class: 'text-2xl font-bold' }, 'Mesh'),
			h('p', { class: 'mt-1 opacity-80' }, 'More AlphaWRT boxes on cable, one Wi-Fi everywhere.')), body);

		const tick = async () => {
			const [ st, hints ] = await Promise.all([
				maybe('alphawrt.mesh', 'status', {}, null),
				maybe('luci-rpc', 'getHostHints', {}, {})
			]);
			if (!st) return body.replaceChildren(alert('bad', 'The mesh service isn’t answering', 'Restart the box, or update to a build with the Mesh page.'));
			const name = mac => { const x = hints[mac.toUpperCase()] || hints[mac]; return hintName(x) || (x?.ipaddrs || [])[0] || mac.toUpperCase(); };
			body.replaceChildren(...(st.role == 'ap' ? this.apView(st.ap || {}) : this.mainView(st, name)));
		};
		await tick();
		return tick;
	},

	/* --- this box is an AP --- */
	apView(ap) {
		const main = ap.main ? `${ap.main} (${ap.gw})` : ap.gw;
		const open = ap.gw && h('a', { href: `http://${ap.gw}/#/mesh`, class: 'btn btn-sm btn-primary mt-2' }, 'Open the main box’s Mesh page');
		const msg = {
			ok: [ 'ok', 'Connected to the main box', `Wi-Fi name, password and the hotspot block come from ${main}. Change them there.` ],
			pending: [ 'warn', 'Waiting to join', `On a cable this box joins by itself in a few seconds. If it doesn’t, approve it on the Mesh page of ${ap.gw}.` ],
			denied: [ 'bad', 'The main box doesn’t know this box any more', 'Was it reset? Hold WPS for 5 seconds on the main box, then on this one. Or forget it on the main box’s Mesh page, then approve it again.' ],
			none: [ 'warn', 'No main AlphaWRT box above this one', `${ap.gw} isn’t an AlphaWRT box running as the router, so this box keeps its own Wi-Fi settings.` ],
			nogw: [ 'warn', 'Not connected to a router', 'Plug one of this box’s ports into your main router or another AlphaWRT box.' ]
		}[ap.state] || [ 'off', 'Starting', 'Looking for the main router.' ];
		return [
			alert(msg[0], msg[1], msg[2], ap.state != 'nogw' && open),
			card('mesh', 'This access point', null, rows([
				[ 'Main box', main || '—' ],
				[ 'Connected through', ap.port ? portName(ap.port) : '—' ],
				[ 'Last check', ap.time ? ago(Math.max(0, Date.now() / 1000 - ap.time)) : '—' ]
			]))
		];
	},

	/* --- this box runs the network --- */
	mainView(st, name) {
		const out = [];
		if (st.old)
			out.push(alert('warn', 'A box that wants to join runs an older AlphaWRT', 'Update it to this version first. Then it joins by itself.'));
		if (st.pending?.length)
			out.push(card('plus', 'Boxes asking to join', badge('warn', String(st.pending.length)), h('ul', { class: 'divide-y divide-base-300' },
				st.pending.map(p => h('li', { class: 'flex flex-wrap items-center gap-3 py-2' },
					h('span', { class: 'flex-1 min-w-0' },
						h('span', { class: 'block font-medium truncate' }, p.name || 'AlphaWRT box'),
						h('span', { class: 'block text-sm opacity-70' }, [ p.model, p.addr, p.id.toUpperCase() ].filter(Boolean).join(' · '))),
					h('button', { class: 'btn btn-sm btn-primary', onclick: async ev => {
						ev.target.disabled = true;
						const r = await call('alphawrt.mesh', 'approve', { id: p.id }).catch(() => ({}));
						toast(r.ok ? 'ok' : 'bad', r.ok ? `${p.name || 'The box'} joins within 10 seconds.` : 'Approving failed.');
						redraw();
					} }, 'Approve'))))));

		/* the tree: APs under the AP they hang off, or under this box */
		const kids = id => st.aps.filter(a => (a.parent || null) == id);
		const apNode = a => h('li', { class: 'mt-3' },
			this.node(a.online ? 'mesh' : 'off', a.name || 'Access point',
				a.online ? badge('ok', 'Online') : badge('warn', a.seen ? `Offline, seen ${ago(Date.now() / 1000 - a.seen)}` : 'Not seen yet'),
				[ a.model, a.fw && `AlphaWRT ${a.fw}`, a.link == 'wireless' ? `Wireless${a.signal != null ? `, ${a.signal} dBm` : ''}` : a.via && !/^bh/.test(a.via) && `on this box’s ${portName(a.via)}`,
					a.link != 'wireless' && a.speed && `${a.speed >= 1000 ? a.speed / 1000 + ' Gbps' : a.speed + ' Mbps'} cable` ].filter(Boolean).join(' · '),
				a.online && traffic(a.rate),
				h('div', { class: 'space-y-2' },
					a.online && a.nopass && alert('warn', 'No password on this access point', 'Anyone on your network can change its settings. Open it and set a password.'),
					this.speedLine(a.speedtest), this.clients(a.clients || [], name, a.id)),
				h('div', { class: 'flex gap-2' },
					a.ip && h('a', { href: `http://${a.ip}/`, target: '_blank', rel: 'noopener', class: 'btn btn-xs btn-ghost' }, icon('external', 'size-4'), 'Open'),
					a.online && h('button', { class: 'btn btn-xs btn-ghost', disabled: this.testing(a.speedtest), onclick: async ev => {
						ev.currentTarget.disabled = true;
						const r = await call('alphawrt.mesh', 'speedtest', { id: a.id }).catch(() => ({}));
						toast(r.ok ? 'ok' : 'bad', r.ok ? `Testing the link to ${a.name || 'the access point'}: about 30 seconds.`
							: r.error == 'busy' ? 'Another access point is being tested. Try again in a minute.' : 'Couldn’t start the speed test.');
						redraw();
					} }, icon('speed', 'size-4'), 'Test speed'),
					h('button', { class: 'btn btn-xs btn-ghost text-error', onclick: () => this.forget(a) }, icon('trash', 'size-4'), 'Forget'))),
			this.branch(kids(a.id).map(apNode)));

		const mine = st.clients || [];
		out.push(card('mesh', 'Your network', null, h('ul', { class: 'space-y-1' },
			h('li', {}, this.node('globe', 'Internet', st.wan ? badge('ok', 'Connected') : badge('warn', 'Not connected'), null, st.wan && traffic(st.wan.rate))),
			this.branch([ h('li', { class: 'mt-3' },
				this.node('home', st.name || 'This box', badge('ok', 'Main box'), 'Runs the network',
					traffic(sum(mine)), this.clients(mine, name, 'main')),
				this.branch(kids(null).map(apNode))) ]))));

		const add = h('button', { class: 'btn btn-sm btn-primary mt-2', onclick: async ev => {
			ev.target.disabled = true;
			const r = await call('alphawrt.mesh', 'pair', {}).catch(() => ({}));
			if (!r.ok) toast('bad', 'Couldn’t open pairing.');
			redraw();
		} }, icon('plus', 'size-4'), 'Add access point');
		out.push(st.pair > 0
			? alert('ok', `Pairing open, ${st.pair} s left`, 'Hold the WPS button on the new box for 5 seconds. Every box that joins now is let in without approving it here. It uses a cable if one is plugged in, else 5 GHz Wi-Fi.')
			: alert('off', st.aps.length ? 'Add another access point' : 'No access points yet',
				'Plug an AlphaWRT box into this box (or into an access point) with a cable. A new or reset one joins by itself in about two minutes. One that is already set up: choose “Mesh access point” in its Quick Setup first. Without a cable: press “Add access point”, then hold WPS on the new box for 5 seconds.', st.enabled && add));

		const on = toggle('Let access points join', st.enabled, 'Off: access points keep running with their last settings, but don’t report or update.');
		on.input.addEventListener('change', async () => {
			await call('alphawrt.mesh', 'set', { enabled: on.input.checked }).catch(() => {});
			redraw();
		});
		const auto = toggle('Approve cabled access points by themselves', st.autoapprove, 'Off: boxes plugged in by cable wait on this page until you approve them.');
		auto.input.addEventListener('change', async () => {
			await call('alphawrt.mesh', 'set', { autoapprove: auto.input.checked }).catch(() => {});
			redraw();
		});
		const ft = toggle('Fast roaming (802.11r)', st.ft, 'Phones move between this box and its access points without dropping calls. Turn off if an old device (a printer, an old laptop) can’t join the Wi-Fi.');
		ft.input.addEventListener('change', async () => {
			await call('alphawrt.mesh', 'set', { ft: ft.input.checked }).catch(() => {});
			redraw();
		});
		out.push(card('system', 'Mesh settings', null, h('div', { class: 'space-y-3' }, on, auto, ft,
			h('p', { class: 'text-sm opacity-70' }, 'Access points copy this box’s Wi-Fi names, passwords and hotspot block within 10 seconds of a change. A cable between boxes always beats the wireless link.'))));
		return out;
	},

	/* the link speed test: running, or its last result (iperf3, TCP, one stream each way) */
	testing: t => !!t && [ 'asked', 'running' ].includes(t.state) && Date.now() / 1000 - t.at < 70,
	speedLine(t) {
		if (!t) return null;
		const mb = b => b == null ? '—' : `${Math.round(b / 1e6)} Mbit/s`;
		const text = this.testing(t) ? 'Speed test running…'
			: t.state == 'done' ? `Link speed ${ago(Math.max(0, Date.now() / 1000 - t.at))}: ↓ ${mb(t.down)} to it, ↑ ${mb(t.up)} from it`
			: t.state == 'failed' ? `Speed test failed: ${t.error || 'no result'}` : null;
		return text && h('p', { class: 'text-sm tabular-nums' + (t.state == 'failed' ? ' text-error' : '') }, text);
	},

	node(ic, title, status, sub, traf, more, actions) {
		return h('div', { class: 'rounded-box border border-base-300 bg-base-100 p-3 space-y-2' },
			h('div', { class: 'flex flex-wrap items-center gap-2' },
				h('span', { class: 'grid place-items-center size-8 rounded-full bg-base-200 text-primary' }, icon(ic, 'size-4')),
				h('span', { class: 'font-semibold' }, title), status,
				traf && h('span', { class: 'ml-auto' }, traf)),
			sub && h('p', { class: 'text-sm opacity-70' }, sub),
			more, actions);
	},

	branch(items) {
		return items.length ? h('ul', { class: 'ml-2 pl-2 sm:ml-4 sm:pl-4 border-l-2 border-base-300' }, items) : '';
	},

	clients(list, name, id) {
		if (!list.length) return h('p', { class: 'text-sm opacity-60' }, 'No Wi-Fi devices');
		return h('details', { class: 'text-sm', open: opened.has(id), ontoggle: ev => opened[ev.currentTarget.open ? 'add' : 'delete'](id) },
			h('summary', { class: 'cursor-pointer opacity-80' }, `${list.length} Wi-Fi device${list.length == 1 ? '' : 's'}`),
			h('ul', { class: 'mt-2 divide-y divide-base-300' }, [ ...list ].sort((a, b) => (b.rate?.[0] || 0) - (a.rate?.[0] || 0)).map(c =>
				h('li', { class: 'flex flex-wrap items-center gap-x-3 py-1.5' },
					h('span', { class: 'w-full sm:w-auto sm:flex-1 min-w-0 truncate' }, name(c.mac)),
					h('span', { class: 'opacity-60' }, [ BANDS[c.band], c.signal != null && `${c.signal} dBm` ].filter(Boolean).join(' · ')),
					traffic(c.rate, 'ml-auto')))));
	},

	async forget(a) {
		const yes = await modal(`Forget ${a.name || 'this access point'}?`,
			/* alphawrt.mesh forget only drops this box's entry: the access point isn't told, and nothing on it is erased */
			h('div', { class: 'text-sm space-y-2' },
				h('p', {}, 'It keeps working with its last settings, but stops updating. While it’s connected it shows up here again to approve.'),
				h('div', { role: 'alert', class: 'alert alert-soft alert-warning' }, icon('warn'), 'It still knows your Wi-Fi passwords, and the key of the hidden wireless link between your boxes.'),
				h('p', {}, h('b', {}, 'If you have it: '), 'reset it to factory settings before you sell it or give it away (hold its reset button for 5 seconds). That erases them.'),
				h('p', {}, h('b', {}, 'If you don’t: '), 'change the password of every Wi-Fi network, guests too, on the Wi-Fi page, and your admin password if that box used the same one.'),
				h('p', { class: 'text-xs opacity-70' }, 'The hidden link gets a new key, so 5 GHz Wi-Fi drops for a moment. If other access points use the link, you’re asked first.')),
			[ [ 'Cancel', 'btn-ghost', false ], [ 'Forget', 'btn-error', true ] ]);
		if (!yes) return;
		const r = await call('alphawrt.mesh', 'forget', { id: a.id }).catch(() => null);
		if (!r?.ok) toast('bad', 'Forgetting it failed.');
		else if (r.wireless?.length && await modal('Change the key of the hidden link?',
			h('div', { class: 'text-sm space-y-2' },
				h('p', {}, `${a.name || 'The access point'} is forgotten, but still has the key. These may use the same link: ${r.wireless.join(', ')}.`),
				h('p', {}, 'With a new key, put each of them on a cable for a minute, or add it again with WPS. Without one, the forgotten box can still get on your network.')),
			[ [ 'Keep the key', 'btn-ghost', false ], [ 'Change it', 'btn-primary', true ] ]))
			await call('alphawrt.mesh', 'rekey', {}).catch(() => toast('bad', 'Changing the key failed.'));
		redraw();
	}
};
