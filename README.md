<div align="center">

<img src="docs/assets/banner.png" alt="Flydigi Open Station" width="100%" />

<br />

<a href="https://github.com/ve3dy/flydigi-open-station"><img src="docs/assets/icon.png" alt="Flydigi Open Station" width="64" /></a>

# Flydigi Open Station

**Cross-platform web app (Windows, Linux, macOS) and Rust daemon for Flydigi controllers and charging docks.**

[![Web App](https://img.shields.io/badge/Web%20App-openflydigi.pages.dev-0B5FD7?style=flat-square&logo=cloudflarepages&logoColor=white)](https://openflydigi.pages.dev)
[![Rust](https://img.shields.io/badge/Rust-Daemon-1F2937?style=flat-square&logo=rust&logoColor=white)](https://github.com/ve3dy/flydigi-open-station)

A source-available community replacement for **Flydigi Space Station 5** and **Flydigi-Engine** with no cloud login and no WebHID prompts. Both the web app and the Rust hardware daemon run on Linux, macOS, and Windows.

</div>

---

## Screenshots

| Home stage | Buttons and layers |
| :---: | :---: |
| ![Home stage](docs/assets/screenshot-home.png) | ![Buttons and layers](docs/assets/screenshot-buttons.png) |

| RGB lighting and 4-motor haptics | CD2 162-LED charging dock |
| :---: | :---: |
| ![RGB lighting and 4-motor haptics](docs/assets/screenshot-haptics.png) | ![CD2 162-LED charging dock](docs/assets/screenshot-dock.png) |

---

## Supported hardware

| Device | Connection | Support |
| --- | --- | --- |
| **Flydigi Apex 6 / Apex 6 Pro** *(all collector editions)* | USB-C and 2.4 GHz receiver | Full configuration, LCD screen, X-Haptics, multi-chip firmware updates |
| **Flydigi Vader 5 / Vader 5 Pro** | USB-C and 2.4 GHz receiver | Configuration, lighting, button mapping, profiles |
| **Flydigi CD2 Charging Dock** | USB-C | 162-LED matrix editor, presets, GIF/image sampler, charging settings |
| **2.4 GHz Wireless Receiver** | USB-A | Wireless configuration and verified OTA updates |

---

## Features

- **Cross-platform Rust hardware stack:** talks natively to HID and USB CDC serial on Linux (`hidraw`/`termios`), Windows (Win32 SetupAPI/HID/COM via `windows-sys`), and macOS (IOKit via `hidapi` and `termios`).
- **Controller configuration:** 4 onboard profile slots, 4 button layers, hardware macro recording, stick and trigger curves, 12 VCM force-feedback trigger scenes, gyro aiming, RGB lightbar, and 4-motor rumble.
- **160×80 LCD and CD2 162-LED dock studios:** upload custom PNG, JPEG, or GIF animations, paint individual LEDs, or archive and restore factory stock animations offline.
- **X-Haptics engine:** real-time PipeWire and PulseAudio audio-to-haptics using Flydigi DSP profiles, plus UDP telemetry for Forza and F1 racing sims.
- **Verified multi-chip firmware updates:** checks official updates, backs up controller RAM before flashing, verifies images offline, and runs in dry-run mode unless you opt in to live writes.
- **Space Station 5 bridge:** keeps localhost compatibility (`127.0.0.1:18757` and `:18758`) and imports or exports Space Station 5 profile JSON files.

---

## Quick start

### 1. Install udev rules (Linux, one-time)

Grants non-root access to Flydigi controllers, docks, LCD serial, and firmware bootloaders:

```bash
sudo cp udev/70-flydigi.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules && sudo udevadm trigger
```

Reconnect your controller or dock if it is already plugged in.

### 2. Build

Requires **Rust** (`cargo`) and **Node.js** (`npm`).

```bash
git clone https://github.com/ve3dy/flydigi-open-station.git
cd flydigi-open-station

# Build the web app
cd ui && npm install && npm run build && cd ..

# Build the Rust daemon
cargo build --release
```

### 3. Run

```bash
# Start the daemon and open the web app at http://127.0.0.1:18757
./target/release/flydigi ui
```

Or run `./target/release/flydigi daemon` locally and open the hosted web app at [openflydigi.pages.dev](https://openflydigi.pages.dev). It connects directly to your local daemon on `127.0.0.1:18757`.

> **Note:** Firmware flashing starts in **dry-run mode** by default. Run `./target/release/flydigi daemon --live` or pass `--apply --yes` on the CLI when you want to write to hardware.

---

## CLI reference

```bash
flydigi ui                              # Start daemon and open web app
flydigi daemon [--live]                 # Run headless daemon (127.0.0.1:18757)
flydigi inspect [--json]                # Inspect connected controller and dock
flydigi check-updates [--json]          # Check official firmware catalog
flydigi backup backup.json              # Save full onboard RAM backup
flydigi archive-stock                   # Archive factory LCD and dock animations locally
flydigi flash main                      # Dry-run firmware check (default)
flydigi flash main --apply --yes        # Live firmware flash (main | rf | si | screen | dongle)
```

Read the [protocol reference](docs/PROTOCOL.md) for USB IDs, HID packets, and OTA state machines.

---

## Support

If you find Flydigi Open Station useful, star the repository or [support development on Ko-fi](https://ko-fi.com/realveedy).

---

## Disclaimer and license

Independent, source-available community project, not affiliated with or endorsed by Flydigi. All product names, hardware renders, and trademarks belong to their respective owners.

Licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) (`LicenseRef-MITNC-1.0`).
