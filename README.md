<div align="center">

<img src="docs/assets/banner.png" alt="Flydigi Open Station" width="100%" />

<br />

<a href="https://github.com/ve3dy/flydigi-open-station"><img src="docs/assets/icon.png" alt="Flydigi Open Station Icon" width="64" /></a>

# Flydigi Open Station

**Cross-platform companion web app (Windows / Linux / macOS) and native Rust daemon for Flydigi controllers & docks.**

[![Web App](https://img.shields.io/badge/Web%20App-openflydigi.pages.dev-0B5FD7?style=flat-square&logo=cloudflarepages&logoColor=white)](https://openflydigi.pages.dev)
[![Rust](https://img.shields.io/badge/Rust-Native%20Daemon-1F2937?style=flat-square&logo=rust&logoColor=white)](https://github.com/ve3dy/flydigi-open-station)

A source-available community replacement for **Flydigi Space Station 5** and **Flydigi-Engine**, with no cloud login and no WebHID prompts. The web studio runs on Windows, Linux, and macOS; the native Rust hardware daemon currently uses Linux `hidraw` / `evdev`.

</div>

---

## Screenshots

| Home Stage | Buttons & Layers Studio |
| :---: | :---: |
| ![Home Stage](docs/assets/screenshot-home.png) | ![Buttons Studio](docs/assets/screenshot-buttons.png) |

| RGB Lighting & 4-Motor Haptics | CD2 162-LED Charging Dock |
| :---: | :---: |
| ![Haptics & RGB](docs/assets/screenshot-haptics.png) | ![CD2 Dock Studio](docs/assets/screenshot-dock.png) |

---

## Supported Hardware

| Device | Connection | Support |
| --- | --- | --- |
| **Flydigi Apex 6 / Apex 6 Pro** *(all collector editions)* | USB-C & 2.4 GHz Receiver | Full config, LCD screen, X-Haptics, multi-chip firmware updates |
| **Flydigi Vader 5 / Vader 5 Pro** | USB-C & 2.4 GHz Receiver | Config, lighting, mapping, profiles |
| **Flydigi CD2 Charging Dock** | USB-C | 162-LED matrix editor, presets, GIF/image sampler, charging settings |
| **2.4 GHz Wireless Receiver** | USB-A | Wireless config & verified OTA updates |

---

## Features

- **Pure-Rust Linux Hardware Stack:** talks directly to Linux `hidraw`, `evdev`, and USB CDC serial with zero C library dependencies.
- **Full Controller Configurator:** 4 onboard profile slots, 4 button layers, macros with live hardware recording, stick & trigger curves, 12 VCM force-feedback trigger scenes, gyro aiming, RGB lightbar, and 4-motor rumble.
- **160×80 LCD & CD2 162-LED Dock Studios:** upload custom PNG/JPEG/GIF animations, paint LEDs directly, or archive and restore authentic factory stock animations offline.
- **Native X-Haptics Engine:** real-time PipeWire / PulseAudio audio-to-haptics using Flydigi DSP profiles, plus UDP telemetry for racing sims (Forza / F1).
- **Verified Multi-Chip Firmware Updater:** checks official updates, backs up controller RAM automatically, verifies images offline, and defaults to safe `--dry-run` mode unless explicitly armed.
- **Space Station 5 Bridge:** preserves localhost compatibility (`127.0.0.1:18757` / `:18758`) and imports/exports Space Station 5 profile JSONs.

---

## Quick Start

### 1. Install udev rules (one-time)

Grants non-root access to Flydigi controllers, docks, LCD serial, and firmware bootloaders:

```bash
sudo cp udev/70-flydigi.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules && sudo udevadm trigger
```

Unplug and replug your controller or dock if it was already connected.

### 2. Build

Requires **Rust** (`cargo`) and **Node.js** (`npm`).

```bash
git clone https://github.com/ve3dy/flydigi-open-station.git
cd flydigi-open-station

# Build the web UI bundle
cd ui && npm install && npm run build && cd ..

# Build the native Rust binary
cargo build --release
```

### 3. Run

```bash
# Start the local daemon and open the web UI at http://127.0.0.1:18757
./target/release/flydigi ui
```

Or run `./target/release/flydigi daemon` locally and use the hosted web app at **[openflydigi.pages.dev](https://openflydigi.pages.dev)**. It connects directly to your local daemon over `127.0.0.1:18757`.

> **Note:** Firmware flashing starts in **dry-run safe mode** by default. Run `./target/release/flydigi daemon --live` (or pass `--apply --yes` on the CLI) when you explicitly want to flash hardware.

---

## CLI Reference

```bash
flydigi ui                              # Start daemon + open browser UI
flydigi daemon [--live]                 # Run headless daemon (127.0.0.1:18757)
flydigi inspect [--json]                # Inspect connected controller & dock
flydigi check-updates [--json]          # Check official firmware catalog
flydigi backup backup.json              # Save full onboard RAM backup
flydigi archive-stock                   # Archive factory LCD & dock animations locally
flydigi flash main                      # Dry-run firmware check (safe default)
flydigi flash main --apply --yes        # Live firmware flash (main | rf | si | screen | dongle)
```

For reverse-engineered USB IDs, HID packets, and OTA state machines, see [docs/PROTOCOL.md](docs/PROTOCOL.md).

---

## Support & Credits

- **Repository:** [github.com/ve3dy/flydigi-open-station](https://github.com/ve3dy/flydigi-open-station)
- **Support Development:** [ko-fi.com/realveedy](https://ko-fi.com/realveedy)

If you find Flydigi Open Station useful, consider starring the repo or supporting development on [Ko-fi](https://ko-fi.com/realveedy).

---

## Disclaimer & License

This is an independent, community-built source-available project and is **not affiliated with or endorsed by Flydigi**. All product names, hardware renders, and trademarks belong to their respective owners.

Licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) (`LicenseRef-MITNC-1.0`).
