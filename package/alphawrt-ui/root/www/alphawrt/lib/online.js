// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * Which of the known devices are really on now. A DHCP lease says nothing
 * about that: it lasts 12 hours. How it is told: ui/NOTES.md.
 * Limit: a device on a bridge made by hand in Advanced shows as off.
 */
/* traffic: alphawrt.traffic now, mesh: alphawrt.mesh status, wifi: MACs on
 * this box's Wi-Fi, hb: alphawrt.hb_clients in half-bridge mode. Returns (mac, ip) => on or not */
export function online(traffic, mesh, wifi, hb) {
	const aps = (mesh.aps || []).filter(a => a.online);
	const on = new Set([ ...wifi, ...(traffic.flows || []), ...(traffic.ports || []).flatMap(p => p.macs),
		...aps.flatMap(a => [ ...(a.clients || []).map(c => c.mac), ...(a.down || []) ]) ].map(m => m.toUpperCase()));
	return (mac, ip) => on.has(mac.toUpperCase()) || (!!ip && (!traffic.ports || !!hb && (ip == hb.address || /^192\.168\.100\./.test(ip)) || aps.some(a => a.ip == ip)));
}
