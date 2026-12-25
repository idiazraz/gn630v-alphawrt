// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * System: the box, admin password, firmware update, the two flash banks,
 * backup and restore, the report for bug reports, restart. The firmware and backup steps are the same
 * cgi-io upload and image check LuCI's Advanced > Flash page uses; installs
 * and restores run only through /usr/libexec/alphawrt-ui/flash, never with
 * --force (issue 0005).
 */
import { h, icon, rows, card, field, toggle, modal, busy, toast, redraw, fmtTime, MODES } from '../lib/ui.js';
import { call, maybe, uci, upload, sessionId, NetError } from '../lib/rpc.js';
import { awaitReconnect } from '../lib/apply.js';
import { usage } from '../lib/stats.js';
import { update } from '../lib/update.js';
import { download } from '../lib/report.js';

const FW = '/tmp/firmware.bin', BACKUP = '/tmp/backup.tar.gz';
const exec = (command, params) => call('file', 'exec', { command, params });
/* every flash and restore goes through this wrapper: fixed verbs, checks first, never --force (issue 0005) */
const flash = verb => exec('/usr/libexec/alphawrt-ui/flash', [ verb ]);
const mb = n => `${(n / 1048576).toFixed(1)} MB`;

/* what a bank holds, as alphawrt-bootbank reports it ("AlphaWRT-r37113+…" or a stock version) */
function bankLabel(holds) {
	if (!holds || holds == 'no bootable image') return 'Empty (no firmware)';
	return /^AlphaWRT/.test(holds) ? `AlphaWRT ${holds.replace(/^AlphaWRT-?/, '')}` : `Stock firmware ${holds}`;
}

async function restart(title = 'Restart the box?', text = 'Internet and Wi-Fi go away for about a minute.') {
	if (!await modal(title, h('p', {}, text), [ [ 'Cancel', 'btn-ghost', false ], [ 'Restart', 'btn-warning', true ] ]))
		return;
	awaitReconnect(busy('Restarting', 'This page comes back by itself when the box is up again.'), call('system', 'reboot'));
}

async function reset() {
	if (!await modal('Erase all settings?', h('div', { class: 'space-y-2 text-sm' },
		h('p', {}, 'The internet login, Wi-Fi, passwords and fibre identity go, and can’t be brought back without a backup. The firmware stays.'),
		h('p', {}, 'The box restarts with its first Wi-Fi name (AlphaWRT …, password 12345678). Join it, or use a cable, and open ', h('b', {}, '192.168.1.1'), '.')),
		[ [ 'Cancel', 'btn-ghost', false ], [ 'Erase and restart', 'btn-error', true ] ])) return;
	const r = await exec('/sbin/firstboot', [ '-r', '-y' ]).catch(e => e instanceof NetError ? {} : { code: 1, stderr: e.message });
	if (r.code) return toast('bad', r.stderr || 'Erasing failed.');
	busy('Erasing the settings', 'Takes about two minutes. Then open 192.168.1.1.');
}

/* pick a file with a hidden input; resolves with the File or null */
function pickFile(accept) {
	return new Promise(resolve => {
		const i = h('input', { type: 'file', accept, class: 'hidden' });
		i.addEventListener('change', () => { resolve(i.files[0] || null); i.remove(); });
		i.addEventListener('cancel', () => { resolve(null); i.remove(); });
		document.body.append(i);
		i.click();
	});
}

export default {
	title: 'System',

	async render(main) {
		const [ board, banks ] = await Promise.all([ maybe('system', 'board'), maybe('alphawrt', 'banks'), uci.load('network') ]);
		const mode = uci.get('alphawrt', 'setup', 'mode') || 'combo';
		const u = usage([
			[ 'Mode', MODES[mode] || mode ],
			[ 'Firmware', board.release?.description?.replace(/ r\d+.*$/, '') || '—' ],
			[ 'Model', board.model || '—' ],
			banks.running && [ 'Running from', `Bank ${banks.running.toUpperCase()}` ],
			mode == 'bridge' ? [ 'Manage this box at', uci.get('network', 'gnmgmt', 'ipaddr') || '192.168.100.1' ]
				: mode != 'ap' && [ 'Box address', String(uci.get('network', 'lan', 'ipaddr') || '—').split('/')[0] ]
		].filter(Boolean));

		main.append(h('h1', { class: 'text-2xl font-bold' }, 'System'),
			h('div', { class: 'grid gap-4 lg:grid-cols-2 items-start' },
				card('box', 'This box', null, u.el),
				this.password(),
				this.firmware(banks, board),
				banks.a != null && this.banks(banks),
				this.backup(),
				card('info', 'Report', null, h('div', {},
					h('p', { class: 'text-sm opacity-80' }, 'A text file on how the box is doing, with its logs, to send along when you ask for help. Passwords, names, serial numbers, MAC addresses and public IP addresses are taken out; read it through before you post it. Get it while the problem is there, before a restart.'),
					h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-ghost btn-sm', onclick: download }, 'Download report')))),
				card('system', 'Restart', null, h('div', {},
					h('p', { class: 'text-sm opacity-80' }, 'Internet and Wi-Fi go away for about a minute.'),
					h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-warning btn-sm', onclick: () => restart() }, 'Restart')))),
				card('trash', 'Start over', null, h('div', {},
					h('p', { class: 'text-sm opacity-80' }, 'Erases every setting, as on a new box. Holding the reset button for 5 seconds does the same.'),
					h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-error btn-outline btn-sm', onclick: reset }, 'Erase all settings'))))));

		const tick = u.tick;
		await tick();
		return tick;
	},

	password() {
		const pw1 = field('New password', { password: true, autocomplete: 'new-password', hint: 'At least 8 characters. Also for Advanced settings and SSH (user “root”).' });
		const pw2 = field('Type it again', { password: true, autocomplete: 'new-password' });
		const go = async () => {
			const a = pw1.input.value;
			if (a.length < 8) return toast('warn', 'The password needs at least 8 characters.');
			if (a != pw2.input.value) return toast('warn', 'The two passwords don’t match.');
			const r = await call('luci', 'setPassword', { username: 'root', password: a }).catch(() => ({}));
			toast(r.result ? 'ok' : 'bad', r.result ? 'Password changed.' : 'Changing the password failed.');
			if (r.result) { pw1.input.value = pw2.input.value = ''; }
		};
		return card('key', 'Admin password', null, h('div', {}, pw1, pw2,
			h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-primary btn-sm', onclick: go }, 'Change password'))));
	},

	/* the access points fetch and check the offered file, then install it; true: go on with this box */
	async updateAps() {
		const sleep = ms => new Promise(r => setTimeout(r, ms));
		const STATE = { waiting: 'waiting', downloading: 'downloading', ready: 'ready', failed: 'failed', installing: 'installing' };
		const r = await call('alphawrt.mesh', 'fw_offer', {}).catch(e => ({ error: e.message }));
		if (!r.ok) return modal('The access points can’t be updated', h('p', { class: 'text-sm' }, `${r.error || 'Offering the firmware failed'}. Update this box anyway?`),
			[ [ 'Cancel', 'btn-ghost', false ], [ 'Update this box', 'btn-warning', true ] ]);
		const b = busy('Sending the firmware to the access points', 'Starting…');
		let st = { aps: [] };
		for (let t = 0; t < 300; t += 3) {
			st = await call('alphawrt.mesh', 'fw_status', {}).catch(() => st);
			b.text(st.aps.map(a => `${a.name || 'Access point'}: ${STATE[a.state] || a.state}`).join(' · ') || 'Waiting…');
			if (st.aps.length && st.aps.every(a => a.state == 'ready' || a.state == 'failed')) break;
			await sleep(3000);
		}
		b.close();
		const ready = st.aps.filter(a => a.state == 'ready'), bad = st.aps.filter(a => a.state != 'ready');
		if (bad.length && !await modal(ready.length ? 'Some access points can’t be updated' : 'The access points can’t be updated',
			h('div', { class: 'text-sm space-y-2' }, h('ul', { class: 'list-disc ml-5' }, bad.map(a => h('li', {}, `${a.name || 'Access point'}: ${a.error || STATE[a.state] || a.state}`))),
				h('p', {}, ready.length ? 'The others are ready. Go on? The ones listed keep their firmware; update them on their own System page.' : 'Update this box anyway? Update them on their own System page later.')),
			[ [ 'Cancel', 'btn-ghost', false ], [ 'Go on', 'btn-warning', true ] ])) {
			await call('alphawrt.mesh', 'fw_offer', { cancel: true }).catch(() => {});
			return false;
		}
		if (!ready.length) return true;
		await call('alphawrt.mesh', 'fw_offer', { go: true }).catch(() => {});
		const w = busy('The access points are installing', 'This box starts its own update in a moment.');
		/* each AP checks in every 10 s; wait until they all started (or went quiet) */
		for (let t = 0; t < 40; t += 3) {
			st = await call('alphawrt.mesh', 'fw_status', {}).catch(() => st);
			if (st.aps.filter(a => ready.some(x => x.id == a.id)).every(a => a.state == 'installing' || !a.online)) break;
			await sleep(3000);
		}
		await sleep(5000);
		w.close();
		return true;
	},

	firmware(banks, board) {
		const news = h('div');
		update(board.release?.version).then(u => u && news.append(h('p', { class: 'text-sm mb-3' }, h('b', {}, `AlphaWRT ${u.version} is out. `),
			h('a', { href: u.url, target: '_blank', rel: 'noopener', class: 'link link-primary' }, 'What’s new and download', icon('external', 'inline size-3.5 ml-1')))));
		const go = async () => {
			const file = await pickFile('.bin,.itb,.img');
			if (!file) return;
			const b = busy('Checking the firmware', `Uploading ${file.name} (${mb(file.size)})…`);
			let up, valid, test;
			try {
				up = await upload(FW, file);
				b.text('Checking that it fits this box…');
				valid = await maybe('system', 'validate_firmware_image', { path: FW }, { valid: false });
				test = await flash('test');
			}
			/* the check didn't run: that says nothing about the file */
			catch (e) { b.close(); return toast('bad', e.message); }
			b.close();

			if (!valid.valid || test.code != 0) {
				await call('file', 'remove', { path: FW }).catch(() => {});
				return modal('This firmware can’t be installed', h('div', { class: 'space-y-2 text-sm' },
					h('p', {}, /download it again/.test(test.stderr) ? 'The file is incomplete or damaged. Download it again, then try once more.'
						: 'It isn’t an image for this box. Use the …tclinux-factory.bin file made for your model (an older …sysupgrade.bin works too).'),
					test.stderr && h('pre', { class: 'text-xs whitespace-pre-wrap opacity-70' }, test.stderr)));
			}

			const keep = toggle('Keep my settings', valid.allow_backup !== false, 'Internet login, Wi-Fi, passwords and fibre identity stay as they are.');
			if (valid.allow_backup === false) keep.input.disabled = true;
			/* mesh access points of this model take the same file first (alphawrt.mesh fw_offer) */
			const tg = (await maybe('alphawrt.mesh', 'fw_targets', {}, {})).aps || [];
			const aps = tg.length && toggle(`Update the ${tg.length == 1 ? 'access point' : `${tg.length} access points`} too`, true,
				`${tg.map(a => a.name || 'Access point').join(', ')} ${tg.length == 1 ? 'gets' : 'get'} this file from this box, ${tg.length == 1 ? 'checks' : 'check'} it and ${tg.length == 1 ? 'installs' : 'install'} it first, keeping ${tg.length == 1 ? 'its' : 'their'} settings. About 2 minutes more.`);
			if (aps) keep.input.addEventListener('change', () => { aps.input.disabled = !keep.input.checked; if (!keep.input.checked) aps.input.checked = false; });
			const ok = await modal('Install this firmware?', h('div', { class: 'space-y-3 text-sm' },
				rows([ [ 'File', file.name ], [ 'Size', mb(up.size || file.size) ], up.sha256sum && [ 'SHA256', h('span', { class: 'font-mono text-xs break-all' }, up.sha256sum) ] ]),
				h('p', {}, `It replaces the AlphaWRT in bank ${(banks.running || '?').toUpperCase()}. The other bank stays as it is.`),
				keep, aps || '',
				h('div', { role: 'alert', class: 'alert alert-soft alert-warning' }, icon('warn'), 'Don’t switch the box off while it installs (about 3 minutes).')),
				[ [ 'Cancel', 'btn-ghost', false ], [ 'Install', 'btn-warning', true ] ]);
			if (!ok) return call('file', 'remove', { path: FW }).catch(() => {});
			if (aps && aps.input.checked && keep.input.checked && !await this.updateAps())
				return call('file', 'remove', { path: FW }).catch(() => {});

			awaitReconnect(busy('Installing the firmware', 'Don’t switch the box off. This page comes back by itself when it’s done.'),
				flash(keep.input.checked ? 'keep' : 'fresh'), 90000);
		};
		/* no sysupgrade on this model yet: its image goes in through the stock firmware */
		if (board.board_name == 'skyworth,sk-g7220')
			return card('fibre', 'Firmware update', null, h('div', {}, news,
				h('p', { class: 'text-sm opacity-80' }, 'This model can’t install an update from here yet. ',
					h('a', { href: 'https://github.com/idiazraz/alphawrt-sk-g7220#readme', target: '_blank', rel: 'noopener', class: 'link link-primary' }, 'Its guide on GitHub'), ' says how.')));
		return card('fibre', 'Firmware update', null, h('div', {}, news,
			h('p', { class: 'text-sm opacity-80' }, 'Install a newer AlphaWRT from the file you downloaded (…tclinux-factory.bin). Your settings are kept unless you say otherwise.'),
			h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-primary btn-sm', onclick: go }, 'Choose firmware file…'))));
	},

	banks(banks) {
		const choose = async b => {
			const r = await call('alphawrt', 'set_bank', { bank: b }).catch(e => ({ ok: false, message: e.message }));
			if (!r.ok) return toast('bad', r.message || 'Switching banks failed.');
			toast('ok', `Bank ${b.toUpperCase()} starts next.`);
			const stock = !/^AlphaWRT/.test(banks[b] || '');
			await restart('Restart now?', stock ? 'The box starts the stock firmware. To come back to AlphaWRT, use the stock firmware’s upgrade page or the recovery steps in the AlphaWRT guide.' : `Bank ${b.toUpperCase()} is used from the next start.`);
			redraw();
		};
		return card('system', 'Firmware banks', null, h('div', {},
			h('p', { class: 'text-sm opacity-80 mb-3' }, 'The box has two flash banks. AlphaWRT runs from one; the other usually keeps the stock firmware, so you can always go back.'),
			h('ul', { class: 'space-y-2' }, [ 'a', 'b' ].map(b => h('li', { class: 'flex items-center gap-3 rounded-box border border-base-300 p-3' },
				h('div', { class: 'flex-1 min-w-0' },
					h('div', { class: 'font-medium' }, `Bank ${b.toUpperCase()}`,
						banks.running == b && h('span', { class: 'badge badge-soft badge-success badge-sm ml-2' }, 'running'),
						banks.next == b && banks.running != b && h('span', { class: 'badge badge-soft badge-warning badge-sm ml-2' }, 'starts next')),
					h('div', { class: 'text-sm opacity-70 truncate' }, bankLabel(banks[b]))),
				banks.next != b && banks[b] && banks[b] != 'no bootable image' &&
					h('button', { class: 'btn btn-sm btn-outline', onclick: () => choose(b) }, /^AlphaWRT/.test(banks[b]) ? 'Start next' : 'Switch to stock'))))));
	},

	backup() {
		const download = () => {
			const f = h('form', { method: 'post', action: '/cgi-bin/cgi-backup', class: 'hidden' }, h('input', { type: 'hidden', name: 'sessionid', value: sessionId() }));
			document.body.append(f);
			f.submit();
			f.remove();
		};
		const restore = async () => {
			const file = await pickFile('.tar.gz,.tgz,application/gzip');
			if (!file) return;
			const b = busy('Checking the backup', 'Uploading…');
			let list;
			try {
				await upload(BACKUP, file);
				list = await exec('/bin/tar', [ '-tzf', BACKUP ]);
			}
			catch (e) { b.close(); return toast('bad', e.message); }
			b.close();
			if (list.code != 0 || !/^(\.\/)?etc\/config\/network$/m.test(list.stdout)) {
				await call('file', 'remove', { path: BACKUP }).catch(() => {});
				return toast('bad', 'That file isn’t a backup of this box’s settings.');
			}
			const ok = await modal('Restore this backup?', h('div', { class: 'space-y-2 text-sm' },
				h('p', {}, 'The box takes these settings and restarts. If they give it a different address, open that address afterwards.'),
				h('details', {}, h('summary', { class: 'cursor-pointer opacity-70' }, 'Files in the backup'),
					h('pre', { class: 'text-xs max-h-48 overflow-auto' }, list.stdout))),
				[ [ 'Cancel', 'btn-ghost', false ], [ 'Restore and restart', 'btn-warning', true ] ]);
			if (!ok) return call('file', 'remove', { path: BACKUP }).catch(() => {});
			awaitReconnect(busy('Restarting', 'This page comes back by itself when the box is up again.'), flash('restore'));
		};
		return card('box', 'Backup', null, h('div', {},
			h('p', { class: 'text-sm opacity-80' }, 'A backup holds all your settings. Keep one before big changes.'),
			h('div', { class: 'card-actions justify-end mt-3' },
				h('button', { class: 'btn btn-ghost btn-sm', onclick: restore }, 'Restore…'),
				h('button', { class: 'btn btn-primary btn-sm', onclick: download }, 'Download backup'))));
	}
};
