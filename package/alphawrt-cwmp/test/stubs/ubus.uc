'use strict';
let fx = require('fixture');
function connect() {
	return { call: (o, m) => fx().ubus?.[o + ' ' + m], list: () => [], disconnect: () => true };
}
return { connect };
