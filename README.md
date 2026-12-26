# Flydigi Open Stations (`flydigi-open-stations`)

Native Linux companion suite, configurator web app, X-Haptics audio/telemetry engine, and verified multi-chip firmware updater for **Flydigi Apex 6 / Apex 6 Pro**, **Vader 5 / Vader 5 Pro**, **2.4 GHz Receiver**, and **CD2 162-LED Charging Dock** — a complete open-source native Linux replacement for both **Flydigi Space Station 5** and **Flydigi-Engine 5.0.2.12**.

See [docs/PROTOCOL.md](docs/PROTOCOL.md) for the reverse-engineered wire protocol specification and [DESIGN.md](DESIGN.md) for the Flydigi Open Stations UI design system.

## Features

- **Pure-Rust Linux hardware stack** (zero `libhidapi`/`libudev` C dependencies, zero browser WebHID prompts, zero Windows/Wine/cloud-account requirements):
  - Direct Linux `hidraw` transport (`37d7:2502` Apex 6 / 6 Pro, `37d7:6001` CD2 Dock, OTA bootloaders `37d7:2f05`, `37d7:2f09`, `0483:5720`).
  - Direct Linux `evdev` live input & Force-Feedback rumble monitor (`FF_RUMBLE`) merged with GPA6 `0xEF` / `0x21` extended paddle (`M1–M6`) telemetry.
  - Direct `libc` USB CDC ACM serial updater (`ffaa:5555` `/dev/ttyACM*`, 921600 8N1) for the Apex 6 `160×80` IPS LCD screen.
- **Flydigi Open Stations UI** (`flydigi ui` / `flydigi station`, served by the Rust daemon on `http://127.0.0.1:18757`):
  1. **Overview & Global Settings (`ramId=1` / `0xA0`)** — live controller + CD2 dock telemetry, polling rate (`125–1000 Hz`), ADC resolution (`8–12 bit`), sleep timer, third-party takeover (`0x10`/`0x11`), HID interface inspector.
  2. **Profiles & Onboard Slots (`0xA2`/`0xA7`/`0xAF`)** — Slots 1–4 switching/flashing, guarded reset with automatic RAM backup, local profile library with Space Station 5 (`gpa6-pc-local-export` v1) JSON import/export, and hardware RAM snapshots.
  3. **Buttons & Layers (`XMUL` v1.8–v1.10)** — interactive 23-input front + rear schematic across Base + 3 Shift layers, 7 activator modes, 15 target types.
  4. **Macros** — per-layer 10-slot × 32-action timeline editor with live hardware recording (`0x20`/`0x21`).
  5. **Sticks & Curves** — interactive 4-point response curves, presets, deadzone/outer-saturation, circle/square gate, invert, directional & outer-ring controls.
  6. **Triggers & VCM Force-Feedback (`0x53` / `ramId=6`)** — travel curves, rapid trigger, and all 12 built-in VCM firearm/melee haptic scenes with live hardware testing and vibration conflict guard.
  7. **Gyro & Motion** — 6-axis aiming (`Right Stick / Left Stick / Native Mouse`), sensitivity, smoothing, and Tilt-to-Stick inclinometer.
  8. **RGB Lighting & 4-Motor Vibration (`LGHT` `ramId=4`)** — Off/Solid/Breathing/Gradient/Streaming/Default modes, multi-stop color editor, vibration-sync lighting, 4-channel strength sliders, and interactive rumble bench.
  9. **LCD Screen Studio (`160×80` RGB565)** — `0xAC`/`0xAD` animation toggle, PNG/JPEG/GIF crop/zoom/trim → LVGL v8 `RGB565_RBSWAP` (`25,604 B/frame`, up to 150 frames) encoder, official catalog presets, CDC upload & factory restore.
  10. **CD2 Charging Dock Studio (`37d7:6001`)** — `0x01`/`0x04`/`0x14` status readback, 4 hardware behavior toggles (`0x11`, `0x12`, `0x13`, `0x19` with firmware mutual-exclusion enforcement), interactive 162-LED triangular matrix painter, presets, and media sampler uploaded via `0x61`/`0x62`.
  11. **X-Haptics Studio** — native PipeWire (`pw-record`) / PulseAudio (`parec`) monitor audio capture through embedded official Flydigi DSP profiles (`auto_gain`, `fusion_dsp`, `grip_dsp`, `trigger_dsp`, `voice_vad`, `composer`) streaming `0x57` haptics, 5-channel live oscilloscope, UDP port `5300` racing telemetry (Forza/F1), and Linux `/proc` game auto-detector.
  12. **Live Input & Calibration Lab** — real-time WebSocket stick/trigger/23-button monitor, polling Hz readout, combo hold history, `0x34` calibration, and Pro-mode GPA6 Observation Deck.
  13. **Verified Multi-Chip Firmware Manager** — official catalog checks, offline image verification, automatic pre-flash backup, and safe stage-ordered flashing (`SI → RF → Screen → Main` wired; `Dongle` wireless).
- **Drop-in `Flydigi-Engine` localhost bridge** preserved on `http://127.0.0.1:18757` + `ws://127.0.0.1:18758` so official Space Station 5 web clients continue working alongside the native UI.

## Setup (udev rules)

Install the udev rules once so non-root access works across normal, bootloader, dock, and LCD CDC USB IDs (`37d7:*`, `0483:5720`, `ffaa:5555`):

```bash
sudo cp udev/70-flydigi.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules && sudo udevadm trigger
```

## Build & Run

```bash
# Build frontend bundle (served natively by the Rust daemon)
cd ui && npm install && npm run build && cd ..

# Build native Rust binary
cargo build --release

# Launch Flydigi Open Stations (starts daemon on 127.0.0.1:18757 and opens browser)
./target/release/flydigi ui
# Or run headless daemon only (defaults to dry-run safe mode for firmware flashing)
./target/release/flydigi daemon
# Enable live firmware flashing from the UI / Space Station 5 bridge
./target/release/flydigi daemon --live
```

## CLI Subcommands

```bash
# Read-only hardware & firmware inspection
flydigi inspect [--json]

# Query official Flydigi firmware catalog (pass --dongle-version if receiver is unplugged)
flydigi check-updates [--dongle-version 0.4.9.8] [--json]

# Capture full controller RAM backup (global, lighting, mapping, motors) via GPA6 0xA3
flydigi backup apex6-backup.json

# Offline firmware image verification (main | rf | si | screen | dongle)
flydigi verify-image main path/to/OTA_K6_MH2213_V9086_1130.bin

# Dry-run firmware flash (default; validates image without touching hardware)
flydigi flash main

# Live firmware flash (auto-backs up config first; requires --apply --yes)
flydigi flash main --apply --yes
flydigi flash rf --apply --yes
flydigi flash si --apply --yes
flydigi flash screen --apply --yes
flydigi flash dongle --apply --yes
```

## Safety Rules

- **Never commit proprietary Flydigi installers, extracted binaries, or firmware blobs** (kept in gitignored `work/` / `firmware/`).
- `flydigi flash` defaults to `--dry-run` and refuses live hardware writes unless `--apply --yes` is explicitly provided.
- `flydigi daemon` / `flydigi ui` defaults to dry-run safe mode for firmware flashing unless `--live` is explicitly provided.
- All codecs, dock/screen protocols, X-Haptics DSP pipelines, storage CRUD, and API endpoints are verified by automated tests (`cargo test`).
