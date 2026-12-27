<div align="center">

<img src="docs/assets/banner.png" alt="Flydigi Open Station banner" width="100%" />

<br />

<a href="https://github.com/ve3dy/flydigi-open-station"><img src="docs/assets/icon.png" alt="Flydigi Open Station icon" width="64" /></a>

# Flydigi Open Station

**Configure Flydigi controllers and charging docks on Linux, macOS, and Windows.**

[![Open web app](https://img.shields.io/badge/Web%20app-openflydigi.pages.dev-0B5FD7?style=flat-square&logo=cloudflarepages&logoColor=white)](https://openflydigi.pages.dev)
[![CI status](https://img.shields.io/github/actions/workflow/status/ve3dy/flydigi-open-station/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/ve3dy/flydigi-open-station/actions/workflows/ci.yml)

Source-available companion daemon and studio interface for Flydigi hardware — replacing Space Station 5 and Flydigi-Engine with no account sign-in, no cloud lock-in, and no browser WebHID prompts.

</div>

---

## Screenshots

| Home stage | Buttons and layers |
| :---: | :---: |
| ![Home stage showing Apex 6 Pro](docs/assets/screenshot-home.png) | ![Buttons and layers studio](docs/assets/screenshot-buttons.png) |

| RGB lighting and vibration | CD2 162-LED charging dock |
| :---: | :---: |
| ![RGB lighting and vibration studio](docs/assets/screenshot-haptics.png) | ![CD2 162-LED charging dock studio](docs/assets/screenshot-dock.png) |

---

## Supported hardware

| Device | Connection | Capabilities |
| --- | --- | --- |
| **Flydigi Apex 6 / Apex 6 Pro** *(all collector editions)* | USB-C and 2.4 GHz receiver | Remaps, macros, stick/trigger curves, VCM haptics, RGB, 160×80 LCD, X-Haptics, verified firmware updates |
| **Flydigi Vader 5 / Vader 5 Pro** | USB-C and 2.4 GHz receiver | Remaps, curves, RGB lighting, onboard slots, and profiles |
| **Flydigi CD2 Charging Dock** | USB-C | 162-LED matrix editor, presets, GIF/image upload, charging rules, and stock animation restore |
| **2.4 GHz Wireless Receiver** | USB-A | Wireless configuration and verified OTA updates |

---

## What it does

- **Native cross-platform hardware daemon:** Talks directly to HID and USB CDC serial devices on Linux (`hidraw`/`termios`), macOS (IOKit via `hidapi`/`termios`), and Windows (Win32 SetupAPI/HID/COM).
- **Full controller tuning:** Edit 4 onboard slots, 4 button layers, macros, stick and trigger response curves, 12 VCM force-feedback trigger scenes, gyro aiming, RGB lightbar effects, and 4-motor rumble with trigger-driven live vibration testing.
- **Live telemetry:** Reads hardware battery level, charging state (`discharging`, `charging`, `charged`), connection mode, polling rate, and active slot directly over GPA6.
- **160×80 LCD and CD2 dock studios:** Upload PNG, JPEG, or GIF animations, paint individual dock LEDs, or archive and restore factory stock animations offline.
- **X-Haptics engine:** Drives real-time audio-to-haptics through PipeWire and PulseAudio using Flydigi DSP profiles, plus UDP telemetry for Forza and F1 racing games.
- **Safe firmware updates:** Checks official firmware releases, backs up controller RAM before flashing, validates images offline, and runs in dry-run mode until you opt in to live writes.
- **Space Station 5 compatibility:** Serves the same localhost bridge (`127.0.0.1:18757` and `:18758`) and imports or exports Space Station 5 profile JSON files.

---

## Get started

### 1. Grant USB access on Linux (one-time)

Skip this step on macOS and Windows. On Linux, install the udev rules so you can access controllers, docks, LCD serial ports, and bootloaders without root:

```bash
sudo cp udev/70-flydigi.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules && sudo udevadm trigger
```

Unplug and reconnect your controller or dock after reloading the rules.

### 2. Build from source

Requires **Rust** (`cargo`) and **Node.js** (`npm`):

```bash
git clone https://github.com/ve3dy/flydigi-open-station.git
cd flydigi-open-station

cd ui && npm ci && npm run build && cd ..
cargo build --release
```

### 3. Launch

Start the local daemon and open the studio in your browser:

```bash
./target/release/flydigi ui
```

Or run the daemon headless (`./target/release/flydigi daemon --live`) and open [openflydigi.pages.dev](https://openflydigi.pages.dev), which connects directly to `http://127.0.0.1:18757` on your machine.

On Linux, you can also run the daemon in the background with the included user service in [`systemd/flydigi-daemon.service`](systemd/flydigi-daemon.service).

> **Safety default:** Firmware flashing runs in dry-run mode by default. Pass `--live` to `flydigi daemon` or `--apply --yes` to `flydigi flash` when you are ready to write to hardware.

---

## CLI reference

```bash
flydigi ui                              # Start the daemon and open the web studio
flydigi daemon [--live]                 # Run the local daemon (127.0.0.1:18757 / :18758)
flydigi inspect [--json]                # Show connected hardware, HID paths, and firmware versions
flydigi check-updates [--json]          # Check official firmware releases for your controller
flydigi backup backup.json              # Save active onboard RAM blocks to JSON
flydigi archive-stock                   # Download and verify factory LCD and dock animations locally
flydigi verify-image firmware.bin       # Validate a firmware image offline without touching hardware
flydigi flash main                      # Dry-run a firmware update (main | rf | si | screen | dongle)
flydigi flash main --apply --yes        # Write a verified firmware update to hardware
```

See the [protocol reference](docs/PROTOCOL.md) for USB IDs, HID packets, and bootloader state machines.

---

## Support

If Flydigi Open Station is useful to you, star the repository or [support development on Ko-fi](https://ko-fi.com/realveedy).

---

## Disclaimer and license

Independent, source-available community project, not affiliated with or endorsed by Flydigi. All product names, hardware renders, and trademarks belong to their respective owners. See [LICENSE](LICENSE) for terms.
