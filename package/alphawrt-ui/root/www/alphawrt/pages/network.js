// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
// Copyright (C) 2026 Boztekno
/*
 * Network: everything about the home network in one place. This box's
 * address and the DHCP range, where names are looked up (DNS), IPv6, local
 * names, port forwards and a dynamic DNS name. Moved here from Devices, System and
 * Home lab.
 */
import { h, icon, card, badge, field, choice, toggle, modal, busy, toast, redraw, fmtTime, more } from '../lib/ui.js';
import { uci, list, call, maybe, hintName, natted, routerInFront, ip4Ok, onLan, lanIp, ipOk, keptFor, hostOk, ddnsStatus } from '../lib/rpc.js';
import { save } from '../lib/apply.js';

const net3 = ip => ip.split('.').slice(0, 3).join('.');
const DNS = [ [ 'encrypted', 'Encrypted (recommended)' ], [ 'isp', 'Internet provider’s (e.g. TM Unifi)' ], [ 'custom', 'Other servers' ] ];
const ROUTER_ONLY = () => h('p', { class: 'text-sm opacity-70' }, 'Only in router mode. In bridge mode your own router does this.');
const PROTO = [ [ 'tcp', 'TCP' ], [ 'udp', 'UDP' ], [ 'tcp udp', 'TCP and UDP' ] ];
/* dynamic DNS: [ label, what to type, what the secret is called ] */
const DDNS = {
	duckdns: [ 'DuckDNS (free)', 'Log in at duckdns.org, add a name there and copy your token.', 'token' ],
	dynu: [ 'Dynu (free)', 'Add a name at dynu.com under DDNS Services. The password can be your account’s, or the IP update password from its control panel.', 'password' ],
	cloudflare: [ 'Cloudflare (your own domain)', 'Add an A record for the name first, set to “DNS only”. Then create an API token that can edit the DNS of this domain.', 'token' ]
};
const DDNS_ERROR = {
	auth: 'The provider refused the update. Check the name and the token or password.',
	name: 'The provider doesn’t know this name. Add it on the provider’s site first, and check the spelling.',
	lookup: 'The box can’t look this name up. Check the spelling, and that the name exists at the provider. It tries again by itself.',
	zone: 'Cloudflare doesn’t find this domain with your token. Check the domain, and that the token may edit its DNS.',
	record: 'Cloudflare has no A record for this name. Add one there, set to “DNS only”.',
	provider: 'The provider answered with an error. The box tries again by itself.',
	net: 'The box couldn’t reach the provider. It tries again by itself.',
	private: 'Your internet provider didn’t give this box a public address, so the name wasn’t updated.',
	noaddr: 'The box has no internet address yet. The name is updated when it gets one.',
	stopped: 'The updates stopped. The log is in Advanced settings, under Services, Dynamic DNS.'
};
/* an address field that offers the devices the box has seen on its LAN */
const deviceField = (label, devs, o) => {
	const f = field(label, o);
	f.input.setAttribute('list', 'lan-devices');
	f.append(h('datalist', { id: 'lan-devices' }, devs.map(d => h('option', { value: d.ip }, d.name || d.mac))));
	return f;
};
const portOk = p => /^\d{1,5}(-\d{1,5})?$/.test(p) && (([ a, b = a ]) => a > 0 && a <= b && b < 65536)(p.split('-').map(Number));

export default {
	title: 'Network',

	async render(main) {
		await uci.load('network', 'dhcp', 'dnsproxy', 'firewall', 'alphawrt');
		const bridge = uci.get('alphawrt', 'setup', 'mode') == 'bridge';
		const ifaces = bridge ? [] : (await maybe('network.interface', 'dump')).interface || [];
		const flood = bridge ? null : await maybe('alphawrt-synproxy', 'status', {}, null);
		const ddns = bridge ? null : await ddnsStatus();
		const share = bridge ? null : await maybe('alphawrt-antitether', 'status', {}, null);
		const hints = share?.sharers?.length ? await maybe('luci-rpc', 'getHostHints') : {};
		const wanIp = ifaces.find(i => i.interface == 'wan')?.['ipv4-address']?.[0]?.address;
		const fold = more('network');
		fold.body.append(...[ this.ipv6(bridge, ifaces), this.names(bridge), this.sharing(share, hints) ].filter(Boolean));
		main.append(h('h1', { class: 'text-2xl font-bold' }, 'Network'),
			h('div', { class: 'grid gap-4 lg:grid-cols-2 items-start' },
				this.lan(),
				this.login(bridge),
				this.dns(),
				this.forwards(bridge, flood, wanIp),
				this.ddns(ddns, wanIp) || ''),
			fold.body.children.length ? fold : '');
	},

	/*
	 * Hotspot sharing block (alphawrt-antitether): a device that shares its
	 * connection is one more hop, so what hangs off it arrives with TTL 63 or
	 * 127 and is dropped. Lists who tried in the last day. Hidden in bridge
	 * mode and on builds without the package.
	 */
	sharing(st, hints) {
		if (!st || st.enabled == null) return null;
		const on = toggle('Block hotspot sharing', st.enabled,
			'Devices on your Wi-Fi or cables keep their own internet, but can’t share it on with their phone hotspot or a router of their own.');
		on.input.addEventListener('change', async () => {
			on.input.disabled = true;
			const r = await call('alphawrt-antitether', 'set', { enabled: on.input.checked }).catch(e => ({ error: e.message }));
			on.input.disabled = false;
			if (r.error) { on.input.checked = st.enabled; return toast('bad', r.error); }
			toast('ok', on.input.checked ? 'Hotspot sharing blocked.' : 'Hotspot sharing allowed.');
			redraw();
		});
		const [ level, word ] = !st.enabled ? [ 'off', 'Off' ] : !st.loaded ? [ 'bad', 'Not running' ] : [ 'ok', 'On' ];
		const ago = s => s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
		const name = mac => { const x = hints[mac.toUpperCase()] || hints[mac]; return hintName(x) || (x?.ipaddrs || [])[0] || mac; };
		const who = st.sharers || [];
		const clear = async () => { await call('alphawrt-antitether', 'clear', {}).catch(() => null); redraw(); };
		return card('block', 'Hotspot sharing', badge(level, word), h('div', { class: 'space-y-3' },
			on,
			st.enabled && !st.loaded && h('p', { class: 'text-sm' }, 'Its rules didn’t load; the system log says why.'),
			st.enabled && st.loaded && (who.length
				? h('div', { class: 'space-y-2' },
					h('p', { class: 'text-sm opacity-80' }, `Tried to share in the last day (${Number(st.dropped).toLocaleString()} packets blocked since the box started):`),
					h('ul', { class: 'divide-y divide-base-300' }, who.map(d => h('li', { class: 'flex items-center gap-3 py-2' },
						h('span', { class: 'flex-1 min-w-0' }, h('span', { class: 'block font-medium truncate' }, name(d.mac)), h('span', { class: 'block text-sm opacity-70' }, d.mac.toUpperCase())),
						h('span', { class: 'text-sm opacity-70' }, ago(d.seen))))),
					h('div', { class: 'card-actions justify-end' }, h('button', { class: 'btn btn-sm btn-ghost', onclick: clear }, 'Clear list')))
				: h('p', { class: 'text-sm opacity-70' }, 'No device has tried to share in the last day.')),
			h('p', { class: 'text-sm opacity-70' }, 'Also blocks a router behind this box; access points and switches are fine.')));
	},

	/*
	 * network.lan ipaddr and dhcp.lan start/limit. The range is shown as host
	 * numbers on the router's /24; start and limit stay offsets as OpenWrt keeps them.
	 * Limit: assumes a /24 LAN (the default); other masks keep working, the
	 * range fields just read as offsets.
	 */
	lan() {
		const raw = list(uci.get('network', 'lan', 'ipaddr'))[0] || '192.168.1.1', [ cur, cidr ] = raw.split('/');
		const start = +(uci.get('dhcp', 'lan', 'start') || 100), limit = +(uci.get('dhcp', 'lan', 'limit') || 150);
		const ip = field('This box’s address', { value: cur, placeholder: '192.168.1.1',
			hint: 'Your devices reach the box and the internet through this address.' });
		const first = field('First address', { type: 'number', value: start }), last = field('Last address', { type: 'number', value: start + limit - 1 });
		const pre = h('span', { class: 'text-sm opacity-70 pb-3' });
		const showPre = () => { pre.textContent = ip4Ok(ip.input.value.trim()) ? `${net3(ip.input.value.trim())}.` : ''; };
		ip.input.addEventListener('input', showPre);
		showPre();

		const go = async () => {
			const addr = ip.input.value.trim(), a = +first.input.value, b = +last.input.value, last8 = +addr.split('.')[3];
			if (!ip4Ok(addr) || last8 < 1 || last8 > 254) return toast('warn', 'Enter an address like 192.168.1.1.');
			if (!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(addr)) return toast('warn', 'Use a private address: 192.168.x.x, 10.x.x.x or 172.16–31.x.x.');
			const mgmt = uci.get('network', 'gnmgmt', 'ipaddr');
			if (mgmt && net3(mgmt) == net3(addr) || uci.get('alphawrt', 'setup', 'mode') == 'halfbridge' && net3(addr) == '192.168.100')
				return toast('warn', '192.168.100.x is the fibre management network. Pick another.');
			/* guest Wi-Fi, the VPN: two networks with the same addresses cut both off, and this save has no safety net */
			const taken = uci.sections('network', 'interface').find(i => ![ 'lan', 'loopback' ].includes(i['.name'])
				&& [ ...list(i.ipaddr), ...list(i.addresses) ].some(a => ip4Ok(a.split('/')[0]) && net3(a) == net3(addr)));
			if (taken) return toast('warn', `${net3(addr)}.x is used by ${{ guest: 'the guest Wi-Fi', wg0: 'the VPN' }[taken['.name']] || `the network “${taken['.name']}”`}. Pick another.`);
			if (!(a >= 2 && b <= 254 && a <= b)) return toast('warn', 'The range must be from 2 to 254, first before last.');
			if (last8 >= a && last8 <= b) return toast('warn', `The box’s own address (.${last8}) is inside the range. Move one of them.`);

			const moved = addr != cur, ops = [ [ 'set', 'dhcp', 'lan', { start: String(a), limit: String(b - a + 1) } ] ];
			if (moved) {
				ops.push([ 'set', 'network', 'lan', { ipaddr: cidr ? `${addr}/${cidr}` : addr } ]);
				/* fixed addresses, local names and port forwards follow to the new network */
				const was = net3(cur), now = net3(addr), swap = v => v.replace(was + '.', now + '.');
				if (was != now) {
					for (const s of [ ...uci.sections('dhcp', 'host'), ...uci.sections('dhcp', 'domain') ]) if (String(s.ip || '').startsWith(was + '.')) ops.push([ 'set', 'dhcp', s['.name'], { ip: swap(s.ip) } ]);
					for (const s of uci.sections('firewall', 'redirect')) if (String(s.dest_ip || '').startsWith(was + '.')) ops.push([ 'set', 'firewall', s['.name'], { dest_ip: swap(s.dest_ip) } ]);
				}
				if (!await modal('Change the box’s address?', h('div', { class: 'space-y-2 text-sm' },
					h('p', {}, `The box moves to ${addr}. Devices on a cable or Wi-Fi get a new address within a minute; unplug and replug, or turn Wi-Fi off and on, if one doesn’t.`),
					was != now && h('p', {}, 'Fixed addresses, local names and port forwards move to the new network too.'),
					h('p', {}, `This page then opens http://${addr}/ and you log in again.`)),
					[ [ 'Cancel', 'btn-ghost', false ], [ 'Change address', 'btn-warning', true ] ])) return;
			}
			/* a browser on the old address can never confirm a move, so no rollback for it */
			const ok = await save(ops, moved ? { rollback: false, what: 'Changing the address' } : { what: 'Saving' }).catch(e => { toast('bad', e.message); return null; });
			if (!ok) return ok === false && toast('warn', 'The box didn’t confirm the change, so it was undone.');
			if (!moved) { toast('ok', 'Saved.'); return redraw(); }
			busy('Moving to the new address', `Opening http://${addr}/ in a few seconds…`);
			setTimeout(() => { location.href = `${location.protocol}//${addr}/`; }, 8000);
		};

		return card('home', 'Local network', null, h('div', {},
			ip,
			h('p', { class: 'text-sm font-medium mt-3' }, 'Addresses given to devices (DHCP)'),
			h('div', { class: 'flex items-end gap-2' }, pre, first, h('span', { class: 'pb-3' }, 'to'), last),
			h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-primary btn-sm', onclick: go }, 'Save'))));
	},

	/* the provider's PPPoE login (network.wan username/password); other connection types are set in Quick Setup */
	login(bridge) {
		if (bridge) return card('key', 'Internet login', null, ROUTER_ONLY());
		if (uci.get('network', 'wan', 'proto') != 'pppoe')
			return card('key', 'Internet login', null, h('div', {},
				h('p', { class: 'text-sm opacity-70' }, 'This connection doesn’t use a login (it isn’t PPPoE). To change the connection type, run Quick Setup.'),
				h('div', { class: 'card-actions justify-end mt-3' }, h('a', { href: '#/setup', class: 'btn btn-ghost btn-sm text-primary' }, 'Open Quick Setup', icon('chevron', 'size-4')))));
		const user = field('Username', { value: uci.get('network', 'wan', 'username') || '', placeholder: 'e.g. name@unifi', autocomplete: 'off',
			hint: 'From your provider’s welcome email or self-care portal.' });
		const pass = field('Password', { password: true, value: uci.get('network', 'wan', 'password') || '', autocomplete: 'new-password' });
		const go = async () => {
			const u = user.input.value.trim(), p = pass.input.value;
			if (!u || /\s/.test(u)) return toast('warn', 'Enter the username your provider gave you, without spaces.');
			if (!p) return toast('warn', 'Enter the password your provider gave you.');
			if (!await modal('Change the internet login?', h('p', { class: 'text-sm' }, 'The internet drops for a few seconds while the box logs in again. If the login is wrong, the internet stays down until you fix it here.'),
				[ [ 'Cancel', 'btn-ghost', false ], [ 'Save and reconnect', 'btn-primary', true ] ])) return;
			await this.apply([ [ 'set', 'network', 'wan', { username: u, password: p } ] ], 'Internet login saved. Reconnecting…');
		};
		return card('key', 'Internet login', null, h('div', {},
			h('p', { class: 'text-sm opacity-80' }, 'Your PPPoE username and password from the internet provider.'),
			user, pass,
			h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-primary btn-sm', onclick: go }, 'Save'))));
	},

	/* dnsmasq serves the LAN either way (Pi-hole, when on, asks dnsmasq); only where dnsmasq forwards changes */
	dns() {
		const dm = uci.get('dhcp', '@dnsmasq[0]'), port = uci.get('dnsproxy', 'global', 'listen_port') || '5353';
		const servers = list(dm?.server), proxy = `127.0.0.1#${port}`;
		const mode = servers.includes(proxy) ? 'encrypted' : servers.length ? 'custom' : 'isp';
		const sel = choice('DNS servers', DNS, mode);
		const own = field('DNS server addresses', { value: mode == 'custom' ? servers.join(' ') : '', placeholder: 'e.g. 8.8.8.8 1.1.1.1',
			hint: 'One or more addresses, separated by spaces.' });
		const show = () => own.classList.toggle('hidden', sel.input.value != 'custom');
		sel.input.addEventListener('change', show);
		show();
		const go = async () => {
			const m = sel.input.value, ips = own.input.value.trim().split(/[\s,]+/).filter(Boolean);
			if (m == 'custom' && (!ips.length || !ips.every(ipOk))) return toast('warn', 'Type one or more IP addresses, such as 8.8.8.8.');
			const ops = m == 'isp'
				? [ [ 'unset', 'dhcp', dm['.name'], 'server' ], [ 'unset', 'dhcp', dm['.name'], 'noresolv' ] ]
				: [ [ 'set', 'dhcp', dm['.name'], { server: m == 'encrypted' ? [ proxy ] : ips, noresolv: '1' } ] ];
			if (m == 'encrypted') ops.push([ 'set', 'dnsproxy', 'global', { enabled: '1' } ]);
			const ok = await save(ops, { what: 'Saving DNS' }).catch(e => { toast('bad', e.message); return null; });
			/* somebody switched its service off in Advanced settings? Then nobody would answer */
			if (ok && m == 'encrypted') for (const action of [ 'enable', 'start' ]) await maybe('rc', 'init', { name: 'dnsproxy', action });
			if (ok != null) toast(ok ? 'ok' : 'warn', ok ? 'DNS saved.' : 'The box didn’t confirm the change, so it was undone.');
			if (ok) redraw();
		};
		return card('globe', 'DNS', null, h('div', {},
			h('p', { class: 'text-sm opacity-80' }, 'Encrypted uses Google, with Cloudflare as backup. Ad blocking is on the Pi-hole page.'),
			sel, own,
			h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-primary btn-sm', onclick: go }, 'Save'))));
	},

	/*
	 * Internet side: the wan6 DHCPv6 client on @wan, for every protocol, as
	 * Quick Setup writes it. PPPoE also needs wan.ipv6=1 (IPv6CP), not auto:
	 * auto's own wan_6 gets no IPv6 on Unifi (issue 0035).
	 * Home side: odhcpd hands out addresses (SLAAC and DHCPv6) from the
	 * provider's prefix, network.lan ip6assign.
	 */
	ipv6(bridge, ifaces) {
		if (bridge) return card('globe', 'IPv6', null, ROUTER_ONLY());
		const pppoe = uci.get('network', 'wan', 'proto') == 'pppoe', w6 = uci.get('network', 'wan6');
		const wanOn = pppoe ? uci.get('network', 'wan', 'ipv6') != '0' : !!w6 && w6.disabled != '1';
		const lanOn = !!uci.get('network', 'lan', 'ip6assign') && /^(server|relay|hybrid)$/.test(uci.get('dhcp', 'lan', 'ra') || '');
		const wan = toggle('IPv6 on the internet connection', wanOn, 'Asks your provider for IPv6, if it gives it.');
		const lan = toggle('Give my devices IPv6', lanOn, 'Phones and computers here get IPv6 addresses from your provider’s range.');

		const pfx = ifaces.flatMap(i => /^wan/.test(i.interface) ? (i['ipv6-prefix'] || []).map(p => `${p.address}/${p.mask}`) : [])[0];
		const addr = ifaces.flatMap(i => /^wan/.test(i.interface) ? (i['ipv6-address'] || []).map(a => a.address) : [])[0];
		const now = !wanOn ? null : pfx ? `Your provider gave ${pfx}.` : addr ? `This box has ${addr}, but no range for your devices yet.` : 'No IPv6 from your provider yet.';

		const go = async () => {
			const ops = [];
			if (pppoe) ops.push([ 'set', 'network', 'wan', { ipv6: wan.input.checked ? '1' : '0' } ]);
			if (wan.input.checked) {
				ops.push(w6 ? [ 'set', 'network', 'wan6', { proto: 'dhcpv6', device: '@wan' } ] : [ 'add', 'network', 'interface', { proto: 'dhcpv6', device: '@wan' }, 'wan6' ]);
				if (w6?.disabled) ops.push([ 'unset', 'network', 'wan6', 'disabled' ]);
			}
			else if (w6) ops.push([ 'set', 'network', 'wan6', { disabled: '1' } ]);
			if (lan.input.checked) {
				if (!uci.get('network', 'lan', 'ip6assign')) ops.push([ 'set', 'network', 'lan', { ip6assign: '60' } ]);
				ops.push([ 'set', 'dhcp', 'lan', { ra: 'server', dhcpv6: 'server' } ]);
			}
			else ops.push([ 'set', 'dhcp', 'lan', { ra: 'disabled', dhcpv6: 'disabled' } ]);
			/* no IPv6 outside: AAAA answers only point devices at addresses they can't reach */
			const dm = uci.get('dhcp', '@dnsmasq[0]');
			if (dm) ops.push(wan.input.checked ? [ 'unset', 'dhcp', dm['.name'], 'filter_aaaa' ] : [ 'set', 'dhcp', dm['.name'], { filter_aaaa: '1' } ]);
			await this.apply(ops, 'IPv6 saved.');
		};
		return card('globe', 'IPv6', null, h('div', {},
			now && h('p', { class: 'text-sm opacity-80 mb-2' }, now),
			wan, h('div', { class: 'mt-3' }, lan),
			h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-primary btn-sm', onclick: go }, 'Save'))));
	},

	forwards(bridge, flood, wanIp) {
		if (bridge) return card('globe', 'Port forwards', null, ROUTER_ONLY());
		const fwds = uci.sections('firewall', 'redirect').filter(r => (r.target || 'DNAT') == 'DNAT' && (r.src || 'wan') == 'wan');
		const add = async () => {
			const devs = await this.devices();
			const name = field('Name', { placeholder: 'e.g. Minecraft' }), proto = choice('Protocol', PROTO, 'tcp'),
			      ext = field('Outside port', { placeholder: '25565', hint: 'A port or a range like 6000-6010.' }),
			      ip = deviceField('To device address', devs, { placeholder: '192.168.1.50', hint: 'Pick a device or type its address.' }),
			      port = field('Device port', { placeholder: 'Same as outside' }),
			      keep = toggle('Always give the device this address', true, 'Otherwise the forward stops working when the address changes.');
			if (!await modal('Add a port forward', h('div', {}, name, proto, ext, ip, h('div', { class: 'mt-3' }, keep), port), [ [ 'Cancel', 'btn-ghost', false ], [ 'Add', 'btn-primary', true ] ])) return;
			const v = { name: name.input.value.trim() || 'Forward', proto: proto.input.value, src: 'wan', src_dport: ext.input.value.trim(),
				dest: 'lan', dest_ip: ip.input.value.trim(), dest_port: port.input.value.trim() || ext.input.value.trim(), target: 'DNAT' };
			if (!portOk(v.src_dport) || !portOk(v.dest_port)) return toast('warn', 'Ports are numbers from 1 to 65535.');
			if (!ip4Ok(v.dest_ip)) return toast('warn', 'Enter the device’s address, like 192.168.1.50.');
			if (!onLan(v.dest_ip) || v.dest_ip == lanIp()) return toast('warn', `Enter a device on your network, like ${net3(lanIp())}.50.`);
			const span = p => { const [ a, b = a ] = String(p || '').split(/[-:]/).map(Number); return [ a, b ]; }, [ a, b ] = span(v.src_dport);
			const protos = r => { const p = list(r.proto).join(' '); return p && !/all|any/.test(p) ? p.split(' ') : [ 'tcp', 'udp' ]; };
			const taken = fwds.find(r => r.enabled != '0' && !r.src_dip && !r.src_ip && protos(r).some(p => protos(v).includes(p)) && (([ c, d ]) => a <= d && c <= b)(span(r.src_dport)));
			if (taken) return toast('warn', `“${taken.name || 'Forward'}” already uses that outside port.`);
			const ops = [ [ 'add', 'firewall', 'redirect', v ] ];
			let note = '';
			if (keep.input.checked && !keptFor(v.dest_ip)) {
				/* only when it's clear which device that is, and it has no other fixed address */
				const at = devs.filter(d => d.ip == v.dest_ip), { mac, name } = at[0] || {};
				const host = uci.sections('dhcp', 'host').find(s => list(s.mac).some(m => m.toUpperCase() == mac));
				if (at.length == 1 && !host?.ip)
					ops.push(host ? [ 'set', 'dhcp', host['.name'], { ip: v.dest_ip } ] : [ 'add', 'dhcp', 'host', { ...(name && { name }), mac, ip: v.dest_ip } ]);
				else note = ' The device’s address can still change: set a fixed one on the Devices page.';
			}
			await this.apply(ops, 'Port forward added.' + note);
		};
		return card('globe', 'Port forwards', null, h('div', { class: 'space-y-3' },
			!wanIp ? h('p', { class: 'text-sm opacity-70' }, 'Needs a public IPv4 address from your provider.')
			: natted(wanIp) ? h('div', { role: 'status', class: 'alert alert-soft alert-warning text-sm' }, icon('warn'),
				routerInFront(wanIp) ? `Another router is in front of this box and gave it ${wanIp}. Forward the same ports to ${wanIp} on that router too, or nothing gets through.`
				: `Port forwards can’t work on this line now: your provider gave this box ${wanIp}, which can’t be reached from the internet (CGNAT). Ask your provider for a public IP address.`)
			: h('p', { class: 'text-sm opacity-70' }, `Your public address is ${wanIp}.`),
			this.listOf(fwds, r => `${r.name || 'Forward'}`, r => `${(list(r.proto).join('+') || 'tcp+udp').toUpperCase()} ${r.src_dport} → ${r.dest_ip}:${r.dest_port || r.src_dport}`, 'firewall', 'port forward'),
			h('div', { class: 'card-actions justify-end' }, h('button', { class: 'btn btn-sm btn-primary', onclick: add }, 'Add')),
			this.flood(flood)));
	},

	/*
	 * A name that follows the public address (ddns-scripts, in a section of
	 * our own). Saved by the box's backend and not as uci changes from here,
	 * so the token never comes back to the browser. Hidden in bridge mode, on
	 * a mesh access point and on builds without ddns-scripts.
	 */
	ddns(st, wanIp) {
		const mode = uci.get('alphawrt', 'setup', 'mode');
		if (!st || mode == 'ap') return null;
		const on = toggle('Use a dynamic name', st.enabled, 'A name such as myhome.duckdns.org that keeps leading to your home when your public address changes.');
		const prov = choice('Provider', Object.entries(DDNS).filter(([ k ]) => k != 'cloudflare' || st.cloudflare).map(([ k, [ l ] ]) => [ k, l ]), st.provider || 'duckdns');
		const how = h('p', { class: 'text-sm opacity-70 mt-1' });
		const zone = field('Your domain at Cloudflare', { value: st.zone, placeholder: 'example.com' });
		const name = field('Name', { value: st.name }), user = field('Dynu username', { value: st.username });
		const secret = field('Token or password', { password: true, autocomplete: 'new-password', maxlength: 128 });
		const form = h('div', {}, prov, how, zone, name, user, secret);
		const kept = () => st.secret && prov.input.value == st.provider;
		const show = () => {
			const p = prov.input.value;
			form.classList.toggle('hidden', !on.input.checked);
			zone.classList.toggle('hidden', p != 'cloudflare');
			user.classList.toggle('hidden', p != 'dynu');
			how.textContent = DDNS[p][1];
			name.input.placeholder = { duckdns: 'myhome.duckdns.org', dynu: 'myhome.dynu.net', cloudflare: 'home.example.com' }[p];
			secret.input.placeholder = kept() ? 'Saved. Leave empty to keep it.' : '';
		};
		on.input.addEventListener('change', show);
		/* a token typed for one provider must not go to the next */
		prov.input.addEventListener('change', () => { secret.input.value = ''; show(); });
		show();

		const go = async ev => {
			const provider = prov.input.value, what = DDNS[provider][2], enabled = on.input.checked, clean = f => f.input.value.trim().toLowerCase();
			let host = clean(name);
			if (provider == 'duckdns' && /^[a-z0-9-]+$/.test(host)) host += '.duckdns.org';
			const z = clean(zone), u = user.input.value.trim(), key = secret.input.value.trim();
			if (enabled) {
				if (provider == 'cloudflare' && !hostOk(z)) return toast('warn', 'Enter your domain at Cloudflare, such as example.com.');
				if (!hostOk(host)) return toast('warn', `Enter the full name, such as ${name.input.placeholder}.`);
				if (provider == 'duckdns' && !/^[^.]+\.duckdns\.org$/.test(host)) return toast('warn', 'A DuckDNS name looks like myhome.duckdns.org.');
				if (provider == 'cloudflare' && host != z && !host.endsWith(`.${z}`)) return toast('warn', `The name must be in the domain ${z}.`);
				if (provider == 'dynu' && !/^[\w.@+-]+$/.test(u)) return toast('warn', 'Enter your Dynu username.');
				if (!key && !kept()) return toast('warn', `Enter the ${what} from your provider.`);
				if (key && provider == 'dynu' && !/^[\w.~-]+$/.test(key))
					return toast('warn', 'Only letters, digits and . _ ~ - work here. Set an IP update password like that in Dynu’s control panel.');
				if (key && provider != 'dynu' && !/^[\w-]+$/.test(key))
					return toast('warn', `The ${what} has characters that can’t be used here: spaces, quotes, backslashes or accents.`);
			}
			ev.target.disabled = true;
			const r = await call('alphawrt', 'ddns_set', enabled ? { enabled, provider, name: host, zone: z, username: u, secret: key } : { enabled }).catch(e => ({ error: e.message }));
			ev.target.disabled = false;
			if (r.error) return toast('bad', r.error);
			/* the devices' codes hold the address they connect to */
			const codes = (enabled != st.enabled || enabled && host != st.name) && uci.sections('network', 'wireguard_wg0').length;
			toast('ok', `${enabled ? 'Dynamic name saved.' : 'Dynamic name switched off.'}${codes ? ' Scan the codes of your VPN devices again.' : ''}`);
			redraw();
		};

		const mark = h('span', {}), now = h('div', { class: 'space-y-2 text-sm', role: 'status' });
		const state = s => {
			mark.replaceChildren(!s.enabled ? badge('off', 'Off') : s.error ? badge('warn', 'Not updated') : s.last != null ? badge('ok', 'On') : badge('off', 'Waiting'));
			now.replaceChildren(...(!s.enabled ? [] : [
				h('p', {}, h('b', {}, s.name), s.last != null ? `: last updated ${s.last < 60 ? 'just now' : `${fmtTime(s.last)} ago`}.` : s.error ? '' : ': sending the first update…'),
				/* the CGNAT note below says this better */
				s.error && !(s.error == 'private' && natted(wanIp)) && h('p', {}, DDNS_ERROR[s.error] || 'The update failed.'),
				wanIp && !natted(wanIp) && s.address && s.address != wanIp && h('p', { class: 'opacity-70' }, `The name still leads to ${s.address}, and your address is ${wanIp}. A change can take ten minutes or more to show.`)
			].filter(Boolean)));
			/* the first update takes some seconds: ask again until it's there */
			if (s.enabled && s.last == null)
				setTimeout(async () => { if (now.isConnected) state(await ddnsStatus().catch(() => null) || s); }, 5000);
		};
		state(st);

		return card('globe', 'Dynamic DNS', mark, h('div', { class: 'space-y-3' },
			now,
			wanIp && natted(wanIp) && h('div', { role: 'status', class: 'alert alert-soft alert-warning text-sm' }, icon('warn'),
				routerInFront(wanIp) ? `Another router is in front of this box and gave it ${wanIp}. A name won’t make this box reachable: set up dynamic DNS on that router.`
				: `A name won’t make this box reachable: your provider gave it ${wanIp}, which can’t be reached from the internet (CGNAT). Ask your provider for a public IP address.`),
			mode == 'halfbridge' && h('p', { class: 'text-sm opacity-70' }, 'Half-bridge mode: your own router has the public address, so the name leads to that router.'),
			on, form,
			h('div', { class: 'card-actions justify-end' }, h('button', { class: 'btn btn-primary btn-sm', onclick: go }, 'Save'))));
	},

	/*
	 * SYN flood protection for the TCP forwards above (alphawrt-synproxy):
	 * during a flood, or always, the box answers new connections itself with
	 * syncookies and passes only completed handshakes to the device. Hidden on
	 * builds without the package.
	 */
	flood(st) {
		if (!st?.mode) return null;
		const p = st.ports || [], n = v => Number(v || 0).toLocaleString();
		const ports = `${p.length > 1 ? 'ports' : 'port'} ${p.join(', ')}`, Ports = ports[0].toUpperCase() + ports.slice(1);
		const [ level, word, text ] =
			st.mode == 'off' ? [ 'off', 'Off', 'A flood of fake connection attempts against a forwarded port goes straight to your device.' ]
			: !st.installed ? [ 'warn', 'Unavailable', 'This build lacks the kernel module for it. Port forwards work, without flood protection.' ]
			: st.state == 'no-forwards' ? [ 'off', 'Nothing to guard', 'It covers TCP port forwards, and there are none yet.' ]
			: st.state == 'skipped' ? [ 'off', 'Left to the firewall', 'Your TCP port forwards are limited by source, schedule or a block rule, so the firewall handles them as before. The system log says which.' ]
			: st.state == 'no-wan' ? [ 'off', 'Waiting', 'It starts once the internet connection is up.' ]
			: st.state != 'on' ? [ 'bad', 'Not running', 'Its rules didn’t load; the system log says why. Port forwards still work.' ]
			: st.mode == 'auto' && st.active ? [ 'warn', 'Flood', `A SYN flood is hitting ${ports}. The box answers new connections itself, so only real clients reach your device. Back to normal ${fmtTime(st.expires)} after it stops.` ]
			: st.mode == 'auto' ? [ 'ok', 'Watching', `${Ports}: if a flood of fake connection attempts starts, the box answers new connections itself and only real clients reach your device.` ]
			: [ 'ok', 'On', `${Ports}: the box answers every new connection itself and only real clients reach your device.` ];
		/* applies on change, like the Home lab switches: the card already has its primary button */
		const mode = choice('Mode', [ [ 'auto', 'Automatic (recommended)' ], [ 'always', 'Always on' ], [ 'off', 'Off' ] ], st.mode);
		mode.input.addEventListener('change', async () => {
			mode.input.disabled = true;
			const r = await call('alphawrt-synproxy', 'set', { mode: mode.input.value }).catch(e => ({ error: e.message }));
			mode.input.disabled = false;
			if (r.error) { mode.input.value = st.mode; return toast('bad', r.error); }
			toast('ok', `Flood protection: ${mode.input.selectedOptions[0].textContent.replace(/ \(.*\)$/, '').toLowerCase()}.`);
			redraw();
		});
		return h('div', { class: 'space-y-2 border-t border-base-300 pt-4' },
			h('div', { class: 'flex items-center gap-2' }, h('span', { class: 'font-medium flex-1' }, 'Flood protection'), badge(level, word)),
			h('p', { class: 'text-sm opacity-80' }, text),
			st.answered > 0 && h('p', { class: 'text-sm opacity-70' }, `Since the box started: ${n(st.answered)} connection attempts answered, ${n(st.completed)} completed by real clients.`),
			mode,
			h('p', { class: 'text-sm opacity-70' }, 'Automatic starts within a second of a flood. Always on skips hardware offload, so downloads can be a little slower.'));
	},

	names(bridge) {
		if (bridge) return card('devices', 'Local names', null, ROUTER_ONLY());
		const list = uci.sections('dhcp', 'domain');
		const add = async () => {
			const name = field('Name', { placeholder: 'nas', hint: 'Devices on your network can then use nas.lan.' }), ip = deviceField('Address', await this.devices(), { placeholder: '192.168.1.20', hint: 'Pick a device or type its address.' });
			if (!await modal('Add a local name', h('div', {}, name, ip), [ [ 'Cancel', 'btn-ghost', false ], [ 'Add', 'btn-primary', true ] ])) return;
			const n = name.input.value.trim().toLowerCase().replace(/\.lan$/, '');
			if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(n)) return toast('warn', 'Use letters, digits and dashes.');
			if (!ip4Ok(ip.input.value.trim())) return toast('warn', 'Enter an address like 192.168.1.20.');
			await this.apply([ [ 'add', 'dhcp', 'domain', { name: n, ip: ip.input.value.trim() } ] ], `${n}.lan added.`);
		};
		return card('devices', 'Local names', null, h('div', { class: 'space-y-3' },
			this.listOf(list, d => `${d.name}.lan`, d => d.ip, 'dhcp', 'local name'),
			h('div', { class: 'card-actions justify-end' }, h('button', { class: 'btn btn-sm btn-primary', onclick: add }, 'Add'))));
	},

	/* the devices the box has seen on its LAN: name, MAC and address */
	async devices() {
		const lan = (list(uci.get('network', 'lan', 'ipaddr'))[0] || '192.168.1.1').split('/')[0];
		return Object.entries(await maybe('luci-rpc', 'getHostHints')).flatMap(([ mac, x ]) => (x.ipaddrs || [])
			.filter(ip => net3(ip) == net3(lan) && ip != lan)
			.map(ip => ({ mac: mac.toUpperCase(), ip, name: (hintName(x) || '').replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') })));
	},

	/* a list of uci sections with a Remove button each */
	listOf(sections, title, sub, config, what) {
		if (!sections.length) return h('p', { class: 'text-sm opacity-70' }, 'None yet.');
		return h('ul', { class: 'divide-y divide-base-300' }, sections.map(s => h('li', { class: 'flex items-center gap-3 py-2' },
			h('span', { class: 'flex-1 min-w-0' }, h('span', { class: 'block font-medium truncate' }, title(s)), h('span', { class: 'block text-sm opacity-70 truncate' }, sub(s))),
			h('button', { class: 'btn btn-ghost btn-xs', onclick: async () => {
				if (await modal(`Remove this ${what}?`, null, [ [ 'Cancel', 'btn-ghost', false ], [ 'Remove', 'btn-error', true ] ])) this.apply([ [ 'remove', config, s['.name'] ] ], 'Removed.');
			} }, 'Remove'))));
	},

	async apply(ops, done) {
		const ok = await save(ops).catch(e => { toast('bad', e.message); return null; });
		if (ok == null) return;   // nothing was saved: keep what was typed
		toast(ok ? 'ok' : 'warn', ok ? done : 'The box didn’t confirm the change, so it was undone.');
		redraw();
	}
};
