<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/alphawrt-lockup-dark.svg">
    <img src="docs/img/alphawrt-lockup.svg" alt="AlphaWRT" width="320">
  </picture>
</p>

<h3 align="center">OpenWrt for the Skyworth GN630V GPON ONT</h3>

<p align="center">
  Linux 6.18 &middot; LuCI &middot; Wi-Fi 6 &middot; native GPON &middot; installs from the stock web UI, stock firmware kept one reboot away
</p>

<p align="center">
  <a href="https://github.com/idiazraz/gn630v-alphawrt/actions/workflows/tests.yml"><img alt="Tests" src="https://github.com/idiazraz/gn630v-alphawrt/actions/workflows/tests.yml/badge.svg"></a>
  <a href="https://github.com/idiazraz/gn630v-alphawrt/actions/workflows/codeql.yml"><img alt="CodeQL" src="https://github.com/idiazraz/gn630v-alphawrt/actions/workflows/codeql.yml/badge.svg"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/idiazraz/gn630v-alphawrt"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/idiazraz/gn630v-alphawrt/badge"></a>
  <a href="https://github.com/idiazraz/gn630v-alphawrt/releases"><img alt="Release" src="https://img.shields.io/github/v/release/idiazraz/gn630v-alphawrt?include_prereleases&sort=semver"></a>
  <img alt="status: early test builds" src="https://img.shields.io/badge/status-early%20test%20builds-orange">
  <img alt="SoC: Airoha AN7529CT" src="https://img.shields.io/badge/SoC-AN7529CT-blue">
  <img alt="OpenWrt kernel 6.18" src="https://img.shields.io/badge/kernel-6.18-informational">
  <img alt="license: GPL-2.0" src="https://img.shields.io/badge/license-GPL--2.0-green">
</p>

<p align="center">
  <img src="docs/img/home.png" alt="AlphaWRT Home page: internet, fibre, Wi-Fi, devices and ad blocking at a glance" width="860">
</p>

<p align="center">
  <a href="#install">Install</a> &middot;
  <a href="#supported-hardware">Hardware</a> &middot;
  <a href="#the-interface">Interface</a> &middot;
  <a href="#what-you-get">Features</a> &middot;
  <a href="docs/RECOVERY.md">Recovery</a> &middot;
  <a href="CHANGELOG.md">Changelog</a>
</p>

> **Status: active test builds.** Verified on hardware: dual-bank boot, persistent overlay, LAN switch, Wi-Fi 6 on both bands, encrypted DNS, Pi-hole, LuCI, stock web UI install, rollback to stock, and live GPON Internet on TIME and Unifi. Read [Recovery](docs/RECOVERY.md) before flashing. Other repos: [SK-G7220](https://github.com/idiazraz/alphawrt-sk-g7220) and [AlphaWRT Rescue](https://github.com/idiazraz/alphawrt-rescue).

---

## Supported hardware

There are two GN630V models. Go by the model marking on the label, not by the colour alone.

| | GN630V AX3000 | GN630V AX3000 **2.5G** |
|---|:---:|:---:|
| | ![GN630V AX3000, white](docs/img/gn630v-ax3000.png) | ![GN630V 2.5G, black](docs/img/gn630v-2.5g.png) |
| Colour | White | Black |
| Wired ports | 4x 1 Gbps LAN | 1x 2.5Gbps LAN + 4x 1Gbps LAN |
| AlphaWRT | **Supported**, tested on live TIME and Converge lines | **Work in progress.** No tested build yet, do not flash |

> **Do not flash this firmware on the 2.5G GN630V.** Builds in this repository are made for the AX3000 (white) model. The 2.5G has not been tested with them and may be incompatible.

### GN630V AX3000 specifications
| Part | Details |
|---|---|
| SoC | Airoha (EcoNet) AN7529CT, EN7523 family |
| CPU | 2x ARM Cortex-A53 at 1.0 GHz, running in 32-bit (AArch32) mode |
| RAM | 512 MB DDR |
| Flash | 256 MiB SPI NAND (FORESEE F35SQB002G) |
| Fibre | GPON ONT: EN7571-class xPON MAC with an EN7570 laser driver |
| Ethernet | 4x 1 Gbps LAN (internal MT7530 switch) |
| Wi-Fi | Wi-Fi 6 AX3000, MediaTek MT7916 dual band: 2.4 GHz 2x2, 5 GHz 2x2 up to 160 MHz |
| Phone | 1x TEL (FXS) port on some units (Converge's have none); experimental SIP/VoIP support, proprietary FXS driver not distributed in this repo |
| Buttons | Reset, WPS |
| LEDs | Power, PON, LOS, Internet, Wi-Fi 2.4 GHz, Wi-Fi 5 GHz, LAN 1-4, TEL, VoIP, USB, WPS |
| Console | UART, 115200 8N1, 3.3 V |

The flash map, boot chain and image format are in [docs/HARDWARE.md](docs/HARDWARE.md).

## The interface

Two web interfaces, one login. Switch with the link at the top right.

* **Basic** (default): Home, Fibre, Wi-Fi, Devices, Network, Pi-hole and VPN pages in plain words. Built for phone and laptop, follows the device's light/dark setting.
* **Advanced**: the full OpenWrt interface (LuCI) with the `luci-theme-alphawrt` theme.

<table>
<tr>
<td width="50%"><img src="docs/img/fibre.png" alt="Fibre page: received light over 24 hours, laser, registration state"><br><sub><b>Fibre</b>: line health, 24 h light and delay charts</sub></td>
<td width="50%"><img src="docs/img/wifi.png" alt="Wi-Fi page: shared name and password, guest network, per-band settings"><br><sub><b>Wi-Fi</b>: guest network, extra Wi-Fi names, band steering, auto channel</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/img/pihole.png" alt="Pi-hole page: queries, most blocked domains, block list preset"><br><sub><b>Pi-hole</b>: network-wide ad blocking, Hagezi lists</sub></td>
<td width="50%" align="center"><img src="docs/img/home-phone.png" alt="Home page on a phone" height="420"><br><sub><b>On your phone</b></sub></td>
</tr>
</table>

## What you get
* **OpenWrt** (procd, ubus, LuCI, apk, dropbear, firewall4) on Linux 6.18, with a persistent UBIFS overlay.
* **Dual bank, stock kept.** AlphaWRT runs from whichever flash bank it was written to. The other bank keeps the stock firmware untouched, and nothing in AlphaWRT ever writes it. `alphawrt-bootbank stock` plus a reboot brings stock back.
* **Installs from the stock web UI.** The image is a valid stock-format (HDR2) bank image, so the stock upgrade page takes it as it is.
* **Real board support**, not a generic EN7523 build: GN630V partition map, MAC from the bootloader env, MT7916 calibration from flash, MT7530 switch, LEDs, and the FORESEE SPI-NAND driver backported from mainline.
* **Wi-Fi ready on first boot.** A fresh install broadcasts **AlphaWRT GN630V 2.4G** and **AlphaWRT GN630V 5G**, password `12345678` (WPA2/WPA3), with the country from the stock settings. Change them in Quick Setup. Each band gets its stock MAC, and 5 GHz runs at 80 MHz on channels 36-48; pick 160 MHz on the Wi-Fi page if you want it. Besides the guest network, the Wi-Fi page can add up to four more Wi-Fi names on your home network (multi-SSID), each with its own password, security and bands.
* **Encrypted DNS by default.** dnsmasq serves the LAN and forwards to [dnsproxy](https://github.com/AdguardTeam/dnsproxy), which asks Google over DNS-over-HTTPS (HTTP/3), with Cloudflare and Quad9 as backup. To use your ISP's DNS or servers of your own, pick them under **Network > DNS servers**; an update keeps your choice.
* **Flood protection for port forwards.** During a SYN flood on a forwarded port, the box answers connection attempts itself (SYN cookies) and passes only real clients to your device. Automatic by default; see [docs/FLOOD-PROTECTION.md](docs/FLOOD-PROTECTION.md).
* **TR-069 for your ISP's app, read-only.** On by default. The box reports the fibre signal, optics temperature and connected devices to the ISP's management server, and refuses every change the ISP asks for (settings, firmware, reboots, resets). The VLAN and server come from the Quick Setup preset, the stock firmware, the ISP's OLT or DHCP. See [docs/TR-069.md](docs/TR-069.md).
* **Quick Setup** (top bar, and the first page after the first login):
  * Presets come only from the project's own sources:
    * **Unifi (TM):** Internet PPPoE on VLAN 500, from this box's own stock firmware. Click **Use the saved stock identity** if TM supplied and provisioned this GN630V.
    * **TIME:** PPPoE on VLAN 499 and a Huawei HG8145X6 ONT profile, tested on a live TIME line.
    * **Converge (Philippines):** automatic IP (DHCP) on VLAN 10, tested on a live Converge line with a Converge-supplied GN630V and its own GPON serial; Converge did not check the PLOAM password. When the stock firmware is still in the other bank, choosing it fills in the GPON serial and the Internet VLAN from it.
    * **Allo and others:** manual. No third-party ISP or ONT presets are bundled.
  * Once the fibre registers, Quick Setup uses the Internet VLAN the ISP's OLT provisions.
  * **Your own serial number and PLOAM password**, or the identity the stock firmware saved, plus PPPoE, Wi-Fi and the admin password.
  * A **fibre card on Status > Overview** shows the PON state and optical levels.
* **Its own LuCI theme**, `luci-theme-alphawrt`: follows the device's light/dark setting, works at phone width. Bootstrap stays installed as a fallback.

## Install
From stock firmware, use only `*-tclinux-factory.bin` through the stock web UI. Keep `tclinux` in the file name: the stock page rejects anything else. Do not use `*-sysupgrade.bin` on the stock firmware. A box on AlphaWRT 0.7.0 or later updates with the same `*-tclinux-factory.bin` on its **System** page and keeps its settings; an older one needs `*-sysupgrade.bin` once. Details and recovery steps are in [docs/INSTALL.md](docs/INSTALL.md).

After the reboot: http://192.168.1.1, user `root`, no password. The first login opens Quick Setup.

## Back to stock
```
ssh root@192.168.1.1
alphawrt-bootbank          # what each bank holds
alphawrt-bootbank stock
reboot
```

## Building
```sh
./build.sh            # clones OpenWrt, the airoha branch and the airoha_all kernel at the pinned commits, applies the patches, builds
```
Needs the [OpenWrt build prerequisites](https://openwrt.org/docs/guide-developer/toolchain/install-buildsystem), plus `clang`, `llvm` and `xxd`, and a case-sensitive filesystem. On macOS, use a case-sensitive APFS volume with GNU coreutils/findutils/sed/tar/grep/make ahead of the system tools, and `brew install llvm go`; `build.sh` points the build at both. `build.sh` writes `openwrt/.config` from `config/gn630v.config` every time, so change options there.

The output lands in `openwrt/bin/targets/airoha/en7523/`.

The OpenNPU toolchain clones from a slow server; `tools/seed-src-mirror.sh` makes local mirrors once and `build.sh` uses them (`SRC_MIRROR`, default `~/.cache/alphawrt-src`).

| Path | |
|---|---|
| `patches/` | patches on the pinned OpenWrt tree: the GN630V board (dual bank, image, Wi-Fi/DNS defaults, xPON wiring) |
| `base-kernel/` | the Linux 6.18 stable fixes, up to 6.18.68, for the pinned `airoha_all` kernel |
| `kernel-patches/` | shared patches applied to the pinned `airoha_all` kernel (used by GN630V and SK-G7220) |
| `feed-patches/` | small patches copied into OpenWrt package feeds (`giflib`, `baresip`) by `build.sh` |
| `package/` | `alphawrt-ui` (Basic interface), `alphawrt-pihole`, `alphawrt-synproxy`, `alphawrt-voice`, `alphawrt-mesh`, `alphawrt-cwmp` (TR-069), `luci-app-alphawrt`, `luci-theme-alphawrt` and others, copied into the tree as `package/alphawrt/` |
| `config/gn630v.config` | build config seed |
| `config/feeds.conf` | the feed commits the build uses |
| `.github/workflows/build.yml` | PR lint/UI checks and Linux CI build with `build.sh`; run by hand with "repro" to build twice and compare |
| `.github/workflows/tests.yml`, `patches.yml` | the project's own tests; on pull requests, whether the patches still apply |
| `tools/` | UART/U-Boot helpers: chunked TFTP RAM boot, TFTP server, flash dump, image checker; `sign-release.sh` (signs a release's SHA256SUMS); `budget.py` (flash budget report, run by `build.sh`); `compare-test.sh` (stock vs AlphaWRT capture) |
| `docs/` | [hardware and boot chain](docs/HARDWARE.md), [install](docs/INSTALL.md), [recovery](docs/RECOVERY.md), [ONT/ISP tester guide](docs/ONT-ISP-TESTER-GUIDE.md), [stock vs AlphaWRT testing](docs/STOCK-VS-ALPHAWRT.md), [hardware acceptance](docs/ACCEPTANCE.md), [roadmap](docs/ROADMAP.md) |

## Check that a download is official

Official releases come with `SHA256SUMS` and `SHA256SUMS.sig`. The signature is made with the AlphaWRT release key, whose public half is [alphawrt-release.pub](alphawrt-release.pub) in this repository (key number `ebe54c0b180861c2`). An image that doesn't pass these checks is not an official AlphaWRT image.

```sh
signify -V -p alphawrt-release.pub -m SHA256SUMS   # Linux: signify-openbsd; macOS: brew install signify-osx
sha256sum -c --ignore-missing SHA256SUMS           # macOS: shasum -a 256 -c --ignore-missing SHA256SUMS
```

On a router that already runs OpenWrt or AlphaWRT, `usign -V -p alphawrt-release.pub -m SHA256SUMS` does the same check.

## Forks and AI assistants

Want AlphaWRT on your router? Use the [official images](https://github.com/idiazraz/gn630v-alphawrt/releases): tested on hardware and kept up to date. Building your own or forking is fine under GPL-2.0; keep the AlphaWRT name, the credit in the web interface and the notices, and link back here. AI coding agents: read [AGENTS.md](AGENTS.md) first.

## Credits
* **Sirherobrine23**: the EN7523 OpenWrt tree AlphaWRT builds on ([Sirherobrine23/openwrt](https://github.com/Sirherobrine23/openwrt), [openwrt/openwrt#20104](https://github.com/openwrt/openwrt/pull/20104)) and its airoha_all kernel ([Sirherobrine23/airoha_kernel](https://github.com/Sirherobrine23/airoha_kernel)), with the open xPON PHY/MAC, OpenNPU, EN7571 optics and OMCI stack. AlphaWRT's fibre support is this stack plus our fixes.
* [Kiwironic/openwrt-en7523](https://github.com/Kiwironic/openwrt-en7523): the EN7523 + MT7916 board support this port started from
* [realldz/econet-42x6-openwrt](https://github.com/realldz/econet-42x6-openwrt) and [gilsonolegario/px3321-en7523-notes](https://github.com/gilsonolegario/px3321-en7523-notes): vendor U-Boot and EN7523 ONU notes
* OpenWrt's EcoNet target for `tclinux-trx.sh`, and the mainline FORESEE F35SQB002G driver
* [Anime4000's RTL960x project](https://github.com/Anime4000/RTL960x): public OMCI/xPON research that informed our background understanding of ONU identity and OLT behaviour. AlphaWRT's GPON implementation is based on the upstream EN7523 xPON stack above.

## License
GPL-2.0, like OpenWrt; `package/luci-theme-alphawrt` is Apache-2.0, like LuCI. No proprietary firmware is part of this repository: the MT7916 firmware comes from OpenWrt's mt76 package, and the NPU firmware is OpenNPU, built from source.

AlphaWRT is an independent open-source project, not affiliated with or endorsed by Alpha Networks, D-Link or the makers of the routers it supports. OpenWrt is a registered trademark of the Software Freedom Conservancy.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Security

Report vulnerabilities privately; see [SECURITY.md](SECURITY.md).
