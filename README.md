<div align="center">

<img src="docs/assets/banner.png" alt="Flydigi Open Station banner" width="100%" />

<br />

<a href="https://github.com/ve3dy/flydigi-open-station"><img src="docs/assets/icon.png" alt="Flydigi Open Station icon" width="64" /></a>

# Flydigi Open Station

**Configure Flydigi controllers and charging docks on Linux, macOS, and Windows.**

[![Open web app](https://img.shields.io/badge/Web%20app-openflydigi.pages.dev-0B5FD7?style=flat-square&logo=cloudflarepages&logoColor=white)](https://openflydigi.pages.dev)
[![CI status](https://img.shields.io/github/actions/workflow/status/ve3dy/flydigi-open-station/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/ve3dy/flydigi-open-station/actions/workflows/ci.yml)

Source-available web studio and local companion for Flydigi controllers and charging docks. Remap buttons, tune sticks and triggers, customize lighting, and manage profiles in a Chromium-based browser via WebHID, or install the local companion for other browsers, X-Haptics audio, LCD uploads, full input monitoring, and verified firmware updates.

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

Flydigi Open Station supports controllers across all three Flydigi hardware generations (Space Station 3, 4, and 5) and automatically adapts studio tabs, hotspots, and controls to each model's physical hardware:

| Device | Protocol | Connection | Capabilities |
| --- | --- | --- | --- |
| **Flydigi Apex 6 / Apex 6 Pro** *(all editions)* | GPA6 (`37d7:2502`) | USB-C & 2.4 GHz receiver | 4 layers, macros, stick/trigger curves, VCM force feedback, RGB, 160×80 LCD, X-Haptics, verified OTA |
| **Flydigi Vader 5 / Vader 5 Pro** *(all editions)* | GPA6 (`37d7:2401`) | USB-C & 2.4 GHz receiver | 4 layers, C/Z + LM/RM + 4 paddles, stick/trigger curves, RGB, onboard slots, verified OTA |
| **Flydigi Apex 5** *(all editions)* | Flydigi V2 (`37d7:2501`) | USB-C & 2.4 GHz receiver | 4 layers, ForceAdapt triggers, 4 paddles, RGB, gyro, live 4-motor rumble, onboard slots |
| **Flydigi Direwolf 4** *(all editions)* | Flydigi V2 (`37d7:2501`) | USB-C & 2.4 GHz receiver | 4 layers, 2 back paddles, stick/trigger curves, gyro, vibration, onboard slots |
| **Flydigi Apex 4 / Apex 3** *(all editions)* | Classic V1 (`04b4:2412` DInput) | USB-C & 2.4 GHz receiver | Remaps, 4 paddles, ForceAdapt triggers, stick/trigger curves, gyro, 500B RGB, onboard slots, backup/restore |
| **Flydigi Vader 4 Pro / Vader 3 / Vader 2** | Classic V1 (`04b4:2412` DInput) | USB-C & 2.4 GHz receiver | Remaps, C/Z + 4 paddles, stick/trigger curves, gyro, 4-motor rumble, RGB, onboard slots, backup/restore |
| **Flydigi Direwolf 1 / 2 / 3 & Dune Fox** | Classic V1 (`04b4:2412` DInput) | USB-C & 2.4 GHz receiver | Remaps, stick/trigger curves, gyro (Direwolf), vibration, onboard slots, backup/restore |
| **Flydigi CD2 Charging Dock** *(all variants)* | CD2 (`37d7:6001`) | USB-C | 162-LED matrix editor, presets, GIF/image upload, charging rules, stock animation archive/restore |
| **2.4 GHz Wireless Receiver** | Telink (`37d7:*`) | USB-A | Wireless configuration and verified OTA updates |

> **Classic V1 safety:** Live OTA firmware flashing is intentionally disabled on Classic V1 (`0x05` DInput) controllers, and boot/factory opcodes (`0xF4`, `0xF5`, `0xF6`) are blocked at the transport layer to prevent accidental bricking.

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

### 1. Browser mode (WebHID)

Open [**openflydigi.pages.dev**](https://openflydigi.pages.dev) in a Chromium-based browser and select **Connect**. Open Station talks directly to your Flydigi controller and CD2 Charging Dock over USB or a 2.4 GHz receiver via WebHID, with automatic hotplug reconnection. On Linux, configure USB HID access with `udev` rules or install the local companion.

### 2. Local companion (recommended for full features)

Install the local companion to use non-Chromium browsers, upload custom or catalog LCD animations, run X-Haptics audio, monitor full input telemetry, and apply verified firmware updates:

- **Windows:** Download and run the [Windows installer (`Flydigi-Open-Station-Setup-x64.exe`)](https://github.com/ve3dy/flydigi-open-station/releases/latest/download/Flydigi-Open-Station-Setup-x64.exe). It installs and starts the companion in the background.
- **macOS:** Download the [Apple Silicon disk image (`Flydigi-Open-Station-macOS-arm64.dmg`)](https://github.com/ve3dy/flydigi-open-station/releases/latest/download/Flydigi-Open-Station-macOS-arm64.dmg) or the [Intel disk image (`Flydigi-Open-Station-macOS-x64.dmg`)](https://github.com/ve3dy/flydigi-open-station/releases/latest/download/Flydigi-Open-Station-macOS-x64.dmg), then open **Flydigi Open Station.app**.
- **Linux (Ubuntu / Debian):** Download and install the [Debian package (`flydigi-open-station-linux-x64.deb`)](https://github.com/ve3dy/flydigi-open-station/releases/latest/download/flydigi-open-station-linux-x64.deb) to install the companion, USB `udev` rules, and user service.
- **Linux (other distros) or macOS shell installer:**
  ```bash
  curl -fsSL https://openflydigi.pages.dev/install.sh | sh
  ```
- **Windows PowerShell installer:**
  ```powershell
  irm https://openflydigi.pages.dev/install.ps1 | iex
  ```

Once the companion is running, open [**openflydigi.pages.dev**](https://openflydigi.pages.dev) — your controller and dock connect automatically.

### Build from source

Requires **Rust** (`cargo`) and **Node.js** (`npm`):

```bash
git clone https://github.com/ve3dy/flydigi-open-station.git
cd flydigi-open-station

cd ui && npm ci && npm run build && cd ..
cargo build --release
./target/release/flydigi setup   # installs udev rules (Linux) & background auto-start
./target/release/flydigi ui      # opens the local studio
```

> **Safety default:** Firmware flashing runs in dry-run mode by default. Pass `--live` to `flydigi daemon` or `--apply --yes` to `flydigi flash` when you are ready to write to hardware.

---

## CLI reference

```bash
flydigi ui                              # Start the daemon and open the web studio
flydigi daemon [--live]                 # Run the local daemon (127.0.0.1:18757 / :18758)
flydigi update [--check]                # Check for or install the latest companion release
flydigi setup [--uninstall]             # Install or remove Linux udev rules and auto-start service
flydigi inspect [--json]                # Show connected hardware, HID paths, and firmware versions
flydigi check-updates [--json]          # Check official firmware releases for your controller
flydigi backup backup.json              # Save active onboard RAM blocks to JSON
flydigi archive-stock                   # Download and verify factory LCD and dock animations locally
flydigi verify-image main firmware.bin  # Validate a firmware image offline without touching hardware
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
