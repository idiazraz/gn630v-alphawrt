# Changelog

Every AlphaWRT release for the Skyworth GN630V, newest first, in plain words. The full notes for each release (downloads, hardware acceptance, test limits) are on the [releases page](https://github.com/idiazraz/gn630v-alphawrt/releases).

The web UI, Pi-hole, Wi-Fi, VPN and phone packages are shared by every AlphaWRT model. The [SK-G7220](https://github.com/idiazraz/alphawrt-sk-g7220) and SR1041Y builds keep their own changelogs, which list the shared changes they carry.

How this file is kept:
- Every change a user or tester would notice gets a line under **Unreleased**, in the same commit as the change.
- The groups are **Added**, **Changed**, **Fixed** and **Known issues**. Lines say what the user sees, not how the code does it. A line ends with the GitHub issue it closes, if any.
- At a release, **Unreleased** becomes `## <version> (<date>)`, and the release notes' "What's new" section is copied from it.

## Unreleased

## 0.7.4 (2026-12-27)

### Fixed
- **Security: two Linux 6.18.69 fixes for how the firewall reads IPv6 packets that are split in an unusual way.** None of our test packets got past the firewall without them on Linux 6.18.68 (AlphaWRT 0.7.1 to 0.7.3), but please update if your line has public IPv6. 0.7.0 also lacks an earlier fix, so update it soon.

## 0.7.3 (2026-12-26)

### Added
- **Speed test in bridge mode.** Enter your router’s 192.168.100.x address on the Speed test page and the box tests the line through your router. Your router has to let the box out to the internet. The result includes your router’s own speed.
- **A new box joins the mesh by itself.** Plug a new or reset AlphaWRT box into your main box with a cable: it becomes an access point and joins, in about two minutes from switching on. Before, it stayed a second router, and the two fought over who hands out addresses. Both boxes need this version. Behind another maker's router nothing changes by itself.
- Home says so when an AlphaWRT box waits for your approval.
- System page: "Start over" erases all settings, as the reset button does.
- **Dynamic DNS on the Network page:** a name such as myhome.duckdns.org that keeps leading to your home when your public address changes. Works with DuckDNS, Dynu and Cloudflare, shows the last update and says what is wrong when one fails. Names set up in Advanced settings stay as they are.
- **Download report covers the whole box**, not only the fibre: internet, Wi-Fi, mesh, hardware offload, memory, settings that matter and the logs. It's on the System page too. Passwords, names, serial numbers, MAC addresses and public IP addresses are taken out on the box; placeholders such as mac-1 stand for them. Read it through before you post it.
- **The box carries the AlphaWRT release key** (`/usr/share/alphawrt/release.pub`), so it can check by itself that a firmware list comes from us. A later version will use it for updates.
- **Turn the VPN off, or remove it.** Off closes its port and keeps your devices, so turning it on again needs no new codes. Remove deletes the server and all its devices. Before, a VPN that was set up could only be stopped in Advanced settings.

### Changed
- **Mesh: approval is quick.** A box that asks to join on a cable shows up or gets in within seconds when there is no other access point, and at most 30 seconds later when there is. It took a minute or more.
- An access point that was reset and is back on its cable joins again by itself, once its old self has been gone for 35 seconds.
- A box without a password no longer asks for one: it opens on Quick Setup, which sets one.
- Quick Setup asks before a box becomes an access point or stops being one, and says that this can't undo itself. It promised an undo that wasn't there.
- VPN: new device codes use your dynamic name when it is on. Devices added before that still have the old address: show their code and scan it again.
- **Devices and Home count the devices that are really on.** Before, a device counted for as long as its address was reserved, up to 12 hours after it left. Devices that are off stay on the Devices page, at the end, and you can still rename, block or wake them. The Fibre page's picture no longer shows a number of devices.
- Mesh page: "Forget" says that the access point still knows your Wi-Fi passwords, and what to do if you give it away or lost it.
- Phone (TEL port): the SIP software is now baresip and libre 4.14.0 instead of 3.16.0, which closes published security holes in the old one. Your phone settings stay as they are.
- The TR-069 exchange log leaves out the values your provider tried to set and the login of its file server, so it is safer to share.
- Half-bridge: the router's port restarts once when the first public address arrives after a start, or when the mode or the port was just changed, so your router asks for it right away.
- Half-bridge: your router can get a /60 (16 networks with IPv6) when it asks for one and the line has a /56. It got four networks at most before.
- **Half-bridge: on a line with a /60 or /62 IPv6 prefix, your router and this box's own LAN and Wi-Fi both get IPv6.** Before, only the router did. A /64 can't be shared, so it still goes to the router. In this mode the box's own LAN has a single /64, so another router on the LAN side gets no prefix of its own.

### Fixed
- **Security fixes.** Please update.
- Mesh: "Forget" now also renews the hidden link between your boxes. If other access points may need that link, you're asked first. After a Forget, a box that comes in over that link waits for your approval.
- Mesh: if a firmware update to an access point asks for it, hold WPS for 5 seconds on the main box, then on the access point.
- Phone: restoring a backup from 0.7.0 or older no longer brings back old phone network settings.
- **The Speed test works again.** It always said it couldn’t reach Speedtest.net, even with a working line. This was new in 0.7.1 ([#37](https://github.com/idiazraz/gn630v-alphawrt/issues/37)).
- Speed test: a finished test no longer sometimes ends with “The test stopped”, and the note that the box itself may be the limit now shows from 200 Mbps instead of 350.
- **Quick Setup: a VLAN you typed is no longer lost** when you look at another way of using the box, or come back from "Router only".
- Quick Setup: with another provider, the box no longer keeps the last provider's ONT model, which could register without giving service.
- Quick Setup, "Router only" behind Unifi's fibre box: VLAN 500 stays set, as that box expects it.
- Quick Setup: after "Keep the old settings" the old serial number is back too, not only the network settings.
- Bridge mode without this box's Wi-Fi turns off the guest and extra Wi-Fi names as well.
- A box that stops being an access point no longer keeps the main box's extra Wi-Fi names, and one that becomes one turns ad blocking off properly.
- Restoring a backup refuses a file that isn't a settings backup.
- **VPN: the QR code of a device shows again.** It never appeared, because the page couldn't draw a code that long.
- Devices page and Home: a device with a fixed address of its own is listed and counted, on a cable or on the Wi-Fi. An access point linked to the main box over Wi-Fi no longer shows a second time on the Devices page, as an unnamed device.
- The fibre report no longer contains what the provider's login server said word for word, which could include your internet username.
- **What you typed stays when the login ends.** After an hour without use, or a restart of the box, the page asks for the password over what you were filling in; log in and save again. It used to start over with an empty form, also in a later run of Quick Setup.
- The login page no longer hides behind an open window, and keeps the password you typed when the box doesn't answer.
- A button that fails says so (creating a VPN device closed the window without a word), and a page that fails to refresh says why instead of "The box isn't answering".
- Opening another page before the last one has loaded no longer leaves the wrong title on the browser tab.
- A later run of Quick Setup no longer changes a Wi-Fi security type that was set in Advanced (WPA/WPA2 mixed, for an old device).
- **ISP management (TR-069): changed settings are used at once.** A new server address, VLAN or login, or another provider in Quick Setup, only counted after a restart. So did a login the provider's side sent late. After an outage, the box now reports again as soon as that connection is back.
- TR-069: a reply that breaks off no longer counts as a good check-in, and the pages refuse an address the box can't use.
- **The Fibre page works after a refused internet login.** A quote or a backslash in the provider's answer (User "x" is already logged in) left the Fibre pages and Home's line check without counters, graphs and events, also after a restart.
- **An access point that was reset joins again with the WPS button,** without pressing Forget on the main box first.
- A box that was an access point and is a router again no longer shows a guest Wi-Fi that gives its guests no address.
- Mesh: the 120 seconds for pairing no longer end early when the box gets the time from the internet meanwhile, two link speed tests in a row no longer fail, and a state file cut short no longer stops an access point until it restarts.
- An update keeps two more choices made by hand: an encrypted DNS server that an older AlphaWRT used too, and flow offloading "None" when the packet steering setting was cleared.
- Half-bridge: your router keeps IPv6 when its port restarts after an outage or a new public address. With some providers it was gone until the next renewal.
- Half-bridge: a short reconnect no longer interrupts DNS for your home network.
- Half-bridge: your router also notices an outage when the provider refuses the login at once.
- **Half-bridge: turning the mode on gives your router IPv6 without a restart of the box.** A router that was already plugged in also no longer keeps its old address from the home network.
- **Half-bridge: turning the mode off no longer blocks IPv6 for your home network** for up to two hours.
- Half-bridge: when the box puts the old settings back while your router's port restarts, the internet works again at once.
- Half-bridge: when you pick another port for your router, IPv6 works there too, and nothing is left behind on the old port.
- Half-bridge: a phone on the USB port that was already plugged in when you turn the mode on works as backup at once.
- Half-bridge: your router gets only the provider's IPv6 prefix, no longer one of the box's private ones as well, and asks for it again within minutes when a switch hides the port's restart.
- Half-bridge: the line's packet size (MTU) reaches routers that don't ask for it, and is always right for IPv6.
- **Pi-hole: the admin password you set is always saved.** **If you use Pi-hole, open its page after this update: it says so when no password is set. Set one there and save.**
- Pi-hole: the page says when no block list has been downloaded yet, instead of "Blocking".
- **Changing the box's address no longer leaves your access points and devices behind.** An access point follows within about a minute; it could stay offline for up to 6 hours. Devices plugged straight into the box or on its Wi-Fi are asked to reconnect. Behind a switch, unplug and replug a device that lost its connection.
- **IPv6 works at once on a port Quick Setup takes for the internet or your own router.** It stayed off on that port until the next restart.
- Quick Setup, from access point to "Router only": it says which cable to leave in. It told you to unplug the one that brings the internet.
- **Quick Setup can't cut you off any more.** If you give your router or your provider's box the port that your own computer is on, the page says so and asks for another one. Before, the computer lost the box and the change wasn't undone.
- Port forwards: the page refuses a device outside your network, the box itself, and an outside port that another forward already uses.
- Devices: a fixed address has to be in your network, and can't be the box's own.
- Wi-Fi: a password or security you just changed stays when you give the two bands their own names.
- VPN: the page no longer talks about bridge mode on a box where Quick Setup was skipped.
- Home lab: an SSH key that was only partly copied is refused, instead of saved without working.
- "Ago" times are right when the box's clock is wrong, as on a box without internet.

### Known issues
- Dynamic DNS from the Network page covers IPv4 only, and needs a public address. For IPv6 or another provider, use Advanced settings, Services, Dynamic DNS. A Dynu password can only have letters, digits and . _ ~ - in it: Dynu lets you set a separate one for updates.

## 0.7.2 (2026-12-26)

### Fixed
- **The web page stopped working after about 16 hours.** It refused the right password, and pages stayed empty until the box restarted. Internet and Wi-Fi kept running. This was new in 0.7.1.

## 0.7.1 (2026-12-24)

### Added
- **Know when a new version is out.** Home and System show a notice with a link when a newer AlphaWRT has been released for this model. Your browser asks GitHub for it, once a day at most; the box itself doesn't.
- **Home warns about missing passwords:** when the box has no admin password, or your Wi-Fi still uses the first one (12345678).
- **Port forwards and VPN tell you when they can't work.** If your provider gave the box an address nobody outside can reach (CGNAT), or another router is in front of it, the Network and VPN pages say so and what to do about it.
- **Port forwards: pick the device from a list.** The same step can keep its address fixed, so the forward doesn't stop working later. Local names offer the list too.

### Changed
- **Newest OpenWrt underneath** (22 December 2026) with Linux 6.18.68: about a thousand upstream changes since 0.7.0, with newer Wi-Fi drivers.
- **Access points on a cable join after about half a minute,** no longer at once: the main box first makes sure they really are on a cable.
- **A new access point needs this version too.** The main box doesn't let one with an older AlphaWRT join any more, and its Mesh page says so: update the access point first. Access points that already joined keep working.
- The System page says which file to use for an update (`…tclinux-factory.bin`), and why a file is refused.
- The background monitor of the fibre line needs about half the processor time it did.
- Installing from a RAM boot writes the bank that already has AlphaWRT, or an empty one. It used to be always bank A, which could hold the only stock firmware.
- **Flow offloading: None** (Advanced > Network > Firewall) now turns the hardware offload off for Internet traffic too, so SQM shapes everything.
- Quick Setup no longer offers "Router only" on a box with one port and no Wi-Fi: it would have left no way in.
- On a mesh access point, the pages no longer offer what only the main box can do: blocking a device's internet, giving it a fixed address, moving the network's address, and the Wi-Fi name and password.

### Fixed
- **Security, please update if you run 0.7.0:** any device on your home network could take full control of the box through the mesh function, even if you never set up a mesh. 0.5.x doesn't have this problem.
- **Security, please update if you run 0.5.2 or older:** OpenWrt's web server had holes that gave anyone on your network full control of the box without a password. 0.7.0 already had that fix, but it has the mesh problem above.
- **Security fixes from OpenWrt** since 0.7.0, for DNS and DHCP (dnsmasq, odhcpd), SSH (dropbear), Wi-Fi (hostapd), Wi-Fi steering in a mesh (usteer), dynamic DNS and the Linux kernel. The worst one: a forged DNS answer could run commands on a box that uses dynamic DNS.
- **Security:** the server address or login your provider sends for ISP management (TR-069) could run commands on the box. Anything that isn't a plain web address or login is refused now, and so is a server that floods the box with requests.
- **Security:** on lines where the phone has its own VLAN, the provider's phone network could reach the box's web page, SSH and DNS. Now only calls get through.
- **Security:** messages from your provider are always shown as plain text in Advanced. Before, they could run as a script in the admin pages.
- **Security:** an access point only installs firmware offered by its own main box. It gets a key for this when it joins. If it says that key is missing (main box reset, or updated long after the access point), hold the WPS button on both once.
- **Security:** a Wi-Fi device can't pass itself off as a cabled access point and join the mesh by itself any more.
- **A damaged or incomplete firmware file is refused** before anything is written, and so is a file made for another model. 0.7.0 would have installed both.
- **A power cut during an update no longer leaves a box that starts over and over.** The box boots its other firmware (stock) instead, and never the new one without your settings. An update is also refused beforehand when the flash has a bad block where the kernel goes.
- **Boxes that once ran 0.2.3 and refuse every connection** (no web page, no ping, even after Rescue): 0.7.1 removes the leftover 0.2.3 firewall file at every start. Not confirmed yet on such a box.
- **Settings no longer wiped at every start** when the first block of the settings flash is worn or a power cut hit it. A power cut during the very first start could also leave the box unable to keep any settings.
- **Fibre that registers but gets no answer to the internet login** is restarted by the box again. This stopped working in 0.7.0 (GitHub #8).
- **Fibre:** when the box restarts a stuck fibre line and that fails, it keeps trying every 10 seconds. Before, the fibre could stay off until you restarted the box. A box also no longer tries the line for a moment with a made-up serial number while it loads your settings.
- **The Fibre page's events are complete again** (registered, signal lost, what the provider's equipment said) and survive a power cut. Most were missing in 0.7.0.
- The fibre light no longer turns red while the fibre is fine.
- When the box loses power it tells your provider so, instead of reporting an equipment fault.
- **Phone: "Not registered" on a line that was registered** ([#7](https://github.com/idiazraz/gn630v-alphawrt/issues/7)).
- **Phone:** every incoming call was answered twice inside the box, which could leave the line without a dial tone for two minutes.
- **Phone:** changed settings work without a restart, a password with a space or a semicolon works, and incoming calls work without a voice VLAN.
- **Phone:** hanging up at the wrong moment could crash the phone service, and a second caller could put a busy tone over your call or stop the ringing. It also no longer crashes when a call ends right after a key press, and a stuck phone service no longer freezes the web page.
- **Saved settings are no longer undone** when the box answered slowly, and the page no longer says "undone" when they were kept. If the box stops answering altogether, it says that it can't tell.
- **A change the box has undone stays undone.** It used to come back with the next thing you saved.
- **Two people changing settings at the same moment:** the second one's page could say "saved" when the box had skipped the change, and the first one's change lost its safety net. Now the page says the box is busy and to try again in a minute or two.
- **Quick Setup's "Finish" works however long you take.** After 5 minutes your login had ended and the button did nothing. A login now lasts an hour, as in Advanced, and if you do have to log in again, first-time setup goes on where you were. It also tells you now when ad blocking couldn't be set up.
- **A restart or update that doesn't start no longer looks as if it worked.** The page showed "Restarting" or "Installing the firmware", reloaded, and nothing had happened. Now it says why, or asks you to log in if your login had ended.
- **A backup that went in only partly says so,** and asks you to restore it again before you restart the box.
- **Pages open in two tabs:** after the box restarts and you log in again in one, the other goes on with that login. It used to throw the new login away.
- **One mistyped address can't take the network down any more.** A wrong DNS server, a wrong fixed address, or one address kept for two devices stopped DNS and new connections for every device. The pages refuse them now.
- **"The box isn't answering"** shows when the box restarts or you left its network. Before, pages blamed your provider or your password. They carry on by themselves when it's back.
- **Quick Setup no longer changes settings you didn't touch:** Wi-Fi security ("WPA2 only" for an older printer, say), a band you switched off, IPv6 off, the LAN ports, and which VLANs go to your router stay as they are.
- Bridge mode: saving Quick Setup again applies the "only tagged VLANs" filter to a box that was already in bridge mode, and clearing your router's address removes it.
- **Half-bridge: your router gets IPv6 for its own network.** It only got an address for itself before, so devices behind it had no IPv6. On lines with a small prefix (/60 or /64) the router gets it and this box's own LAN and Wi-Fi use IPv4. A /64 can't be passed on to the network behind the router.
- **Half-bridge: your router notices when the internet is down,** so its failover works. After 30 seconds without the internet login its port restarts once, and once more when the line is back.
- **Half-bridge: the box stays reachable at 192.168.100.1 while the internet is down.** On a box with one LAN port, a wrong PPPoE password locked you out before.
- **Half-bridge: the router is told the line's real packet size (MTU)** instead of always 1492.
- **Half-bridge: Home shows whether your router has the public address.** It always showed the router as down.
- Half-bridge: leaving the mode brings the internet back without a restart, and a phone on the USB port works as backup for the box's own network and Wi-Fi (not for your router).
- **Your home network no longer lands on the guest network's addresses** when it moves off your internet router's. The guest network moves too when the internet side uses its addresses.
- Mobile internet on "Always": nothing leaves by the main connection any more. IPv6, which the phone doesn't give, is off meanwhile and comes back when you switch to another setting.
- Pi-hole: a block list picked while the lists were still loading is kept, the page updates by itself after a save, and Advanced > Pi-hole saves without a new password.
- Network page: an address on the guest network or the VPN is refused, and local names follow when the home network moves.
- Devices page: renaming a device keeps its other addresses in a fixed-address entry.
- VPN page: "Copy public key" works.
- Fibre provisioning map: a few values at the end of an entry showed the wrong number.
- Fibre in Advanced: the equalisation delay (EqD) shows again, and checksum errors your fibre didn't cause are no longer blamed on it.
- Home: CPU use is right after 124 days without a restart.
- **2.4 GHz Wi-Fi on Auto really stays on channels 1, 6 and 11.** The 0.7.0 notes said so, but new boxes still used all 13.
- **Updates keep your DNS choice and the Firewall page's flow offloading setting.** Every update set both back to the default.
- **A box that was unplugged for months gets back online.** Its clock was too far behind for encrypted DNS, so it couldn't find a time server to correct it.
- When the internet is down on a line without a login (automatic IP), the advice no longer sends you to check a username and password.
- Speed test: without internet, or behind a provider's sign-in page, it says so right away instead of hanging.
- A page left open during an update loads the new version by itself, instead of getting stuck on an error.
- If the box doesn't answer while it checks a firmware file, the page says so. It used to call the file wrong.
- Lists you opened stay open, and the fibre log no longer jumps back to the top every few seconds.
- Messages about a problem stay on screen twice as long, and a new message replaces the old one instead of covering it.
- **Logging in over SSH shows the right address for the web pages.** It said `http://192.168.1.1/24`, and kept the old address after you changed it.
- Mesh: an access point you removed with "Forget" stays removed.
- Hotspot sharing block: turning it on also stops connections that are already open, it covers a guest network made later, and "Clear list" works on a mesh access point too.
- VPN: a new device gets the first free address, so adding devices keeps working after many were added and removed.
- System page: the list of access points whose firmware update failed shows as a proper bulleted list.

### Known issues
- The automatic fibre restart, the power-loss message, the clock fix and a power cut during an update haven't been tried on a real box yet.
- **The fibre changes haven't been tried on a live line yet:** registering at the start, restarting a stuck line, and half-bridge.
- **The phone software (baresip 3.16.0) has published security holes** that are fixed only in version 4.14.0 and newer. This release doesn't have that version yet. It matters only if you use the phone.
- **Going back to 0.7.0 isn't a good idea:** it has the security holes above. If you do, keep your settings and the phone has its own VLAN, calls to you can get lost. Clear the voice VLAN on the Phone page, save, and set it again.

## 0.7.0 (2026-12-20)

### Added
- **Access points update with the main box.** When you install new firmware on the main box (System page), its mesh access points of the same model get the same file from it, check it and install it first, keeping their settings. The Mesh page shows which AlphaWRT version each access point runs. Access points still on a test build before 0.7.0 are updated on their own System page once.
- **Mesh link speed test.** "Test speed" on each access point on the Mesh page measures the real speed between the boxes, both ways, over cable or the wireless link (about 30 seconds).
- **Guest Wi-Fi on mesh access points.** Your guest network now reaches every access point, over cable or the wireless link. Guests still get their address and internet from the main box and can't reach your home network.
- **Mesh access points carry your extra Wi-Fi names too** (Wi-Fi page, "More Wi-Fi names"), not just the main one, so devices on them keep Wi-Fi all over the house.
- **Fast roaming (802.11r) in a mesh.** Once an access point has joined, phones move between the boxes without a full reconnect (calls and video don't drop). It's on by default; turn it off on the Mesh page if an old device can't join the Wi-Fi. A single box without access points doesn't use it.
- **Internet traffic on Home.** A graph of your internet speed, down and up, for the last 24 hours or live. It counts traffic the hardware forwards too. The history is kept in memory, so it starts again after a restart.
- **Speed per device.** The Devices page shows how fast each device is downloading and uploading right now, busiest first. Cabled devices are counted per LAN port, so a port with a switch on it shows the total.
- **Pair a mesh access point with the WPS button.** Hold WPS for 5 seconds on the main box (or press "Add access point" on its Mesh page), then on the new box. The WPS lights blink for 2 minutes and stay on for 10 seconds once the box has joined. Every box that asks in those 2 minutes joins without approving it by hand, and a fresh box turns itself into an access point. A box that joins with no admin password of its own takes the main box's. A short press of WPS does nothing.
- **Access points without a cable.** An access point with no cable links to the mesh over a hidden 5 GHz connection, to the main box or to the access point with the strongest signal, and the Mesh page shows which link each box uses. A cable always wins: plug one in and the wireless link stops; pull it out and the box is back on wireless within about 30 seconds.
- **Cabled access points join by themselves.** A box plugged in by cable is approved without a click. The Mesh page switch "Approve cabled access points by themselves" (on by default) turns that off. A box approved this way never receives the main box's admin password; only one paired with the WPS button, "Add access point" or approved by hand does.
- **Help moving between boxes.** Phones and laptops are told about the other boxes' Wi-Fi (802.11k) and asked to move when another box is a better fit (802.11v).
- **Loop guard on access points.** Access points run STP, so a cable loop between boxes no longer floods the network. A newly plugged port on an access point takes about 8 seconds before it passes traffic.
- **Mesh: more AlphaWRT boxes, one Wi-Fi.** Quick Setup has a new "Mesh access point" mode. Plug the box into your main AlphaWRT box with a cable (on any port, or into another access point, so boxes can be chained), approve it once on the main box's new Mesh page, and it takes the main box's Wi-Fi names, passwords and hotspot block, and keeps them in step within 10 seconds of a change. The main box stays the only router and DHCP server. Access points get their address from the main box, and a computer plugged straight into one can always open it at 192.168.254.1.
- **Mesh page with a live map.** The main box shows your network as a tree: internet, main box, then each access point under the box it's plugged into, with its port, cable speed, online/offline, its Wi-Fi devices and live download and upload for the internet, every box and every device. Boxes asking to join wait there for your approval.
- **Hotspot block on access points too.** In mesh access point mode the hotspot block works on the bridge, so devices on the access point's Wi-Fi and ports can't share their connection on either.
- **Works behind Starlink and other routers that use 192.168.1.x.** When the router this box gets its internet from hands it an address on the box's own network (both on 192.168.1.x), nothing could get out. The box now moves itself to the next free network (192.168.2.1, and so on) by itself, with fixed addresses and port forwards, and says so on Home. Devices pick up new addresses on their own; open the box at its new address.
- **Block hotspot sharing.** A new switch on the Network page stops devices on your Wi-Fi or cables from sharing their connection on, with a phone hotspot or a router of their own. Their own internet keeps working. It works by the hop count (TTL) of the shared traffic, lists which devices tried in the last day, and is off by default. It also blocks a mesh node or router in router mode behind the box; access points and switches are fine. A phone set up to hide its hotspot (changed TTL) can still get through.
- **Signed releases.** Each release now has a `SHA256SUMS.sig` signed with the AlphaWRT release key, so you can check that a download is an official image (see "Check that a download is official" in the README).
- **Project link on every page.** The footer and the login page show an "AlphaWRT is free and open source" line with the GitHub link, so every screenshot points back to the project.
- **Half-bridge: pick your router.** Quick Setup lists the devices that asked for an address on the router port; pick yours and only it gets the public address, even with a laptop plugged in too. A laptop on that port then gets a 192.168.100.x address with no internet, so the box stays reachable at 192.168.100.1 without the router (handy on one-port boxes like the GN630E). Until you pick one, the first device to ask gets it, now for 2 minutes at a time (was 10), so a laptop that was plugged in first frees it quickly.
- **Converge (Philippines) preset in Quick Setup.** Automatic IP (DHCP) on VLAN 10, tested on a live Converge line with a Converge-supplied GN630V. When the stock firmware is still in the other bank, choosing it fills in the GPON serial and the Internet VLAN from the stock settings. (#20)
- **TR-069, read-only, on by default: your ISP's app can show the fibre again.** ISP apps that show the fibre signal, optics temperature or connected devices get them from the box over TR-069. AlphaWRT now reports them the way the stock firmware did, and refuses anything the ISP tries to change (settings, firmware updates, reboots, factory resets). The TR-069 VLAN and server come from the Quick Setup preset (Unifi 209, Converge 100), the stock firmware's settings, the ISP's OLT or DHCP; Advanced > Services > TR-069 shows where each came from, lets you set them, and turns it off. Contributed by marfillaster (#19). See [docs/TR-069.md](docs/TR-069.md).
- **ISP management card on the Fibre page.** Shows whether TR-069 is talking to your ISP, its VLAN and server address and where each came from, and the last 20 changes the ISP tried to make, all refused (only what it tried to change is kept, never the values). Turn it off, or set the VLAN, server address and logins, from the same card.
- **More Wi-Fi names (multi-SSID).** The Wi-Fi page has a new "More Wi-Fi names" card: add up to four extra networks on your home network, each with its own name, password, security and band (both, 2.4 GHz only or 5 GHz only). Handy for smart-home gadgets that only like 2.4 GHz, or a separate password for the kids. Devices on them see your other devices; for visitors, use Guest Wi-Fi.
- **Phone: Maxis preset, and a User agent setting.** Maxis only accepts the phone software of its own routers, so the Maxis preset fills in its SIP server, proxy, voice VLAN 822 and a router user agent it accepts. Other providers can set their own under Server and network.
- **Half-bridge mode** in Quick Setup ("Fibre and your router"): the box does the internet login (PPPoE) and hands the public IP address to your own router (UniFi, MikroTik…) on the LAN port you pick, over DHCP. No double NAT, and you don't lose the box: IPTV, voice, Wi-Fi and its other ports keep working. Your router also gets an IPv6 prefix. When the provider gives a new address, the box restarts that port so your router picks it up.
- **Flood protection for port forwards.** A flood of fake connection attempts (a SYN flood) on a port you forward could fill up the device behind it, and the box's own flood guard only covered the box itself. Now, when a flood hits a forwarded port, the box answers the connection attempts itself and only lets real clients through to your device. It turns on by itself within a second and turns off 10 minutes after the flood stops; normal traffic keeps the usual fast path. Its state and counts are on the Network page, under Port forwards, where you can also set it to always on or off. It covers IPv4 TCP forwards; forwards the firewall limits (by source, schedule, or a block rule) stay with the firewall as before. See [docs/FLOOD-PROTECTION.md](docs/FLOOD-PROTECTION.md).

### Changed
- **Phones move to the nearer box in a mesh.** A phone that stays on a far box (weaker than -70 dBm) while another box hears it at least 8 dB better is now asked to move there, and with fast roaming the move takes under a second. A phone that says no stays where it is. If no box is better, the box asks again only every 5 minutes, so phones at the edge of a single box don't keep scanning.
- Mesh: access points set their clock from the main box, and the main box serves the time to the LAN (not the guest network or the internet side).
- Mesh: access points take the main box's time zone, so their clocks and logs match it.
- A new guest network is named "AlphaWRT <model>-Guest", without "2.4G".
- On the Wi-Fi page, turning on "Same name and password on both bands" offers "AlphaWRT <model>" instead of the 2.4 GHz name.
- The menu on the left shows its icons again.
- **One Wi-Fi name by default:** with "Same name and password on both bands" on, Quick Setup now offers "AlphaWRT <model>" instead of the 2.4 GHz name with "2.4G" on the end.
- 160 MHz is offered on the Wi-Fi page only where the radio supports it.
- Quick Setup sets the box's time zone from the device you set it up on, in any country, with daylight saving where it applies. Before, only Malaysia got a time zone and every other box stayed on UTC.
- The Fibre page is hidden in Router and Mesh access point modes, where the fibre isn't used.
- 5 GHz Wi-Fi now uses 80 MHz on channels 36-48 by default (was 160 MHz). At 160 MHz the box had to check for radar for a minute every time its Wi-Fi restarted or a mesh access point linked up, and 5 GHz was off meanwhile. Upgrading switches a 160 MHz setting to 80 MHz once; you can pick 160 MHz again on the Wi-Fi page. It also moves 5 GHz to channel 36 once, also from Auto or a fixed channel such as 149; pick your channel again on the Wi-Fi page.
- **A new look for the web interface.** Same colours as before, a shorter menu grouped into Connection, Extras and This box, and the box's model, mode and online state at the top of the menu.
- **Home shows the connection at a glance**, like the stock status page: each service on the fibre (Internet, Voice, ACS, IPTV) with its VLAN and address, then the fibre reading (Rx, Tx, optics temperature, line state). Box details moved to the System page.
- **Shorter pages.** Settings few people change are folded under "More settings": IPv6, local names and hotspot sharing on Network; extra Wi-Fi names, band steering, and each band's channel and width on Wi-Fi; line errors, events and ISP management on Fibre. Help text is shorter throughout.
- **New default Wi-Fi.** A fresh install or a reset now broadcasts **AlphaWRT GN630V 2.4G** and **AlphaWRT GN630V 5G**, password `12345678` (WPA2/WPA3). Set your own name and password in Quick Setup. Wi-Fi country: taken from the stock settings. Upgrading with your settings kept doesn't change your Wi-Fi.
- GN630V: one image file for everything. The tclinux-factory.bin you flash from the stock firmware now also upgrades AlphaWRT from the System page or sysupgrade, with your settings kept, from 0.7.0 on. A box on 0.5.x upgrades to 0.7.0 with the sysupgrade.bin once. A file made for another model is still refused. Boxes on an older version upgrade once more with the sysupgrade.bin, then the factory file works for them too.
- **On TIME, the box now tells the fibre network it is TIME's Huawei HG8145X6, not this router's own model.** Choosing TIME in Quick Setup fills in the Huawei model details (equipment ID, hardware and software versions) that a TIME-supplied unit sends, so the provider's equipment sees the box it installed. You can still pick another model on the Fibre identity step. TR-069 also stops sending this router's own make and model while it stands in for another brand's box; it stays off there until that model's TR-069 identity is known.
- **2.4 GHz Wi-Fi on Auto now picks channel 1, 6 or 11.** Auto could land on channel 12 or 13, which many devices sold for the US can't see and which overlaps the channel most neighbours use. A channel you picked yourself is kept.
- **Fibre events are kept across a reboot.** The Fibre page event log used to live in memory only, so a reboot or power cut wiped what led up to it. Events are now also saved on the box (a few a day), so after a restart you can still see what happened before.
- **Fibre page no longer blames your fibre for checksum errors it didn't cause.** When frames fail their checksum (CRC) but the fibre itself has no bit errors, the page says your fibre and connector are fine and the frames were damaged before the fibre or could not be decoded by the box.
- **Fibre registration follows the GPON timing rules more closely** (from the upstream airoha kernel): the box repeats its acknowledgements to the provider's OLT three times as the standard asks, answers the OLT's password request one step earlier, and no longer pauses to print log lines while it registers. Test build: this targets the fibre dropping right after it connects on the new base.
- **New base: the latest upstream EN7523 OpenWrt and kernel.** AlphaWRT now builds on Sirherobrine23's current airoha OpenWrt branch and its airoha_all kernel (6.18.64), with the open fibre (GPON) stack that is now maintained upstream. Fibre registration, OMCI and the NPU come from upstream; AlphaWRT keeps its own fixes on top.
- **The NPU runs open firmware (OpenNPU)** built from source, instead of the stock firmware blobs.
- **Fibre page: Extended VLAN rules are decoded.** The fibre topology shows how many VLAN rules the provider set on each service instead of "not decoded yet", and the provisioning map still shows who created each entry (the box, AlphaWRT or your ISP) and what each VLAN rule does.
- **Encrypted DNS now asks Google first, with Cloudflare and Quad9 as backup**, instead of AdGuard and Cloudflare. Google tells YouTube, Netflix and other video sites roughly where you are, so they send you to a server nearby; AdGuard's nearest server can be far away outside Europe and the US, and from Pakistan YouTube came back with a server ten times slower to reach. Still nothing is blocked; ad blocking stays Pi-hole's job. If you prefer your provider's DNS, pick "Internet provider's" under Network > DNS ([#11](https://github.com/idiazraz/gn630v-alphawrt/issues/11)).
- **With IPv6 off on the internet connection, the box no longer hands out IPv6 addresses for names**, since no device here could reach them. Switching IPv6 on again (Network > IPv6 or Quick Setup) brings them back ([#11](https://github.com/idiazraz/gn630v-alphawrt/issues/11)).
- **Once you have a TCP port forward, a connection through the box that stays silent for over 24 hours ends.** Flood protection needs this whenever it's set to Automatic (the default) or Always on, not only during a flood. It affects connections with no keepalives, such as an idle SSH session; they reconnect. Set flood protection to Off to go back to the old behaviour.
- **Quick Setup is now one page.** After the first-time setup, Quick Setup shows every setting together with one Save, instead of walking through screen by screen. It no longer asks for a password: first-time setup asks only while the box has none.

### Fixed
- Devices page: phones and laptops on a mesh access point's Wi-Fi now show as Wi-Fi on that access point (for example "Wi-Fi 5 GHz on AlphaWRT-GN630V-4D36"), with their signal and speed, instead of "Cable or other".
- Mesh and Network pages: device names no longer end in ".lan".
- The TR-069 page opens and shows the stock passwords about 4 seconds faster: the box no longer reads 2 MB of flash on every request.
- Mesh: phones asking where they can roam now get the other boxes' Wi-Fi in the answer (802.11k). Band steering used to wipe that list every second.
- The Fibre page's event log no longer fills with "light is weak: -40 dBm" when no fibre is plugged in, and stops writing those lines to flash every few minutes.
- Mesh: after an access point's cable was plugged back in while it was on its wireless link, devices cabled to the main box sometimes couldn't reach that access point (or the devices behind it) until they were unplugged or the box restarted. The main box's switch kept sending their traffic to the wrong place; it now follows them to the cable.
- GN630V: **the wireless mesh link is about 15 times faster**: 380-510 Mbit/s between two boxes, up from 25-30. The chip that took the Wi-Fi's incoming traffic off the processor could only pass about 2,300 frames a second; the processor now takes it again, and Wi-Fi from the LAN stays hardware-forwarded.
- Mesh: after a Wi-Fi restart the main box could move its 5 GHz Wi-Fi from channel 36 to 40 while its access points stayed on 36, and a wireless access point couldn't link until both matched. 5 GHz now stays on the channel you set.
- A mesh access point's Home page no longer shows an empty "Internet traffic" card; the main box's Mesh page shows each access point's traffic.
- **Mesh access points blinked the red fibre alarm light**, though they don't use the fibre. It stays off now, as in Router mode.
- **On a mesh access point, Wi-Fi name and password changes were undone within seconds** (they come from the main box). The Wi-Fi page now shows them read-only and says to change them on the main box; channel and width can still be set there.
- **Saving a page with nothing changed** no longer shows an error.
- **Mesh: no more network flood when an access point's cable comes back.** If an access point was on its wireless link and its cable was plugged back in (or it started up with the cable in), both links could carry traffic at once and flood the network for up to a minute. Now a cable plugged into an access point that's on its wireless link is checked for a few seconds first: if it leads to the main box, the wireless link drops; if it's a computer or TV of its own, nothing changes.
- Mesh page: an access point on the wireless link showed no traffic; its speed now comes from the Wi-Fi link's own counters.
- Mesh: an access point that switched to its wireless link could show up twice on the main box's Mesh page, once as offline. It now keeps one identity, and an entry left from before merges by itself.
- Mesh: when the main box restarts, its cabled access points no longer switch to the wireless link and back (each switch dropped their Wi-Fi devices for a moment). A pulled cable still moves to wireless within about 30 seconds, and each switch now restarts the access point's Wi-Fi once instead of up to three times.
- Two GN630Vs cabled together had no link at 1 Gbps (or none at all): both ports insisted on being the master end. Ports now prefer master instead, so box-to-box cables link at 1 Gbps.
- Mesh page: the internet and access point speeds now count traffic the hardware forwards; at full speed they showed almost nothing.
- A mesh access point now shows on the main box under the name Quick Setup gave it (AlphaWRT-<model>-<code>), not "AlphaWRT".
- After a box switches to access point, its LAN ports restart for 3 seconds, so a computer plugged into it gets a new address from the main box instead of losing the connection.
- GN630V: fewer dropped packets on fast downloads. The box's internal switch dropped hundreds of packets every few seconds on a single fast download, which slowed it down; three upstream driver fixes make the box slow the sender down instead. Limit: traffic to the LAN ports now tops out at 1 Gbps in total.
- GN630V: on some boxes the Wi-Fi came up as `SKYMESH_2.4G_BH_…` / `SKYMESH_5G_BH_…` with an unknown password after installing AlphaWRT. The first boot copied the stock firmware's first Wi-Fi entry, which on those boxes is the stock mesh backhaul. AlphaWRT no longer copies the Wi-Fi name and password from stock ([#5](https://github.com/idiazraz/gn630v-alphawrt/issues/5)).
- Bridge mode with VLAN trunk (Unifi): the router's PPPoE couldn't find the provider, or connected but received no data. The bridge accelerator now keeps the VLAN tag, so trunked traffic runs at full speed in hardware.
- Fibre: normal light (for example -18.8 dBm) no longer shows as "Light too strong" on lines whose OLT sends its light limits in a different format (Unifi). Limits that make no sense are ignored and the receiver's own -28 to -8 dBm are used.
- Bridge mode with "Pass every provider VLAN, tagged" (Unifi): the router could not reach the box at 192.168.100.1. The box now passes only tagged VLANs between the fibre and the router port, like the provider's own ONT, so the provider's untagged traffic no longer reaches the router either. On a box already set up this way, save Quick Setup again once after updating.
- Leaving half-bridge mode now removes its addresses and rules from the router's port right away; before, they stayed until a reboot.
- Switching from half-bridge to bridge mode now removes the half-bridge settings from the router's port; before, both stayed on it.
- Bridge mode on one-port boxes (GN630E): Quick Setup says the box is then reachable only at 192.168.100.1 from your router, and no longer points to ports the box doesn't have.
- GN630E on Unifi: "Use the saved stock identity" now sends the GN630E's own model (GN630E), as a TM-supplied GN630E does. Before, it sent GN630V, and TM's OLT can refuse to start the service when the model doesn't match.
- One-port boxes (GN630E): Quick Setup no longer offers "IPTV box on LAN 4", a port the box doesn't have; Quick Setup and the firmware page no longer call every box a GN630V.
- **Bad-checksum (CRC) errors on Huawei OLTs, and the provider's management messages going unanswered.** Some Huawei OLTs (seen on TIME) encrypt their management channel (OMCI) after the first key exchange, and the box never decrypted it. Each message then counted as a damaged frame, got no answer, and the OLT resent it every second, so the Fibre page showed a steady stream of CRC errors on a clean line. The box now decrypts it when the OLT asks for it.
- Half-bridge on a one-port box (GN630E): your router now gets the public IPv6 prefix when the ISP gives only a /64 (TIME), instead of the box keeping it.
- Half-bridge: switching to half-bridge while the fibre is already connected now hands the public address to your router at once, without a reconnect.
- Half-bridge: the box's page at 192.168.100.1 now opens from behind your router, also when the router keeps an address in 192.168.100.x on its WAN.
- Half-bridge: when your provider gives a new IP address, your router now gets it again. Before, it was refused as "in use" and the router stayed offline until the next reconnect.
- Half-bridge on a one-port box (GN630E): the box stays reachable at 192.168.100.1 from behind your router.
- Quick Setup could not save half-bridge or bridge mode on a one-port box (GN630E): "uci.set: Invalid argument".
- Quick Setup no longer turns Pi-hole on by default on boxes with little memory (GN630E); it is still offered.
- **Quick Setup opens on every login until it’s done.** Before, it opened once per browser tab, so a tab that had already skipped it never showed it again.
- **No Wi-Fi on screen for boxes without Wi-Fi** (GN630E): the Wi-Fi page, its dock tab (Fibre takes its place), the Home card and the Quick Setup Wi-Fi step are hidden.
- **Wi-Fi client mode works.** A Wi-Fi interface set to client (station) mode, used to get the internet from another Wi-Fi network, never came up: the log said "Could not set the interface flags" and the interface was removed again, though it had come up fine. It now connects and gets an address ([#24](https://github.com/idiazraz/gn630v-alphawrt/issues/24)).
- **Apps no longer hang after the internet reconnects.** Each time TIME reconnects you (a fibre drop, a reboot), it gives the router a new IPv6 address range. Phones and computers kept their open connections on the old range, which TIME silently drops, so things like YouTube comments or a half-loaded page hung until the app gave up. The router now refuses traffic from the old range straight away, so apps reconnect within a second.
- **After a power cut the clock starts close to the right time.** With no clock battery, the router guessed the time from its newest saved file, and after one power cut it started 17 hours behind until it reached the internet. Every event during an outage got the wrong time. The router now saves a time marker every 30 minutes.
- **The kernel log no longer shows the serial numbers of other customers' fibre boxes.** When the ISP's exchange assigned IDs to boxes sharing your fibre, their full serials went into the log. Logs get pasted into bug reports, and on some ISPs a serial is all it takes to use someone else's line. Only the maker code is logged now.
- **Outages no longer wipe the system log.** While the internet was down, the encrypted-DNS helper logged every failed lookup and pushed everything else out of the log within minutes, including the lines that show why it went down. Its log is now off on every model, as it already was on the GN630V, and the scheduled-task lines that filled the log every minute are gone too.
- **The fibre comes back by itself after a drop.** After a fibre cut or ISP maintenance the box could stay offline with the light back until you rebooted it. It now picks the light up again on its own, and if it still has light but no registration after 2 minutes it restarts the fibre link the way a reboot would, then tries again less often. (GPON models on the new base: GN630V, SK-G7220.)
- **Line-error events no longer flood the Fibre log.** A slow trickle of errors added an event every 2 seconds and pushed everything else out. Errors are now reported at most once per 15 minutes, and the burst counted while the box locks onto the fibre after a start or a drop is no longer reported as line damage.
- **Home page no longer shows "Error: USER_REQUEST"** when the internet is down. That code only means the box closed the login itself (for example after the fibre lost its light), not that the login failed.
- **SSH and the web page sometimes broke on the new base (SK-G7220).** Now and then the router put 16 stray bytes at the start of its replies on the LAN ports, so SSH refused to connect and pages failed to load until it cleared. The send path that caused it is off on this chip; the system splits large sends itself instead. Test build.
- **Fibre on the new base: the box tells the OLT its real identity.** When the OLT asked over OMCI, the box answered with placeholder values (vendor AIRH, model XPON-ONU, a random serial) instead of the ones in its fibre settings, because those were only applied after the answers were built. A Huawei OLT saw two different serials, failed the login and dropped the fibre a moment after it connected, over and over. Test build.
- **Bridge mode stays hardware-accelerated on the new base.** Bridged traffic (fibre to your own router) runs in hardware as on 0.5, not through the CPU.
- **Home, Fibre and Quick Setup said "No light from the fibre" on the new base even with a good signal.** The pages still asked the old fibre service for the light level and line state, so they showed "No light" and "No fibre". They now read the fibre status from the new one, and so does the LuCI status page.
- **Fibre on the new base: the box no longer claims China Telecom style login (LOID) support it doesn't have.** When the provider's equipment asks, it now answers like the older firmware did, as a box without that feature, instead of claiming the feature with no LOID set. If your provider does give you a LOID, enter it in the xPON settings.
- **Fibre on the new base: the box never sent its serial number and password.** The fibre agent crashed as it started (a lookup table went missing upstream), so the provider's equipment never let the line in. Fixed.
- **Pi-hole: "Update gravity" ended with a "Permission denied" error.** The lists were updated anyway; the error is gone and the box no longer rewrites its saved Pi-hole settings when nothing changed ([#15](https://github.com/idiazraz/gn630v-alphawrt/issues/15)).
- **iPhones and Macs said the network "isn't compatible with iCloud Private Relay"** while Pi-hole was on. Private Relay now works. While it is on, Safari and the app traffic Apple relays look up names through Apple, so Pi-hole does not filter them. "Stop devices skipping Pi-hole" still turns Private Relay off on your network.
- **The Pi-hole page showed "Something went wrong: Invalid or unexpected token"** and nothing else, in the 0.6.0 test build. It opens again.
- **Fibre line errors: the bit error count works again on the new fibre stack**, and reading it no longer hides errors from the provider's line monitoring. The fibre page and line history keep every counter they had (corrected and uncorrectable header errors, BIP, FEC) and the events log still records deactivation by the OLT, re-ranging and power loss (dying gasp).
- **Phone on Unifi, Maxis and other Malaysian fibre: no phone line, the voice network never got an address.** These providers only answer on the voice VLAN when its traffic is marked priority 4. The Phone page now has a Voice priority setting, and the Unifi and Maxis presets set it to 4. If you set up the phone before, open the Phone page and save it again ([#7](https://github.com/idiazraz/gn630v-alphawrt/issues/7)).
- **Phone on Unifi: registered, but the SIP server was out of reach.** The provider's voice servers sit outside the voice network's own subnet, and the box had no route to them. It now adds one through the voice gateway when the line gets its address. The Phone page also says that Unifi needs the full `+60…@ims.tm.com.my` login and the outbound proxy from your old box, since it differs by region ([#7](https://github.com/idiazraz/gn630v-alphawrt/issues/7)).
- **Phone: dialling from the handset did nothing, the dial tone just kept going.** The echo of the dial tone hid the keypad tones from the digit detector. The box now filters the dial tone out before listening for digits.
- **Phone: the Ring the phone button did nothing while the phone line was on.** It now rings through the phone service.
- **Phone on Unifi: incoming calls didn't arrive** ("number not reachable"). The box now registers its plain phone number as its address, as the original firmware does, instead of the number with a random suffix. Not yet confirmed on a Unifi line ([#7](https://github.com/idiazraz/gn630v-alphawrt/issues/7)).
- Phone: the system log now shows when the handset is lifted or put down, each digit dialled, incoming calls and why a call ended, to help find where a call stops.
- Fibre: on lines with several services (Unifi carries VLANs 500, 400, 600 and 209), a service set up through extended VLAN rules could be sent on another service's channel. Each one now goes only on its own ([#7](https://github.com/idiazraz/gn630v-alphawrt/issues/7)).
- **The web pages open over https:// again.** The box makes its own certificate, so the browser warns once that it is self-signed; http:// still works without the warning.
- **Internet comes up after a reboot on Unifi lines that needed the OLT profile switched by hand.** When the fibre registers but the provider doesn't answer the internet login (PPPoE) within a minute, the box restarts the fibre link once by itself ([#8](https://github.com/idiazraz/gn630v-alphawrt/issues/8)).
- **A VLAN the fibre provider tags with a priority now passes traffic.** Some OLTs list a VLAN with a priority attached even when they only check the VLAN number; untagged-priority traffic on it was dropped, so a voice VLAN never got an address ([#7](https://github.com/idiazraz/gn630v-alphawrt/issues/7)).
- **Phone: registers once the voice VLAN gets its address.** The phone service started before the voice VLAN had an address and never tried again; it now restarts when the address arrives. The Phone page also shows the real registration state again ([#7](https://github.com/idiazraz/gn630v-alphawrt/issues/7)).
- **Router mode: the line monitor no longer polls the unused fibre side every 2 seconds**, which kept the CPU busy with nothing plugged into the fibre port ([#11](https://github.com/idiazraz/gn630v-alphawrt/issues/11)).

### Known issues
- Mesh: pairing over the air needs the new box within reach of the main box (afterwards it can link through an access point).

## 0.5.1 (2026-11-16)

### Changed
- **Both CPU cores now share the LAN traffic.** All wired receive work used to run on the first core while the second sat mostly idle. Now it goes to the second core, which leaves the first free for the web interface and SSH under heavy load. In the built-in Speed test on a 1 Gbit link this gave about 20% more download and up to 50% more upload (GitHub #6).

### Fixed
- **IPv6 on Unifi (TM) and other PPPoE lines:** turning on IPv6 now asks the provider through a separate DHCPv6 client, which Unifi answers, instead of PPPoE's built-in way, which got no IPv6 on Unifi. Turn IPv6 off and on again on the Network page, or rerun Quick Setup, to switch an existing box over.
- **System log filled with Pi-hole config errors** while the built-in Pi-hole was off and had never been turned on (for example when you use your own Pi-hole server). The status check no longer asks Pi-hole for its settings before it has any.

## 0.5.0 (2026-11-15)

### Added
- **Phone on the TEL port.** Plug in a normal home phone and set your provider's SIP line on the new Phone page: lift the handset for a dial tone, dial out, and incoming calls ring the phone. Calls use G.711 over plain SIP (UDP).
- **Internet over this box's Wi-Fi in bridge mode.** If you keep the box's Wi-Fi on in Quick Setup and give your router's 192.168.100.x address, Wi-Fi devices (and LAN 2-4) reach the internet through your router. Your router needs that second address on its Internet port and must forward the box's traffic, as for Pi-hole. Rerunning Quick Setup in bridge mode no longer switches the box's Wi-Fi off.

### Fixed
- **Fibre could stay down for hours after a short drop:** after a 1-second loss of signal, some OLTs keep rejecting the box each time it registers again. After two quick rejections in a row, the box now keeps its laser off for a minute before trying again, as a restart does.
- **Wi-Fi page showed 2.4 GHz at 40 MHz while it ran at 20 MHz.** With other Wi-Fi networks nearby, 2.4 GHz steps down to 20 MHz so it doesn't step on them. The page now says so under the Width setting.

### Known issues
- **Phone line:** tested on our unit with calls between the box and a test line, not yet with a provider's line (Unifi's voice VLAN included). There is no echo canceller, so on some phones you may hear a faint echo of your own voice. SIP over TLS and encrypted calls (SRTP) aren't supported.

## 0.4.3-test (tester build 2026-11-10)

### Fixed
- **One CPU core busy even with nothing happening:** the Wi-Fi interrupt fired about 115,000 times a second at idle, keeping `ksoftirqd/0` busy ([#6](https://github.com/idiazraz/gn630v-alphawrt/issues/6)). It now only fires for real Wi-Fi work. Speeds were never affected, only spare CPU.
- **2.4 GHz Wi-Fi could stay off after a restart:** on Auto channel, the box could pick channel 14, which Wi-Fi 4/5/6/7 can't use, and 2.4 GHz didn't start. Auto now picks from channels 1-13.
- **Unifi (TM) fibre: no internet on a TM-supplied GN630V.** The stock-identity import now sends what the stock firmware really sends TM: vendor CWTC, model GN630V, hardware version CW1.0 and OMCC 150 (not the SKYW/PT632/RP0201/A0 values in its settings), with the box's own serial and the stock firmware's image versions. With those, TM's equipment sets up the line. Confirmed on a live Unifi line.

### Added
- **"Skyworth GN630V (TM-supplied)" in Quick Setup's fibre box list** for Unifi, with the values TM expects. You still enter the serial and PLOAM password from your TM unit.
- **Speed test** page: download, upload, ping and jitter, measured by the box itself against the nearest Speedtest.net servers, or one you pick. Wi-Fi and your own device don’t slow the result.
- **Light and dark mode switch** in the Simple UI (sidebar, or the top bar on a phone) and in Advanced (LuCI): Auto follows your device, or pick Light or Dark. Both share the choice.
- **Change the internet login** (PPPoE username and password) from the Network page, without running Quick Setup again.
- **Fibre page shows the serial number and PLOAM password** the box gives your provider. The password stays hidden until you tap the eye.

## 0.4.2-test (tester build 2026-11-06)

### Fixed
- **Unifi (TM) fibre: no internet, the line registers but never gets service.** The box now tells the provider's equipment about every kind of setting the stock firmware supports, so TM's Nokia equipment no longer stops before setting up the internet connection. Not yet confirmed on a Unifi line.

## 0.4.1 (2026-11-06)

### Added
- **Kernel modules for zapret and SQM:** NFQUEUE, CAKE and IFB are now included, so both can be installed. SQM only shapes traffic the hardware packet engine doesn't handle; turn offload off if you want it to shape everything ([#4](https://github.com/idiazraz/gn630v-alphawrt/issues/4)).

### Fixed
- **Network page could show only "Something went wrong"** after an upgrade, when a port forward had been made in Advanced (LuCI). The page now opens and lists that forward.

### Known issues
- At idle, the Wi-Fi interrupt fires much more often than it should, wasting CPU. The cause is found; the fix is planned.
- Turning "Stop devices skipping Pi-hole" on or off drops name lookups for about 15 seconds while Pi-hole restarts.

## 0.4.0 (tester build 2026-11-05; not released publicly, shipped in 0.4.1)

### Added
- **Quick Setup country step** after the password: pick your country so Wi-Fi uses its legal channels and power. Changing it resets each band to an automatic channel and a width the country allows.
- **Block a device's internet** from the Devices page: tap a device and switch on "Block its Internet". It stays on Wi-Fi and the home network, but can't reach the internet until you unblock it. Blocked devices show a red "Blocked" badge and stay listed while they're away. Not in bridge mode.
- **Network page:** this box's address and DHCP range, where names are looked up (DNS), IPv6, local names and port forwards, all in one place.
- **DNS choice:** encrypted DNS (the default), your provider's DNS, or servers you pick. Pi-hole keeps working with any of them.
- **IPv6 card** on the Network page.
- **Fibre provisioning page:** a map of what the ISP's equipment (OLT) set up on the box, with every setting decoded.
- **Quick Setup:** a Fibre or WAN choice. Router-only mode uses the 2.5G WAN port where the box has one.

### Changed
- **Faster Wi-Fi and IPv6:** Wi-Fi traffic, IPv6 and UDP now go through the hardware packet engine instead of the CPU. Over Wi-Fi, IPv6 runs at about 906–965 Mb/s down and 770–800 up. Wi-Fi upload offload uses the stock firmware's NPU file, which only official images carry.
- **Pi-hole is harder to skip:** with Pi-hole on, devices that set their own plain DNS server (such as 1.1.1.1) are sent to the box anyway, and browsers are told to drop their own encrypted DNS. Devices with strict encrypted DNS (Android Private DNS, iPhone DNS profiles) keep working. To block encrypted DNS as well, turn on "Stop devices skipping Pi-hole" on the Pi-hole page. Devices set to strict encrypted DNS then lose internet until they switch it off.
- **Every page tidied** on desktop and phone: the VPN page uses the same cards as the rest, Fibre charts are readable on a phone, pause buttons are grouped, and notes have an info icon.
- **Advanced menu** grouped into Status, Fibre, Network, Wi-Fi and VPN. One login works for both the Simple UI and Advanced.
- **Home** names the encrypted DNS servers ("AdGuard (no blocking), Cloudflare"), since "AdGuard" read like an ad blocker.
- **Wi-Fi page** points printers and older devices to WPA2 only.
- **Warning when no GPON serial is saved**, so the box doesn't register with a random one.

### Fixed
- **Guest Wi-Fi had no internet:** guest devices joined but got no address, and with Pi-hole on, no DNS server either.
- **Renaming many devices stopped the internet** until a reboot: the DNS and DHCP service gave up restarting. It now always comes back.
- **WireGuard could never be set up:** the VPN page sent you back to the login screen. If the box undoes a change because it wasn't confirmed, the page now says so instead of doing nothing.
- **Pages stayed stale after an update**, and Wi-Fi client counts were wrong.
- **Router-only mode** no longer keeps the fibre VLAN.
- **Nokia OLTs:** fixes in the fibre management (OMCI) handling, and the GPON identity is held while the line comes up.

### Known issues
- At idle, the Wi-Fi interrupt fires much more often than it should, wasting CPU. The cause is found, and the fix is planned for the next build.

## 0.3.0 (2026-10-29)

### Added
- **Hardware bridging in bridge mode:** the packet engine forwards bridged traffic the way the stock firmware does. On our line, bridge mode went from about 570 down / 370 up with the CPU nearly maxed to 720–760 down / 440 up with the CPU 93% idle.
- **Simple UI and new logo:** Home, Fibre, Wi-Fi, Devices, Pi-hole, VPN, System and Home lab, plus a one-question-per-screen Quick Setup. LuCI stays under Advanced, restyled to match.
- **Pi-hole ad blocking** with Hagezi block lists, an optional threat-intelligence feed, and Pi-hole's own admin page.
- **Wi-Fi:** band steering (802.11k/v, usteer), a guest network (combo mode), a security choice, a QR code for the password, and an Auto channel that moves away from interference.
- **Fibre topology picture**, **WireGuard** in the Simple UI, and a **Home lab** page (Prometheus metrics, iperf3, Wake-on-LAN, UPnP, dynamic DNS, remote syslog, NTP server, htop).

### Fixed
- Router mode: the PON and LOS LEDs stay off.
- Quick Setup shows the "Model details" fields as soon as you pick a model.
- Switching modes no longer logs "internet login failed: USER_REQUEST".

### Known issues
- Web UI over plain HTTP only.
- IPv6 and UDP routing use the CPU. Fixed in the next release.
- Only the TIME line has been tested live.

## 0.2.4-test (2026-10-26)

### Added
- **WireGuard VPN** with QR codes for phones, and policy routing.
- **Unifi IPTV** on LAN 4 in combo mode. Untested on a Unifi line.
- **Home page:** gateway and DNS on the Internet card, and a "This box" card.
- **Fibre:** the OLT's VLAN rules are applied, each VLAN gets its own GEM port, and OLT resets show in the event log.

### Changed
- Larger receive rings, and interrupt coalescing settings for tuning.
- Reproducible builds: `build.sh` pins the feeds and commit dates, and a CI workflow builds the images.

### Fixed
- Fresh installs from the stock web UI no longer leave the LAN unreachable ([#1](https://github.com/idiazraz/gn630v-alphawrt/issues/1)).
- The Wi-Fi LED follows the radios, and the power LED stays on after boot.

## 0.2.3-test (2026-10-25)

### Added
- **Fibre internet works:** live GPON registration, with the internet VLAN taken from the ISP's OLT.
- **Quick Setup**, one step per page: password, Basic or Advanced interface, ISP, and Combo, Bridge or Router mode.
- **ISP presets** from the project's own sources: Unifi (TM) and TIME.
- **Fibre diagnostics:** a plain-language verdict, received light, line-error counters, an event log and a report for ISP tickets.
- **Speed:** hardware offload for IPv4 TCP, and both CPU cores in use.
- **LEDs and buttons** mapped, with reset (short press reboots, 5 s resets to defaults).
- IPv6 client and router advertisements. Firmware banks in System.

### Fixed
- An upstream stall that stopped all traffic after a few hundred packets.

## 0.2.0-test (2026-10-24)

### Added
- First public test build: installs from the stock web UI, and keeps stock in the other firmware bank.
- Wi-Fi name, password and country taken over from the stock settings.
- Quick Setup with ISP and ISP fibre box model presets, a Basic interface, and the full LuCI under Advanced.
- Encrypted DNS by default.

### Known issues
- Fibre internet didn't work yet. The fibre hardware started, but the box didn't register on a live line.
