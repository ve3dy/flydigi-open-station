# flydigi-linux

Native Linux companion daemon, inspector, and verified firmware updater for **Flydigi Apex 6 / Apex 6 Pro**, **2.4 GHz Receiver**, and **CD2 Charging Dock** — removing the Windows-only `Flydigi-Engine` requirement on Linux.

See [docs/PROTOCOL.md](docs/PROTOCOL.md) for the complete reverse-engineered wire protocol specification (derived from `Flydigi-Engine 5.0.2.12` and Space Station 5).

## Features

- **Pure-Rust Linux `hidraw` transport** (no `libhidapi` / `libudev` C dependencies).
- **Read-only inspection & cloud catalog check** (`flydigi inspect`, `flydigi check-updates`).
- **Pre-flash configuration backup** (`flydigi backup`) with IEEE CRC-32 verification via GPA6 `0xA3`.
- **Offline image validation** (`flydigi verify-image`) for all 4 Apex 6 Pro chip targets:
  - **Main MCU (`MH2213`)**: supports both `K6UP` HID OTA (`37d7:2f05`) and automatic fallback to the legacy MegaHunt HID Feature-Report bootloader (`0483:5720`, CRC-32/MPEG-2 + full readback verify).
  - **RF MCU (`TLSR8208`)**: Telink HID OTA (`37d7:2502`, UsagePage `0xFFEF`).
  - **2.4 GHz Receiver Dongle (`TLSR8208`)**: Telink HID OTA (`37d7:*`, UsagePage `0xFFEE`, no controller mode switch).
  - **SI Audio / HD Rumble MCU (`AC6951D8`)**: JieLi HID OTA (`37d7:2f09`, UsagePage `0xFFEF`, Report IDs `0xA1`/`0xA2`).
- **Native Linux `Flydigi-Engine` drop-in localhost bridge** (`flydigi daemon` on `http://127.0.0.1:18757` + `ws://127.0.0.1:18758`) so [Flydigi Space Station 5](https://space_station.flydigi.com) works directly in Chromium/Brave on Linux.

## Setup (udev rules)

Install the udev rules once so non-root flashing works across normal and bootloader USB IDs (`37d7:*`, `0483:5720`, `ffaa:5555`):

```bash
sudo cp udev/70-flydigi.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules && sudo udevadm trigger
```

## Usage

```bash
# Build
cargo build --release

# Read-only hardware & firmware inspection
cargo run -- inspect

# Check official Flydigi catalog for updates (pass --dongle-version if receiver is unplugged)
cargo run -- check-updates --dongle-version 0.4.9.8

# Back up active controller settings before any flash
cargo run -- backup apex6-backup.json

# Verify a downloaded firmware image offline
cargo run -- verify-image main path/to/OTA_K6_MH2213_V9086_1130.bin

# Dry-run flash (default; validates image without touching hardware)
cargo run -- flash main

# Live flash (auto-backs up config first, requires --apply --yes)
cargo run -- flash main --apply --yes
cargo run -- flash rf --apply --yes
cargo run -- flash si --apply --yes
cargo run -- flash dongle --apply --yes

# Start native Linux Flydigi-Engine bridge for Space Station 5 web app
# (defaults to dry-run; pass --live to enable hardware flashing from the browser)
cargo run -- daemon
cargo run -- daemon --live
```

## Safety Rules

- **Never commit proprietary Flydigi installers, extracted binaries, or firmware blobs** (kept in gitignored `work/` / `firmware/`).
- `flydigi flash` defaults to `--dry-run` and refuses live hardware writes unless `--apply --yes` is explicitly provided.
- `flydigi daemon` defaults to dry-run mode unless `--live` is explicitly provided.
- All flashing state machines are verified against deterministic mock/replay tests (`cargo test`).
