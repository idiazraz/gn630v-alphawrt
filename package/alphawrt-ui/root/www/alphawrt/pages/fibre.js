// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * Fibre: verdict, light and laser with a 24 h chart, line errors explained
 * with the bit error rate against the ISP's alarms, registration, Internet
 * checks and the event log, plus a text report for ISP tickets (no serial
 * number, PLOAM password or MAC address). Port of luci-app-alphawrt's
 * alphawrt/fibre.js. With alphawrt-cwmp installed, an ISP management
 * (TR-069) card: status, the refused ISP requests, and its settings.
 */
import { h, icon, alert, badge, rows, card, field, toggle, toast, fmtTime, portName, MODES, more } from '../lib/ui.js';
import { maybe, uci } from '../lib/rpc.js';
import { save } from '../lib/apply.js';
import line from '../lib/line.js';
import { topology } from '../lib/topology.js';

const PON_STATES = [ 'No fibre', 'Initial (O1)', 'Standby (O2)', 'Serial number (O3)', 'Ranging (O4)', 'Registered (O5)', 'Signal lost (O6)', 'Stopped by the ISP (O7)' ];

/* name, key in line.errors(), live counter, what it means */
const ERRORS = [
	[ 'Uncorrectable header errors (HEC)', 'hecu', 'hec_uncorrectable', 'Damaged data headers that could not be repaired. The usual sign of a bent, dirty or damaged fibre; the stock firmware shows these as HEC errors.' ],
	[ 'Repaired header errors (HEC)', 'hec1', 'hec_corrected_1bit', 'Headers with one damaged bit, repaired. A few are harmless; a steady stream is an early warning.' ],
	[ 'Repaired header errors, 2 bits', 'hec2', 'hec_corrected_2bit', 'Headers with two damaged bits, repaired. More serious than one bit.' ],
	[ 'Bit errors (BIP)', 'bip', 'bip_errors', 'Bit errors counted over the incoming signal. The box reports these to the ISP too.' ],
	[ 'Damaged frames (CRC)', 'crc', 'rx_crc_errors', 'Data frames that arrived corrupted and were dropped.' ],
	[ 'Lost frame lock (LOF)', 'lof', 'lof', 'Times the box lost track of the signal’s framing: a short outage on the fibre.' ]
];

const minus = s => String(s).replace(/-/g, '−');
const dbmText = nw => { const d = line.dbm(nw); return d == null ? 'No light' : minus(`${d.toFixed(1)} dBm`); };

/*
 * 24 h chart of a history column as inline SVG. val(row) is a number, null
 * (no data: a gap) or NaN (an outage: a red mark); limit is a dashed line.
 * Samples are averaged into 240 steps so a jittery line stays a line on a
 * phone; the labels are HTML so they keep their size at any card width.
 */
function chart(ln, val, fmt, limit, H = 110) {
	const W = 720, STEPS = 240, now = line.now(ln), COL = line.COL;
	const rs = ln.history.filter(r => r[COL.ts] >= now - 86400), x0 = rs.length ? rs[0][COL.ts] : now;
	const v = rs.map(val).filter(y => y != null && !isNaN(y));
	if (!v.length) return h('p', { class: 'text-sm opacity-70' }, 'No data yet.');
	let lo = Math.min(...v), hi = Math.max(...v);
	if (limit != null && limit > lo - 3 && limit < hi + 3) { lo = Math.min(lo, limit); hi = Math.max(hi, limit); }
	if (hi - lo < 2) { lo = (lo + hi) / 2 - 1; hi = lo + 2; }
	const span = Math.max(now - x0, 60), step = Math.max(60, span / STEPS);
	const X = t => ((t - x0) / span * W).toFixed(1);
	const Y = y => (H - 4 - (y - lo) / (hi - lo) * (H - 8)).toFixed(1);
	/* bucket i: [sum, count, outage, first ts] */
	const b = [];
	for (const r of rs) {
		const y = val(r), t = r[COL.ts], i = Math.floor((t - x0) / step);
		const k = b[i] ||= [ 0, 0, false, t ];
		if (y == null) continue;
		if (isNaN(y)) k[2] = true;
		else { k[0] += y; k[1]++; }
	}
	let d = '', marks = '', last = -2;
	b.forEach((k, i) => {
		if (k[2]) marks += `<rect x="${X(k[3])}" y="0" width="3" height="${H}" fill="var(--color-error)" opacity=".6"/>`;
		if (!k[1]) return;
		/* a skipped step: no samples, the box was off */
		d += (i - last > 1 ? 'M' : 'L') + X(k[3]) + ',' + Y(k[0] / k[1]);
		last = i;
	});
	const svg = h('div', { class: 'border-l border-b border-base-content/25', style: `height:${H}px` });
	svg.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="block w-full h-full" role="img" aria-label="Last 24 hours">` +
		(limit != null && limit >= lo && limit <= hi ? `<line x1="0" y1="${Y(limit)}" x2="${W}" y2="${Y(limit)}" stroke="var(--color-error)" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>` : '') +
		marks + `<path d="${d}" fill="none" stroke="var(--color-primary)" stroke-width="1.75" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
	const time = new Date(x0 * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	return h('div', { class: 'grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-xs tabular-nums' },
		h('div', { class: 'flex flex-col justify-between text-right opacity-60 whitespace-nowrap' }, h('span', {}, fmt(hi)), h('span', {}, fmt(lo))),
		svg, h('span', {}),
		h('div', { class: 'flex justify-between opacity-60' }, h('span', {}, time), h('span', {}, 'now')));
}

function range(ln, col, fmt) {
	const r = line.range(ln, col);
	return r ? `${fmt(r[0])} to ${fmt(r[1])}` : '—';
}

const note = t => h('p', { class: 'text-xs opacity-70 mt-3' }, t);

/* TR-069: where a setting came from, and the refused requests in plain words */
const FROM = { setting: 'set here', preset: 'ISP preset', stock: 'stock firmware', olt: 'the ISP’s OLT', dhcp: 'DHCP' };
const ASKED = { SetParameterValues: 'Change settings', Download: 'Download a file or firmware', ScheduleDownload: 'Download a file or firmware',
	Upload: 'Copy a file off the box', Reboot: 'Restart', FactoryReset: 'Factory reset', AddObject: 'Add an entry', DeleteObject: 'Delete an entry',
	ScheduleInform: 'Schedule a check-in', ChangeDUState: 'Install software' };
const ago = t => t ? `${fmtTime(Math.max(0, Math.round(Date.now() / 1000 - t)))} ago` : 'never';
const shortName = n => n.replace(/^(InternetGatewayDevice|Device)\./, '');

export default {
	title: 'Fibre',

	async render(main) {
		const [ board ] = await Promise.all([ maybe('system', 'board'), uci.load('alphawrt', 'network', 'omci', 'xpon', 'cwmp') ]);
		const body = h('div', { class: 'space-y-4' });
		/* outside body, so a refresh doesn't wipe what's being typed */
		const acs = uci.get('cwmp', 'main') ? this.acs() : '';
		let last = null;
		/* line errors, events and the ISP's management (TR-069) fold away; the
		 * fold stays put across refreshes, its contents are redrawn */
		const fold = more('fibre', 'Line errors, events and ISP management'), detail = h('div', { class: 'lg:col-span-2' }), log = h('div', { class: 'lg:col-span-2' });
		let logged = null;
		fold.body.append(detail, log, acs);
		main.append(h('div', { class: 'flex items-center justify-between gap-4' },
			h('h1', { class: 'text-2xl font-bold' }, 'Fibre'),
			h('button', { class: 'btn btn-sm btn-ghost', onclick: () => last && this.report(last, board) }, 'Download report')), body, fold);

		const tick = async () => {
			const [ mode, port ] = line.mode();
			const [ st, ln, pon, ifaces, topo, leases, radios ] = await Promise.all([
				maybe('alphawrt.fibre', 'status').then(r => r.status || {}),
				line.load(),
				maybe('alphawrt', 'pon_info'),
				maybe('network.interface', 'dump').then(r => r.interface || []),
				maybe('alphawrt.fibre', 'topology', {}, null),
				mode == 'bridge' ? [] : maybe('luci-rpc', 'getDHCPLeases', { family: 4 }).then(r => r.dhcp_leases || []),
				mode == 'bridge' ? {} : maybe('luci-rpc', 'getWirelessDevices')
			]);
			const wan = ifaces.find(i => i.interface == 'wan'), wanUp = !!wan?.up;
			const v = line.verdict(st, ln, mode, wanUp);
			last = { st, ln, pon, mode, wanUp, v };
			const net = mode == 'bridge' ? `On ${portName(port)}, dials the Internet`
				: `Wi-Fi ${Object.values(radios).some(r => r.up) ? 'on' : 'off'} · ${leases.length} devices`;
			const sn = line.serialWarning(pon, mode);
			body.replaceChildren(topo?.optics ? card('fibre', 'Your fibre line', null, topology(topo, ln, wanUp, net)) : '',
				alert(v.level, v.title, v.text),
				sn ? alert('warn', sn.title, sn.text, h('a', { href: '#/setup', class: 'btn btn-sm btn-warning mt-2' }, 'Open Quick Setup')) : '',
				this.rxChart(ln), h('div', { class: 'grid gap-4 lg:grid-cols-2 items-start' },
				h('div', { class: 'space-y-4' }, this.light(st, ln), this.registration(st, pon)), this.internet(mode, port, ln, wan, wanUp)));
			detail.replaceChildren(this.errors(st, ln));
			/* only when there is something new: a redraw loses the scroll position and the selection */
			if (logged != ln.events.join('\n')) { logged = ln.events.join('\n'); log.replaceChildren(this.events(ln)); }
			if (acs) await acs.refresh();
		};
		await tick();
		return tick;
	},

	/* ISP management (TR-069): read-only, so the card says what the ISP sees and what it was refused */
	acs() {
		const on = uci.get('cwmp', 'main', 'enabled') != '0', o = k => uci.get('cwmp', 'main', k) || '';
		const head = h('span'), status = h('div', { class: 'space-y-3' }), refused = h('div');
		let listed = null;
		const en = toggle('ISP management on', on, 'Lets your ISP’s system read the fibre signal, optics and connected devices, as the stock firmware does. Every change it asks for is refused.');
		const f = {
			vlan: field('TR-069 VLAN', { value: o('vlan'), type: 'number', placeholder: 'automatic', hint: 'Leave empty to take it from the stock firmware, the ISP’s OLT or the ISP preset.' }),
			url: field('ACS address', { value: o('url'), placeholder: 'automatic', hint: 'Your ISP’s management server, e.g. http://acs.example.com:7547/. Leave empty for automatic (also from DHCP).' }),
			username: field('ACS username', { value: o('username'), placeholder: 'automatic' }),
			password: field('ACS password', { value: o('password'), password: true, placeholder: 'automatic' }),
			connreq_username: field('Connection-request username', { value: o('connreq_username'), placeholder: 'automatic', hint: 'What the ISP’s server uses to ask the box to check in now.' }),
			connreq_password: field('Connection-request password', { value: o('connreq_password'), password: true, placeholder: 'automatic' })
		};
		const btn = h('button', { type: 'button', class: 'btn btn-sm btn-primary', onclick: async () => {
			const v = Object.fromEntries(Object.entries(f).map(([ k, x ]) => [ k, x.input.value.trim() ]));
			if (v.vlan && !(/^\d+$/.test(v.vlan) && +v.vlan >= 1 && +v.vlan <= 4094)) return toast('warn', 'The VLAN is a number from 1 to 4094.');
			/* as cwmp/config.uc: it refuses any other address, and TR-069 then waits */
			if (v.url && !/^https?:\/\/[A-Za-z0-9._-]+(:[0-9]{1,5})?([\/?][A-Za-z0-9._~:\/?#@!$&()*+,;=%|^-]*)?$/.test(v.url)) return toast('warn', 'The ACS address is a web address like http://acs.example.net:7547/path.');
			const set = { enabled: en.input.checked ? '1' : '0' }, ops = [];
			for (const k in v) v[k] ? set[k] = v[k] : o(k) && ops.push([ 'unset', 'cwmp', 'main', k ]);
			btn.disabled = true;
			try {
				if (!await save([ [ 'set', 'cwmp', 'main', set ], ...ops ], { what: 'Saving ISP management' }))
					toast('warn', 'The box didn’t confirm the change, so it was undone.');
				else {
					await uci.load('cwmp');
					toast('ok', 'ISP management saved.');
					el.refresh();
				}
			} catch (e) { toast('bad', e.message); }
			btn.disabled = false;
		} }, 'Save');
		const el = card('key', 'ISP management (TR-069)', head, h('div', { class: 'space-y-3' }, status, refused,
			h('details', { class: 'collapse collapse-arrow bg-base-200' },
				h('summary', { class: 'collapse-title text-sm font-medium' }, 'Settings'),
				h('div', { class: 'collapse-content space-y-1' }, en,
					h('div', { class: 'grid gap-x-4 sm:grid-cols-2' }, Object.values(f)),
					h('div', { class: 'flex justify-end pt-2' }, btn)))), [ 'Exchange log in Advanced', '/cgi-bin/luci/admin/services/cwmp' ]);
		el.refresh = async () => {
			const [ s, ifc ] = await Promise.all([ maybe('alphawrt.cwmp', 'status'), maybe('network.interface.tr069', 'status') ]);
			const st = s.status, c = s.config || {}, src = c.source || {}, cr = s.connreq || {}, ref = s.refused || [];
			const ip = ifc['ipv4-address']?.[0]?.address;
			const live = uci.get('cwmp', 'main', 'enabled') != '0';
			head.replaceChildren(!live ? badge('off', 'Off') : st?.ok ? badge('ok', 'Read-only') : badge('warn', 'Waiting'));
			status.replaceChildren(
				live && st && !st.ok && st.error ? alert('warn', 'Not talking to the ISP yet', st.error) : '',
				rows([
					[ 'Connection', ifc.up ? `Up, ${ip || '?'}${c.mgmt?.vid ? `, VLAN ${c.mgmt.vid}` : ''}` : 'Down' ],
					[ 'TR-069 VLAN', c.mgmt?.vid ? `${c.mgmt.vid} (${FROM[src.vlan] || '?'})` : 'not known yet' ],
					[ 'ACS address', c.acs?.url ? h('span', {}, h('span', { class: 'font-mono text-xs break-all' }, c.acs.url), ` (${FROM[src.acs] || '?'})`) : 'not known yet' ],
					[ 'Last check-in', st?.time ? `${ago(st.time)}, ${st.ok ? 'OK' : 'failed'}` : 'none yet' ],
					[ 'Next check-in', st?.next && live ? (st.next > Date.now() / 1000 ? `in ${fmtTime(Math.round(st.next - Date.now() / 1000))}` : 'now') : '—' ],
					[ 'Last request to check in', cr.last_ok ? ago(cr.last_ok.time) : 'none yet' ],
					[ 'Requests refused', String(ref.length) ]
				]),
				note('Values the ISP sent are never kept, only what it tried to change. The list starts again when the box restarts.'));
			if (listed == JSON.stringify(ref)) return;
			listed = JSON.stringify(ref);
			refused.replaceChildren(ref.length ? h('div', {}, h('p', { class: 'text-sm font-medium mb-1' }, 'What the ISP tried to change (all refused)'),
					h('ul', { class: 'text-xs space-y-1 max-h-60 overflow-y-auto bg-base-200 rounded-box p-3' }, ref.slice().reverse().map(r =>
						h('li', {}, h('span', { class: 'opacity-60 tabular-nums' }, new Date(r.time * 1000).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })), ' ',
							h('span', { class: 'font-medium' }, ASKED[r.method] || r.method),
							r.params?.length ? h('span', { class: 'block font-mono opacity-70 break-all' }, r.params.map(shortName).join(', ')) : '')))) : '');
		};
		return el;
	},

	light(st, ln) {
		const thr = ln.thr;
		return card('fibre', 'Light and laser', null, h('div', {}, rows([
			[ 'Received light', h('span', {}, dbmText(st.bosa_rx_power_nw),
				h('span', { class: 'block text-xs font-normal opacity-60' }, `24 h: ${range(ln, line.COL.rx, nw => minus(line.dbm(nw).toFixed(1)))} dBm`),
				h('span', { class: 'block text-xs font-normal opacity-60' }, `Good: ${minus(thr.rxMin)} to ${minus(thr.rxMax)} dBm`)) ],
			[ 'Sent light', dbmText(st.bosa_tx_power_nw) ],
			[ 'Laser current', st.bosa_bias_ua ? `${(st.bosa_bias_ua / 1000).toFixed(1)} mA` : '—' ],
			[ 'Optics temperature', st.bosa_temperature_mc ? h('span', {}, `${(st.bosa_temperature_mc / 1000).toFixed(1)} °C`,
				h('span', { class: 'block text-xs font-normal opacity-60' }, `24 h: ${range(ln, line.COL.temp, t => `${(t / 1000).toFixed(0)} °C`)}`)) : '—' ],
			[ 'Optics voltage', st.bosa_voltage_uv ? `${(st.bosa_voltage_uv / 1e6).toFixed(2)} V` : '—' ]
		]), note('Weak light: a dirty connector, a tight bend or a damaged fibre.')));
	},

	rxChart(ln) {
		return card('fibre', 'Received light, last 24 h', null, h('div', {},
			chart(ln, r => r[line.COL.rx] > 0 ? line.dbm(r[line.COL.rx]) : NaN, y => minus(`${y.toFixed(1)} dBm`), ln.thr.rxMin, 160),
			note(`Red: no light. Dashed: the lowest light that works (${minus(ln.thr.rxMin)} dBm). Sags or jumps mean a loose or bent fibre.`)));
	},

	registration(st, pon) {
		/* the identity this box gives the ISP (GN630V: omci, SK-G7220: xpon); the password stays hidden until asked */
		const conf = uci.get('xpon', 'main') ? 'xpon' : 'omci', sn = uci.get(conf, 'main', 'serial'), pw = uci.get(conf, 'main', 'password');
		const flip = ev => { this.showPw = !this.showPw; ev.currentTarget.closest('section').replaceWith(this.registration(st, pon)); };
		const secret = pw ? h('span', { class: 'inline-flex items-center justify-end gap-1' },
			h('span', { class: 'font-mono whitespace-nowrap' }, this.showPw ? pw : '••••••••'),
			h('button', { type: 'button', class: 'btn btn-ghost btn-xs btn-square', title: this.showPw ? 'Hide' : 'Show', 'aria-label': this.showPw ? 'Hide the PLOAM password' : 'Show the PLOAM password', onclick: flip }, icon('eye', 'size-4'))) : 'not set';
		return card('box', 'Registration', null, rows([
			[ 'State', PON_STATES[st.state] || PON_STATES[0] ],
			[ 'Serial number', sn ? h('span', { class: 'font-mono' }, sn) : 'not set' ],
			[ 'PLOAM password', secret ],
			[ 'ONU ID', st.state == 5 && st.onu_id != null ? String(st.onu_id) : '—' ],
			[ 'Internet VLAN from the ISP', pon.vlan ? String(pon.vlan) : 'not provisioned yet' ]
		]));
	},

	internet(mode, port, ln, wan, wanUp) {
		if (mode == 'bridge')
			return card('globe', 'Internet', null, h('div', {}, rows([
				[ 'Mode', MODES.bridge ], [ 'Connection', `Made by your own router on ${portName(port)}` ]
			]), note('Your router dials the Internet, so its login, delay and loss checks are on the router.')));
		const COL = line.COL, lastRow = ln.history.at(-1) || [];
		const pings = ln.history.map(r => r[COL.ping]).filter(p => p != null);
		const logins = line.recent(ln, / (internet: |internet login failed|ISP says)/, 86400);
		return card('globe', 'Internet', null, h('div', { class: 'space-y-3' }, rows([
			[ 'Mode', MODES[mode] || mode ],
			[ 'Connection', wanUp ? `Up for ${fmtTime(wan.uptime)}` : 'Down' ],
			[ 'Drops in the last 24 h', String(line.recent(ln, / internet: down$/, 86400).length) ],
			[ 'Delay to the ISP', lastRow[COL.ping] != null ? `${lastRow[COL.ping]} ms, ${lastRow[COL.loss] || 0}% lost` : '—' ],
			[ 'Delay over 24 h', pings.length ? `average ${Math.round(pings.reduce((a, b) => a + b, 0) / pings.length)} ms, worst ${Math.max(...pings)} ms` : '—' ]
		]), chart(ln, r => r[COL.loss] == 100 ? NaN : r[COL.ping], y => `${Math.round(y)} ms`),
			logins.length > 0 && h('pre', { class: 'text-xs whitespace-pre-wrap bg-base-200 rounded-box p-3' }, logins.slice(-10).reverse().join('\n')),
			note('A ping to the ISP’s gateway every minute. Red: no reply. Below: logins and drops, last 24 h.')));
	},

	errors(st, ln) {
		const c = ln.counters, e15 = line.errors(ln, 900), e24 = line.errors(ln, 86400), thr = ln.thr;
		const cell = (t, cls = '') => h('td', { class: `text-right tabular-nums whitespace-nowrap ${cls}` }, t);
		return card('warn', 'Line errors', null, h('div', { class: 'overflow-x-auto -mx-1' }, h('table', { class: 'w-full text-sm' },
			h('thead', {}, h('tr', { class: 'text-xs opacity-60' }, h('th', { class: 'text-left font-normal py-1' }, 'Counter'),
				[ 'Since boot', '15 min', '24 h' ].map(t => h('th', { class: 'text-right font-normal py-1 pl-3 whitespace-nowrap' }, t)))),
			h('tbody', { class: 'divide-y divide-base-300' },
				ERRORS.map(([ name, key, live, help ]) => h('tr', {},
					h('td', { class: 'py-2 pr-2' }, h('span', { class: 'font-medium' }, name), h('span', { class: 'block text-xs opacity-60' }, help)),
					cell(c[live] ?? '—', 'pl-3'), cell(e15[key], 'pl-3'), cell(e24[key], 'pl-3'))),
				h('tr', {}, h('td', { class: 'py-2 pr-2' }, h('span', { class: 'font-medium' }, 'Bit error rate'),
					h('span', { class: 'block text-xs opacity-60' }, `Bit errors per bit received, from BIP. The ISP’s equipment alarms at 1e-${thr.sd} (signal degraded) and 1e-${thr.sf} (signal fail).`)),
					cell(''), cell(line.fmtBer(line.ber(ln, 900)), 'pl-3'), cell(line.fmtBer(line.ber(ln, 86400)), 'pl-3')),
				h('tr', {}, h('td', { class: 'py-2 pr-2 font-medium' }, 'Error correction (FEC)'),
					h('td', { colspan: 3, class: 'text-right pl-3' }, st.fec_downstream == 2
						? `${c.fec_corrected_codewords || 0} repaired, ${c.fec_uncorrectable_codewords || 0} not repairable` : 'Off (set by the ISP)'))))));
	},

	events(ln) {
		return card('system', 'Events', null, h('div', {}, ln.events.length
			? h('pre', { class: 'text-xs whitespace-pre-wrap max-h-80 overflow-y-auto bg-base-200 rounded-box p-3' }, ln.events.slice(-50).reverse().join('\n'))
			: h('p', { class: 'text-sm opacity-70' }, 'Nothing logged yet.'), note('The latest events, kept across restarts.')));
	},

	report(l, b) {
		const c = l.ln.counters, fmtDbm = nw => line.fmtDbm(nw);
		const out = [
			`AlphaWRT fibre report, ${new Date().toISOString()}`,
			`Firmware: ${b.release?.distribution || ''} ${b.release?.version || ''}, ${b.model || ''}`,
			`Mode: ${l.mode}, ISP preset: ${uci.get('alphawrt', 'setup', 'isp') || '-'}`,
			`Verdict: ${l.v.title}. ${l.v.text}`,
			'',
			`State: ${PON_STATES[l.st.state] || '-'}, ONU ID ${l.st.onu_id}, Internet VLAN ${l.pon.vlan || '-'}`,
			`RX ${fmtDbm(l.st.bosa_rx_power_nw)}, TX ${fmtDbm(l.st.bosa_tx_power_nw)}, bias ${l.st.bosa_bias_ua} uA, temp ${l.st.bosa_temperature_mc} mC, voltage ${l.st.bosa_voltage_uv} uV`,
			`FEC downstream: ${l.st.fec_downstream == 2 ? 'on' : 'off'}`,
			`OLT thresholds: SF 1e-${l.ln.thr.sf}, SD 1e-${l.ln.thr.sd}, light ${l.ln.thr.rxMin} to ${l.ln.thr.rxMax} dBm`,
			`Bit error rate: 15 min ${line.fmtBer(line.ber(l.ln, 900))}, 24 h ${line.fmtBer(line.ber(l.ln, 86400))}`,
			`Internet: ${l.wanUp ? 'up' : 'down'}`,
			'',
			'Counters since boot:',
			...Object.keys(c).map(k => `  ${k}=${c[k]}`),
			'', 'History (ts state rx_nw tx_nw bias_ua temp_mc hec1 hec2 hecu crc bip lof fec_cw fec_ucw ping_ms loss_pct rx_frames):',
			...l.ln.history.map(r => '  ' + r.map(x => x == null ? '-' : x).join(' ')),
			'', 'Events:', ...l.ln.events.map(e => '  ' + e)
		];
		const a = h('a', { href: URL.createObjectURL(new Blob([ out.join('\n') + '\n' ], { type: 'text/plain' })), download: 'alphawrt-fibre-report.txt' });
		document.body.append(a);
		a.click();
		a.remove();
	}
};
