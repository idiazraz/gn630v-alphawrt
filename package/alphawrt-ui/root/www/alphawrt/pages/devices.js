// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * Devices: everything with a DHCP lease, on the Wi-Fi or on a LAN port, with how
 * it's connected. Tap one to rename it, give it a fixed address (one dhcp "host"
 * section for both), block its Internet (MACs in firewall.alphawrt_blocked, a
 * section type fw4 ignores, applied by /usr/libexec/alphawrt-ui/block) or wake it (WS4's
 * alphawrt-homelab wol). The box's own address and the DHCP range are on the
 * Network page. Devices using the internet right now come first, with their
 * speed (alphawrt.traffic: Wi-Fi per device, cabled per LAN port). Known ones
 * that are off (lib/online.js) come last and aren't counted.
 */
import { h, icon, badge, field, toggle, modal, toast, redraw, fmtTime, portName } from '../lib/ui.js';
import { mbps } from '../lib/chart.js';
import { call, maybe, uci, list, hintName, ip4Ok, onLan, lanIp, keptFor, cabled } from '../lib/rpc.js';
import { online } from '../lib/online.js';
import { save } from '../lib/apply.js';

const BAND = { '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz' };

export default {
	title: 'Devices',

	async render(main) {
		await uci.load('network', 'wireless', 'dhcp', 'alphawrt', 'firewall');
		/* where another box routes, it does the blocking: this one's rule sees routed traffic only */
		const mode = uci.get('alphawrt', 'setup', 'mode'), bridge = mode == 'bridge', noBlock = bridge || mode == 'ap';
		const head = h('h1', { class: 'text-2xl font-bold' }, 'Devices'), box = h('div');
		main.append(head, box);
		if (bridge)
			main.append(h('p', { class: 'text-sm opacity-70' }, 'In bridge mode your devices are on your own router; only devices on this box’s other ports and Wi-Fi show here.'));
		if (mode == 'ap')
			main.append(h('p', { class: 'text-sm opacity-70' }, 'To block a device’s Internet or give it a fixed address, open the Devices page of the main box.'));

		const tick = async () => {
			const [ leases, hints, wstatus, traffic, mesh, hb ] = await Promise.all([
				maybe('luci-rpc', 'getDHCPLeases', { family: 4 }).then(r => r.dhcp_leases || []),
				maybe('luci-rpc', 'getHostHints'),
				maybe('luci-rpc', 'getWirelessDevices'),
				maybe('alphawrt.traffic', 'now', {}, {}),
				maybe('alphawrt.mesh', 'status', {}, {}),
				mode == 'halfbridge' ? maybe('alphawrt', 'hb_clients', {}, null) : null
			]);
			/* live speed by MAC; a cabled device gets its port's speed when it is alone on it */
			const rate = {}, port = {};
			for (const c of traffic.wifi || []) rate[c.mac.toUpperCase()] = c.rate;
			for (const p of traffic.ports || [])
				for (const m of p.macs) { if (/^lan/.test(p.port)) port[m.toUpperCase()] = p.port; if (p.macs.length == 1) rate[m.toUpperCase()] = p.rate; }
			const busy = r => r && r[0] + r[1] >= 1e5 ? r[0] + r[1] : 0;
			/* not the mesh backhaul: its stations are other access points' radios, not devices */
			const radioOf = {};
			for (const [ radio, r ] of Object.entries(wstatus))
				for (const i of r.interfaces || []) if (i.ifname && i.section != 'alphawrt_bh') radioOf[i.ifname] = radio;
			const wifi = {};
			await Promise.all(Object.keys(radioOf).map(dev => maybe('iwinfo', 'assoclist', { device: dev }).then(r => {
				for (const a of r.results || []) wifi[a.mac.toUpperCase()] = { ...a, band: BAND[uci.get('wireless', radioOf[dev], 'band')] || '' };
			})));
			/* Wi-Fi devices on mesh access points, as the access points report them */
			for (const a of mesh.aps || []) if (a.online)
				for (const c of a.clients || []) {
					const m = c.mac.toUpperCase();
					wifi[m] ??= { signal: c.signal, band: BAND[c.band] || '', ap: a.name || 'an access point' };
					rate[m] ??= c.rate;
				}

			/* one row per MAC: leases first, then Wi-Fi and cabled devices with a fixed
			 * address. An access point's cable has the whole network behind it: Wi-Fi only */
			const named = Object.fromEntries(uci.sections('dhcp', 'host').flatMap(s => list(s.mac).map(m => [ m.toUpperCase(), s ])));
			const rows = new Map();
			for (const l of leases) rows.set(String(l.macaddr).toUpperCase(), { name: l.hostname, ip: l.ipaddr });
			/* blocked devices stay listed while away, so they can be unblocked */
			const blocked = new Set((noBlock ? [] : list(uci.get('firewall', 'alphawrt_blocked', 'mac'))).map(m => m.toUpperCase()));
			for (const mac of [ ...Object.keys(wifi), ...(mode == 'ap' ? [] : cabled(traffic, hints)), ...blocked ]) if (!rows.has(mac)) rows.set(mac, { name: hintName(hints[mac.toLowerCase()]) || hintName(hints[mac]), ip: (hints[mac]?.ipaddrs || [])[0] });
			const on = online(traffic, mesh, Object.keys(wifi), hb);
			const devs = [ ...rows ].map(([ mac, d ]) => ({ mac, ...d, name: named[mac]?.name || d.name, w: wifi[mac], on: on(mac, d.ip), blocked: blocked.has(mac), rate: rate[mac], port: port[mac] }))
				/* the ones that are off last; busiest first, then by name, unnamed last */
				.sort((a, b) => b.on - a.on || busy(b.rate) - busy(a.rate) || !a.name - !b.name || (a.name || '').localeCompare(b.name || ''));

			head.replaceChildren('Devices ', h('span', { class: 'badge badge-neutral badge-soft align-middle' }, devs.filter(d => d.on).length));
			box.replaceChildren(!devs.length ? h('p', { class: 'opacity-70' }, 'No devices connected.')
				: h('ul', { class: 'card bg-base-100 border border-base-300 divide-y divide-base-300' }, devs.map(d =>
					h('li', {}, h('button', { type: 'button', class: 'w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-base-200 rounded-box',
						onclick: () => this.rename(d, named[d.mac], noBlock, mode == 'ap') },
						h('span', { class: `grid place-items-center size-9 shrink-0 rounded-full bg-base-200 ${d.blocked ? 'text-error' : d.on ? 'text-primary' : 'opacity-50'}` }, icon(d.blocked ? 'block' : d.w ? 'wifi' : 'cable')),
						h('span', { class: 'flex-1 min-w-0' },
							h('span', { class: 'flex items-center gap-2' }, h('span', { class: 'font-medium truncate' }, d.name || 'Unnamed device'),
								d.blocked && badge('bad', 'Blocked')),
							h('span', { class: 'block text-sm opacity-70 truncate' }, !d.on ? 'Not connected' : d.w
								? `Wi-Fi ${d.w.band}${d.w.ap ? ` on ${d.w.ap}` : ''}${d.w.signal != null ? ` · ${d.w.signal} dBm` : ''}${d.w.connected_time ? ` · ${fmtTime(d.w.connected_time)}` : ''}`
								: d.port ? `Cable · ${portName(d.port)}` : 'Cable or other')),
						h('span', { class: 'flex flex-col items-end text-sm tabular-nums whitespace-nowrap' },
							busy(d.rate) > 0 && h('span', {}, h('span', { class: 'text-primary font-medium' }, '↓ ', mbps(d.rate[0])), h('span', { class: 'opacity-70 ml-2' }, '↑ ', mbps(d.rate[1]))),
							h('span', { class: 'opacity-60 text-xs' }, d.ip || '')))))));
		};
		await tick();
		return tick;
	},

	async rename(d, host, noBlock, ap) {
		const f = field('Name', { value: d.name || '', placeholder: 'e.g. Living-room-TV', maxlength: 63,
			hint: 'Letters, digits and dashes. This box and your other devices then know it by this name.' });
		const keep = toggle('Always give it the same address', !!host?.ip, 'Handy for printers, servers and port forwards.');
		const ip = field('Address', { value: host?.ip || d.ip || '', placeholder: '192.168.1.50' });
		const block = !noBlock && toggle('Block its Internet', d.blocked, 'It stays connected to Wi-Fi and your network, but can’t reach the Internet until you unblock it.');
		const wake = h('button', { type: 'button', class: 'btn btn-ghost btn-sm mt-3', onclick: async () => {
			const r = await call('alphawrt-homelab', 'wol', { mac: d.mac }).catch(e => ({ error: e.message }));
			toast(r.ok ? 'ok' : 'bad', r.ok ? 'Wake-up sent.' : r.error || 'Sending the wake-up failed.');
		} }, 'Wake it up (Wake-on-LAN)');
		const ok = await modal(d.name || 'Device', h('div', {}, f, !ap && h('div', { class: 'mt-3' }, keep), !ap && ip,
			block && h('div', { class: 'mt-3' }, block),
			h('p', { class: 'text-xs opacity-60 mt-2' }, `MAC address ${d.mac}`), wake),
			[ [ 'Cancel', 'btn-ghost', false ], [ 'Save', 'btn-primary', true ] ]);
		if (!ok) return;
		const name = f.input.value.trim().replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
		/* a mesh access point hands out no addresses: leave them as they are */
		const fixed = ap ? !!host?.ip : keep.input.checked, addr = ap ? host?.ip : ip.input.value.trim();
		const ops = [], done = [];

		/* the dhcp host only when it changed: each change restarts dnsmasq (issues/0022) */
		if (name != (d.name || '') || fixed != !!host?.ip || (fixed && addr != host?.ip)) {
			if (!name) return toast('warn', 'Use letters, digits or dashes.');
			if (fixed && !ap && !ip4Ok(addr)) return toast('warn', 'Enter an address like 192.168.1.50.');
			/* a guest's address is on the guest network */
			const net = ip => ip.replace(/\d+$/, '');
			if (fixed && !ap && (addr == lanIp() || !onLan(addr) && net(addr) != net(d.ip || ''))) return toast('warn', `Pick a free address on your network, like ${net(d.ip || lanIp())}50.`);
			const other = fixed && !ap && keptFor(addr, d.mac);
			if (other) return toast('warn', `${addr} is already kept for ${other.name || list(other.mac)[0] || 'another device'}.`);
			const v = { name, ...(fixed ? { ip: addr } : {}) };
			/* an entry made in Advanced can list more than this MAC: leave them */
			ops.push(...(host ? [ [ 'set', 'dhcp', host['.name'], v ], !fixed && host.ip && [ 'unset', 'dhcp', host['.name'], 'ip' ] ].filter(Boolean)
				: [ [ 'add', 'dhcp', 'host', { ...v, mac: d.mac } ] ]));
			done.push(fixed && !ap ? `${name} keeps ${addr}.` : `Renamed to ${name}.`);
		}
		if (block && block.input.checked != d.blocked) {
			const macs = list(uci.get('firewall', 'alphawrt_blocked', 'mac')).filter(m => m.toUpperCase() != d.mac);
			if (block.input.checked) macs.push(d.mac);
			/* the MACs live outside the include: fw4 warns about unknown options on an include on every reload */
			ops.push(uci.get('firewall', 'alphawrt_blocked')
				? macs.length ? [ 'set', 'firewall', 'alphawrt_blocked', { mac: macs } ] : [ 'unset', 'firewall', 'alphawrt_blocked', 'mac' ]
				: [ 'add', 'firewall', 'alphawrt_block', { mac: macs }, 'alphawrt_blocked' ]);
			if (!uci.get('firewall', 'alphawrt_block'))
				ops.push([ 'add', 'firewall', 'include', { type: 'script', path: '/usr/libexec/alphawrt-ui/block', fw4_compatible: '1' }, 'alphawrt_block' ]);
			done.push(block.input.checked ? `${name || 'The device'} is blocked.` : `${name || 'The device'} is unblocked.`);
		}
		if (!ops.length) return;
		const r = await save(ops, { what: 'Saving' }).catch(e => { toast('bad', e.message); return null; });
		if (r === false) toast('warn', 'The box didn’t confirm the change, so it was undone.');
		else if (r) toast('ok', done.join(' '));
		redraw();
	}
};
