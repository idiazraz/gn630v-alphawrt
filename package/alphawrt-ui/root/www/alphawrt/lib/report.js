// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * "Download report" on the Fibre and System pages: the fibre line's numbers,
 * then the whole box as /usr/libexec/alphawrt-report writes it. That script
 * takes out what is secret or personal, so free text (events, logs, what the
 * ISP said) comes only from there, never from what the page itself loaded.
 */
import { h, toast } from './ui.js';
import { call, maybe, uci } from './rpc.js';
import line from './line.js';

async function text() {
	const [ st, ln, pon, wan, box ] = await Promise.all([
		maybe('alphawrt.fibre', 'status').then(r => r.status || {}),
		line.load(),
		maybe('alphawrt', 'pon_info'),
		maybe('network.interface', 'status', { interface: 'wan' }),
		call('file', 'exec', { command: '/usr/libexec/alphawrt-report' }),
		uci.load('alphawrt', 'network')
	]);
	if (!box.stdout) throw new Error('The box couldn’t write the report.');
	const [ mode ] = line.mode(), thr = ln.thr;
	return [
		`AlphaWRT report, ${new Date().toISOString()}`,
		'Without passwords, serial numbers, names, MAC and public IP addresses: placeholders such as mac-1 stand for them.',
		`Mode: ${mode}, ISP preset: ${uci.get('alphawrt', 'setup', 'isp') || '-'}`,
		`Verdict: ${line.verdict(st, ln, mode, !!wan.up).title}`,
		'',
		`State: O${st.state ?? '-'}, ONU ID ${st.onu_id ?? '-'}, Internet VLAN ${pon.vlan || '-'}`,
		`RX ${line.fmtDbm(st.bosa_rx_power_nw)}, TX ${line.fmtDbm(st.bosa_tx_power_nw)}, bias ${st.bosa_bias_ua} uA, temp ${st.bosa_temperature_mc} mC, voltage ${st.bosa_voltage_uv} uV`,
		`FEC downstream: ${st.fec_downstream == 2 ? 'on' : 'off'}`,
		`OLT thresholds: SF 1e-${thr.sf}, SD 1e-${thr.sd}, light ${thr.rxMin} to ${thr.rxMax} dBm`,
		`Bit error rate: 15 min ${line.fmtBer(line.ber(ln, 900))}, 24 h ${line.fmtBer(line.ber(ln, 86400))}`,
		`Internet: ${wan.up ? 'up' : 'down'}`,
		box.stdout,
		'== Line history, one a minute ==',
		'ts state rx_nw tx_nw bias_ua temp_mc hec1 hec2 hecu crc bip lof fec_cw fec_ucw ping_ms loss_pct rx_frames',
		...ln.history.map(r => r.map(x => x == null ? '-' : x).join(' ')),
		''
	].join('\n');
}

/* the button's click handler */
export async function download(ev) {
	const btn = ev.currentTarget;
	btn.disabled = true;
	try {
		const a = h('a', { href: URL.createObjectURL(new Blob([ await text() ], { type: 'text/plain' })), download: 'alphawrt-report.txt' });
		document.body.append(a);
		a.click();
		a.remove();
	}
	catch (e) { toast('bad', e.message); }
	btn.disabled = false;
}
