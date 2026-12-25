# Notes on the interface's code

Background that isn't shipped to the box: the interface has to stay within 128 KB gzipped.

## Which devices are on (`lib/online.js`)

Which of the known devices are really on now, for the Devices page and
Home. A DHCP lease says nothing about that: it lasts 12 hours. On means:
  Wi-Fi  associated with this box or an access point that is online. A
         sleeping phone stays associated, so it counts.
  cable  heard by the bridge (br-lan's table, in alphawrt.traffic's ports)
         or by an online access point's in the last 5 minutes: the kernel
         drops an entry then. A device in deep sleep goes off after that.
         Or with a connection the hardware forwards (flows): the bridge
         doesn't see those.
  half-bridge port  not in br-lan. Its leases last 10 minutes at most, so
         there a lease does count.
The neighbour table isn't asked. It keeps stale entries for hours, and a
reachable one has just answered, so the bridge has heard it too.
Everything with an address is on when the box can't tell the ports.
Limit: a device on a bridge made by hand in Advanced shows as off.

## Half-bridge: the router's port (`pages/setup.js`)

half-bridge: the router's port. 32-alphawrt-halfbridge gives it the PPPoE
address over DHCP and SNATs the box's own traffic, so the wan zone's
masquerade is off. IPv6: odhcpd delegates to the router (DHCPv6-PD) from
the port's own prefix only, so the port asks for half of a /56. netifd
gives out what has a hint first, HB_LAN6: one /64 for this box's own LAN.
That leaves the port a /61 of a /60, or a /63 of a /62. A /64 has no
subnet 3: all of it is the port's, the router comes before this box's LAN.
The router may have a /60 of the port's part (odhcpd stops at /62), of the
ISP's prefix only, not of the box's private one. With a short lease, as for
IPv4, a router that didn't see its port restart (a switch in between) asks
again soon.
98_alphawrt_halfbridge_ipv6 has the same values.

## QR codes (`lib/qr.js`)

Minimal QR code encoder for Wi-Fi and VPN join codes: byte mode, error
correction L, versions 1-13 (up to 425 bytes), drawn as SVG in the
browser so keys never leave the page. Follows the structure of Nayuki's
QR generator. Checked 2026-10-28: versions 1-10, Wi-Fi strings with every
escaped character, an open network and Unicode all decode with Chrome's
BarcodeDetector.
Limit: one fixed mask (0); any mask decodes, the penalty-based choice
only makes some codes slightly easier to scan.
A VPN device's code takes about 315 bytes: ui/check-qr.mjs keeps it fitting.
