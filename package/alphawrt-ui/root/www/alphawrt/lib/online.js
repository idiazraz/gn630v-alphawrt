// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * Which of the known devices are really on now, for the Devices page and
 * Home. A DHCP lease says nothing about that: it lasts 12 hours. On means:
 *   Wi-Fi  associated with this box or an access point that is online. A
 *          sleeping phone stays associated, so it counts.
 *   cable  heard by the bridge (br-lan's table, in alphawrt.traffic's ports)
 *          or by an online access point's in the last 5 minutes: the kernel
 *          drops an entry then. A device in deep sleep goes off after that.
 *          Or with a connection the hardware forwards (flows): the bridge
 *          doesn't see those.
 *   half-bridge port  not in br-lan. Its leases last 10 minutes at most, so
 *          there a lease does count.
 * The neighbour table isn't asked. It keeps stale entries for hours, and a
 * reachable one has just answered, so the bridge has heard it too.
 * Everything with an address is on when the box can't tell the ports.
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
