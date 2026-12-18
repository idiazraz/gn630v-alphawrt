// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Ken Marfilla
// Copyright (C) 2026 Razman Zaidi
'use strict';
let fx = require('fixture');
function cursor() {
	let u = fx().uci ?? {};
	return {
		get: (c, s, o) => o == null ? u[c]?.[s]?.['.type'] : u[c]?.[s]?.[o],
		get_all: (c, s) => u[c]?.[s],
		foreach: (c, t, cb) => { for (let n, s in u[c] ?? {}) if (s['.type'] == t) cb({ '.name': n, ...s }); },
		set: () => true, delete: () => true, commit: () => true,
	};
}
return { cursor };
