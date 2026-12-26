// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * Speed test: download, upload, ping and jitter measured from the box itself
 * against Speedtest.net (Ookla) servers (alphawrt-speedtest). Testing from
 * the box leaves Wi-Fi and the user's device out of the result.
 * In bridge mode the box has no internet of its own: the test goes out through
 * the main router (network.gnmgmt.gateway, as Pi-hole does).
 */
import { h, icon, badge, card, choice, field, toast, redraw } from '../lib/ui.js';
import { call, maybe, uci, NetError } from '../lib/rpc.js';
import { save } from '../lib/apply.js';

const PHASE = { select: 'Finding the closest server…', ping: 'Measuring ping…', download: 'Measuring download…', upload: 'Measuring upload…' };
const fmt = (v, d = 0) => v == null || v < 0 ? '–' : v >= 100 ? Math.round(v) : v.toFixed(d);

/* same check as Quick Setup's and the Pi-hole page's */
const gwError = v => /^192\.168\.100\.(\d{1,3})$/.test(v) && +v.split('.')[3] > 1 && +v.split('.')[3] < 255 ? null
	: 'Enter your router’s address on the 192.168.100.x network (2 to 254), for example 192.168.100.2.';
/* what the box's CPU can do by itself (its own traffic isn't offloaded): about 460 Mbps on
 * the GN630V, 220 to 300 on a GN630E in bridge mode */
const CPU_LIMIT = 200;

export default {
	title: 'Speed test',

	async render(main) {
		await Promise.all([ uci.load('alphawrt'), uci.load('network') ]);
		const bridge = uci.get('alphawrt', 'setup', 'mode') == 'bridge', gw = uci.get('network', 'gnmgmt', 'gateway') || '';
		const body = h('div');
		main.append(h('h1', { class: 'text-2xl font-bold' }, 'Speed test'),
			h('p', { class: 'text-sm opacity-70' }, 'Tests your internet line from this box against Speedtest.net servers, so Wi-Fi and your device don’t slow the result.'),
			bridge ? h('div', { role: 'status', class: 'alert alert-soft alert-info items-start' }, icon('info', 'size-6 shrink-0'),
				h('div', { class: 'text-sm' }, gw ? `In bridge mode the test goes through your router (${gw}), so a slow or busy router lowers the result.`
					: 'In bridge mode your router has the internet connection, not this box. Enter your router’s address below to run the test through it.')) : '',
			body, bridge ? this.router(gw) : '');
		if (bridge && !gw) return;

		const server = choice('Server', [ [ '', 'Closest (automatic)' ] ], '');
		maybe('alphawrt-speedtest', 'servers', {}, {}).then(r => {
			for (const s of r.servers || [])
				server.input.append(h('option', { value: s.host }, `${s.sponsor} · ${s.name}${s.distance != null ? ` (${s.distance} km)` : ''}`));
		});

		let st = await maybe('alphawrt-speedtest', 'status', {}, { state: 'idle' });
		const draw = () => body.replaceChildren(this.view(st, server, start, stop));
		const poll = async () => {
			/* no answer: ask again, the test runs on the box */
			st = await maybe('alphawrt-speedtest', 'status', {}, st).catch(e => { if (e instanceof NetError) return st; throw e; });
			if (!main.isConnected) return;
			draw();
			if (st.running) setTimeout(poll, 500);
		};
		const start = async () => {
			const r = await call('alphawrt-speedtest', 'start', server.input.value ? { host: server.input.value } : {}).catch(e => ({ error: e.message }));
			if (r.error) return toast('bad', bridge && /reach/.test(r.error) ? `${r.error} Your router has to let 192.168.100.1 out to the internet.` : r.error);
			st = { state: 'select', running: true };
			draw();
			setTimeout(poll, 500);
		};
		const stop = () => call('alphawrt-speedtest', 'stop').catch(() => {});
		draw();
		if (st.running) poll();
	},

	/* bridge mode: the main router's address next to 192.168.100.1 */
	router(gw) {
		const f = field('Your router’s address', { value: gw, placeholder: '192.168.100.2',
			hint: 'Give your router’s Internet (WAN) port this second address and let it forward this box’s traffic. The box also uses it to set its clock.' });
		const btn = h('button', { type: 'button', class: `btn btn-sm ${gw ? 'btn-ghost' : 'btn-primary'}`, onclick: async () => {
			const v = f.input.value.trim();
			if (gwError(v)) return toast('warn', gwError(v));
			if (v == gw) return;
			btn.disabled = true;
			const ok = await save([ [ 'set', 'network', 'gnmgmt', { gateway: v } ] ], { what: 'Saving your router’s address' }).catch(e => { toast('bad', e.message); return null; });
			btn.disabled = false;
			if (ok) return redraw();
			if (ok === false) toast('warn', 'The box didn’t confirm the change, so it was undone.');
		} }, 'Save');
		return card('globe', 'Internet through your router', null, h('div', { class: 'space-y-4' }, f, h('div', { class: 'card-actions justify-end' }, btn)));
	},

	view(st, server, start, stop) {
		const run = !!st.running, phase = run ? st.state : null;
		const b = run ? badge('off', 'Running') : st.state == 'done' ? badge('ok', 'Done') : st.state == 'error' ? badge('bad', 'Failed') : null;
		const cell = (key, label, value, unit) => h('div', { class: `rounded-box bg-base-200 p-4 ${phase == key ? 'text-primary' : ''}` },
			h('div', { class: 'text-sm opacity-70' }, label),
			h('div', { class: 'text-3xl font-bold tabular-nums' }, value),
			h('div', { class: 'text-xs opacity-70' }, unit));
		const when = st.time && !run && st.state == 'done' ? ` · ${new Date(st.time * 1000).toLocaleString()}` : '';
		return card('speed', 'Internet speed', b, h('div', { class: 'space-y-4' },
			h('div', { class: 'grid grid-cols-2 gap-3 lg:grid-cols-4' },
				cell('download', 'Download', fmt(st.download, 1), 'Mbps'),
				cell('upload', 'Upload', fmt(st.upload, 1), 'Mbps'),
				cell('ping', 'Ping', fmt(st.ping, 1), 'ms'),
				cell('ping', 'Jitter', fmt(st.jitter, 1), 'ms')),
			run && h('div', { class: 'space-y-1' },
				h('div', { class: 'text-sm' }, PHASE[phase] || 'Starting…'),
				h('progress', { class: 'progress progress-primary w-full', value: Math.round((st.progress || 0) * 100), max: 100 })),
			st.state == 'error' && !run && h('p', { class: 'text-sm text-error' }, st.error || 'The test failed.'),
			st.server && h('p', { class: 'text-sm opacity-70' }, `Server: ${st.sponsor ? `${st.sponsor}, ${st.name}` : st.server}${when}`),
			!run && st.state == 'done' && Math.max(st.download || 0, st.upload || 0) >= CPU_LIMIT
				&& h('p', { class: 'text-sm opacity-70' }, 'Your line may be faster than this: the result is near what this box can test by itself.'),
			!run && server,
			h('div', { class: 'card-actions justify-end' }, run
				? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: stop }, 'Stop')
				: h('button', { type: 'button', class: 'btn btn-primary', onclick: start }, st.state == 'idle' ? 'Start test' : 'Test again'))));
	}
};
