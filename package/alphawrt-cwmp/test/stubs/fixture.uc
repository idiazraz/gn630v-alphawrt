// Test stubs for host ucode: uci, ubus and xpon answer from $CWMP_FIXTURE
// (JSON), read on every call so one process can switch fixtures.
'use strict';
let fs = require('fs');
return () => json(fs.readfile(getenv('CWMP_FIXTURE')) || '{}');
