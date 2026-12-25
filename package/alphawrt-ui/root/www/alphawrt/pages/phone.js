// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * Phone: the TEL port as a home phone line over SIP (alphawrt-voice:
 * /etc/config/voice, rendered into baresip). Shown only on boards with a
 * TEL port (alphawrt.board.voice = 1). A voice VLAN gets its own DHCP
 * interface "voice" on the WAN's device and a "voice" firewall zone.
 */
import { h, icon, badge, card, field, toggle, choice, toast, redraw } from '../lib/ui.js';
import { call, maybe, uci } from '../lib/rpc.js';
import { save } from '../lib/apply.js';

/* Unifi from the stock firmware's voice settings. Maxis turns away SIP
 * clients it doesn't know (405), so it gets the user agent of a router it
 * ships (TP-Link Archer C5V); others are typed in. Unifi's outbound proxy is
 * regional (10.255.0.1 on our box, 10.225.17.22 in the north), so the preset's
 * is only a start. prio: the 802.1p priority
 * the voice VLAN carries; Malaysian providers (TM, Maxis, TIME) answer voice
 * DHCP only on priority 4 */
const PRESETS = {
	unifi: { name: 'Unifi (TM)', registrar: 'ims.tm.com.my', proxy: '10.255.0.1', vlan: '400', prio: '4', transport: 'udp' },
	maxis: { name: 'Maxis', registrar: 'homesip.maxis.com.my', proxy: 'homegw01.maxis.com.my', vlan: '822', prio: '4', transport: 'udp', useragent: 'TPLINK ARCHER C5V BUILD v1.0_191212-3202049003674' },
	custom: { name: 'Other provider' }
};
const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i;

export default {
	title: 'Phone',

	async render(main) {
		await uci.load('voice', 'network', 'firewall');
		const head = h('div', { class: 'grid gap-4 lg:grid-cols-2 items-start' });
		main.append(h('h1', { class: 'text-2xl font-bold' }, 'Phone'),
			h('p', { class: 'text-sm opacity-70' }, 'Plug a home phone into the TEL port and use your provider’s phone line through this box.'),
			head);
		const statusEl = h('div');
		head.append(statusEl, this.settings());

		const tick = async () => {
			const st = await maybe('alphawrt-voice', 'status', {}, {});
			statusEl.replaceChildren(this.status(st));
		};
		await tick();
		return tick;
	},

	status(st) {
		const on = uci.get('voice', 'main', 'enabled') == '1';
		const b = !st.ports ? badge('warn', 'Port not ready')
			: !on ? badge('off', 'Off')
			: !st.running ? badge('bad', 'Not running')
			: st.registered == null ? badge('off', 'Connecting')
			: st.registered ? badge('ok', 'Ready for calls') : badge('bad', 'Not registered');
		const text = !st.ports ? 'The TEL port driver isn’t loaded in this build yet, so the phone can’t ring. You can still save the line’s settings.'
			: !st.driver ? 'The line can register, but the phone link (baresip fxs module) is missing, so calls won’t reach the phone.'
			: !on ? 'Turn the phone line on and fill in the details from your provider.'
			: st.registered === false ? 'The provider didn’t accept the login. Check the number and password.'
			: st.registered ? 'Pick up the phone: you should hear a dial tone.' : 'Waiting for the provider to answer.';
		const ring = async ev => {
			ev.target.disabled = true;
			const r = await call('alphawrt-voice', 'ring').catch(e => ({ error: e.message }));
			setTimeout(() => { ev.target.disabled = false; }, 4000);
			toast(r.ok ? 'ok' : 'bad', r.ok ? 'Ringing for a few seconds.' : r.error || 'Ringing failed.');
		};
		return card('phone', 'Phone line', b, h('div', {},
			h('p', { class: 'text-sm opacity-80' }, text),
			st.ports > 0 && h('div', { class: 'card-actions justify-end mt-3' },
				h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: ring }, 'Ring the phone'))));
	},

	settings() {
		const v = uci.get('voice', 'main') || {};
		const on = toggle('Use the TEL port as a phone line', v.enabled == '1');
		const preset = choice('Provider', Object.entries(PRESETS).map(([ k, p ]) => [ k, p.name ]), v.preset || 'custom');
		const user = field('Phone number', { value: v.user || '', placeholder: 'e.g. 0312345678', hint: 'As your provider gave it.' });
		const pass = field('Password', { password: true, value: v.password || '', autocomplete: 'new-password' });
		const auth = field('Login name', { value: v.auth_user || '', placeholder: 'Same as the phone number', hint: 'Only if your provider gave a separate login. Unifi: the full +60…@ims.tm.com.my from your old box.' });
		const disp = field('Caller name', { value: v.display || '', placeholder: 'Optional' });
		const reg = field('SIP server', { value: v.registrar || '', placeholder: 'sip.provider.com' });
		const proxy = field('Outbound proxy', { value: v.proxy || '', placeholder: 'Optional', hint: 'Unifi’s differs by region: copy it from your old box’s VoIP settings.' });
		const vlan = field('Voice VLAN', { type: 'number', value: v.vlan || '', placeholder: 'None', hint: 'The provider’s separate voice network on the fibre. Empty uses your internet connection.' });
		const prio = field('Voice priority', { type: 'number', value: v.vlan_prio ?? PRESETS[v.preset]?.prio ?? '', placeholder: '0', hint: 'The 802.1p priority on the voice VLAN, 0 to 7. TM, Maxis and TIME need 4.' });
		const transport = choice('Transport', [ [ 'udp', 'UDP' ], [ 'tcp', 'TCP' ] ], v.transport || 'udp');
		const ua = field('User agent', { value: v.useragent || '', placeholder: 'baresip', hint: 'Some providers (Maxis) only accept the phone software of their own routers.' });
		const codecs = choice('Voice codec', [ [ 'PCMA PCMU', 'G.711 A-law first (Malaysia, Europe)' ], [ 'PCMU PCMA', 'G.711 µ-law first (US, Japan)' ] ], v.codecs || 'PCMA PCMU');
		preset.input.addEventListener('change', () => {
			const p = PRESETS[preset.input.value];
			if (p.registrar) { reg.input.value = p.registrar; proxy.input.value = p.proxy || ''; vlan.input.value = p.vlan || ''; prio.input.value = p.prio || ''; transport.input.value = p.transport; ua.input.value = p.useragent || ''; }
		});

		const go = async () => {
			const val = {
				enabled: on.input.checked ? '1' : '0', preset: preset.input.value,
				user: user.input.value.trim(), password: pass.input.value, auth_user: auth.input.value.trim(), display: disp.input.value.trim().replace(/["\\]/g, ''),
				registrar: reg.input.value.trim(), proxy: proxy.input.value.trim(), vlan: vlan.input.value.trim(), vlan_prio: prio.input.value.trim(),
				transport: transport.input.value, codecs: codecs.input.value, useragent: ua.input.value.trim()
			};
			if (val.enabled == '1') {
				if (!/^\+?[0-9A-Za-z._-]+$/.test(val.user)) return toast('warn', 'Enter the phone number your provider gave you.');
				if (!HOST.test(val.registrar)) return toast('warn', 'Enter the SIP server, like sip.provider.com.');
				if (val.proxy && !HOST.test(val.proxy)) return toast('warn', 'The outbound proxy is a name or address, like 10.255.0.1.');
			}
			/* the login goes into baresip's accounts file in double quotes */
			if (/"|\\$/.test(val.password) || /["\s]/.test(val.auth_user))
				return toast('warn', 'The password can’t contain a double quote or end in a backslash, and the login name can’t contain spaces.');
			if (!/^[\x20-\x7e]*$/.test(val.useragent) || /["\\]/.test(val.useragent)) return toast('warn', 'The user agent is plain text, without quotes.');
			if (val.vlan && !(+val.vlan >= 1 && +val.vlan <= 4094)) return toast('warn', 'A VLAN is a number from 1 to 4094.');
			if (val.vlan_prio && !/^[0-7]$/.test(val.vlan_prio)) return toast('warn', 'The voice priority is a number from 0 to 7.');

			const ops = [ [ 'set', 'voice', 'main', val ] ];
			const iface = uci.get('network', 'voice'), dev = uci.get('network', 'voice_vlan'), zone = uci.sections('firewall', 'zone').find(z => z.name == 'voice');
			if (val.vlan) {
				const base = String(uci.get('network', 'wan', 'device') || '').replace(/\.\d+$/, '');
				if (!base) return toast('warn', 'Set up the internet connection first: the voice VLAN goes on the same fibre.');
				const net = { proto: 'dhcp', device: `${base}.${val.vlan}`, defaultroute: '0', peerdns: '0' };
				ops.push(iface ? [ 'set', 'network', 'voice', net ] : [ 'add', 'network', 'interface', net, 'voice' ]);
				/* the VLAN as its own device, so its frames carry the priority */
				const vd = { name: net.device, type: '8021q', ifname: base, vid: val.vlan };
				if (val.vlan_prio > 0) vd.egress_qos_mapping = [ `0:${val.vlan_prio}` ];
				if (dev) ops.push([ 'remove', 'network', 'voice_vlan' ]);
				ops.push([ 'add', 'network', 'device', vd, 'voice_vlan' ]);
				/* closed: the phone service opens the ports calls come in on (init.d/alphawrt-voice) */
				if (!zone) ops.push([ 'add', 'firewall', 'zone', { name: 'voice', network: [ 'voice' ], input: 'DROP', output: 'ACCEPT', forward: 'REJECT' } ]);
				else if (zone.input == 'ACCEPT') ops.push([ 'set', 'firewall', zone['.name'], { input: 'DROP' } ]);
			} else {
				if (iface) ops.push([ 'remove', 'network', 'voice' ]);
				if (dev) ops.push([ 'remove', 'network', 'voice_vlan' ]);
				if (zone) ops.push([ 'remove', 'firewall', zone['.name'] ]);
			}
			const ok = await save(ops, { what: 'Saving the phone line' }).catch(e => { toast('bad', e.message); return null; });
			if (ok === false) return toast('warn', 'The box didn’t confirm the change, so it was undone.');
			if (ok) { toast('ok', 'Phone line saved.'); redraw(); }
		};

		return card('phone', 'Line settings', null, h('div', {},
			on, preset, user, pass,
			h('details', { class: 'collapse collapse-arrow bg-base-200 border border-base-300 mt-3' },
				h('summary', { class: 'collapse-title text-sm font-medium' }, 'Server and network'),
				h('div', { class: 'collapse-content' }, reg, proxy, auth, disp, vlan, prio, transport, ua, codecs)),
			h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-primary btn-sm', onclick: go }, 'Save'))));
	}
};
