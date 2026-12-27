# Changelog

All notable changes to **Flydigi Open Station** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-27

Initial public release of **Flydigi Open Station** — a cross-platform web studio and optional local companion for configuring Flydigi controllers and charging docks on Linux, macOS, and Windows.

### Added

- **Zero-install browser mode (WebHID):** Open [openflydigi.pages.dev](https://openflydigi.pages.dev) in Chromium browsers (Chrome, Edge, Brave, Opera, Vivaldi) to configure Flydigi controllers and CD2 charging docks directly over USB or 2.4 GHz receiver with no installation, including GPA6, Flydigi V2, Classic V1 (`0x05` DInput), and CD2 protocols, serialized HID locking, browser-local profiles and backups, and hotplug reconnection.
- **Cross-platform local companion (`flydigi-companion`) & CLI (`flydigi`):** Native HID and USB CDC serial backend for Linux (`hidraw`/`termios`), macOS (IOKit via `hidapi`/`termios`), and Windows (Win32 SetupAPI/HID/COM), serving the Space Station 5-compatible localhost bridge (`127.0.0.1:18757` HTTP and `:18758` WebSocket) for Firefox, Zen, Safari, X-Haptics audio, LCD uploads, and verified OTA updates.
- **Full Flydigi hardware lineup:** Automatic protocol detection and capability-driven UI across all three Flydigi controller generations (GPA6, Flydigi V2, Classic V1 DInput), CD2 charging docks, and 2.4 GHz receivers — with Classic V1 OTA flashing disabled and boot/factory opcodes (`0xF4`/`0xF5`/`0xF6`) blocked at the transport layer.
- **Luminous Studio web interface:** Edition-adaptive studio with guided auto-opening Connect wizard (1-click WebHID + OS-aware 3-step companion setup), interactive front/back button mapping across 4 onboard slots and 4 layers, macros, stick/trigger curves, 12 VCM force-feedback trigger scenes, gyro aiming, RGB lightbars, 4-motor live vibration testing, live battery/charging/polling telemetry, command palette (`Ctrl/Cmd+K`), and Space Station 5 profile JSON import/export.
- **160×80 Smart LCD & CD2 162-LED dock studios:** Crop, zoom, preview, and upload custom PNG, JPEG, or GIF animations, paint individual dock LEDs, browse official screen catalog assets, and archive or restore factory stock animations offline.
- **X-Haptics audio & racing telemetry engine:** Real-time PipeWire and PulseAudio DSP haptic synthesis with official Flydigi audio profiles, live waveform oscilloscope, per-game auto-switching rules, and UDP telemetry for Forza and F1.
- **Native cross-platform installers:** Windows Inno Setup GUI installer (`Flydigi-Open-Station-Setup-x64.exe`), macOS `.app` inside `.dmg` (`arm64` and `x64`), Debian/Ubuntu `.deb` package with USB `udev` rules and `systemd` user service, plus `install.sh` and `install.ps1` one-liners.
- **Safe firmware pipeline:** Dry-run default for all flashing operations, automatic pre-flash onboard RAM backup, offline image and CRC16 verification (`flydigi verify-image`), and stock animation archive/restore (`flydigi archive-stock`).
- **Isolated verification harness:** Project-local end-to-end verification skill (`.cursor/skills/verify-flydigi-open-station/`) with ephemeral ports, isolated `XDG_DATA_HOME`, strict dry-run enforcement, and PID-tracked cleanup.
