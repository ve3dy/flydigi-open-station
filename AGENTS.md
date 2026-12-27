# AGENTS.md

Guidance for coding agents working in **Flydigi Open Station** (`flydigi-linux` / `openflydigi.pages.dev`).

## Project overview

Flydigi Open Station is a dual-transport web studio and cross-platform hardware companion for Flydigi controllers and CD2 charging docks:

- **Rust companion & CLI (`src/`, `Cargo.toml`):** Builds two binaries — `flydigi` (CLI + daemon) and `flydigi-companion` (headless background launcher). Serves a Space Station 5-compatible localhost bridge (`127.0.0.1:18757` HTTP, `127.0.0.1:18758` WebSocket), native HID/CDC transport, X-Haptics audio DSP, input monitoring, and verified firmware flashing.
- **Web UI (`ui/`, `wrangler.jsonc`):** React 19 + TypeScript + Vite SPA deployed to Cloudflare Pages (`https://openflydigi.pages.dev`). Connects either directly to hardware in Chromium-based browsers via **WebHID** (`ui/src/webhid/`) or through the **local companion** (`ui/src/api/client.ts`).

## Hardware safety invariants

Treat these as non-negotiable whenever modifying HID transport, protocols, flashing, or daemon endpoints:

1. **Dry-run by default:** `flydigi daemon` and `flydigi flash` never write firmware to hardware unless explicitly opted in (`--live` for daemon, `--apply --yes` for CLI flash).
2. **Classic V1 safety:** Live OTA firmware flashing is disabled on Classic V1 (`0x05` DInput) devices, and boot/factory opcodes (`0xF4`, `0xF5`, `0xF6`) must remain blocked at the transport layer.
3. **Pre-flash backup:** Keep automatic onboard RAM backup before live firmware writes unless the caller explicitly passes `--skip-backup`.
4. **No live hardware writes in tests:** Automated checks and unit tests must never flash hardware or send destructive HID commands. Use isolated/mocked transports or dry-run mode.
5. **Preserve stock restore:** Never break offline stock animation archive/restore (`flydigi archive-stock`, CD2 dock `.dat`, LCD `.bin`).

## Architecture & key paths

| Area | Path | Notes |
| --- | --- | --- |
| CLI entry & daemon launcher | `src/main.rs`, `src/bin/flydigi_companion.rs` | `flydigi ui/daemon/setup/inspect/check-updates/backup/archive-stock/verify-image/flash` |
| HTTP/WS bridge & session state | `src/daemon/` (`mod.rs`, `session.rs`, `dto.rs`, `station_api.rs`) | Shared DTO contract with `ui/src/types/api.ts` |
| OS HID & serial adapters | `src/hid/` (`linux.rs`, `macos.rs`, `windows.rs`, `descriptor.rs`) | Linux `hidraw`, macOS `hidapi`, Windows Win32 SetupAPI/HID |
| Wire protocols & device catalog | `src/protocol/` (`catalog.rs`, `gpa6_ops.rs`, `classic_v1.rs`, `dock.rs`, `station_codec.rs`, `cloud.rs`, `crc.rs`, `screen.rs`) | See `docs/PROTOCOL.md` for verified packet layouts and USB IDs |
| Firmware & LCD flashers | `src/flash/` (`mh_k6up.rs`, `mh_legacy.rs`, `telink.rs`, `jieli.rs`, `screen_cdc.rs`, `screen_job.rs`) | MegaHunt, Telink, JieLi, FRK USB CDC |
| X-Haptics & live input | `src/xhaptics/`, `src/input/`, `src/storage/` | PipeWire/PulseAudio DSP, Forza/F1 UDP telemetry, local profile storage |
| Browser WebHID engine | `ui/src/webhid/` (`station.ts`, `transport.ts`, `codecs.ts`, `crc.ts`, `types.ts`) | Must stay wire-compatible with `src/protocol/` |
| Studio UI & capabilities | `ui/src/App.tsx`, `ui/src/views/`, `ui/src/components/`, `ui/src/data/capabilities.ts` | Capability flags drive visible controls across controller generations |
| Packaging & release | `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `packaging/`, `scripts/`, `udev/70-flydigi.rules` | Windows Inno Setup, macOS `.dmg`, Linux `.deb` and `.tar.gz` |

## Cross-layer contracts

- **Rust ↔ UI DTOs:** Changes in `src/daemon/dto.rs` or `src/daemon/station_api.rs` must stay aligned with `ui/src/types/api.ts` and `ui/src/api/client.ts`.
- **Rust ↔ WebHID codecs:** Protocol changes in `src/protocol/` (`catalog.rs`, `gpa6_ops.rs`, `classic_v1.rs`, `dock.rs`, `station_codec.rs`) should be mirrored in `ui/src/webhid/` and `ui/src/data/capabilities.ts` when WebHID supports that feature.
- **Companion-only capabilities:** Features unavailable over WebHID (verified OTA firmware flashing, USB CDC LCD uploads & official screen catalog, X-Haptics audio DSP, full OS input monitoring) should surface clear companion prompts (`ui/src/components/CompanionPrompt.tsx`) in WebHID mode rather than broken controls or misleading error copy.

## Copy & UI conventions

- Prefer generic hardware and platform labels in user-facing copy:
  - Say **Chromium-based browser** rather than listing browser brands.
  - Say **Apple Silicon** rather than chip generation ranges (such as M1–M4).
  - Avoid hardcoding polling rates (such as `1000 Hz`) in generic companion prompts.
- Keep labels sentence case per element type, verb-first on buttons, and direct ("you") in instructions and errors.
- Gate hardware-specific UI via `ui/src/data/capabilities.ts` rather than ad-hoc model string checks.

## Verification commands

Run the narrowest checks covering your changes before finishing:

- **Rust (matches `.github/workflows/ci.yml`):**
  ```bash
  cargo test --lib
  cargo test
  cargo check --all-targets
  cargo clippy --all-targets -- -D warnings
  ```
- **Web UI (`ui/`):**
  ```bash
  cd ui && npm run typecheck
  cd ui && npm run build
  ```
- **Cloudflare Pages deploy (only when requested):**
  ```bash
  npx wrangler pages deploy ui/dist --project-name=openflydigi --branch=main
  ```

## Repository hygiene

- Never commit local agent/editor files (`.cursor/`, `.impeccable/`, `DESIGN.md`, `PRODUCT.md`, `HANDOFF.md`), firmware dumps (`*.bin`, `*.fw`), packet captures (`*.pcap*`), or scratch folders (`work/`, `artifacts/`).
- Keep `docs/PROTOCOL.md` as the reference for USB VID/PIDs, report formats, and bootloader state machines.
