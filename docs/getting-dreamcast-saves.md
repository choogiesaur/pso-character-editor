# Getting PSO save files off a real Dreamcast

This project reads/writes the VMU data these methods produce (`.vms`/`.vmi` pairs,
raw whole-VMU `.bin`/`.vmd`/`.dcm` dumps) - see `src/vms.js` and `src/vmu.js`. None
of this needs a modchip; the VMU itself just needs to get its bytes onto a PC by
one of the routes below. Pick based on what you already own.

## Option 1: Brook Wingman SD (no Dreamcast software needed at all)

The simplest route if you don't already have a Dreamcast SD/serial setup - this
adapter talks to the VMU directly through a genuine Dreamcast controller, without
the console needing to run anything.

**Needs:** a Brook Wingman SD adapter (sold for using modern controllers on
Dreamcast/Saturn/PC), a wired Dreamcast controller, a USB cable, the Brook
Wingman VMU Tool (Windows).

**Steps** (from Saturn Forge's writeup):
1. Plug the VMU into a wired Dreamcast controller, and the controller into the
   Wingman SD's controller port.
2. Connect the Wingman SD to your PC via its micro-USB port.
3. Run the Brook Wingman VMU Tool; when prompted, hold **Up + Start** on the
   controller together.
4. Choose **Save** in the tool's Load/Save menu, and pick where to save the file.
5. Don't disconnect until the transfer finishes.

This produces a `.vmu`/`.dcm`-style dump you can open in VMU Explorer (see below)
or feed straight to this project's `bin/extract-vmu-file.js` / the web editor.

Source: [How to Transfer Dreamcast VMU Saves to and from the Brook Wingman SD Adapter - Saturn Forge](https://saturnforge.com/blog/2022/08/04/how-to-transfer-dreamcast-vmu-saves-to-and-from-the-brook-wingman-sd-adapter/)

## Option 2: DreamShell + an SD adapter (VMU plugged into the Dreamcast itself)

DreamShell is a custom Dreamcast OS/loader. Run from an SD card via a Dreamcast
SD adapter (fits the console's serial port), it has a two-pane file manager that
copies files straight from a VMU to the SD card - including copy-protected saves.

**Needs:** a Dreamcast SD adapter (several vendors sell these; two current ones
below), a microSD card, DreamShell itself.

**Steps:**
1. Format the SD card FAT32, copy DreamShell's files onto it (get DreamShell
   from its GitHub or official site, below), insert it in the SD adapter, and
   boot the Dreamcast into DreamShell.
2. Open **File Manager**, switch to dual-window mode, point one pane at the VMU
   and the other at the SD card.
3. Select the save file, choose **Copy selected file**, confirm.

One caveat from the DreamShell community: it copies the *raw* file (e.g.
`PSO______SYS`), not a `.vmi`+`.vms` pair - which is exactly the raw format this
project's `bin/list-vmu-files.js`/`bin/extract-vmu-file.js` expect if you dump
the *whole* VMU rather than a single file, so this is compatible either way.

Sources:
- [DreamShell official site (dc-swat.ru)](http://www.dc-swat.ru/)
- [DreamShell on GitHub (DC-SWAT/DreamShell)](https://github.com/DC-SWAT/DreamShell)
- [How to copy VMU files to a PC? - Titan Game Studios](https://titangamestudioscom.wordpress.com/2017/12/21/how-to-copy-vmu-files-to-a-pc/)
- Dreamcast SD adapter vendors: [KaiCoLabs](https://kaicolabs.com/product/sega-dreamcast-dreamshell-serial-adaptor-and-disc/), [Pixxelife](https://www.pixxelife.com/en/dreamcast/pixxelife-dc-sd-adapter-v2-dreamshell-v40-for-dreamcast.html)

## Option 3: Broadband Adapter (or DreamPi) + dcdrop

If your Dreamcast has a Broadband Adapter (or a modem, or a DreamPi standing in
for one) and you don't want to buy any extra VMU-reading hardware, `dcdrop` runs
a small web server on your PC that the Dreamcast's own browser uploads the VMU
save to.

**Needs:** Broadband Adapter/modem/DreamPi, a PC on the same network, a
Dreamcast web browser (the guide recommends the Custom Planetweb 2.6x browser
from XPD Dreams), Python to run `dcdrop`.

**Steps:**
1. On the PC, run `droppy.py` from the dcdrop repo.
2. On the Dreamcast, open the browser and navigate to the PC's address (e.g.
   `http://192.168.0.2:8000`).
3. Upload the VMU save through the page it serves.
4. Run `decode.py` to turn the upload into a `.vmi`/`.vms` pair.
5. (Optional) `dload.py` sends a save back the other way, to a physical VMU.

Source: [allycatty/dcdrop on GitHub](https://github.com/allycatty/dcdrop)

## Opening/inspecting the dump afterward

Once you have a `.vmu`/`.dcm`/`.bin` whole-VMU dump or a `.vmi`+`.vms` pair on
your PC:

- This project's own `bin/list-vmu-files.js` and `bin/extract-vmu-file.js` read
  a whole-VMU raw dump directly (see `src/vmu.js`) and pull out the PSO files
  you need (`PSO______SYS`, `PSO______GCD`/`PSO______2GC`).
- **VMU Explorer** (Speud) is a Windows GUI for browsing/exporting a raw VMU
  dump, including format conversion between raw dumps and `.vmi`+`.vms`:
  [VMU Explorer - dcemulation.org](https://dcemulation.org/phpBB/viewtopic.php?t=84403)
- **VMU TOOL PC** is a similar, actively-hosted alternative:
  [sizious/vmu-tool-pc on GitHub](https://github.com/sizious/vmu-tool-pc)

## Further reading

- [How Can I Transfer My Dreamcast VMU Saves To My PC? - GBAtemp](https://gbatemp.net/threads/how-can-i-transfer-my-dreamcast-vmu-saves-to-my-pc.438901/) - a broader community discussion covering most of the above plus edge cases (region/BIOS quirks, damaged VMUs).
- [best ways to dump VMU to PC on GDEMU modded DC? - Dreamcast-Talk.com](https://www.dreamcast-talk.com/forum/viewtopic.php?t=14687) - specifically for consoles that already have a GDEMU optical-drive emulator installed.
