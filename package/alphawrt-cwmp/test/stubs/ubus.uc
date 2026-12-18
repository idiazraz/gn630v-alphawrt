// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Ken Marfilla
// Copyright (C) 2026 Razman Zaidi
'use strict';
let fx = require('fixture');
function connect() {
	return { call: (o, m) => fx().ubus?.[o + ' ' + m], list: () => [], disconnect: () => true };
}
return { connect };
