# Changelog

All notable changes to **Flydigi Open Station** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-27

### Added

- **Zero-install WebHID engine:** Configure Flydigi controllers and CD2 Charging Docks directly in Chromium browsers (`Chrome`, `Edge`, `Brave`, `Opera`, `Vivaldi`) with no daemon or download required, covering GPA6, Flydigi V2, Classic V1 (`0x05` DInput), and CD2 protocols.
- **Auto-opening Connect wizard:** Guided 1-click WebHID connect flow and 3-step Companion installer stepper (`Download` → `Start` → `Connect`).
- **Project verification skill:** Added isolated dry-run verification harness (`.cursor/skills/verify-flydigi-open-station/`) covering UI, daemon API, storage persistence, and CLI safety.

### Fixed

- **WebHID GPA6 binary codec parity:** Skip unremapped `'default'` bindings during `encodeMappingRam` so native buttons stay active, apply `0..100` ↔ `0..255` scaling to curves/gyro/vibration TLVs, fix gyro `ActivationMode` and `GyroAxisSource` wire values, and handle RAM-envelope-wrapped `"RGBD"` empty lighting markers.
- **WebHID Classic V1 framing:** Fix `0xEC` device info report byte offsets (`deviceId`, `activeSlot`, `fwBcd`, `battery`, `wired`) and 14-byte `sendForceTrigger` RAM-only payload alignment.
- **WebHID transport & session integrity:** Serialize fire-and-forget HID writes through the channel lock, keep `cachedController.crc16` fresh after RAM writes, surface `putGlobal` field errors instead of swallowing them, tighten WebHID device picker filters, and prevent idle daemon polling from clobbering active WebHID sessions.
- **Hardware catalog parity:** Reconcile TypeScript controller capabilities (`ui/src/data/capabilities.ts`) with Rust (`src/protocol/catalog.rs`) as a single canonical source.
- **Companion startup & Linux udev setup:** Bind localhost HTTP/WS ports before background cache warming so `flydigi-companion` opens the studio once cleanly and reports startup errors; eliminate `sh -c` interpolation in `flydigi setup` udev rule installation.
- **UI & documentation polish:** Refresh README banner and Open Graph preview assets to match the standard studio theme and fix empty-stage device-switch stacking.

## [0.1.0] - 2026-12-27

### Added

- **Cross-platform companion daemon (`flydigi`):** Native HID and USB CDC serial backend for Linux (`hidraw`/`termios`), macOS (IOKit via `hidapi`/`termios`), and Windows (Win32 SetupAPI/HID/COM), serving the Space Station 5-compatible localhost API (`127.0.0.1:18757` and `:18758`).
- **Full Flydigi hardware lineup support:**
  - **GPA6 (`37d7:2502`, `37d7:2401`):** Apex 6 / Apex 6 Pro and Vader 5 / Vader 5 Pro (all collector editions), including live battery/charging/polling telemetry, 4 onboard slots, 4 button layers, macros, stick/trigger curves, 12 VCM force-feedback trigger scenes, gyro aiming, RGB lightbars, 160×80 smart LCD, and verified multi-chip OTA.
  - **Flydigi V2 (`37d7:2501`):** Apex 5 and Direwolf 4, including 4 layers, ForceAdapt triggers, back paddles, RGB, gyro, live 4-motor rumble, and onboard slots.
  - **Classic V1 (`04b4:2412` DInput):** Apex 4 / 3, Vader 4 Pro / 3 / 2, Direwolf 1 / 2 / 3, and Dune Fox, including button remaps, curves, gyro, vibration, 500-byte RGB, onboard slots, and backup/restore (with OTA flashing and factory/boot opcodes `0xF4`/`0xF5`/`0xF6` intentionally blocked for hardware safety).
  - **CD2 Charging Dock (`37d7:6001`):** All variants, with 162-LED matrix painter, presets, GIF/image upload, charging rules, and offline stock animation archive/restore.
  - **2.4 GHz Wireless Receiver (`37d7:*`):** Wireless configuration and verified OTA updates.
- **Luminous Studio web interface:** Edition-adaptive web studio with interactive front/back hardware button mapping, live input monitor, stick/trigger/gyro/vibration tuning, RGB lighting editor, 160×80 LCD animation studio, CD2 dock matrix studio, and Space Station 5 profile JSON import/export.
- **X-Haptics audio-to-haptics engine:** Real-time PipeWire/PulseAudio DSP haptic synthesis with official Flydigi audio profiles, game auto-switch rules, and Forza/F1 UDP racing telemetry.
- **Guided setup & native installers:** Automatic guided connect wizard in the web app, one-line installers (`install.sh` / `install.ps1`), Windows `.exe` installer, macOS `.dmg` bundles (`arm64`/`x64`), and Debian/Ubuntu `.deb` packages with udev rules and background service setup.
- **Safe firmware pipeline:** Dry-run default for all flashing operations, automatic pre-flash onboard RAM backup, offline image verification (`flydigi verify-image`), and stock animation archive/restore (`flydigi archive-stock`).
