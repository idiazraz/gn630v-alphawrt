// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
// rpcd backend for the phone line (Simple UI Phone page).
//   status   ports (TEL ports the FXS driver exposes), driver (fxs baresip
//            module present), running, registered (null while it is still
//            trying or when unknown)
//   ring     ring the phone for a few seconds (bench check of the port)
// Registration comes from baresip's ctrl_tcp (netstring JSON on 127.0.0.1:4444).
// reginfo prints the state in colour: ESC[32mOK, ESC[31mERR or ESC[33mzzz
// (baresip src/reg.c), followed by the provider's own Server text.

'use strict';

import { glob, access, popen } from 'fs';

function sh(cmd) {
	const p = popen(cmd);
	if (!p) return null;
	const out = p.read('all');
	p.close();
	return out;
}

function ctrl(command) {
	let socket;
	try { socket = require('socket'); } catch (e) { return null; }
	const s = socket.connect('127.0.0.1', '4444', null, 1000);
	if (!s) return null;
	/* rpcd serves one call at a time: a stuck baresip must not hold it */
	s.setopt(socket.SOL_SOCKET, socket.SO_RCVTIMEO, { sec: 2, usec: 0 });
	const msg = sprintf('%J', { command, token: 'ui' });
	s.send(`${length(msg)}:${msg},`);
	/* call and registration events come on the same connection: read frames
	 * (netstrings) until the one that answers this command */
	let buf = '', data = null;
	const end = clock(true)[0] + 3;
	while (data == null && clock(true)[0] <= end) {
		const r = s.recv(4096);
		if (!length(r)) break;
		buf += r;
		for (let m; (m = match(buf, /^([0-9]+):/)) && length(buf) > length(m[0]) + +m[1]; ) {
			let j;
			try { j = json(substr(buf, length(m[0]), +m[1])); } catch (e) {}
			buf = substr(buf, length(m[0]) + +m[1] + 1);
			if (j?.response && j.token == 'ui') { data = j.data ?? ''; break; }
		}
	}
	s.close();
	return data;
}

const methods = {
	status: {
		call: function() {
			const ports = length(glob('/dev/en75xx-fxs*') ?? []);
			const running = sh('pidof baresip') ? true : false;
			const info = running ? ctrl('reginfo') : null;
			const state = match(info ?? '', /\x1b\[[0-9;]*m(OK|ERR|zzz)/)?.[1];
			return {
				ports,
				driver: access('/usr/lib/baresip/modules/fxs.so') ? true : false,
				running,
				registered: state == 'OK' ? true : state == 'ERR' ? false : null,
				reginfo: info
			};
		}
	},
	ring: {
		call: function() {
			if (!access('/dev/en75xx-fxs0')) return { error: 'The TEL port driver isn’t loaded.' };
			/* the phone service holds the port while it runs: ask it to ring */
			if (sh('pidof baresip')) {
				const r = ctrl('fxs_ring');
				return r == null ? { error: 'The phone service didn’t answer.' }
					: match(r, /handset/) ? { error: 'The handset is off the hook.' } : { ok: true };
			}
			if (!access('/usr/bin/en75xx-test')) return { error: 'The ring test tool isn’t in this build.' };
			sh('/usr/bin/en75xx-test /dev/en75xx-fxs0 ring 3 >/dev/null 2>&1 &');
			return { ok: true };
		}
	}
};

return { 'alphawrt-voice': methods };
