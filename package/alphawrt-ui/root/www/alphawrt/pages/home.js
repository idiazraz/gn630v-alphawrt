// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * Home: status first. One status block (the verdict), at most one notice
 * under it, three tiles (Internet, Wi-Fi, Devices) and a line of small
 * links. CPU, memory and box details live on System, fibre detail on Fibre.
 * Read-only; refreshed every 5 s.
 */
import { h, icon, badge, alert, rows, card, fmtTime, portName, MODES } from '../lib/ui.js';
import { maybe, uci, list, noPassword, hintName, cabled } from '../lib/rpc.js';
import { update } from '../lib/update.js';
import { online } from '../lib/online.js';
import { save } from '../lib/apply.js';
import line from '../lib/line.js';
import { trafficChart, mbps } from '../lib/chart.js';

const SETUP = '#/setup';
const setupLink = () => h('a', { href: SETUP, class: 'btn btn-sm btn-warning' }, 'Open Quick Setup');

/* combo mode's IPTV port: br-iptv = lan4 + pon0.<vlan> (Quick Setup) */
function iptv() {
	const br = uci.sections('network', 'device').find(d => d.name == 'br-iptv');
	const ports = list(br?.ports), pon = ports.find(p => /^pon\d\.\d+$/.test(p));
	return br && pon ? [ ports.find(p => /^lan\d$/.test(p)), pon.split('.')[1] ] : null;
}

const fmtDbm = nw => { const d = line.dbm(nw); return d == null ? 'No light' : `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(1)} dBm`; };

export default {
	title: 'Home',

	/*
	 * 34-alphawrt-lanclash moved the LAN because the internet router upstream
	 * (Starlink, a mobile router) uses the same addresses. Shown until dismissed.
	 */
	lanMoved() {
		const m = uci.get('alphawrt', 'lanmove', 'new');
		if (!m || this.lanSeen == m) return '';
		const old = uci.get('alphawrt', 'lanmove', 'old'), wan = uci.get('alphawrt', 'lanmove', 'wan');
		const ok = h('button', { class: 'btn btn-sm', onclick: async () => {
			if (await save([ [ 'remove', 'alphawrt', 'lanmove' ] ], { rollback: false, what: 'Saving' }).catch(() => false)) { this.lanSeen = m; ok.closest('[role]')?.remove(); }
		} }, 'OK');
		return alert('warn', `This box moved to ${m}`,
			`Your internet router uses ${old.replace(/\.\d+$/, '.x')} too (it gave this box ${wan}). Devices pick up new addresses by themselves; unplug and replug one that doesn’t.`, ok);
	},

	/* skipping Quick Setup leaves the box open to anyone near it */
	unsafe(open, wifi) {
		const go = (href, label) => h('a', { href, class: 'btn btn-sm btn-warning' }, label);
		if (open)
			return alert('warn', 'This box has no password', 'Anyone on your network can change its settings.', go('#/system', 'Set a password'));
		return wifi.some(w => w.key == '12345678' && w.disabled != '1')
			? alert('warn', 'Your Wi-Fi still has its first password', '12345678 is the same on every new box, so anyone nearby can join.', go('#/wifi', 'Change it')) : '';
	},

	async render(main) {
		const [ presets, board, open ] = await Promise.all([
			maybe('alphawrt', 'presets').then(r => r.presets || []),
			maybe('system', 'board'),
			noPassword(),
			uci.load('alphawrt', 'network', 'wireless', 'dhcp', 'dnsproxy')
		]);
		const isp = presets.find(p => p.id == uci.get('alphawrt', 'setup', 'isp'));
		let rx = null, fresh = null;
		update(board.release?.version).then(r => { fresh = r; });

		const banner = h('div', { class: 'space-y-3' }), traffic = this.traffic(), cards = h('div', { class: 'grid gap-4 md:grid-cols-2' }), foot = h('div');
		main.append(
			h('div', { class: 'flex items-center justify-between gap-4' },
				h('h1', { class: 'text-2xl font-bold' }, 'Home'),
				h('a', { href: SETUP, class: 'hidden lg:inline-flex btn btn-sm btn-ghost text-primary' }, icon('wand'), 'Quick Setup')),
			banner, traffic.el, cards, foot);

		const tick = async () => {
			const [ mode, port ] = line.mode();
			const wifiIfaces = uci.sections('wireless', 'wifi-iface');
			const [ st, ln, ifaces, leases, wstatus, sys, pon, dev, pi, hb ] = await Promise.all([
				maybe('alphawrt.fibre', 'status').then(r => r.status || {}),
				line.load(),
				maybe('network.interface', 'dump').then(r => r.interface || []),
				maybe('luci-rpc', 'getDHCPLeases', { family: 4 }).then(r => r.dhcp_leases || []),
				maybe('luci-rpc', 'getWirelessDevices'),
				maybe('system', 'info'),
				maybe('alphawrt', 'pon_info'),
				port ? maybe('network.device', 'status', { name: port }) : {},
				maybe('alphawrt-pihole', 'status', {}, null),
				mode == 'halfbridge' ? maybe('alphawrt', 'hb_clients', {}, null) : null
			]);

			/* Wi-Fi clients per interface section, via the ifname netifd gave it */
			const ifname = {};
			for (const r of Object.values(wstatus))
				for (const i of r.interfaces || [])
					if (i.ifname) ifname[i.section] = i.ifname;
			const assoc = await Promise.all(wifiIfaces.map(w => ifname[w['.name']]
				? maybe('iwinfo', 'assoclist', { device: ifname[w['.name']] }).then(r => r.results || []) : []));
			/* not the mesh backhaul: its stations are other access points' radios, not devices */
			const wifiMacs = new Set(assoc.filter((_, i) => wifiIfaces[i]['.name'] != 'alphawrt_bh').flat().map(a => a.mac.toLowerCase()));

			/* telemetry can be missing in a single poll: keep the last reading */
			if (st.bosa_rx_power_nw != null) rx = st.bosa_rx_power_nw;
			st.bosa_rx_power_nw = rx;

			const wan = ifaces.find(i => i.interface == 'wan'), wanUp = !!wan?.up;
			/* a phone on the USB port (usbwan) carries the Internet while the WAN is down */
			const usb = ifaces.find(i => i.interface == 'usbwan'), phone = !wanUp && usb?.up ? usb : null;
			const v = line.verdict(st, ln, mode, wanUp);

			const now = await traffic.tick(mode);
			if (mode == 'ap') {
				const ap = (await maybe('alphawrt.mesh', 'status', {}, {})).ap || {};
				banner.replaceChildren(this.apBanner(ap), this.unsafe(open, []));
				cards.replaceChildren(...[
					this.apCard(ap, ifaces.find(i => i.interface == 'lan')),
					wifiIfaces.length > 0 && this.wifi(mode, wifiIfaces, assoc),
					this.devices(mode, port, leases, wifiMacs)
				].filter(Boolean));
				foot.replaceChildren(this.links(mode, board, sys, null, fresh));
				return;
			}
			/* the devices that are on, those on access points too: what the Devices page counts */
			let devs = [], asks = [];
			if (mode != 'bridge') {
				const mesh = await maybe('alphawrt.mesh', 'status', {}, {});
				asks = mesh.pending || [];
				for (const a of mesh.aps || []) if (a.online) for (const c of a.clients || []) wifiMacs.add(c.mac.toLowerCase());
				const on = online(now, mesh, wifiMacs, hb);
				/* a device can hold two leases: one row per MAC */
				devs = [ ...new Map(leases.map(l => [ String(l.macaddr).toUpperCase(), l ])).values(), ...await this.unleased(leases, wifiMacs, now) ].filter(l => on(String(l.macaddr), l.ipaddr));
			}
			/* one notice at most: a moved LAN first, then an open box, then the serial number (Fibre shows it too) */
			const sn = line.serialWarning(pon, mode);
			banner.replaceChildren(this.connection(v, mode, port, dev, ifaces, wan, wanUp, st, ln, isp, pon, phone, hb),
				this.lanMoved() || this.unsafe(open, wifiIfaces) || (asks.length ? alert('warn', `${asks[0].name || 'An AlphaWRT box'} wants to join`, 'Is it yours? Let it in on the Mesh page.', h('a', { href: '#/mesh', class: 'btn btn-sm btn-warning' }, 'Open Mesh')) : v.level == 'ok' && sn ? alert('warn', sn.title, 'The ISP can block a box it doesn’t recognise.', setupLink()) : ''));
			cards.replaceChildren(...[
				wifiIfaces.length > 0 && this.wifi(mode, wifiIfaces, assoc),
				this.devices(mode, port, devs, wifiMacs)
			].filter(Boolean));
			foot.replaceChildren(this.links(mode, board, sys, pi, fresh));
		};
		await tick();
		return tick;
	},

	/*
	 * Internet traffic: 24 h (one point a minute from the box, drawn as
	 * 5-minute averages) or live (the 5 s refresh, last 5 minutes, kept in
	 * the page). Who uses it is on the Devices page.
	 */
	traffic() {
		const LIVE = 60;
		let view = '24h', hover = false, live = [], hist = { step: 60, points: [] }, n = 0, wan = null;
		const chart = h('div'), head = h('div', { class: 'flex flex-wrap items-center gap-x-4 gap-y-1' });
		const el = h('section', { class: 'card bg-base-100 border border-base-300 hidden' }, h('div', { class: 'card-body p-5 gap-1' }, head, chart));
		chart.addEventListener('pointerenter', () => { hover = true; });
		chart.addEventListener('pointerleave', () => { hover = false; });
		const pick = (id, label) => h('button', { type: 'button', class: `btn btn-xs join-item ${view == id ? 'btn-active' : 'btn-ghost'}`,
			'aria-pressed': String(view == id), onclick: () => { view = id; draw(); } }, label);
		const draw = () => {
			const t = Date.now() / 1000;
			head.replaceChildren(
				h('h2', { class: 'font-bold' }, 'Internet traffic'),
				h('span', { class: 'flex gap-3 text-sm tabular-nums' },
					h('span', { class: 'text-primary font-medium' }, '↓ ', mbps(wan?.[0])), h('span', { class: 'opacity-70' }, '↑ ', mbps(wan?.[1]))),
				h('span', { class: 'flex-1' }),
				h('a', { href: '#/devices', class: 'link link-hover text-sm text-primary' }, 'Who’s using it'),
				h('div', { class: 'join' }, pick('24h', '24 h'), pick('live', 'Live')));
			chart.replaceChildren(view == 'live'
				? trafficChart(live, 5, { from: t - LIVE * 5, to: t })
				: hist.points.length < 2 ? h('p', { class: 'text-sm opacity-70 py-8 text-center' }, 'The 24 h graph fills in a point a minute from when the box started.')
				: trafficChart(hist.points, hist.step, { from: Math.max(hist.points[0][0], t - 86400), to: t, avg: 300 }));
		};
		const tick = async mode => {
			/* no internet of its own in bridge and AP modes (the main box's Mesh page has each AP's traffic) */
			if (mode == 'bridge' || mode == 'ap') return {};
			const r = await maybe('alphawrt.traffic', 'now', {}, null);
			if (!r) return {};
			el.classList.remove('hidden');
			if (n++ % 12 == 0) hist = await maybe('alphawrt.traffic', 'history', {}, hist);
			wan = r.wan;
			if (wan) live = [ ...live, [ Date.now() / 1000, ...wan ] ].slice(-LIVE);
			/* don't pull the chart from under the pointer */
			if (!hover) draw();
			return r;
		};
		return { el, tick };
	},

	/* the quiet line under the tiles: mode, ad blocking, firmware, address */
	links(mode, board, sys, pi, fresh) {
		const lan = String(uci.get('network', 'lan', 'ipaddr') || '').split('/')[0];
		const ad = !pi ? null : !pi.enabled ? 'Off' : pi.updating ? 'Updating lists' : pi.blocking == 'enabled' ? 'On'
			: pi.blocking == 'disabled' ? (pi.timer ? `Paused (${fmtTime(pi.timer)})` : 'Paused') : 'Not running';
		const item = (label, value, href) => h('a', { href, class: 'link link-hover whitespace-nowrap' }, h('span', { class: 'opacity-60' }, label, ' '), value);
		return h('p', { class: 'flex flex-wrap gap-x-6 gap-y-2 text-sm px-1' },
			item('Mode', MODES[mode] || mode, '#/setup'),
			ad && item('Ad blocking', ad, '#/pihole'),
			item('Firmware', [ board.release?.description?.replace(/ r\d+.*$/, '') || '—', fresh && h('b', { class: 'text-primary' }, ` · ${fresh.version} is out`) ], '#/system'),
			sys.uptime && item('Up for', fmtTime(sys.uptime), '#/system'),
			mode != 'bridge' && lan && mode != 'ap' && item('Box address', lan, '#/network'));
	},

	/* AP mode: how the mesh agent is doing (alphawrt.mesh status .ap) */
	apBanner(ap) {
		const main = ap.main ? `${ap.main} (${ap.gw})` : ap.gw;
		switch (ap.state) {
		case 'ok': return alert('ok', 'Working as a mesh access point', `Wi-Fi and devices here reach the internet through ${main}, on ${portName(ap.port)}. Wi-Fi name and password come from that box.`);
		case 'pending': return alert('warn', 'Waiting to join', `On a cable this box joins by itself in a few seconds. If it doesn’t, open the Mesh page on ${ap.gw} and approve it there. Until then it keeps its own Wi-Fi settings.`, h('a', { href: `http://${ap.gw}/#/mesh`, class: 'btn btn-sm btn-warning mt-2' }, 'Open the main box'));
		case 'denied': return alert('bad', 'The main box doesn’t know this box any more', 'Forget it on the main box’s Mesh page, then approve it again.');
		case 'none': return alert('warn', 'No main AlphaWRT box above this one', `This box gets its internet from ${ap.gw}, which isn’t an AlphaWRT box running as the router. Wi-Fi still works, with this box’s own settings.`);
		case 'nogw': return alert('warn', 'Not connected to a router', 'Plug one of this box’s ports into your main router or another AlphaWRT box. This page stays at 192.168.254.1 for a computer on this box.');
		default: return alert('off', 'Starting the access point', 'Looking for the main router.');
		}
	},

	apCard(ap, lan) {
		const ip = lan?.['ipv4-address']?.[0]?.address;
		return card('mesh', 'Access point', ap.state == 'ok' ? badge('ok', 'Connected') : badge('warn', ap.state == 'pending' ? 'Waiting' : 'Not connected'),
			rows([
				[ 'Mode', MODES.ap ],
				[ 'Main box', ap.main ? `${ap.main} (${ap.gw})` : ap.gw || '—' ],
				[ 'Connected through', ap.port ? portName(ap.port) : '—' ],
				[ 'This box’s address', ip ? `${ip} (from your router)` : '—' ],
				[ 'Backup address', '192.168.254.1 (from this box’s own ports and Wi-Fi)' ]
			]), [ 'Mesh', '#/mesh' ]);
	},

	/*
	 * The connection panel, as the stock status page has it: a one-line
	 * verdict, one row per service on the fibre (Internet, Voice, ACS, IPTV:
	 * every interface on a pon0 VLAN, whatever the ISP), then the fibre reading.
	 */
	connection(v, mode, port, dev, ifaces, wan, wanUp, st, ln, isp, pon, phone, hb) {
		const LABEL = { wan: 'Internet', voice: 'Voice', tr069: 'ACS (TR-069)', iptv: 'IPTV', halfbridge: 'Your router' };
		const PROTO = { pppoe: 'PPPoE', dhcp: 'DHCP', static: 'Static' };
		const vlan = d => { const m = /^pon\d+(?:\.(\d+))?$/.exec(d || ''); return m ? (m[1] ? `VLAN ${m[1]}` : 'untagged') : null; };
		const dot = ok => h('span', { class: `size-2 rounded-full shrink-0 -translate-y-px ${ok ? 'bg-success' : 'bg-error'}`, 'aria-label': ok ? 'up' : 'down' });
		const row = (name, sub, value, more, ok) => h('li', { class: 'grid grid-cols-[auto_minmax(0,8rem)_minmax(0,1fr)] items-baseline gap-x-3 py-2 text-sm' },
			dot(ok),
			h('span', {}, h('span', { class: 'block font-medium truncate' }, name), sub && h('span', { class: 'block text-xs opacity-60' }, sub)),
			h('span', { class: 'min-w-0' }, h('span', { class: 'block tabular-nums truncate' }, value), more && h('span', { class: 'block text-xs opacity-60 truncate' }, more)));

		const lines = [];
		if (mode == 'bridge')
			lines.push(row('Internet', vlan(`pon0.${pon.vlan}`) || 'VLAN', dev.carrier ? `To your router on ${portName(port)}` : `No router on ${portName(port)}`, 'Your router does the login', !!dev.carrier));
		for (const i of ifaces) {
			/* the router holds the public address, not this port */
			if (i.interface == 'halfbridge') {
				const c = wanUp && hb?.address && hb.clients?.find(x => x.lease_until > 0);
				lines.push(row(LABEL.halfbridge, portName(i.device), !wanUp ? 'Waiting for the Internet' : c ? `Has ${hb.address}` : 'Hasn’t taken the public address',
					c ? c.name || c.mac : wanUp && 'Set your router’s WAN to DHCP', !!c));
				continue;
			}
			const d = i.device || i.l3_device, own = vlan(d), name = i.interface;
			if (name == 'loopback' || name == 'lan' || /6$/.test(name) || (!own && name != 'wan')) continue;
			const ip = i['ipv4-address']?.[0]?.address, proto = PROTO[i.proto] || i.proto;
			const errs = (i.errors || []).map(e => e.code).filter(c => c != 'USER_REQUEST');
			lines.push(row(LABEL[name] || name[0].toUpperCase() + name.slice(1), own || (mode == 'router' ? portName(d) : null),
				ip || (i.up ? 'Up, no address yet' : 'Not connected'),
				[ proto, !i.up && errs.join(', ') ].filter(Boolean).join(' · '), !!i.up && (!!ip || i.proto == 'none')));
		}
		/* a phone on the USB port (usbwan) carries the Internet while the WAN is down */
		if (phone && mode != 'bridge')
			lines.push(row('Phone (USB)', null, phone['ipv4-address']?.[0]?.address || 'Up, no address yet', 'Mobile data', true));
		const tv = iptv();
		if (tv && !ifaces.some(i => i.interface == 'iptv'))
			lines.push(row('IPTV', `VLAN ${tv[1]}`, `Bridged to ${portName(tv[0])}`, 'Your TV box gets its own address', true));

		/* the verdict line: calm when fine, the problem in words when not */
		const said = !wanUp && line.ispMessage(ln);
		let level = v.level, title, text = null, action = null;
		/* the phone first: it's why the Internet works while the fibre is down, which says why underneath */
		if (phone && mode != 'bridge') { title = 'Internet through your phone'; text = level != 'ok' ? v.title : null; level = 'warn'; }
		else if (level != 'ok') { title = v.title; text = v.text; if (/login|serial|ISP has not accepted/i.test(v.title + v.text)) action = setupLink(); }
		else if (mode == 'bridge') { title = dev.carrier ? 'Fibre OK, passing through' : `No router on ${portName(port)}`; level = dev.carrier ? 'ok' : 'warn'; }
		else if (!wanUp) { level = 'warn'; title = 'Internet not connected'; text = said ? `Your ISP says “${said[1]}”.` : uci.get('network', 'wan', 'proto') == 'pppoe' ? 'Check the internet login in Quick Setup.' : 'Your provider hasn’t given this box an address yet.'; action = setupLink(); }
		else title = 'Internet is up';
		const sub = phone && mode != 'bridge' ? `Connected for ${fmtTime(phone.uptime || 0)}` : [ isp?.name, wanUp && wan?.uptime && fmtTime(wan.uptime) ].filter(Boolean).join(' · ');

		const fibre = mode != 'router' ? h('div', { class: 'flex flex-wrap gap-x-6 gap-y-1 pt-3 border-t border-base-300 text-sm tabular-nums' },
			[ [ 'Rx', fmtDbm(st.bosa_rx_power_nw) ],
				line.dbm(st.bosa_rx_power_nw) != null && st.bosa_tx_power_nw != null && [ 'Tx', fmtDbm(st.bosa_tx_power_nw) ],
				st.bosa_temperature_mc != null && [ 'Optics', `${Math.round(st.bosa_temperature_mc / 1000)} °C` ],
				[ 'Line', `${st.state ? `O${st.state}` : '—'}${v.level == 'ok' ? ', no errors' : ''}` ]
			].filter(Boolean).map(([ k, val ]) => h('span', {}, h('span', { class: 'opacity-60' }, k, ' '), val)),
			h('a', { href: '#/fibre', class: 'ml-auto link link-hover opacity-70' }, 'Fibre details')) : null;

		return h('section', { class: 'card bg-base-100 border border-base-300' }, h('div', { class: 'card-body p-5 gap-3' },
			h('div', { class: 'flex flex-wrap items-center gap-x-3 gap-y-1' },
				h('span', { class: `size-2.5 rounded-full shrink-0 ${level == 'ok' ? 'bg-success' : level == 'bad' ? 'bg-error' : 'bg-warning'}`, 'aria-hidden': 'true' }),
				h('h2', { class: `text-lg font-semibold ${level == 'bad' ? 'text-error' : ''}` }, title),
				sub && h('span', { class: 'text-sm opacity-60' }, sub),
				h('span', { class: 'flex-1' }), action),
			text && h('p', { class: 'text-sm opacity-80 -mt-2' }, text),
			lines.length > 0 && h('ul', { class: 'divide-y divide-base-300 -my-1' }, lines),
			fibre));
	},

	wifi(mode, ifaces, assoc) {
		const on = ifaces.map(w => w.disabled != '1' && uci.get('wireless', w.device, 'disabled') != '1');
		const n = on.filter(Boolean).length;
		return card('wifi', 'Wi-Fi',
			!ifaces.length ? null : n == ifaces.length ? badge('ok', 'On') : n ? badge('warn', `${n} of ${ifaces.length} on`) : badge('off', 'Off'),
			mode == 'bridge' && !n ? h('p', { class: 'text-sm opacity-70' }, 'Off in bridge mode: your own router does Wi-Fi.')
			: h('ul', {}, ifaces.map((w, i) => h('li', { class: 'flex items-center gap-3 py-2.5 border-b border-base-300 first:pt-0 last:pb-0 last:border-b-0' },
				h('div', { class: 'flex-1 min-w-0' },
					h('div', { class: 'text-xs opacity-60' }, uci.get('wireless', w.device, 'band') == '5g' ? '5 GHz' : '2.4 GHz'),
					h('div', { class: on[i] ? 'font-medium truncate' : 'font-medium truncate opacity-50' }, w.ssid || '?')),
				on[i] ? h('span', { class: 'text-sm whitespace-nowrap' }, h('b', {}, assoc[i].length), ' on') : badge('off', 'Off')))),
			[ 'Change Wi-Fi', '#/wifi' ]);
	},

	/* devices with their own fixed address, in the shape of a lease: the Devices
	 * page lists them too */
	async unleased(leases, wifiMacs, traffic) {
		const leased = new Set(leases.map(l => String(l.macaddr).toUpperCase())), wifi = [ ...wifiMacs ].map(m => m.toUpperCase());
		const more = m => !leased.has(m.toUpperCase());
		if (!wifi.some(more) && !(traffic.ports || []).some(p => p.macs.some(more))) return [];
		const hints = await maybe('luci-rpc', 'getHostHints'), hosts = uci.sections('dhcp', 'host');
		return [ ...new Set([ ...wifi, ...cabled(traffic, hints) ]) ].filter(more).map(m => ({ macaddr: m,
			hostname: hosts.find(s => list(s.mac).some(x => x.toUpperCase() == m))?.name || hintName(hints[m]),
			ipaddr: (hints[m]?.ipaddrs || [])[0] || '' }));
	},

	devices(mode, port, leases, wifiMacs) {
		if (mode == 'bridge')
			return card('devices', 'Devices', null, h('p', { class: 'text-sm opacity-70' }, `Your devices are on your own router. Only the router on ${portName(port)} talks to this box.`), null);
		/* a mesh access point hands out no addresses, so it has no leases to count */
		return card('devices', 'Devices', null,
			h('div', {},
				h('div', { class: 'flex items-baseline gap-2 mb-3' }, h('span', { class: 'text-4xl font-bold' }, mode == 'ap' ? wifiMacs.size : leases.length),
					h('span', { class: 'opacity-70' }, mode == 'ap' ? 'on this box’s Wi-Fi' : 'connected')),
				h('ul', {}, leases.slice(0, 3).map(l => {
					const wifi = wifiMacs.has(String(l.macaddr).toLowerCase());
					return h('li', { class: 'flex items-center gap-3 py-2 border-b border-base-300 last:border-b-0' },
						h('span', { class: 'opacity-60', title: wifi ? 'Wi-Fi' : 'Cable' }, icon(wifi ? 'wifi' : 'cable', 'size-4')),
						h('span', { class: 'flex-1 min-w-0 truncate font-medium' }, l.hostname || 'Unnamed device'),
						h('span', { class: 'text-sm opacity-60 tabular-nums' }, l.ipaddr));
				}))),
			[ 'All devices', '#/devices' ]);
	}
};
