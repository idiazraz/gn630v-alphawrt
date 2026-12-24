// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
// rpcd backend for the phone line (Simple UI Phone page).
//   status   ports (TEL ports the FXS driver exposes), driver (fxs baresip
//            module present), running, registered (null when unknown)
//   ring     ring the phone for a few seconds (bench check of the port)
// Registration comes from baresip's ctrl_tcp (netstring JSON on 127.0.0.1:4444).
// Limit: the reginfo text is matched for "OK"; not yet checked against a live line.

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
	const msg = sprintf('%J', { command, token: 'ui' });
	s.send(`${length(msg)}:${msg},`);
	/* rpcd serves every page: never wait longer than this for the phone service */
	const r = socket.poll(1000, s)?.[0]?.[1] ? s.recv(4096) : null;
	s.close();
	if (!r) return null;
	const m = match(r, /^[0-9]+:(.*),$/s);
	const j = m ? json(m[1]) : null;
	return j?.data ?? null;
}

const methods = {
	status: {
		call: function() {
			const ports = length(glob('/dev/en75xx-fxs*') ?? []);
			const running = sh('pidof baresip') ? true : false;
			const info = running ? ctrl('reginfo') : null;
			return {
				ports,
				driver: access('/usr/lib/baresip/modules/fxs.so') ? true : false,
				running,
				registered: info == null ? null : (match(info, /\bOK\b/) ? true : false),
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
