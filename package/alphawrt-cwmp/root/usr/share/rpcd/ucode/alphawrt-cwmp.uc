// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Ken Marfilla
// Copyright (C) 2026 Razman Zaidi
// rpcd plugin alphawrt.cwmp, for the TR-069 page.
//   status   client status, last connection request, the values read from
//            stock (no passwords), the tail of the ACS exchange log and the
//            last 20 refused requests (names only)
//   secrets  the stock ACS and connection-request passwords, for the page's
//            Show button; own ACL group, and every call is logged

'use strict';

let fs = require('fs');
let config = require('cwmp.config');

const RUN = '/tmp/cwmp';

function rjson(f) {
	let s = fs.readfile(RUN + '/' + f);
	return s ? json(s) : null;
}

function tail(path, n) {
	let s = fs.readfile(path) ?? '';
	let l = split(s, '\n');
	return join('\n', slice(l, length(l) > n ? length(l) - n : 0));
}

const methods = {
	status: {
		call: function() {
			return {
				status: rjson('status.json'),
				connreq: rjson('connreq.json'),
				config: rjson('config.json') ?? config.summary(config.load()),
				log: tail(RUN + '/rpc.log', 300),
				refused: rjson('refused.json') ?? [],
			};
		}
	},
	secrets: {
		call: function() {
			let r = config.load();
			system(['logger', '-t', 'alphawrt-cwmp', 'TR-069 passwords revealed in the web interface']);
			return { acs_password: r.acs?.password ?? null, connreq_password: r.connreq?.password ?? null };
		}
	}
};

return { 'alphawrt.cwmp': methods };
