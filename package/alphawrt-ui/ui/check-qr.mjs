// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
// The code of a VPN device has to fit in the QR codes lib/qr.js can draw, also
// with a long dynamic name. Run: node ui/check-qr.mjs
import assert from 'node:assert/strict';
import { qrMatrix } from '../root/www/alphawrt/lib/qr.js';
import { makeClientConf } from '../root/www/alphawrt/pages/vpn.js';

const key = 'k'.repeat(43) + '=';
const size = host => qrMatrix(makeClientConf({ clientPriv: key, clientIp: '10.8.0.254', serverPub: key, psk: key, endpoint: `${host}:51820` })).length;
assert.equal(size('203.0.113.255'), 61);
assert.equal(size(`${'n'.repeat(63)}.duckdns.org`), 69);
assert.throws(() => qrMatrix('x'.repeat(426)), /Too long/);
console.log('qr: VPN device codes fit');
