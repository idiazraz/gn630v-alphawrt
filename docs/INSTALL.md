# Installing AlphaWRT

> **Do not flash this firmware on the 2.5G GN630V.** This build is for the AX3000 GN630V variant only. The 2.5G variant is untested and may be incompatible. Verify the full model/variant marking on the device label; do not guess from appearance.

Choose the image for the firmware currently running: **factory** (`*-tclinux-factory.bin`) for the stock web UI, and for updating AlphaWRT 0.7.0 or later; **sysupgrade** (`*-sysupgrade.bin`) only for a running AlphaWRT system. Never use a sysupgrade file on stock firmware.

## The easy way: stock web UI
1. Connect a computer to a LAN port and open the stock web UI.
2. System → Upgrade, choose the **firmware** type, select `*-squashfs-tclinux-factory.bin` (keep `tclinux` in the file name) and start.
3. Stock writes AlphaWRT into the **inactive** bank, switches to it and reboots. The first boot sets up the overlay.
4. AlphaWRT is at http://192.168.1.1, user `root`, no password until you set one. Over Wi-Fi, join **AlphaWRT GN630V 2.4G** or **AlphaWRT GN630V 5G**, password `12345678`. If you still see `SKYMESH_…_BH_…` and no AlphaWRT network, the box is running stock: the install didn't take.

Stock stays in the other bank. Preserve that stock bank as your rollback path. To go back: `alphawrt-bootbank stock`, then `reboot`.

### TM UniFi identity

If TM supplied and provisioned the same GN630V you are flashing, open Quick Setup, choose **Unifi (TM)**, then click **Use the saved stock identity** on the fibre identity step. It copies the identity from this box's stock configuration, so you do not need to type those identity fields. This does not configure Internet or VLAN settings; set those for your own service. Do not use this option if the GN630V was not supplied and provisioned for your line.

### Converge

Open Quick Setup and choose **Converge (Philippines)**: it sets automatic IP (DHCP) on VLAN 10, as in the stock firmware. If the stock firmware is still in the other bank, it also fills in the GPON serial and the Internet VLAN from the stock configuration, and the fibre identity step says what it filled in. Otherwise enter the GPON serial printed on the label at the back of the GN630V; on the tested line Converge accepted the unit with it. Converge did not check the PLOAM password there: the stock firmware's is blank, so you can leave it empty. It also sets the TR-069 management VLAN 100 for read-only reporting to Converge (see [TR-069.md](TR-069.md)).

## The developer way: UART + U-Boot (with a full backup)
Use this if you want a complete flash backup first (recommended), or the stock web UI isn't available.

1. **Get to `ECNT>`** (see [RECOVERY.md](RECOVERY.md)).
2. **RAM-boot the initramfs** with `tools/tftp_chunk_boot.py`. Nothing is written.
3. **Back up all of flash** from the RAM boot:
   ```sh
   sh tools/dump_mtd.sh backup/stock        # every partition, SHA-256 checked against the board
   ```
   Keep it somewhere safe and private: it holds your unit's calibration, identity and credentials.
4. Optionally run `tools/uboot_rehearsal.py` against the dump (non-destructive).
5. **Check which bank gets written.** Run `alphawrt-bootbank` on the box: it shows what each bank holds. A RAM boot has no bank of its own, so sysupgrade takes the bank that already has AlphaWRT, else one with nothing to boot, else bank A. If both banks have stock firmware, bank A's copy is overwritten. RAM-boot images up to 0.7.0 always write bank A, also when that is the only stock copy: don't install from those if stock is in bank A.
6. **Install** from the RAM boot:
   ```sh
   scp -O openwrt-airoha-en7523-skyworth_gn630v-squashfs-sysupgrade.bin root@192.168.1.1:/tmp/fw.bin
   ssh root@192.168.1.1 'sysupgrade -n /tmp/fw.bin'
   ```
   sysupgrade prints the bank it writes and points the bootflag at it.
7. Watch the console: `bootflag==0 --> booting from Main Image` (bank A; bank B says `bootflag==1` and `Slave Image`), `kernel@1 ... sha1+ OK`, then AlphaWRT. On the first boot `mount_root: switching to ubifs overlay`.

## Updating
From AlphaWRT 0.7.0 or later: the **System** page (or LuCI → System → Backup / Flash Firmware, or `sysupgrade` over SSH) with either file. An older AlphaWRT needs `*-sysupgrade.bin` once. Your settings are kept. The running bank is upgraded in place; the other bank is never touched. If the power goes while it writes, U-Boot boots the other bank (stock): install again from there and restore your settings from a backup, so make one first.

The box checks the file before it writes anything: the model, the length and the checksum. A download that was cut short or damaged is refused. Mesh access points of the same model get the same file from the main box, check it and install it first.

## Checking an image before flashing
```sh
python3 -I tools/check_tclinux.py <image>        # the checks U-Boot and the stock web UI do
```
