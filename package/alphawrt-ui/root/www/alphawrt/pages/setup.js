// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
// Copyright (C) 2026 Ken Marfilla
/*
 * Quick Setup, one question per screen (the layout of ui-draft/setup.html):
 *   welcome -> password (only while there is none) -> country -> how you'll use it -> provider -> fibre identity
 *   -> Internet login / your router -> Wi-Fi -> plug in the fibre -> review.
 * Port of luci-app-alphawrt's alphawrt/quicksetup.js: the same uci writes,
 * the password and fibre identity applied at their own steps (Finish saves
 * the identity if that step's button wasn't used), the rest staged and
 * applied at the end with rollback. If the computer's connection
 * moves with the new mode, the box undoes the change and the page offers to
 * apply without the check and names the address to open, as LuCI did.
 */
import { h, icon, rows, field, toggle, choice, modal, busy, toast } from '../lib/ui.js';
import { call, maybe, uci, list, noPassword as hasNoPassword, sessionId, limit } from '../lib/rpc.js';
import { save, awaitReconnect } from '../lib/apply.js';
import line from '../lib/line.js';

const IDENTITY = [ 'serial', 'password', 'equipment_id', 'hardware_version', 'software_version_0', 'software_version_1', 'omcc_version', 'traffic_management_option' ];
/* fields an ONT-model preset fills; serial and PLOAM password always come from the user */
const ONT_FIELDS = [ 'equipment_id', 'hardware_version', 'software_version_0', 'software_version_1', 'traffic_management_option' ];
/* the board's LAN ports, read from its devices at load (the SK-G7220 Black has lan1-lan5) */
let LAN_PORTS = [ 'lan1', 'lan2', 'lan3', 'lan4' ];
/* the port this browser is on (cgi-bin/alphawrt-port); on Wi-Fi, or not known: none of LAN_PORTS */
let myPort;
const PORT_LABEL = p => [ p, p.replace(/^lan/, 'LAN ') ];
let PORTS = LAN_PORTS.map(PORT_LABEL);
/* combo mode can give this port to the ISP's IPTV box (br-iptv), as stock does for Unifi */
const IPTV_PORT = 'lan4';
const MODES = { combo: 'Fibre and router (combo)', halfbridge: 'Fibre and your router (half-bridge)', bridge: 'Fibre only (bridge)', router: 'Router only', ap: 'Mesh access point' };
/* the modes where this box dials the Internet over the fibre */
const routed = () => d.mode == 'combo' || d.mode == 'halfbridge';
/* AP mode: no fibre, no internet login, no router of its own (alphawrt-mesh) */
const noFibre = () => d.mode == 'router' || d.mode == 'ap';
/* an access point that has joined copies its Wi-Fi from the main box every 10 s */
const fromMain = () => joined && d.mode == 'ap';
/* boards with a WAN port on the fibre's SerDes: Router only uses that port, after a restart */
const wanPort = () => d.mode == 'router' && wanSwitch.supported;
/* the countries in wireless-regdb, which sets the channels and power Wi-Fi may use */
const COUNTRIES = 'AD AE AF AI AL AM AR AS AT AU AW AZ BA BB BD BE BF BG BH BL BM BN BO BR BS BT BW BY BZ CA CF CH CI CL CN CO CR CU CX CY CZ DE DK DM DO DZ EC EE EG ES ET FI FM FO FR GB GD GE GF GH GI GL GP GR GT GU GY HK HN HR HT HU ID IE IL IM IN IR IS IT JM JO JP KE KH KN KP KR KW KY KZ LB LC LI LK LS LT LU LV MA MC MD ME MF MH MK MN MO MP MQ MR MT MU MV MW MX MY NA NG NI NL NO NP NZ OM PA PE PF PG PH PK PL PM PR PT PW PY QA RE RO RS RU RW SA SE SG SI SK SM SN SR SV SX SY TC TD TG TH TN TR TT TW TZ UA UG US UY UZ VA VC VE VI VN VU WF WS YE YT ZA ZW'.split(' ');
/* where 5 GHz can't reach 160 MHz, and auto channel then fails: widest it can use, from the same list */
const MAX80 = 'BD BH BO BZ CU NG PK'.split(' '), MAX40 = 'CF GU KP SV WS'.split(' ');
const fitWidth = (mode, c) => {
	const max = MAX40.includes(c) ? 40 : MAX80.includes(c) ? 80 : 320, [ , gen, w ] = /^([A-Z]+)(\d+)$/.exec(mode || '') || [];
	return w > max ? gen + max : mode;
};
const countryName = c => new Intl.DisplayNames([ 'en' ], { type: 'region' }).of(c);
const wifiRadios = () => uci.sections('wireless', 'wifi-device');
const SETUP_TIMEOUT = 90;   // seconds the box waits for this page to confirm a new mode

/* "48575443xxxxxxxx" (vendor as hex, as some ISPs print it) -> "HWTCxxxxxxxx" */
function normalizeSerial(v) {
	v = (v || '').trim();
	if (/^[0-9A-Fa-f]{16}$/.test(v)) {
		const vendor = v.slice(0, 8).match(/../g).map(x => String.fromCharCode(parseInt(x, 16))).join('');
		if (/^[A-Z0-9]{4}$/.test(vendor)) return vendor + v.slice(8).toUpperCase();
	}
	return /^[A-Za-z0-9]{4}[0-9A-Fa-f]{8}$/.test(v) ? v.toUpperCase() : v;
}

/* A preset with stock_prefill (Converge) fills the GPON serial and the Internet VLAN from the
 * stock firmware's romfile, when it is still in the other bank (rpcd stock_identity and
 * stock_wan). Only the serial is taken from stock_identity, not the OMCI identity it reports
 * for TM's units. The serial only when empty; the VLAN replaces the preset's default, except
 * in Router only, where the provider's box handles it. Returns what it filled. */
export function stockPrefill(d, id, wan) {
	const got = [], serial = normalizeSerial(id?.serial || '');
	if (!d.serial && /^[A-Z0-9]{4}[0-9A-F]{8}$/.test(serial)) { d.serial = serial; got.push('serial number'); }
	const vlan = +wan?.vlan || 0;
	if (d.mode != 'router' && vlan >= 1 && vlan <= 4094) { d.vlan = String(vlan); got.push(`Internet VLAN (${vlan})`); }
	return got;
}
/* The provider's own ONT model, when ont.json lists exactly one for it and the preset has no
 * stock identity to use instead (TIME -> its Huawei): the box then answers the OLT as that model,
 * not as this board. */
export function ispOnt(q, onts) {
	if (!q || q.stock_identity) return null;
	const m = (onts || []).filter(t => t.isps?.includes(q.id));
	return m.length == 1 ? m[0] : null;
}
const useOnt = t => { d.ont = t.id; for (const k of ONT_FIELDS) d[k] = t[k] || ''; if (t.omcc_version) d.omcc_version = t.omcc_version; };

async function prefillFromStock() {
	const [ id, wan ] = await Promise.all([ maybe('alphawrt', 'stock_identity', {}, null), maybe('alphawrt', 'stock_wan', {}, null) ]);
	d.prefilled = stockPrefill(d, id?.error ? null : id, wan?.error ? null : wan);
	draw();
}

const CONFIGS = [ 'alphawrt', 'dhcp', 'firewall', 'network', 'omci', 'xpon', 'system', 'wireless', 'pihole' ];
let wanSwitch = {};
let hbc = null;
/* LuCI's zone table (luci getTimezones): the browser's zone becomes the box's,
 * in any country, with its DST rule; MY falls back to UTC+8 without the table */
let zones = null;
const browserTz = () => {
	const z = Intl.DateTimeFormat().resolvedOptions().timeZone, t = zones?.[z]?.tzstring;
	return t ? { zonename: z.replace(/_/g, ' '), timezone: t } : null;
};
const tzLabel = () => browserTz() ? `Time zone: ${browserTz().zonename} (from this device)` : 'Malaysian time zone (UTC+8)';
const tzShown = () => !!browserTz() || d.country == 'MY';
let d, presets, onts, phStatus, phPresets, first, noPassword, lowMem, cur, err, fibre, root, session, macs;
/* how the box was set up when the page opened: { mode, port, iptv, wifiOff },
 * and joined: a mesh access point that takes its Wi-Fi from the main box.
 * A later run writes only what changed against it, so choices made on other
 * pages (a band off, WPA2 only, IPv6 off, a port taken out) stay. */
let was, joined;

const preset = () => presets.find(p => p.id == d.isp);
/* half-bridge: the router that gets the public address. "" = first device to ask */
function routerPick() {
	const seen = (hbc?.port == d.port ? hbc.clients : []) || [];
	const opts = [ [ '', 'Any device (first to ask)' ], ...seen.map(c => [ c.mac, `${c.name || 'Unnamed device'} (${c.mac})` ]) ];
	if (d.hb_router && !seen.some(c => c.mac == d.hb_router)) opts.push([ d.hb_router, `Saved router (${d.hb_router})` ]);
	return [ pick('Your router', 'hb_router', opts),
		h('p', { class: 'text-xs opacity-70 mt-1 mb-3' }, seen.length
			? 'Devices that asked this box for an address on that port. Pick your router so only it gets the public address, even if a laptop is plugged in too. A laptop on that port then gets a 192.168.100.x address and opens this box at 192.168.100.1.'
			: 'No device has asked on that port yet. Plug your router in, then come back here to pick it.') ];
}
/* bridge mode: the main router's address next to the box's 192.168.100.1 (issues/0008) */
const gwError = v => /^192\.168\.100\.(\d{1,3})$/.test(v) && +v.split('.')[3] > 1 && +v.split('.')[3] < 255 ? null
	: 'Enter your router’s address on the 192.168.100.x network (2 to 254), for example 192.168.100.2.';
/* bridge mode with the box's Wi-Fi kept on: its devices reach the internet through the router (issues/0033) */
const wifiPath = () => d.mode == 'bridge' && d.wifi_keep && !!d.pihole_gw && !gwError(d.pihole_gw);

/* --- form pieces bound to d --- */
function bound(el, key, redraw) {
	el.input.addEventListener(el.input.type == 'checkbox' ? 'change' : 'input', () => {
		d[key] = el.input.type == 'checkbox' ? el.input.checked : el.input.value;
		if (redraw) draw();
	});
	return el;
}
const text = (label, key, o = {}) => bound(field(label, { value: d[key] || '', ...o }), key, o.redraw);
const sw = (label, key, hint) => bound(toggle(label, !!d[key], hint), key, true);
/* the out-of-box band names: one name without "2.4G" when they share it */
const sameName = n => { const m = /^(AlphaWRT .+) 2\.4G$/.exec(n || ''); return m && d.ssid1 == `${m[1]} 5G` && d.key0 == d.key1 ? m[1] : n; };
function sameSw() {
	const el = sw('Same name and password on both bands', 'same', 'Phones pick the faster band by themselves.');
	el.input.addEventListener('change', () => { if (d.same) { d.ssid0 = sameName(d.ssid0); draw(); } });
	return el;
}
const pick = (label, key, options) => bound(choice(label, options, d[key]), key, true);

function card(key, value, title, textLine, tag, onpick) {
	const r = h('input', { type: 'radio', name: key, class: 'radio radio-primary radio-sm mt-1', checked: d[key] == value });
	r.addEventListener('change', () => { d[key] = value; onpick?.(value); draw(); });
	return h('label', { class: 'flex gap-3 p-4 rounded-box bg-base-100 border border-base-300 cursor-pointer has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary' },
		r, h('span', { class: 'flex-1 min-w-0' },
			h('span', { class: 'flex items-center gap-2 font-semibold' }, title, tag),
			textLine && h('span', { class: 'block text-sm opacity-70 mt-1' }, textLine)));
}

const note = (cls, ic, kids) => h('div', { role: 'status', class: `alert alert-soft ${cls} items-start text-sm mt-4` }, icon(ic, 'size-5 shrink-0'), h('div', {}, kids));

/* the provider's box handles the VLAN in Router only, but for TM's, which passes the login
 * tagged (router_vlan). A VLAN typed by hand comes back with the mode it was for; coming
 * from Router only the provider's own ONT model is still to be filled in */
const modeVlan = m => {
	const p = preset(), same = d.isp == was.isp, t = m != 'router' && m != 'ap' && !d.equipment_id && ispOnt(p, onts);
	d.vlan = same && m == was.mode ? was.now
		: m == 'router' && !(p?.router_vlan && d.proto == 'pppoe') ? '' : String(same && was.vlan || p?.vlan || '');
	if (t) useOnt(t);
};

/* behind the provider's own box its VLAN goes with the login only: without one the Internet comes untagged */
const loginVlan = proto => {
	const p = preset();
	if (d.mode == 'router' && p?.router_vlan) d.vlan = proto == 'pppoe' ? String(p.vlan) : '';
};

const apNote = () => note('alert-warning', 'warn', [ h('b', {}, 'This page loses the box, and it can’t undo this by itself. '),
	'It stops handing out addresses and takes one from your main box instead. Then plug it into the main box: it joins by itself within a minute. If it doesn’t, approve it on the main box’s Mesh page. A computer plugged straight into this box can still open it at 192.168.254.1 (set the computer to 192.168.254.2).' ]);

/* --- the steps --- */
const STEPS = {
	welcome: {
		rail: 'Welcome',
		body: () => [
			h('h1', { class: 'text-3xl font-bold leading-tight' }, first ? 'Let’s set up your fibre box' : 'Quick Setup'),
			h('p', { class: 'mt-3 opacity-80' }, first ? 'About 5 minutes. Have these ready:' : 'Change how the box connects. Have these ready:'),
			h('ul', { class: 'mt-4 space-y-3' }, [
				[ 'key', 'Your Internet login', 'The PPPoE username and password from your provider’s welcome email or self-care portal.' ],
				[ 'fibre', 'Your old fibre box', 'Its serial number (“GPON SN”) and PLOAM password, from its label or status page.' ],
				wifiRadios().length && [ 'wifi', 'A Wi-Fi name and password', 'Keep your old ones and your devices reconnect by themselves.' ]
			].filter(Boolean).map(([ ic, t, x ]) => h('li', { class: 'flex gap-3' },
				h('span', { class: 'grid place-items-center size-9 shrink-0 rounded-full bg-base-100 text-primary' }, icon(ic)),
				h('span', {}, h('b', {}, t), h('span', { class: 'block text-sm opacity-70' }, x))))),
			note('alert-warning', 'warn', [ h('b', {}, 'Don’t plug in the fibre yet. '),
				'The box saves its identity first, so your provider never sees an unknown box. Repeated unknown boxes can get a serial number blocked.' ])
		]
	},

	password: {
		rail: 'Password',
		/* only while the box has no password: never ask again once one is set */
		skip: () => !noPassword,
		title: 'Set a password for this box',
		lead: () => 'It protects these pages, Advanced settings and SSH (user “root”). Right now anyone on your network could change things.',
		body: () => [
			text('New password', 'pw1', { password: true, autocomplete: 'new-password', hint: 'At least 8 characters.' }),
			text('Type it again', 'pw2', { password: true, autocomplete: 'new-password' })
		],
		async check() {
			if ((d.pw1 || '').length < 8) return 'The password needs at least 8 characters.';
			if (d.pw1 != d.pw2) return 'The two passwords don’t match.';
			const r = await call('luci', 'setPassword', { username: 'root', password: d.pw1 }).catch(() => ({}));
			if (!r.result) return 'Setting the password failed.';
			d.root_password = d.pw1;
			d.pw1 = d.pw2 = '';
		}
	},

	country: {
		rail: 'Country',
		title: 'Which country is this box in?',
		lead: () => 'Each country has its own Wi-Fi rules. This sets the channels and power the box may use. If you change it, the box picks new channels, and Wi-Fi can take about 2 minutes to come back.',
		skip: () => !wifiRadios().length,
		body: () => [ pick('Country', 'country', COUNTRIES.map(c => [ c, countryName(c) ]).sort((a, b) => a[1].localeCompare(b[1]))) ]
	},

	mode: {
		rail: 'How you’ll use it',
		title: 'How will you use this box?',
		body: () => h('div', { class: 'space-y-3' },
			card('mode', 'combo', MODES.combo, 'The fibre goes into this box and it does everything: Internet login, Wi-Fi and your home network. It replaces your provider’s box.',
				h('span', { class: 'badge badge-soft badge-primary badge-sm' }, 'Most people'), modeVlan),
			card('mode', 'halfbridge', MODES.halfbridge, 'This box does the Internet login, then hands the public IP address to your own router (UniFi, MikroTik…) on a LAN port. Your router gets the real address with no double NAT; this box keeps fibre, IPTV, voice and its own Wi-Fi.', null, modeVlan),
			card('mode', 'bridge', MODES.bridge, 'This box only converts the fibre. Your own router (ASUS, TP-Link, Deco…) plugs into a LAN port and does the Internet login and Wi-Fi.', null, modeVlan),
			/* a box with one port and no Wi-Fi would be left with no way in */
			(wanSwitch.supported || LAN_PORTS.length > 1 || wifiRadios().length > 0 || was.mode == 'router') && card('mode', 'router', MODES.router, wanSwitch.supported
				? 'Keep your provider’s fibre box. Plug it into the 2.5G WAN port, and this box works as your router. It restarts when setup finishes, and the fibre port is off in this mode.'
				: 'Keep your provider’s fibre box. Plug it into a LAN port of this box, which then works as your router.', null, modeVlan),
			wifiRadios().length && card('mode', 'ap', MODES.ap, 'Extend the Wi-Fi of your main AlphaWRT box. Plug any port of this box into the main box (or into another access point) with a cable. It takes the main box’s Wi-Fi name, password and hotspot block. A new box does all this by itself: just plug it in.', null, modeVlan))
	},

	pihole: {
		rail: 'Block ads & trackers',
		skip: () => d.mode == 'ap',
		title: 'Block ads and trackers with Pi-hole?',
		lead: () => 'Pi-hole stops ads, tracking and malicious domains for every phone, laptop and smart TV on your network automatically.',
		body() {
			const presetOptions = phPresets?.length ? phPresets.map(p => [ p.id, `${p.name} · ${p.about}` ]) : [
				[ 'multi', 'Normal · Recommended for most homes' ],
				[ 'light', 'Light · Basic ad and tracker blocking' ],
				[ 'pro', 'Pro · Extended blocking' ]
			];
			return [
				h('div', { class: 'space-y-3' },
					card('pihole', '1', lowMem ? 'Yes, turn on Pi-hole' : 'Yes, turn on Pi-hole (Recommended)',
						lowMem ? 'Blocks ads and malicious domains for your devices. This box has little memory: Pi-hole uses a good share of it.' : 'Blocks ads and malicious domains automatically across all your devices using Hagezi blocklists.',
						!lowMem && h('span', { class: 'badge badge-soft badge-primary badge-sm' }, 'Recommended')),
					card('pihole', '0', 'No, use standard DNS',
						'No ad blocking. You can turn it on later on the Pi-hole page.')),
				d.mode == 'bridge' && d.pihole == '1' && note('alert-info', 'info', [
					h('b', {}, 'Bridge mode: '),
					'Pi-hole reaches the internet through your router. Give your router’s Internet (WAN) port a second address on 192.168.100.x and let it forward this box’s traffic, then set its DNS server to ',
					h('b', {}, '192.168.100.1'),
					'.'
				]),
				d.mode == 'bridge' && d.pihole == '1' && h('div', { class: 'mt-4' },
					text('Your router’s address', 'pihole_gw', { placeholder: '192.168.100.2', hint: 'This box sends its own internet traffic (block lists, time) here.' })),
				d.pihole == '1' && h('div', { class: 'mt-6 space-y-4 p-4 rounded-box bg-base-100 border border-base-300' },
					h('h3', { class: 'font-semibold text-sm' }, 'Pi-hole settings'),
					pick('Blocklist preset', 'pihole_preset', presetOptions),
					sw('Threat intelligence feed', 'pihole_tif', 'Also block known phishing and malware domains (+213,000 domains).'),
					!phStatus?.password_set && text(d.root_password ? 'Pi-hole admin password (optional)' : 'Pi-hole admin password', 'pihole_pw', {
						password: true,
						placeholder: d.root_password ? 'Leave empty to use box password' : 'At least 8 characters',
						hint: d.root_password ? 'Uses the password you set in Step 1 if left empty.' : 'At least 8 characters for the Pi-hole web admin.'
					})
				)
			];
		},
		check() {
			if (d.pihole != '1') return;
			if (d.mode == 'bridge' && gwError(d.pihole_gw)) return gwError(d.pihole_gw);
			const pw = d.pihole_pw || d.root_password;
			if (!phStatus?.password_set && (!pw || pw.length < 8))
				return 'Set a password for the Pi-hole admin (at least 8 characters).';
			if (d.pihole_pw && d.pihole_pw.length < 8)
				return 'The Pi-hole admin password needs at least 8 characters.';
		}
	},

	isp: {
		rail: 'Provider',
		skip: () => d.mode == 'ap',
		title: 'Who is your fibre provider?',
		lead: () => 'This only fills in the usual settings. You can change them on the next screens.',
		body: () => h('div', { class: 'space-y-3' }, presets.map(p => card('isp', p.id, p.name,
			p.id == 'other' ? 'Maxis, CelcomDigi and others: you enter the settings.'
				: [ p.proto == 'pppoe' ? 'PPPoE' : 'Automatic IP', p.vlan ? `VLAN ${p.vlan}` : '' ].filter(Boolean).join(' · '),
			null, id => {
				const q = presets.find(x => x.id == id);
				/* the last provider's ONT model must not go to this one; back to it, its own returns */
				const own = ispOnt(q, onts), t = own || (first || !was.isp || id == was.isp ? was.ont : { id: '' });
				useOnt(own || { ...t, omcc_version: '' });
				Object.assign(d, { proto: q.proto, vlan: q.vlan && (d.mode != 'router' || q.router_vlan) ? String(q.vlan) : '', omcc_version: own?.omcc_version || q.omcc_version || t.omcc_version || '',
					olt_profile: q.olt_profile || '', trunk: !!q.bridge_trunk, iptv_vlan: q.iptv_vlan ? String(q.iptv_vlan) : '' });
				if (!q.iptv_vlan) d.iptv = false;
				d.prefilled = [];
				if (q.stock_prefill) prefillFromStock();
			}))),
		check: () => d.isp ? null : 'Choose your provider, or Other.'
	},

	identity: {
		rail: 'Fibre identity',
		title: 'Fibre identity',
		skip: noFibre,
		lead: () => 'Copy these from the fibre box your provider installed, so the provider’s equipment accepts this one in its place. Don’t guess: ask your provider if they aren’t on its label or status page.',
		body() {
			const p = preset() || {}, models = onts.filter(t => !t.isps || t.isps.includes(p.id) || p.id == 'other');
			return [
				p.note && h('p', { class: 'text-xs opacity-70 mb-3' }, p.note),
				p.stock_prefill && d.prefilled?.length > 0 && note('alert-info', 'info', `Filled in from this box’s stock firmware: ${d.prefilled.join(' and ')}. Check it against the label.`),
				p.stock_identity && h('div', {},
					h('button', { type: 'button', class: 'btn btn-outline btn-primary w-full', onclick: async () => {
						const r = await maybe('alphawrt', 'stock_identity');
						if (!r || r.error) return toast('warn', r?.error || 'Could not read the stock configuration.');
						for (const k of IDENTITY) if (r[k]) d[k] = r[k];
						draw();
					} }, icon('key', 'size-4'), 'Use the saved stock identity'),
					h('p', { class: 'text-xs opacity-70 mt-2' }, 'The identity the stock firmware kept. Only if your provider supplied this box itself (Unifi does).'),
					h('div', { class: 'divider text-xs opacity-60' }, 'or copy it from your old box')),
				models.length > 0 && (() => {
					const el = pick('Your provider’s fibre box', 'ont', [ [ '', 'Choose the model' ], ...models.map(t => [ t.id, t.name ]) ]);
					el.input.addEventListener('change', () => {
						const t = onts.find(x => x.id == el.input.value);
						if (t) useOnt(t);
						draw();
					});
					return el;
				})(),
				text('Serial number (GPON SN)', 'serial', { placeholder: 'ABCD12345678', hint: 'On the label of your provider’s box (“GPON SN” or “ONT SN”), or its status page.' }),
				text('PLOAM password', 'password', { password: true,
					hint: p.id == 'time' ? 'For TIME this is your PPPoE password (TIME Self Care).' : 'Also called the ONT password or registration ID. Leave empty if your provider doesn’t use one.' }),
				h('details', { class: 'collapse collapse-arrow bg-base-100 border border-base-300 mt-4' },
					h('summary', { class: 'collapse-title text-sm font-medium' }, 'Model details (filled in by the model above)'),
					h('div', { class: 'collapse-content' },
						text('Equipment ID', 'equipment_id'), text('Hardware version', 'hardware_version'),
						text('Software version (image 0)', 'software_version_0'), text('Software version (image 1)', 'software_version_1'),
						text('OMCC version', 'omcc_version', { hint: 'Only if your provider or a verified stock configuration gives it.' })))
			];
		},
		check() {
			d.serial = normalizeSerial(d.serial);
			if (!/^[A-Z0-9]{4}[0-9A-F]{8}$/.test(d.serial)) return 'The serial number is 4 letters and 8 digits or letters A–F (like ABCD1234ABCD), or 16 hex digits.';
			if (d.password && !(d.password.length <= 10 || /^[0-9A-Fa-f]{20}$/.test(d.password))) return 'The PLOAM password is up to 10 characters, or 20 hex digits.';
		}
	},

	login: {
		skip: () => d.mode == 'ap',
		rail: () => d.mode == 'bridge' ? 'Your router' : 'Internet login',
		title: () => d.mode == 'bridge' ? 'Connect your own router' : 'Internet login',
		body() {
			const p = preset() || {};
			if (d.mode == 'bridge')
				return [
					pick('Plug your router’s WAN port into', 'port', PORTS),
					h('p', { class: 'text-xs opacity-70 mt-1' }, LAN_PORTS.length == 1 ? 'Your router then reaches this page at 192.168.100.1 only: give your router’s WAN an address in 192.168.100.x first, or you can only get back here with a reset.' : 'Not the port your computer is on. The other ports keep this page at 192.168.1.1; your router reaches it at 192.168.100.1.'),
					h('div', { class: 'mt-3' }, sw('Pass every provider VLAN, tagged (trunk)', 'trunk',
						'Your router then handles Internet, IPTV and voice itself, like TM’s own bridge mode (Unifi: Internet 500, IPTV 600, voice 400). Off: only the Internet, untagged.')),
					!d.trunk && text('Internet VLAN', 'vlan', { hint: 'Filled in from the provider. Once the fibre registers, the VLAN your provider’s equipment sends replaces it.' }),
					note('alert-info', 'info', 'Your router does the Internet login (PPPoE) with the username and password from your provider.')
				];
			return [
				d.mode == 'halfbridge' && [ pick('Plug your router’s WAN port into', 'port', PORTS),
					h('p', { class: 'text-xs opacity-70 mt-1 mb-3' }, (LAN_PORTS.length == 1 ? 'This box has one port: finish setup, then plug your router into it.' : 'Not the port your computer is on.') + ' Set your router’s WAN to DHCP: it gets the public address, and gets a new one by itself when the address changes.'),
					!first && routerPick() ],
				d.mode == 'router' && !wanPort() && [ pick('Plug your provider’s fibre box into', 'port', PORTS),
					h('p', { class: 'text-xs opacity-70 mt-1 mb-3' }, 'Not the port your computer is on.') ],
				h('div', { class: 'grid grid-cols-2 gap-2 mb-2' }, card('proto', 'pppoe', 'PPPoE', 'Username and password', null, loginVlan), card('proto', 'dhcp', 'Automatic', 'No login (DHCP)', null, loginVlan)),
				d.proto == 'pppoe' && [
					text('PPPoE username', 'username', { placeholder: 'name@unifi', autocomplete: 'username', hint: 'From your provider’s welcome email or self-care portal.' }),
					text('PPPoE password', 'ppp_password', { password: true, autocomplete: 'current-password', hint: 'Capital letters matter.' })
				],
				routed() && d.iptv_vlan && LAN_PORTS.includes(IPTV_PORT) && h('div', { class: 'mt-4' }, sw('IPTV box on LAN 4', 'iptv',
					`For a TV box. LAN 4 then carries the provider’s IPTV VLAN (${d.iptv_vlan}) only; the other ports and Wi-Fi stay on the Internet. Leave off if you have no TV box.`)),
				h('details', { class: 'collapse collapse-arrow bg-base-100 border border-base-300 mt-4' },
					h('summary', { class: 'collapse-title text-sm font-medium' }, `VLAN: ${d.vlan || 'none'}${p.vlan && d.vlan == String(p.vlan) ? ` (from ${p.name})` : ''}`),
					h('div', { class: 'collapse-content' }, text('Internet VLAN', 'vlan', { hint: d.mode == 'router'
						? p.router_vlan ? `${p.name}’s own box passes the login on VLAN ${p.vlan}. Leave it empty if the box in front does the login itself.` : 'Usually empty: the provider’s box sends the Internet untagged. Only set it if your provider says so.'
						: 'Once the fibre registers, the VLAN your provider’s equipment sends replaces this.' })))
			];
		},
		check() {
			const v = +d.vlan || 0;
			if (d.vlan && !(v >= 1 && v <= 4094)) return 'The VLAN is a number from 1 to 4094, or empty.';
			if (d.mode != 'bridge' && d.proto == 'pppoe' && !d.username) return 'Enter the PPPoE username.';
			if (d.mode == 'halfbridge' && d.proto != 'pppoe') return 'Half-bridge needs the PPPoE login.';
			if (d.mode == 'halfbridge' && d.iptv && d.iptv_vlan && d.port == IPTV_PORT) return 'LAN 4 is the IPTV port. Pick another port for your router.';
			/* this page would lose the box, after it has confirmed the change: no undo */
			const left = lanPorts(d.mode, d.port, routed() && d.iptv && d.iptv_vlan);
			if (LAN_PORTS.length > 1 && LAN_PORTS.includes(myPort) && !left.includes(myPort))
				return `This computer is on ${PORT_LABEL(myPort)[1]} of this box. Pick another port, or move this computer’s cable to another port and reload this page.`;
		}
	},

	wifi: {
		rail: 'Wi-Fi',
		title: 'Your Wi-Fi',
		skip: () => !wifiRadios().length,
		lead: () => d.mode == 'bridge' || fromMain() ? null : d.mode == 'ap' ? 'Only used when your main router isn’t an AlphaWRT box. An AlphaWRT one replaces these with its own.' : 'Use the name and password of your old Wi-Fi and your phones and TV reconnect by themselves.',
		body() {
			if (fromMain()) return note('alert-info', 'info', 'This box is a mesh access point: its Wi-Fi names and passwords come from the main box. Change them there.');
			const fields = [
				text(d.same ? 'Wi-Fi name' : 'Wi-Fi name (2.4 GHz)', 'ssid0', { maxlength: 32 }),
				!d.same && text('Wi-Fi name (5 GHz)', 'ssid1', { maxlength: 32 }),
				text(d.same ? 'Wi-Fi password' : 'Password (2.4 GHz)', 'key0', { password: true, autocomplete: 'new-password', hint: 'At least 8 characters.' }),
				!d.same && text('Password (5 GHz)', 'key1', { password: true, autocomplete: 'new-password' }),
				h('div', { class: 'mt-3' }, sameSw())
			];
			if (d.mode != 'bridge') return fields;
			return [
				sw('Keep this box’s Wi-Fi on', 'wifi_keep', 'Normally your own router does Wi-Fi. If you keep it on, it serves this box’s own network on LAN 2–4 (192.168.1.x), not your router’s.'),
				d.wifi_keep && h('div', { class: 'mt-3' }, fields),
				d.wifi_keep && h('div', { class: 'mt-4' },
					text('Your router’s address', 'pihole_gw', { placeholder: '192.168.100.2',
						hint: 'Wi-Fi devices reach the internet through your router at this 192.168.100.x address. Give your router’s Internet (WAN) port this second address and let it forward this box’s traffic. Leave it empty for Wi-Fi with no internet.' }))
			];
		},
		check() {
			if (d.mode == 'bridge' && !d.wifi_keep || fromMain()) return;
			if (d.mode == 'bridge' && d.pihole_gw && gwError(d.pihole_gw)) return gwError(d.pihole_gw);
			const keys = d.same ? [ d.key0 ] : [ d.key0, d.key1 ];
			if (keys.some(k => k && !/^[\x20-\x7e]{8,63}$/.test(k) && !/^[0-9a-fA-F]{64}$/.test(k))) return 'Wi-Fi passwords need 8 to 63 characters.';
			if ((d.same ? [ d.ssid0 ] : [ d.ssid0, d.ssid1 ]).some(s => s && new TextEncoder().encode(s).length > 32)) return 'A Wi-Fi name is at most 32 characters.';
		}
	},

	fibre: {
		rail: 'Plug in the fibre',
		title: 'Plug in the fibre',
		skip: noFibre,
		body() {
			const stages = [ 'No light', 'Light from the fibre', 'Talking to your provider', 'Registered' ], st = fibre.stage;
			return [
				h('p', { class: 'opacity-80' }, 'First the box saves the fibre identity, then you plug in the fibre and watch it register. Saving it before the fibre goes in avoids alarms at your provider, which can get the serial number blocked.'),
				!saved() ? h('button', { type: 'button', class: 'btn btn-primary w-full mt-4', onclick: saveIdentity }, 'Save the identity')
					: h('p', { class: 'mt-3' }, h('b', {}, 'Identity saved. Now plug the fibre into the PON port'), ' until it clicks.'),
				saved() && h('ol', { class: 'mt-4 space-y-2' }, stages.map((s, i) => h('li', { class: `flex items-center gap-3${i > st ? ' opacity-50' : ''}` },
					h('span', { class: `grid place-items-center size-7 rounded-full ${i <= st ? 'bg-primary text-primary-content' : 'bg-base-300'}` }, i <= st ? icon('ok', 'size-4') : String(i + 1)),
					h('span', { class: i == st ? 'font-semibold' : '' }, s, i == 1 && fibre.light && h('span', { class: 'text-xs opacity-70 ml-2' }, fibre.light))))),
				fibre.extra,
				h('p', { class: 'text-xs opacity-70 mt-4' }, saved() ? 'You can also finish now and plug the fibre in later; Home shows the fibre state.'
					: 'You can also finish now and plug the fibre in later: Finish saves the identity, so keep the fibre out until then. Home shows the fibre state.')
			];
		}
	},

	finish: {
		rail: 'Review',
		title: 'Check and finish',
		body() {
			const p = preset();
			const wifi = d.mode == 'bridge' && !d.wifi_keep ? 'Off (your router does Wi-Fi)' : (d.same ? (d.ssid0 || '—') : `${d.ssid0 || '—'} / ${d.ssid1 || '—'}`)
				+ (d.mode != 'bridge' ? '' : wifiPath() ? ', internet through your router' : ', no internet');
			return [
				h('div', { class: 'card bg-base-100 border border-base-300' }, h('div', { class: 'card-body p-5' }, rows([
					[ 'Use', MODES[d.mode] ],
					d.mode != 'ap' && [ 'Provider', p?.name || '—' ],
					!noFibre() && [ 'Serial number', d.serial || '—' ],
					wanPort() ? [ 'Provider’s box on', '2.5G WAN port (restarts when you finish)' ] : d.mode != 'combo' && d.mode != 'ap' && [ d.mode == 'router' ? 'Provider’s box on' : 'Your router on', d.port.replace(/^lan/, 'LAN ') ],
					routed() && d.iptv && LAN_PORTS.includes(IPTV_PORT) && [ 'IPTV', `LAN 4 · VLAN ${d.iptv_vlan}` ],
					d.mode == 'ap' && [ 'Internet', 'From your main box, over a cable on any port' ],
					d.mode != 'bridge' && d.mode != 'ap' && [ 'Internet', d.proto == 'pppoe' ? `PPPoE as ${d.username}` : 'Automatic' ],
					d.mode != 'ap' && [ 'VLAN', d.mode == 'bridge' && d.trunk ? 'All, passed to your router' : d.vlan || 'none' ],
					wifiRadios().length && [ 'Country', countryName(d.country) ],
					wifiRadios().length && [ 'Wi-Fi', wifi ],
					phStatus && d.mode != 'ap' && [ 'Ad blocking', d.pihole == '1' ? `On · Pi-hole (${phPresets.find(p => p.id == d.pihole_preset)?.name || 'Normal'})` : 'Off' ]
				]))),
				tzShown() && h('div', { class: 'mt-4' }, sw(tzLabel(), 'tz')),
				!noFibre() && !saved() && note('alert-warning', 'warn', [ h('b', {}, 'Have the fibre unplugged until this finishes. '),
					'Finish saves the fibre identity first, so your provider never sees an unknown box. The identity stays saved even if the other settings are undone.' ]),
				d.mode == 'ap' ? apNote()
					: note('alert-info', 'info', `Finish applies everything with a safety net: if this page can’t reach the box afterwards, the old settings come back by themselves within ${SETUP_TIMEOUT} seconds.`),
				h('p', { class: 'text-xs opacity-70 mt-4' }, 'The stock firmware stays in the other flash bank. System → Firmware banks switches back to it.')
			];
		}
	}
};
const ORDER = [ 'welcome', 'password', 'country', 'mode', 'pihole', 'isp', 'identity', 'login', 'wifi', 'fibre', 'finish' ];
const visible = () => ORDER.filter(id => !STEPS[id].skip?.());
const val = x => typeof x == 'function' ? x() : x;

/* --- the fibre step: save the identity, then watch it register --- */
const identityArgs = () => ({ ...Object.fromEntries(IDENTITY.map(k => [ k, d[k] || '' ])), olt_profile: d.olt_profile || preset()?.olt_profile || '' });
/* fibre.saved: the identity the box has, so an edit after saving counts as unsaved */
const saved = () => fibre.saved == JSON.stringify(identityArgs());

async function writeIdentity() {
	const args = identityArgs();
	await call('alphawrt', 'set_identity', args);
	fibre.saved = JSON.stringify(args);
}

async function saveIdentity(ev) {
	const btn = ev.currentTarget;
	btn.disabled = true;
	try { await writeIdentity(); }
	catch (e) { btn.disabled = false; return toast('bad', e.message); }
	draw();
	pollFibre();
}

function pollFibre() {
	clearInterval(fibre.timer);
	if (cur != 'fibre' || !saved()) return;
	const tick = async () => {
		if (!root?.isConnected || cur != 'fibre') return clearInterval(fibre.timer);
		const got = await Promise.all([ maybe('alphawrt.fibre', 'status').then(r => r.status || {}), maybe('alphawrt', 'pon_info') ]).catch(() => null);
		if (!got) return;   // no answer: keep what is on the screen
		const [ st, pon ] = got;
		const rx = line.dbm(st.bosa_rx_power_nw);
		fibre.stage = st.state == 5 ? 3 : rx != null && rx > -32 ? (st.state >= 2 && st.state <= 4 ? 2 : 1) : 0;
		fibre.light = rx != null ? `${rx.toFixed(1).replace('-', '−')} dBm` : null;
		if (fibre.stage >= 1 && !fibre.since) fibre.since = Date.now();
		fibre.extra = null;
		if (st.state == 5) {
			let t = pon.vlan ? `Your provider sends the Internet on VLAN ${pon.vlan}.` : '';
			if (pon.vlan && String(pon.vlan) != String(d.vlan)) { t = `Your provider’s equipment uses VLAN ${pon.vlan} (the preset said ${d.vlan || 'untagged'}): Quick Setup uses ${pon.vlan}.`; d.vlan = String(pon.vlan); }
			fibre.extra = note('alert-success', 'ok', [ h('b', {}, 'Registered. '), t ]);
		}
		else if (st.state == 7)
			fibre.extra = note('alert-error', 'bad', 'Your provider’s equipment has stopped this box (serial number blocked or not registered). Unplug the fibre now and check the serial number.');
		else if (fibre.since && Date.now() - fibre.since > 180000)
			fibre.extra = note('alert-error', 'bad', [ h('b', {}, 'Not registered after 3 minutes: unplug the fibre now. '),
				rx != null && rx < line.RX_MIN ? `The light is too weak (${rx.toFixed(1)} dBm); clean the connector and check for bends.`
					: 'The light is fine, so the serial number or PLOAM password is probably wrong. Go back, check them, and plug the fibre in again.' ]);
		draw();
	};
	/* no answer (the box is busy, Wi-Fi dropped): the next round asks again */
	tick().catch(() => {});
	fibre.timer = setInterval(() => tick().catch(() => {}), 2000);
}

/* --- writing the configuration (quicksetup.js writeNetwork / apply) --- */
/* the ports left on the LAN bridge: every one except the one the mode takes */
const lanPorts = (mode, port, iptv) => LAN_PORTS.filter(p => !(iptv && p == IPTV_PORT)
	&& (mode == 'combo' || mode == 'ap' || mode == 'router' && wanSwitch.supported || p != port));

function networkOps() {
	const ops = [], vlan = +d.vlan || 0, iptv = routed() && d.iptv && LAN_PORTS.includes(IPTV_PORT) && +d.iptv_vlan;
	const devices = uci.sections('network', 'device'), has = s => !!uci.get('network', s);
	const setOrAdd = (config, section, type, values) => ops.push(uci.get(config, section) ? [ 'set', config, section, values ] : [ 'add', config, type, values, section ]);

	/* an earlier bridge mode: the pon0 bridge and the interfaces on it. Reused in
	 * bridge mode (removing and re-adding the same names in one save isn't safe),
	 * removed otherwise. */
	const br = devices.find(s => s.type == 'bridge' && s.name != 'br-iptv' && list(s.ports).some(p => /^pon\d/.test(p)));
	if (d.mode != 'bridge') {
		if (br) for (const i of uci.sections('network', 'interface').filter(i => i.device == br.name)) ops.push([ 'remove', 'network', i['.name'] ]);
		if (br) ops.push([ 'remove', 'network', br['.name'] ]);
		for (const z of uci.sections('firewall', 'zone').filter(z => z.name == 'gnmgmt')) ops.push([ 'remove', 'firewall', z['.name'] ]);
	}
	/* Wi-Fi to the router in bridge mode: lan -> gnmgmt, NATed to 192.168.100.1 (MSS clamp: 30-alphawrt-bridge) */
	const fwd = uci.sections('firewall', 'forwarding').filter(f => f.src == 'lan' && f.dest == 'gnmgmt');
	if (wifiPath() && !fwd.length) ops.push([ 'add', 'firewall', 'forwarding', { src: 'lan', dest: 'gnmgmt' } ]);
	if (!wifiPath()) for (const f of fwd) ops.push([ 'remove', 'firewall', f['.name'] ]);

	/* combo mode's IPTV port, with no address on the box (no IPv6 link-local either) */
	const tv = devices.find(s => s.name == 'br-iptv');
	if (iptv) {
		const v = { type: 'bridge', name: 'br-iptv', ports: [ IPTV_PORT, `pon0.${iptv}` ], ipv6: '0' };
		ops.push(tv ? [ 'set', 'network', tv['.name'], v ] : [ 'add', 'network', 'device', v, 'br_iptv' ]);
		setOrAdd('network', 'iptv', 'interface', { proto: 'none', device: 'br-iptv' });
	}
	else {
		if (has('iptv')) ops.push([ 'remove', 'network', 'iptv' ]);
		if (tv) ops.push([ 'remove', 'network', tv['.name'] ]);
	}

	/* AP mode (alphawrt-mesh): every port and the Wi-Fi on one bridge, an address
	 * from the main box's DHCP, no DHCP/RA of its own, WAN off. 192.168.254.1 stays
	 * on the bridge as a way in from this box's own ports (mesh-ap keeps it off the
	 * uplink). Leaving it: back to the static address the LAN had before. */
	const lanDhcp = uci.get('dhcp', 'lan');
	if (d.mode == 'ap') {
		ops.push([ 'set', 'network', 'lan', { proto: 'dhcp', hostname: d.ap_host || 'AlphaWRT' } ]);
		setOrAdd('network', 'apbackup', 'interface', { proto: 'static', device: 'br-lan', ipaddr: '192.168.254.1', netmask: '255.255.255.0' });
		if (lanDhcp) ops.push([ 'set', 'dhcp', 'lan', { ignore: '1', dhcpv6: 'disabled', ra: 'disabled' } ]);
	}
	else if (uci.get('network', 'lan', 'proto') == 'dhcp') {
		ops.push([ 'set', 'network', 'lan', { proto: 'static', ipaddr: uci.get('network', 'lan', 'ipaddr') || '192.168.1.1', netmask: uci.get('network', 'lan', 'netmask') || '255.255.255.0' } ]);
		ops.push([ 'unset', 'network', 'lan', 'hostname' ]);
		if (has('apbackup')) ops.push([ 'remove', 'network', 'apbackup' ]);
		/* the main box's extra Wi-Fi names, copied while it had joined */
		if (joined) for (const w of uci.sections('wireless', 'wifi-iface').filter(w => /^extra[1-4]_/.test(w['.name']))) ops.push([ 'remove', 'wireless', w['.name'] ]);
		if (lanDhcp) {
			ops.push([ 'unset', 'dhcp', 'lan', 'ignore' ]);
			ops.push([ 'set', 'dhcp', 'lan', { dhcpv6: 'server', ra: 'server' } ]);
		}
	}

	const lanBr = devices.find(s => s.name == 'br-lan');
	/* bridge_empty: on a one-port box (GN630E) the bridge keeps its addresses with
	 * no port left, so the router side still reaches this box at 192.168.100.1 */
	if (lanBr) {
		const ports = lanPorts(d.mode, d.port, iptv), changed = first || ports.join() != lanPorts(was.mode, was.port, was.iptv).join();
		/* uci.set refuses an empty list: no port left is an unset */
		ops.push([ 'set', 'network', lanBr['.name'], changed && ports.length ? { ports, bridge_empty: '1' } : { bridge_empty: '1' } ]);
		if (changed && !ports.length) ops.push([ 'unset', 'network', lanBr['.name'], 'ports' ]);
	}

	const hbZone = uci.sections('firewall', 'zone').find(z => z.name == 'halfbridge'), wanZone = uci.sections('firewall', 'zone').find(z => z.name == 'wan');
	const hbRules = [ ...uci.sections('firewall', 'forwarding').filter(f => f.src == 'halfbridge' && f.dest == 'wan'),
		...uci.sections('firewall', 'rule').filter(r => r.src == 'wan' && r.dest == 'halfbridge') ];
	const HB_LAN6 = { ip6assign: '64', ip6hint: '3' }, lan6 = uci.get('network', 'lan') || {};
	/* leaving half-bridge, bridge mode included: drop its port, zone and rules */
	if (d.mode != 'halfbridge') {
		if (has('halfbridge')) ops.push([ 'remove', 'network', 'halfbridge' ]);
		if (uci.get('dhcp', 'halfbridge')) ops.push([ 'remove', 'dhcp', 'halfbridge' ]);
		if (hbZone) ops.push([ 'remove', 'firewall', hbZone['.name'] ]);
		for (const x of hbRules) ops.push([ 'remove', 'firewall', x['.name'] ]);
		if (hbZone && wanZone) ops.push([ 'set', 'firewall', wanZone['.name'], { masq: '1' } ]);
		if (String(uci.get('network', 'lan', 'ip6class')) == 'local') ops.push([ 'unset', 'network', 'lan', 'ip6class' ]);
		if (has('halfbridge') && lan6.ip6assign == HB_LAN6.ip6assign && lan6.ip6hint == HB_LAN6.ip6hint)
			ops.push([ 'set', 'network', 'lan', { ip6assign: '60' } ], [ 'unset', 'network', 'lan', 'ip6hint' ]);
	}
	/* bridge mode puts 192.168.100.1 on br-wan (gnmgmt): any other interface
	 * with it (a second LAN-side management address) is off meanwhile */
	for (const i of uci.sections('network', 'interface').filter(i => i['.name'] != 'gnmgmt' && String(i.ipaddr).split('/')[0] == '192.168.100.1'))
		ops.push(d.mode == 'bridge' ? [ 'set', 'network', i['.name'], { disabled: '1' } ] : [ 'unset', 'network', i['.name'], 'disabled' ]);

	if (d.mode == 'ap') {
		setOrAdd('network', 'wan', 'interface', { device: 'pon0', disabled: '1' });
		if (has('wan6')) ops.push([ 'set', 'network', 'wan6', { disabled: '1' } ]);
		return ops;
	}
	if (d.mode == 'bridge') {
		/* trunk: pon0 itself passes every ISP VLAN tagged; else only the Internet VLAN, untagged */
		const bv = { type: 'bridge', name: 'br-wan', ports: [ d.port, vlan && !d.trunk ? `pon0.${vlan}` : 'pon0' ] };
		ops.push(br ? [ 'set', 'network', br['.name'], bv ] : [ 'add', 'network', 'device', bv, 'br_wan' ]);
		setOrAdd('network', 'ontbridge', 'interface', { proto: 'none', device: 'br-wan' });
		/* reachable from the router's side, like an ISP ONT: 192.168.100.1 */
		setOrAdd('network', 'gnmgmt', 'interface', { proto: 'static', device: 'br-wan', ipaddr: '192.168.100.1', netmask: '255.255.255.0',
			...((d.pihole == '1' || wifiPath()) && d.pihole_gw ? { gateway: d.pihole_gw } : {}),
			/* the router answers the Wi-Fi devices' names, as an ISP's DNS would */
			...(wifiPath() ? { dns: [ d.pihole_gw ] } : {}) });
		/* the field was cleared (with Pi-hole off it can still hold the address) */
		if (!d.pihole_gw && uci.get('network', 'gnmgmt', 'gateway')) ops.push([ 'unset', 'network', 'gnmgmt', 'gateway' ]);
		if (!wifiPath() && uci.get('network', 'gnmgmt', 'dns')) ops.push([ 'unset', 'network', 'gnmgmt', 'dns' ]);
		const zone = uci.sections('firewall', 'zone').find(z => z.name == 'gnmgmt'), zv = { name: 'gnmgmt', network: [ 'gnmgmt' ], input: 'ACCEPT', output: 'ACCEPT', forward: 'REJECT', masq: wifiPath() ? '1' : '0' };
		ops.push(zone ? [ 'set', 'firewall', zone['.name'], zv ] : [ 'add', 'firewall', 'zone', zv ]);
		setOrAdd('network', 'wan', 'interface', { device: 'pon0', disabled: '1' });
		if (has('wan6')) ops.push([ 'set', 'network', 'wan6', { disabled: '1' } ]);
		return ops;
	}

	const wv = { device: (wanPort() ? 'wan' : d.mode == 'router' ? d.port : 'pon0') + (vlan ? `.${vlan}` : ''), proto: d.proto || 'dhcp' };
	/* IPv6 from the wan6 DHCPv6 client for every protocol; PPPoE adds IPv6CP
	 * only (ipv6=1): its auto wan_6 gets no IPv6 on Unifi (issue 0035).
	 * Turned off on the Network page: it stays off. Bridge and AP mode turn
	 * wan6 off themselves, so coming from there doesn't count. */
	const w = uci.get('network', 'wan'), v6off = !first && [ 'combo', 'halfbridge', 'router' ].includes(was.mode)
		&& (w?.proto == 'pppoe' ? w.ipv6 == '0' : uci.get('network', 'wan6', 'disabled') == '1' && uci.get('alphawrt', 'tether', 'wan6') != '1');
	/* the Mobile page's "Always" keeps wan6 off while the phone is the Internet,
	 * and alphawrt.tether.wan6 tells it to switch it on again afterwards */
	const held = uci.get('alphawrt', 'tether', 'mode') == 'always';
	if (d.proto == 'pppoe') Object.assign(wv, { username: d.username, password: d.ppp_password, ipv6: v6off ? '0' : '1' });
	setOrAdd('network', 'wan', 'interface', wv);
	ops.push([ 'unset', 'network', 'wan', 'disabled' ]);
	if (d.proto != 'pppoe')
		for (const o of [ 'username', 'password', 'ipv6' ]) ops.push([ 'unset', 'network', 'wan', o ]);
	setOrAdd('network', 'wan6', 'interface', { proto: 'dhcpv6', device: '@wan', ...(v6off || held ? { disabled: '1' } : {}) });
	if (!v6off) ops.push(held ? [ 'set', 'alphawrt', 'tether', { wan6: '1' } ] : [ 'unset', 'network', 'wan6', 'disabled' ]);
	/* IPv6 is back on: AAAA answers again (the Network page's IPv6 card filters them when off) */
	const dm = uci.get('dhcp', '@dnsmasq[0]');
	if (!v6off && dm?.filter_aaaa) ops.push([ 'unset', 'dhcp', dm['.name'], 'filter_aaaa' ]);

	/* half-bridge: the router's port. 32-alphawrt-halfbridge gives it the PPPoE
	 * address over DHCP and SNATs the box's own traffic, so the wan zone's
	 * masquerade is off. IPv6: odhcpd delegates to the router (DHCPv6-PD) from
	 * the port's own prefix only, so the port asks for half of a /56. netifd
	 * gives out what has a hint first, HB_LAN6: one /64 for this box's own LAN.
	 * That leaves the port a /61 of a /60, or a /63 of a /62. A /64 has no
	 * subnet 3: all of it is the port's, the router comes before this box's LAN.
	 * The router may have a /60 of the port's part (odhcpd stops at /62), of the
	 * ISP's prefix only, not of the box's private one. With a short lease, as for
	 * IPv4, a router that didn't see its port restart (a switch in between) asks
	 * again soon.
	 * 98_alphawrt_halfbridge_ipv6 has the same values. */
	if (d.mode == 'halfbridge') {
		setOrAdd('network', 'halfbridge', 'interface', { proto: 'static', device: d.port, ip6assign: '57' });
		setOrAdd('dhcp', 'halfbridge', 'dhcp', { interface: 'halfbridge', dhcpv4: 'disabled', dhcpv6: 'server', dhcpv6_pd_min_len: '60', prefix_filter: '2000::/3', leasetime: '10m', ra: 'server' });
		if (LAN_PORTS.length > 1 && lan6.ip6assign == '60' && !lan6.ip6hint) ops.push([ 'set', 'network', 'lan', HB_LAN6 ]);
		const zv = { name: 'halfbridge', network: [ 'halfbridge' ], input: 'ACCEPT', output: 'ACCEPT', forward: 'REJECT' };
		ops.push(hbZone ? [ 'set', 'firewall', hbZone['.name'], zv ] : [ 'add', 'firewall', 'zone', zv ]);
		if (!hbRules.length) {
			ops.push([ 'add', 'firewall', 'forwarding', { src: 'halfbridge', dest: 'wan' } ]);
			/* the router is the firewall for its address and prefix */
			ops.push([ 'add', 'firewall', 'rule', { name: 'Allow-Halfbridge-Router', src: 'wan', dest: 'halfbridge', target: 'ACCEPT' } ]);
		}
		if (wanZone) ops.push([ 'set', 'firewall', wanZone['.name'], { masq: '0' } ]);
		/* one port: nothing is on the LAN bridge, so it takes no prefix */
		if (LAN_PORTS.length == 1 && has('lan')) ops.push([ 'set', 'network', 'lan', { ip6class: [ 'local' ] } ]);
	}
	return ops;
}

function allOps() {
	const ops = networkOps();
	/* guest Wi-Fi is routed out of this box's WAN, which AP and bridge mode turn off.
	 * Bridge mode without this box's Wi-Fi: the extra names go off too */
	const noWifi = d.mode == 'bridge' && !d.wifi_keep;
	for (const w of uci.sections('wireless', 'wifi-iface').filter(w => [ 'ap', 'bridge' ].includes(d.mode) && w.network == 'guest' || noWifi && /^extra/.test(w['.name'])))
		ops.push([ 'set', 'wireless', w['.name'], { disabled: '1' } ]);
	/* Wi-Fi on: the first setup, and leaving a bridge mode that had it off. A
	 * band switched off on the Wi-Fi page stays off. */
	const wake = first || was.mode == 'bridge' && was.wifiOff;
	for (const r of [ '0', '1' ]) {
		const sid = `default_radio${r}`, w = uci.get('wireless', sid);
		if (!w || fromMain()) continue;
		if (d.mode == 'bridge' && !d.wifi_keep) { ops.push([ 'set', 'wireless', sid, { disabled: '1' } ]); continue; }
		const ssid = d.same ? d.ssid0 : d[`ssid${r}`], key = d.same ? d.key0 : d[`key${r}`];
		/* a security type chosen before (WPA2 only for a printer, in Advanced also an older one) stays */
		const encryption = /^(psk|sae|wpa)/.test(w.encryption) ? w.encryption : 'sae-mixed';
		ops.push([ 'set', 'wireless', sid, { ...(wake ? { disabled: '0' } : {}), ...(ssid ? { ssid } : {}), ...(key ? { key, encryption } : {}) } ]);
		/* the radio too: a fresh config can leave it off */
		if (wake) ops.push([ 'unset', 'wireless', w.device, 'disabled' ]);
	}
	/* a saved fixed channel may not exist in the new country, and that radio then stays off */
	for (const r of wifiRadios())
		ops.push([ 'set', 'wireless', r['.name'], { country: d.country, ...(d.country != d.country_saved && { channel: 'auto', htmode: fitWidth(r.htmode, d.country) }) } ]);
	const sys = uci.sections('system', 'system')[0];
	const tz = browserTz() || (d.country == 'MY' && { zonename: 'Asia/Kuala Lumpur', timezone: '<+08>-8' });
	if (d.tz && tz && sys) ops.push([ 'set', 'system', sys['.name'], tz ]);
	if (phStatus && uci.get('pihole', 'main')) {
		ops.push([ 'set', 'pihole', 'main', {
			enabled: d.pihole == '1' && d.mode != 'ap' ? '1' : '0',
			preset: d.pihole_preset || 'multi',
			tif: d.pihole_tif ? '1' : '0'
		} ]);
	}
	ops.push([ 'set', 'alphawrt', 'setup', { isp: d.isp || '', mode: d.mode, port: wanPort() ? '' : d.port || '', done: '1',
		/* the fibre's VLAN, for the way back from a mode that doesn't use it */
		...(noFibre() ? {} : { vlan: d.vlan || '' }),
		hb_router: d.mode == 'halfbridge' ? d.hb_router || '' : '',
		/* read by the bridge hotplug: trunk passes tagged frames only */
		trunk: d.mode == 'bridge' && d.trunk ? '1' : '' } ]);
	return ops;
}

/* the address to open afterwards, when the computer's connection moves with the mode */
const newAddress = () => d.mode == 'ap' ? `the address your main box gives ${d.ap_host || 'it'} (its Mesh page links to it), or 192.168.254.1 from a computer plugged into this box` : d.mode == 'bridge' ? (LAN_PORTS.length == 1 ? '192.168.100.1 (from your router)' : '192.168.100.1 (from your router) or 192.168.1.1 (from LAN 2–4)') : String(uci.get('network', 'lan', 'ipaddr') || '192.168.1.1').split('/')[0];

async function finish() {
	clearInterval(fibre.timer);
	if (d.mode == 'ap') return finishAp();
	const leaving = was.mode == 'ap', id0 = !first && fibre.saved;
	if (leaving && !await modal('Stop being an access point?', h('div', { class: 'space-y-2 text-sm' },
		h('p', {}, h('b', {}, 'Unplug the cable to your main box as soon as this has saved. '), 'This box becomes a router of its own, and two routers on one network cut each other’s devices off.'),
		h('p', {}, 'Then open ', h('b', {}, newAddress()), ' from a device on this box. The change can’t undo itself.')),
		[ [ 'Cancel', 'btn-ghost', false ], [ 'Change it', 'btn-warning', true ] ])) return;
	/* once registered, the VLAN the OLT provisioned beats the preset */
	if (d.mode != 'router') {
		const pon = await maybe('alphawrt', 'pon_info');
		if (pon.state == 5 && pon.vlan) d.vlan = String(pon.vlan);
		/* the fibre step's button is optional (issues/0014) */
		if (!saved()) {
			try { await writeIdentity(); }
			catch (e) { return toast('bad', e.message); }
		}
	}
	const ops = allOps();
	let unsure, ok = await save(ops, { ...(leaving ? { rollback: false } : { timeout: SETUP_TIMEOUT }), what: 'Applying your settings' }).catch(e => { if ((unsure = e.unsure)) return false; toast('bad', e.message); return null; });
	if (ok == null) return;
	if (!ok) {
		const again = await modal(unsure ? 'The box isn’t answering' : 'The box undid the change', h('div', { class: 'space-y-2 text-sm' },
			h('p', {}, `This page couldn’t reach the box after the change, so it ${unsure ? 'should have gone' : 'went'} back to the old settings. That’s expected when the new mode moves the port this computer is on.`),
			h('p', {}, 'Apply without the safety net if you’re sure, then open ', h('b', {}, newAddress()), '.')),
			[ [ 'Keep the old settings', 'btn-ghost', false ], [ 'Apply anyway', 'btn-warning', true ] ]);
		if (!again) {
			/* the fibre identity is outside the safety net: put the old one back too */
			if (id0 && fibre.saved != id0) await call('alphawrt', 'set_identity', JSON.parse(id0)).then(() => { fibre.saved = id0; }, e => toast('bad', e.message));
			return draw();
		}
		ok = await save(ops, { rollback: false, what: 'Applying your settings' }).catch(e => { toast('bad', e.message); return null; });
		if (ok == null) return;
	}
	/* a changed router pick only rewrites the half-bridge DHCP, and a changed
	 * trunk switch only the bridge's rules: no interface goes up for either.
	 * Leaving half-bridge undoes what it had set on the router's port. */
	if (d.mode == 'halfbridge' || d.mode == 'bridge' || was.mode == 'halfbridge') await call('alphawrt', 'hb_apply').catch(() => {});
	let noAds = '';
	if (phStatus) {
		const pw = d.pihole_pw || d.root_password || undefined;
		const r = await call('alphawrt-pihole', 'set', {
			enabled: d.pihole == '1',
			preset: d.pihole_preset || 'multi',
			tif: !!d.pihole_tif,
			password: pw
		}).catch(e => ({ error: e.message }));
		if (r.error && d.pihole == '1') toast('bad', noAds = 'Ad blocking couldn’t be set up. Switch it on on the Pi-hole page.');
	}
	/* the driver picks fibre or the WAN port at boot; Router only always restarts */
	const want = d.mode == 'router' ? 'ethernet' : 'fibre';
	if (wanPort() || (wanSwitch.supported && wanSwitch.mode != want)) {
		const r = await call('alphawrt', 'set_wan_mode', { mode: want }).catch(e => ({ ok: false, message: e.message }));
		if (!r.ok) {
			/* the settings are in: a second Finish starts from those */
			await uci.load(...CONFIGS).catch(() => {});
			return toast('bad', r.message || 'Switching the internet port failed.');
		}
		history.replaceState(null, '', '#/home');   // setup is done: come back to Home
		return awaitReconnect(busy('Restarting the router', `Setup is done. ${noAds} Internet and Wi-Fi go away for about two minutes. This page comes back by itself.`), call('system', 'reboot'));
	}
	cur = 'done';
	draw();
}

/* AP mode: the page can't follow the box to its new address, so no safety net.
 * The box names itself AlphaWRT-<model>-<last 4 of its MAC> to the main box. */
async function finishAp() {
	if (!first && was.mode != 'ap' && !await modal('Make this box an access point?', apNote(),
		[ [ 'Cancel', 'btn-ghost', false ], [ 'Change it', 'btn-warning', true ] ])) return;
	const [ board, br ] = await Promise.all([ maybe('system', 'board'), maybe('network.device', 'status', { name: 'br-lan' }) ]);
	const model = (String(board.model || '').split(' ').pop() || 'Router').replace(/[^A-Za-z0-9-]/g, '');
	d.ap_host = `AlphaWRT-${model}-${String(br.macaddr || '').replace(/:/g, '').slice(-4).toUpperCase() || '0000'}`;
	/* its DNS server sits in front of the box's own: only this puts that back */
	if (phStatus?.enabled) await call('alphawrt-pihole', 'set', { enabled: false }).catch(() => {});
	const ok = await save(allOps(), { rollback: false, what: 'Switching to access point' }).catch(e => { toast('bad', e.message); return null; });
	if (!ok) return;
	cur = 'done';
	draw();
}

/* --- drawing --- */
/* Quick Setup (setup already done): every section on one page, one Save.
 * First-time setup walks the same sections one screen at a time. */
const PAGE_SKIP = [ 'welcome', 'password', 'fibre', 'finish' ];
const sections = () => visible().filter(id => !PAGE_SKIP.includes(id));

function drawPage() {
	root.replaceChildren(h('div', { class: 'space-y-6' },
		h('div', {},
			h('h1', { class: 'text-2xl font-bold leading-tight' }, 'Quick Setup'),
			h('p', { class: 'mt-2 opacity-80' }, 'Change what you need, then save. Everything is applied together.')),
		sections().map(id => {
			const s = STEPS[id];
			return h('section', { id: `setup-${id}`, class: 'card bg-base-100 border border-base-300' }, h('div', { class: 'card-body p-5' },
				h('h2', { class: 'text-lg font-semibold' }, val(s.title)),
				val(s.lead) && h('p', { class: 'opacity-80' }, val(s.lead)),
				h('div', {}, s.body()),
				err && cur == id && h('div', { role: 'alert', class: 'alert alert-soft alert-error text-sm mt-2' }, icon('bad', 'size-5'), err)));
		}),
		tzShown() && sw(tzLabel(), 'tz'),
		d.mode == 'ap' ? apNote() : note('alert-info', 'info', `Saving applies everything with a safety net: if this page can’t reach the box afterwards, the old settings come back by themselves within ${SETUP_TIMEOUT} seconds.`),
		h('div', { class: 'sticky bottom-16 lg:bottom-0 lg:static -mx-4 px-4 py-3 bg-base-200 lg:bg-transparent lg:mx-0 lg:px-0 flex lg:justify-end' },
			h('button', { type: 'button', class: 'btn btn-primary flex-1 lg:flex-none lg:px-8', onclick: savePage }, 'Save and apply'))));
}

async function savePage(ev) {
	const btn = ev.currentTarget;
	btn.disabled = true;
	err = null;
	try {
		for (const id of sections()) {
			err = (await STEPS[id].check?.()) || null;
			if (err) {
				cur = id;
				draw();
				return document.getElementById(`setup-${id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
			}
		}
		err = (await STEPS.finish.check?.()) || null;
	}
	/* a check that asks the box can fail: the login has ended, or no answer */
	finally { btn.disabled = false; }
	if (err) return draw();
	finish();
}

function draw() {
	if (!root?.isConnected) return;
	if (!first && cur != 'done') return drawPage();
	if (cur == 'done')
		return root.replaceChildren(h('div', { class: 'text-center py-12' },
			h('span', { class: 'inline-grid place-items-center size-20 rounded-full bg-base-100 text-success' }, icon('ok', 'size-10')),
			h('h1', { class: 'text-2xl font-bold mt-6' }, 'All set'),
			h('p', { class: 'opacity-70 mt-2' }, d.mode == 'ap' ? `Now plug this box into your main box. It joins by itself within a minute; if it doesn’t, approve ${d.ap_host} on the main box’s Mesh page. Its address there: ${newAddress()}.` : d.mode == 'bridge' ? `Plug your router into ${d.port.replace(/^lan/, 'LAN ')}. This box stays reachable at ${newAddress()}.` : was.mode == 'ap' ? `Unplug the cable to your main box now, then open ${newAddress()}.` : 'Home shows whether the fibre and the Internet are up.'),
			h('a', { href: '#/home', class: 'btn btn-primary mt-8' }, 'Go to Home', icon('chevron', 'size-4'))));

	const steps = visible(), i = steps.indexOf(cur), s = STEPS[cur], n = steps.length - 1;
	const back = h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => go(-1) }, 'Back');
	const next = h('button', { type: 'button', class: 'btn btn-primary flex-1 lg:flex-none lg:px-8', onclick: e => go(1, e) },
		cur == 'welcome' ? 'Start' : cur == 'finish' ? 'Finish and apply' : 'Next', cur != 'finish' && icon('chevron', 'size-4'));
	root.replaceChildren(h('div', {},
		h('div', { class: 'flex items-center gap-3 mb-6' },
			h('progress', { class: 'progress progress-primary flex-1', value: i, max: n }),
			h('span', { class: 'text-sm opacity-70 whitespace-nowrap' }, i ? `Step ${i} of ${n} · ${val(s.rail)}` : 'First-time setup')),
		s.title && h('h1', { class: 'text-2xl font-bold leading-tight' }, val(s.title)),
		val(s.lead) && h('p', { class: 'mt-2 mb-4 opacity-80' }, val(s.lead)),
		h('div', { class: s.title ? 'mt-2' : '' }, s.body()),
		err && h('div', { role: 'alert', class: 'alert alert-soft alert-error text-sm mt-4' }, icon('bad', 'size-5'), err),
		h('div', { class: 'sticky bottom-16 lg:bottom-0 lg:static mt-8 -mx-4 px-4 py-3 bg-base-200 lg:bg-transparent lg:mx-0 lg:px-0 flex gap-2 lg:justify-end' },
			cur == 'welcome' ? (first ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: skip }, 'Skip setup') : null) : back, next)));
}

async function go(delta, ev) {
	const steps = visible(), i = steps.indexOf(cur), s = STEPS[cur], btn = ev?.currentTarget;
	if (delta > 0) {
		if (btn) btn.disabled = true;
		try { err = (await s.check?.()) || null; }
		finally { if (btn) btn.disabled = false; }
		if (err) return draw();
		if (cur == 'finish') return finish();
	}
	err = null;
	cur = steps[Math.max(0, Math.min(steps.length - 1, i + delta))];
	draw();
	scrollTo(0, 0);
	pollFibre();
}

/* first run only: mark setup done without changing anything else */
async function skip() {
	if (!await modal('Skip setup?', h('p', {}, 'The box keeps its current settings. You can change anything later in Quick Setup, at the top of Home.'),
		[ [ 'Cancel', 'btn-ghost', false ], [ 'Skip', 'btn-primary', true ] ])) return;
	/* nothing here can cut this page off, so there is nothing to undo either */
	if (await save([ [ 'set', 'alphawrt', 'setup', { done: '1' } ] ], { rollback: false, what: 'Saving' }).catch(e => { toast('bad', e.message); return null; })) location.hash = '#/home';
}

export default {
	title: 'Quick Setup',

	async render(main) {
		const box = macs;
		const [ pr, phSt, phPr, ws ] = await Promise.all([
			maybe('alphawrt', 'presets'),
			maybe('alphawrt-pihole', 'status', {}, null),
			maybe('alphawrt-pihole', 'presets', {}, { presets: [] }),
			maybe('alphawrt', 'wan_mode'),
			maybe('luci', 'getTimezones', {}, null).then(r => { zones = r?.error ? null : r; }),
			maybe('alphawrt', 'hb_clients', {}, null).then(r => { hbc = r?.error ? null : r; }),
			maybe('luci-rpc', 'getNetworkDevices').then(devs => {
				const lan = Object.keys(devs || {}).filter(n => /^lan\d+$/.test(n)).sort((a, b) => a.slice(3) - b.slice(3));
				if (lan.length) LAN_PORTS = lan;
				PORTS = LAN_PORTS.map(PORT_LABEL);
				macs = lan.map(n => devs[n].mac).join();
			}),
			uci.load(...CONFIGS)
		]);
		wanSwitch = ws;
		presets = pr.presets || [];
		onts = pr.onts || [];
		phStatus = phSt || null;
		phPresets = phPr.presets || [];
		first = uci.get('alphawrt', 'setup', 'done') != '1';
		noPassword = await hasNoPassword();
		myPort = await fetch('/cgi-bin/alphawrt-port', { cache: 'no-store', signal: limit(5000) }).then(r => r.json()).then(r => r.port, () => null);
		const [ mode, port ] = line.mode(), wan = uci.get('network', 'wan', 'device') || '', m = /^(pon0|wan|lan\d)(?:\.(\d+))?$/.exec(wan);

		/* each agent reads its own file: omci-agent omci, xpon-agent xpon */
		const conf = uci.get('xpon', 'main') ? 'xpon' : 'omci';
		/* logged in again half-way through the first setup (an hour's pause, the box
		 * moved to the fibre): go on there, with what was typed. Not on the next new
		 * box that answers at the same address */
		const typed = first && session && session != sessionId() && macs == box && ![ 'welcome', 'done' ].includes(cur) ? d : null, at = cur;
		session = sessionId();
		d = Object.fromEntries([ ...IDENTITY, 'olt_profile' ].map(k => [ k, uci.get(conf, 'main', k) || '' ]));
		const piholeOn = uci.get('pihole', 'main', 'enabled') == '1';
		/* Pi-hole's lists take tens of MB: on a small box (the GN630E: 188 MB for
		 * Linux) it is offered, not turned on by default */
		lowMem = ((await maybe('system', 'info', {}, null))?.memory?.total || Infinity) < 300e6;
		/* off is both bands: with one still on, this box's Wi-Fi is in use */
		const bands = [ '0', '1' ].map(r => uci.get('wireless', `default_radio${r}`)).filter(Boolean),
			wifiOff = bands.length > 0 && bands.every(w => w.disabled == '1');
		Object.assign(d, {
			isp: uci.get('alphawrt', 'setup', 'isp') || '', mode, port: /^lan/.test(port) ? port : 'lan1',
			proto: uci.get('network', 'wan', 'proto') || 'pppoe', vlan: m?.[2] || '',
			username: uci.get('network', 'wan', 'username') || '', ppp_password: uci.get('network', 'wan', 'password') || '',
			country_saved: wifiRadios().find(r => r.country && r.country != '00')?.country,
			country: wifiRadios().find(r => r.country && r.country != '00')?.country || 'MY',
			wifi_keep: mode == 'bridge' && !wifiOff, tz: true, pw1: '', pw2: '', root_password: '',
			pihole: first && !lowMem ? '1' : (piholeOn ? '1' : '0'),
			pihole_preset: uci.get('pihole', 'main', 'preset') || 'multi',
			pihole_tif: uci.get('pihole', 'main', 'tif') == '1',
			pihole_pw: '',
			pihole_gw: uci.get('network', 'gnmgmt', 'gateway') || '',
			hb_router: uci.get('alphawrt', 'setup', 'hb_router') || ''
		});
		/* the VLAN is on the WAN device (combo/router) or on the bridge's pon0 port (bridge) */
		for (const s of uci.sections('network', 'device'))
			for (const p of list(s.ports)) {
				const v = /^pon0\.(\d+)$/.exec(p);
				if (v && s.name == 'br-iptv') Object.assign(d, { iptv: true, iptv_vlan: v[1] });
				else if (v && !d.vlan && mode != 'router') d.vlan = v[1];
			}
		/* a later run starts from what the box has. The preset fills in only what
		 * the mode in use doesn't tell: the VLAN behind a trunk, or a bridge's trunk */
		const p = preset(), trunk = uci.sections('network', 'device').some(s => s.type == 'bridge' && list(s.ports).includes('pon0'));
		if (!d.vlan && p?.vlan && (first || mode == 'ap' || mode == 'bridge' && trunk) && mode != 'router') d.vlan = String(p.vlan);
		if (!d.iptv_vlan && p?.iptv_vlan) d.iptv_vlan = String(p.iptv_vlan);
		d.trunk = trunk || (first || mode != 'bridge') && !!p?.bridge_trunk;
		for (const r of [ '0', '1' ]) {
			d[`ssid${r}`] = uci.get('wireless', `default_radio${r}`, 'ssid') || '';
			d[`key${r}`] = uci.get('wireless', `default_radio${r}`, 'key') || '';
		}
		was = { mode, port: d.port, iptv: !!d.iptv, wifiOff, isp: d.isp, now: d.vlan, vlan: uci.get('alphawrt', 'setup', 'vlan') || (mode == 'router' ? '' : d.vlan),
			ont: { id: '', omcc_version: d.omcc_version, ...Object.fromEntries(ONT_FIELDS.map(k => [ k, d[k] ])) } };
		joined = mode == 'ap' && (await maybe('alphawrt.mesh', 'status', {}, {})).ap?.state == 'ok';
		d.same = d.ssid0 == d.ssid1 && d.key0 == d.key1;
		/* the out-of-box names ("AlphaWRT <model> 2.4G" / "… 5G"): one name for both */
		if (!d.same && sameName(d.ssid0) != d.ssid0) { d.ssid0 = sameName(d.ssid0); d.same = true; }

		err = null;
		clearInterval(fibre?.timer);
		fibre = { stage: -1, saved: d.serial ? JSON.stringify(identityArgs()) : null };
		d = typed || d;
		/* reset meanwhile: its password is gone too */
		cur = !typed ? 'welcome' : noPassword ? 'password' : visible().includes(at) ? at : 'welcome';
		root = h('div', { class: first ? 'mx-auto max-w-xl' : 'mx-auto max-w-3xl' });
		main.append(root);
		draw();
		pollFibre();
	}
};
