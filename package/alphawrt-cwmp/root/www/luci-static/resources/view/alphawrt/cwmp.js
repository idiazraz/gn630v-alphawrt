// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Ken Marfilla
// Copyright (C) 2026 Razman Zaidi
'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require poll';
'require ui';
'require dom';

/* LuCI's E() reads a bare string as HTML. What the ISP's server sends (the log, errors)
 * comes from outside this box, so here a string is always text. */
var E = function(tag, attr, kids) {
	var text = function(v) { return typeof(v) == 'string' ? [ v ] : v; };
	return window.E(tag, text(attr), text(kids));
};

// Services > TR-069: the enable switch and settings, the settings in use and
// where each came from, live status and the ACS exchange log.

var callStatus = rpc.declare({ object: 'alphawrt.cwmp', method: 'status', expect: { '': {} } });
var callSecrets = rpc.declare({ object: 'alphawrt.cwmp', method: 'secrets', expect: { '': {} } });
var callIfStatus = rpc.declare({ object: 'network.interface.tr069', method: 'status', expect: { '': {} } });
var callOmci = rpc.declare({ object: 'alphawrt.fibre', method: 'status', params: [ 'device' ], expect: { status: {} } });
var callServices = rpc.declare({ object: 'service', method: 'list', params: [ 'name' ], expect: { '': {} } });

var MASK = '••••••••';

function gather() {
	return Promise.all([
		L.resolveDefault(callStatus(), {}),
		L.resolveDefault(callIfStatus(), {}),
		L.resolveDefault(callOmci(0), {}),
		L.resolveDefault(callServices('cwmpd'), {})
	]);
}

function ago(t) {
	if (!t) return '-';
	var d = Math.floor(Date.now() / 1000) - t;
	return '%s (%s)'.format(new Date(t * 1000).toLocaleString(),
		d < 0 ? _('in %s').format('%t'.format(-d)) : _('%s ago').format('%t'.format(d)));
}

function dbm(nw) {
	return (nw > 0) ? '%.1f dBm'.format(10 * Math.log10(nw / 1e6)) : '-';
}

function running(svc, inst) {
	try { return svc.cwmpd.instances[inst].running === true; } catch (e) { return false; }
}

function table(rows) {
	return E('table', { 'class': 'table' }, rows.map(function(r) {
		var v = r[1];
		if (!(v instanceof Node)) v = (v != null && v !== '') ? String(v) : '-';
		return E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td left', 'width': '33%' }, r[0]), E('td', { 'class': 'td left' }, v) ]);
	}));
}

// masked until Show is clicked; the password is fetched only then
function secretCell(key) {
	var val = E('code', {}, MASK), shown = false;
	var btn = E('button', { 'class': 'btn cbi-button', 'style': 'margin-left:1em' }, _('Show'));
	btn.addEventListener('click', function(ev) {
		ev.preventDefault();
		if (shown) { val.textContent = MASK; btn.textContent = _('Show'); shown = false; return; }
		btn.disabled = true;
		callSecrets().then(function(r) {
			val.textContent = (r && r[key] != null) ? r[key] : _('(not available)');
			btn.textContent = _('Hide');
			shown = true;
		}).catch(function(e) {
			ui.addNotification(null, E('p', _('Cannot read the password: %s').format(e.message)), 'error');
		}).finally(function() { btn.disabled = false; });
	});
	return E('span', {}, [ val, btn ]);
}

function statusTable(d) {
	var s = d[0] || {}, st = s.status, cr = s.connreq || {}, cfg = s.config || {}, ifs = d[1] || {}, o = d[2] || {}, svc = d[3];
	var ip = (ifs['ipv4-address'] && ifs['ipv4-address'][0]) ? ifs['ipv4-address'][0].address : null;
	var last = st ? (st.ok ? _('OK (%s)').format((st.events || []).join(', ')) : _('failed: %s').format(st.error || '?')) : _('none yet');
	return table([
		[ _('Client'), running(svc, 'cwmpd') ? _('running') : _('stopped') ],
		[ _('Connection-request listener'), running(svc, 'connreq') ? _('running') : _('stopped') ],
		[ _('TR-069 connection'), ifs.up ? _('up, %s on %s').format(ip || '?', ifs.l3_device || ifs.device || '?') : _('down') ],
		[ _('ACS address'), cfg.acs_ip ? _('%s (from the TR-069 connection\'s DNS)').format(cfg.acs_ip) : '-' ],
		[ _('Last session'), st && st.time ? '%s, %s'.format(ago(st.time), last) : last ],
		[ _('Next inform'), (st && st.next) ? ago(st.next) : '-' ],
		[ _('Last connection request'), cr.last_ok ? _('%s from %s').format(ago(cr.last_ok.time), cr.last_ok.peer) : _('none yet') ],
		[ _('Last rejected request'), cr.last_reject ? _('%s from %s: %s').format(ago(cr.last_reject.time), cr.last_reject.peer, cr.last_reject.result) : '-' ],
		[ _('Received / sent light'), '%s / %s'.format(dbm(o.bosa_rx_power_nw), dbm(o.bosa_tx_power_nw)) ],
		[ _('Optics temperature'), (o.bosa_temperature_mc != null) ? '%.1f °C'.format(o.bosa_temperature_mc / 1000) : '-' ]
	]);
}

function stockTable(cfg) {
	if (!cfg) return E('p', {}, _('Not read yet.'));
	var acs = cfg.acs || {}, cr = cfg.connreq || {}, p = cfg.periodic || {}, id = cfg.id || {}, m = cfg.mgmt || {};
	var src = cfg.source || {}, from = function(k) {
		return { setting: _('this page'), preset: _('the Quick Setup ISP preset'), stock: _('the stock firmware'), olt: _('the ISP\'s OLT (OMCI)'), dhcp: _('DHCP on the TR-069 VLAN') }[k] || _('nowhere yet');
	};
	var t = table([
		[ _('ACS URL'), acs.url ? _('%s (from %s)').format(acs.url, from(src.acs)) : _('Not known yet') ],
		[ _('ACS username'), acs.username ],
		[ _('ACS password'), secretCell('acs_password') ],
		[ _('Connection request'), cr.username ? _('%s on port %d, path %s').format(cr.username, cr.port, cr.path) : null ],
		[ _('Connection-request password'), secretCell('connreq_password') ],
		[ _('Periodic inform'), p.enable ? _('every %d s').format(p.interval) : _('off') ],
		[ _('TR-069 VLAN'), m.vid ? _('%d (from %s)').format(m.vid, from(src.vlan)) : _('Not known yet') ],
		[ _('Stock settings'), src.stock_error ? _('not used: %s').format(src.stock_error) : _('used') ],
		[ _('Manufacturer / OUI'), (id.manufacturer || '-') + ' / ' + (id.oui || '-') ],
		[ _('Product class / serial'), (id.product_class || '-') + ' / ' + (id.serial || '-') ],
		[ _('Hardware / software version'), (id.hardware_version || '-') + ' / ' + (id.software_version || '-') ]
	]);
	return cfg.ok === false
		? E([], [ E('div', { 'class': 'alert-message warning' }, _('TR-069 is waiting: %s').format(cfg.error || '?')), t ])
		: t;
}

return view.extend({
	load: function() {
		return Promise.all([ uci.load('cwmp'), gather() ]);
	},

	render: function(data) {
		var d = data[1], m, s, o;
		var s0 = d[0] || {};

		var statusBox = E('div', {}, statusTable(d));
		var logBox = E('pre', { 'style': 'max-height:30em;overflow:auto;white-space:pre-wrap;font-size:90%' },
			s0.log || _('No ACS exchanges logged since boot.'));
		var errBox = E('div', {});
		var showErr = function(st) {
			dom.content(errBox, (st && st.ok === false && st.error)
				? E('div', { 'class': 'alert-message warning' }, _('Last attempt failed: %s').format(st.error)) : '');
		};
		showErr(s0.status);

		poll.add(function() {
			return gather().then(function(nd) {
				dom.content(statusBox, statusTable(nd));
				logBox.textContent = (nd[0] && nd[0].log) || _('No ACS exchanges logged since boot.');
				showErr(nd[0] && nd[0].status);
			});
		}, 10);

		m = new form.Map('cwmp', _('TR-069'),
			_('Reports this box to your ISP\'s management server (ACS) the way the stock firmware did, so the ISP\'s app and support tools can see the fibre signal, optics temperature and connected devices. Read-only: anything the ISP tries to change is refused (settings, firmware updates, reboots, factory resets). On by default. Each setting comes from the first of: this page, the stock firmware\'s own settings, what the ISP\'s OLT sends (OMCI), DHCP on the TR-069 VLAN.'));

		s = m.section(form.NamedSection, 'main', 'cwmp');
		s.anonymous = true;
		s.addremove = false;

		o = s.option(form.Flag, 'enabled', _('Enable'),
			_('Sets up the TR-069 VLAN and starts reporting. Not available in "Router only" mode. When the whole fibre connection is passed to your router, the TR-069 VLAN stays with this box.'));
		o.rmempty = false;

		o = s.option(form.Value, 'vlan', _('TR-069 VLAN'), _('Leave empty to use the stock firmware\'s, the OLT\'s or the Quick Setup ISP preset\'s.'));
		o.datatype = 'range(1,4094)';
		o.placeholder = _('automatic');
		o = s.option(form.Value, 'url', _('ACS URL'), _('Leave empty to use the stock firmware\'s, the OLT\'s or DHCP\'s.'));
		o.placeholder = _('automatic');
		// as cwmp/config.uc: it refuses any other address, and TR-069 then waits
		o.validate = function(section_id, value) {
			return !value || /^https?:\/\/[A-Za-z0-9._-]+(:[0-9]{1,5})?([\/?][A-Za-z0-9._~:\/?#@!$&()*+,;=%|^-]*)?$/.test(value) ||
				_('A web address like http://acs.example.net:7547/path');
		};
		o = s.option(form.Value, 'username', _('ACS username'));
		o.depends({ url: '', '!reverse': true });
		o = s.option(form.Value, 'password', _('ACS password'));
		o.password = true;
		o.depends({ url: '', '!reverse': true });
		o = s.option(form.Value, 'connreq_username', _('Connection-request username'), _('Lets the ISP ask for a report now. Without it, the box reports on its own schedule only.'));
		o = s.option(form.Value, 'connreq_password', _('Connection-request password'));
		o.password = true;

		return m.render().then(function(mapEl) {
			return E([], [
				mapEl,
				errBox,
				E('div', { 'class': 'cbi-section' }, [ E('h3', {}, _('Status')), statusBox ]),
				E('div', { 'class': 'cbi-section' }, [
					E('h3', {}, _('Settings in use')),
					E('p', { 'class': 'cbi-section-descr' }, _('Passwords stay hidden until you click Show; each reveal is written to the system log.')),
					stockTable(s0.config)
				]),
				E('div', { 'class': 'cbi-section' }, [
					E('h3', {}, _('ACS exchange log')),
					E('p', { 'class': 'cbi-section-descr' }, _('The last 300 lines. Passwords and the values the ISP tried to set are hidden.')),
					logBox
				])
			]);
		});
	}
});
