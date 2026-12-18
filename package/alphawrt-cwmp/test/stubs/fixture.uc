// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Ken Marfilla
// Copyright (C) 2026 Razman Zaidi
// Test stubs for host ucode: uci, ubus and xpon answer from $CWMP_FIXTURE
// (JSON), read on every call so one process can switch fixtures.
'use strict';
let fs = require('fs');
return () => json(fs.readfile(getenv('CWMP_FIXTURE')) || '{}');
