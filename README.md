# flydigi-linux

Native Linux companion daemon, configurator, and firmware updater for **Flydigi Apex 6 / Apex 6 Pro**, **2.4 GHz Receiver**, and **CD2 Charging Dock** — removing the Windows-only `Flydigi-Engine` requirement on Linux.

## Target Hardware

| Device | Observed USB ID | Host Path (CachyOS) | Current Firmware | Available Firmware |
|---|---|---|---|---|
| Flydigi Apex 6 Pro (ZZZ Edition) | `37d7:2502` | `Bus 006 Port 004` (`6-4`) | Main `9.0.5.1` · RF `1.0.5.6` | Main `9.0.8.6` · RF `1.0.6.3` |
| Flydigi 2.4 GHz Receiver | `37d7:*` *(unplugged during bootstrap)* | — | `0.4.9.8` | `0.5.0.9` |
| Flydigi CD2 Charging Dock | `37d7:6001` (hub `1a86:8091`) | `Bus 003 Port 001.4` (`3-1.4`) | — | — |
| Bootloader (known Apex 5/6 ID) | `ffaa:5555` | USB CDC / DFU *(verify via RE)* | — | — |

## Goals

1. **Reverse-engineer `Flydigi-Engine` (`5.0.2.12`) & Space Station 5 protocol** using REA (`reverse-engineer-anything`) — localhost RPC/WebSocket API, firmware manifest/download endpoints, and the exact Main / RF / Receiver OTA flashing & bootloader recovery sequences.
2. **Native Linux `Flydigi-Engine` drop-in bridge** — expose the local service Space Station 5 web app expects, backed by native Linux `hidraw` / `libusb` / serial transport.
3. **Standalone native Linux CLI / GUI** — profile/stick/trigger/gyro/lighting config, xHaptics, screen GIF uploads, CD2 Dock control, and verified firmware updates.

## Safety Rules

- **Never commit proprietary Flydigi installers, extracted binaries, or firmware blobs** (kept in gitignored `work/` / `firmware/`).
- **Never flash hardware with unverified packets.** Every flash command, checksum, chunk size, bootloader transition, and abort/recovery sequence must be verified from static RE + mock/replay tests before touching physical hardware.

See [HANDOFF.md](HANDOFF.md) for full bootstrap context and execution plan.
