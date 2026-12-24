# Roadmap

AlphaWRT's goal is a full replacement for the GN630V's stock firmware, **including the GPON ONT function**.

## Done
- [x] Boots from flash through the vendor U-Boot, from either bank, with stock kept in the other bank as the fallback
- [x] Install from the stock web UI; back to stock with `alphawrt-bootbank stock`
- [x] Persistent UBIFS overlay, in-place sysupgrade
- [x] MT7530 switch (DSA, 4x GbE), MAC from the U-Boot env, MT7916 radios detected with factory calibration
- [x] Power/PON/internet LEDs
- [x] Wi-Fi 6 AP out of the box on both bands (country from the stock settings, WPA2/WPA3, 80 MHz on 5 GHz by default, 160 MHz as an option)
- [x] Multi-SSID: up to four extra Wi-Fi names on the main LAN, each with its own password, security and bands
- [x] Encrypted DNS by default (DoH over HTTP/3 to Google, Cloudflare and Quad9 as backup), or your ISP's or your own servers
- [x] AlphaWRT LuCI theme
- [x] Moved onto the EN7523 tree with the open GPON stack; EN7571 optics (DDMI) and PON MAC up without fibre
- [x] Internet over GPON on live TIME, Unifi and Converge lines
- [x] Quick Setup flow for ISP selection, GPON identity, Internet and Wi-Fi; presets only from the project's own sources (Unifi from the stock firmware, TIME from a live line); others pending tester evidence
- [x] Basic (stock-style) and Advanced (full LuCI) web interfaces
- [x] Stock web UI login hidden from /proc/cmdline, the kernel log and the device tree (the vendor U-Boot passes its whole env)
- [x] Stable Internet on live GPON lines (the upstream transmit stall was fixed in 0.2.3)
- [x] Quick Setup modes: router, bridge, half-bridge, combo and mesh access point
- [x] WireGuard, Pi-hole, multi-core packet steering, flood protection for port forwards
- [x] Mesh of AlphaWRT boxes over cable or Wi-Fi, with fast roaming (802.11r) and updates from the main box
- [x] Phone on the TEL port, USB tethering as a backup Internet connection
- [x] Rebased onto the current upstream EN7523 OpenWrt and kernel; the NPU runs open firmware (OpenNPU)
- [x] Signed releases

## Dropped
- NPU Wi-Fi RX offload: with the NPU taking the MT7916's receive rings, Wi-Fi topped out at 25-28 Mbit/s, so the processor receives instead (`patches/0022`). LAN to Wi-Fi stays offloaded.

## Next
- [ ] Traffic shaping (SQM/cake) next to the hardware acceleration (today SQM shapes everything only with flow offloading off)
- [ ] Downloading an update on the box itself
- [ ] Wi-Fi throughput compared with the stock firmware
- [ ] Upstream the board

## GPON / ONT (the hard part)
1. **Optics:** EN7570 laser driver and BOB calibration from the unit's own flash. Exit: RX power matches stock.
2. **PON MAC to O5:** xPON driver ranging with the OLT, using the stock 4.4 kernel modules as the behavioural reference.
3. **Identity and OMCI:** use the ISP-authorized ONU identity and run an OMCI stack. Collect model-specific fields and OLT behaviour from independent tester observations.
4. **Service:** OMCI VLANs to a WAN interface. Exit: internet through AlphaWRT with stock not running.
