# Flydigi Multi-Generation Controllers (GPA6 / V2 / Classic V1) & Companion Hardware: Verified Wire Protocol

All protocol details below are derived directly from static reverse engineering of:
- `Flydigi-Engine-5.0.2.12-x64-setup.exe` (`xHaptics Engine.exe`, `FirmwareConsole.exe`, `FirmwareLibrary.dll`, `Flydigi.ControllerSdk.dll`, `hid_boot_command.exe`)
- Flydigi Space Station 5 web bundle (`space_station.flydigi.com`)
- Live read-only HID inspection of **Apex 6 Pro Zenless Zone Zero Edition** (`37d7:2502`, DeviceId `153`) and **CD2 Dock** (`37d7:6001`)

---

## 1. USB Identities & HID Interfaces

| Mode / Device | VID:PID | Interface / Usage Page | Report Format | Purpose |
|---|---|---|---|---|
| Apex 6 / 6 Pro (Normal USB / Receiver) | `37d7:2502` | `0xFFA0` (Usage `0x01`) | Unnumbered 32-byte In/Out (`0x00` write prefix on Linux `hidraw`) | GPA6 private control (`0x01`, `0x04`, `0x07`, `0x1F`, `0xA0`–`0xAF`) |
| Vader 5 / 5 Pro (Normal USB / Receiver) | `37d7:2401` | `0xFFA0` (Usage `0x01`) | Unnumbered 32-byte In/Out | GPA6 private control (`0x01`–`0xAF`, 20%-step battery) |
| Apex 5 / Direwolf 4 (Normal USB / Receiver) | `37d7:2501` | `0xFFA0` (Usage `0x01`) | Report ID `0x03`, 33-byte (ID + 32B `5A A5`) | Flydigi V2 control (`0x01`, `0x12` rumble, `0x51` ForceAdapt triggers, `0xA0`–`0xAF`) |
| Classic V1 DInput (Apex 2/3/4, Vader 2/3/4, Direwolf 1/2/3, Dune Fox) | `04b4:2410/2411/2412/2414`, `04b5:2413/2415` | `0xFFA0` (Usage `0x01`) | Out Report ID `0x05`, In Report ID `0x04` (32-byte) | Classic V1 (`0xEC` info, `0xEB`/`0xEA`/`0x22` 790/840B config, `0xE5`/`0xE7`/`0x33` 500B LED, `0x50` flash/slot, `0x0F` rumble, `0xA0` Apex 4 triggers) |
| Apex 6 / 6 Pro (Normal USB) | `37d7:2502` | `0xFFEF` (Usage `0x00`) | Report ID `0x05`, 64-byte (ID + 63B) In/Out/Feature | Telink RF (`Gamepad8208`) OTA |
| 2.4 GHz Receiver Dongle | `37d7:*` | `0xFFEE` (Usage `0x01`) | Report ID `0x05`, 64-byte In/Out | Telink Dongle OTA |
| Main MCU Bootloader (K6UP) | `37d7:2f05` | `0xFFEF` | Report ID `0x05`, 64-byte In/Out | MegaHunt MH2213 K6UP HID OTA |
| Main MCU Bootloader (Legacy MH) | `0483:5720` | HID Feature Reports | Feature Report IDs `0x01`–`0x05` | Legacy MegaHunt MH2213 HID Bootloader (`hid_boot_command.exe`) |
| SI MCU Bootloader (JieLi) | `37d7:2f09` | `0xFFEF` (Usage `0x01`) | Out Report ID `0xA1`, In Report ID `0xA2`, 64-byte | JieLi AC6951D8 HID OTA |
| Screen Bootloader (FRK) | `ffaa:5555` | USB CDC Serial (`ttyACM*`) | 921600 8N1, DTR/RTS | FRK LCD resource/firmware OTA |
| CD2 Charging Dock | `37d7:6001` | `0xFFA0` (Usage `0x01`) | Unnumbered 64-byte In/Out | Dock telemetry & control |

---

## 2. Chip Modules & Firmware Catalog API

### 2.1 Chip Enums (`Flydigi.SharedResources`)

| `ChipModule` | Value | `k6` `ChipType` | Catalog Key | Description |
|---|---:|---|---|---|
| `ChipMain` | `0` | `5` (`Megahunt`) | `main_chip` | Main MCU (`MH2213`, Cortex-M) |
| `ChipRf` | `1` | `2` (`Telink`) | `rf_chip` | Controller 2.4 GHz RF MCU (`TLSR8208`) |
| `ChipSi` | `2` | `9` (`Jieli`) | `si_chip` | Audio / Switch HD Rumble MCU (`AC6951D8`) |
| `ChipScreen` | `4` | `8` (`Freq`) | `screen_chip` | LCD display MCU (`FRK`) |
| `ChipTrigger` | `5` | - | - | Trigger MCU |
| `ChipDongle` | `6` | `2` (`Telink`) | `dongle_chip` | 2.4 GHz USB Receiver Dongle (`TLSR8208`) |
| `ChipAdc` | `7` | - | - | ADC MCU |

### 2.2 Cloud Firmware Check Endpoint

```http
POST https://space_station.flydigi.com/api/Update/firmware
Content-Type: application/json

{
  "device_code": "k6",
  "device_id": 153,
  "app_version": "5.0.0",
  "main_chip": "9.0.5.1",
  "rf_chip": "1.0.5.6",
  "dongle_chip": "0.4.9.8",
  "si_chip": "0.1.0.9",
  "screen_chip": "0.1.4.6"
}
```

Response (`code == 0`): `data.chip_list.<key>` contains `{ version, url, info, min_app_version, is_push }`.

Versions in GPA6 `0x01` replies are big-endian `u16` nibble-packed:
`major = (v >> 12) & 0xF`, `minor = (v >> 8) & 0xF`, `patch = (v >> 4) & 0xF`, `build = v & 0xF`.

---

## 3. GPA6 Private Control Protocol (`0xFFA0`, 32-byte Frame)

Request body (32 bytes, prepend `0x00` on Linux `hidraw` when report descriptor is unnumbered):
```
[0..2]  = 0x5A, 0xA5
[2]     = command
[3]     = payload_len + 2
[4..31] = payload (0..27 bytes), zero-padded
[31]    = sum(body[2..31]) & 0xFF
```

Normal success reply: `5A A5 <cmd> 0x01 0x00 <payload...> <checksum>` (checksum = `sum(body[2..cs_idx]) & 0xFF`).

### 3.1 Entering Firmware Upgrade Mode (`0x1F`)

Sent on `0xFFA0` before invoking bootloader transport for **controller-resident chips** (`ChipMain=0`, `ChipRf=1`, `ChipSi=2`, `ChipScreen=4`).
**Skipped for `ChipDongle=6`** (`Receiver firmware upgrade does not require controller mode`).

```
body = [0x5A, 0xA5, 0x1F, 0x03, target_byte, 0x00 * 26, (0x22 + target_byte) & 0xFF]
```
`target_byte` mapping (from `xHaptics Engine.exe` jump table at `0x14027d190`):
- `ChipMain (0)` → `0x00`
- `ChipRf (1)` → `0x01`
- `ChipSi (2)` → `0x02`
- `ChipScreen (4)` → `0x04`
- `ChipTrigger (5)` → `0x03`

Inside the Apex 6 hardware, the Main MCU controls an internal analog USB mux (`USB_MUX`: `0=TL`, `1=MH2113`, `2=LCD`, `3=JL_DFU`). When switching mux targets (`37d7:2502` ↔ `37d7:2f05` or `37d7:2f09`), some Linux xHCI controllers (verified on AMD Promontory `xhci-pci-prom21`) keep the previous USB device address cached until a `USBDEVFS_RESET` ioctl (`0x5514`) on `/dev/bus/usb/BBB/DDD` triggers port re-enumeration.

---

## 4. Flashing State Machines

### 4.1 Main MCU (`MH2213`, `ChipMain=0`, `ChipType=5`)

#### Image Validation (both paths)
- Reject filenames containing `_ALL_` or ending with `_ALL` (bootloader+app SWD images).
- Length `>= 8` bytes, padded to a 4-byte multiple with `0xFF`.
- Initial SP (`u32_le[0..4]`): must be in `[0x2000_0000, 0x2001_0000)`.
- Reset vector (`u32_le[4..8]`): Thumb bit `(rv & 1) == 1`, and `(rv & !1)` inside `[0x0800_5000, 0x0800_5000 + padded_len)`.

#### Path A: `K6UP` HID OTA (`37d7:2f05`, UsagePage `0xFFEF`, Report ID `0x05`, 64 bytes)
Probed first for up to 5 seconds (default `LegacyExeFallbackTimeoutMilliseconds = 5000`).

Request report (64 bytes):
```
[0]     = 0x05 (Report ID)
[1..5]  = "K6UP" (0x4B, 0x36, 0x55, 0x50)
[5]     = command (1=HELLO, 2=BEGIN, 3=DATA, 4=END, 5=STATUS, 6=ABORT, 7=RESET)
[6..8]  = sequence (u16_le, monotonically incrementing per transaction)
[8..64] = payload (max 56 bytes)
```

Response report (64 bytes, Report ID `0x05`, Magic `"K6UP"`):
```
[5]      = command
[6..8]   = sequence (u16_le)
[8]      = status (0=OK, 1=BAD_REPORT, 2=BAD_MAGIC, 3=BAD_CMD, 4=BAD_STATE,
                   5=BAD_LEN, 6=BAD_OFFSET, 7=FLASH_ERR, 8=VERIFY_ERR, 9=BUSY)
[9]      = state (0=IDLE, 1=RECEIVING, 2=DONE, 3=ERROR, 4=ERASING)
[10..14] = expected_length (u32_le)
[14..18] = received_length (u32_le)
[18..22] = image_crc (u32_le)
[22]     = last_error (u8)
[24..28] = app_base (u32_le)
[28..32] = app_end (u32_le)
[32..36] = backup_base (u32_le)
[36..40] = backup_end (u32_le)
[40..42] = max_chunk (u16_le, even, 2..=50)
[42]     = protocol_version (must be 1)
```

Sequence:
1. `HELLO (1)` → validate `protocol_version == 1`, `max_chunk` even in `2..=50`, `image.len() <= app_range` and `<= backup_range`.
2. `BEGIN (2)` with `[image_len: u32_le]` (timeout 10 s, stages into backup flash).
3. Sliding-window `DATA (3)` with `[offset: u32_le, len: u16_le, data[0..len]]` (`len` even, `<= max_chunk`, window `128 * max_chunk`).
   - Reconcile with `STATUS (5)` when window fills, at EOF, or on `BUSY (9)` / `BAD_OFFSET (6)` rollback.
4. `END (4)` (timeout 10 s) → verify `status == 0` and `expected_length == received_length == image.len()`.
5. `RESET (7)` (timeout 3 s) → device reboots and copies backup→app. Wait for `37d7:2f05` to disappear and normal `37d7:2502` (`0xFFA0`) to reappear, then verify `MainFirmwareVersion` via GPA6 `0x01`.
6. **Recovery:** On failure before `END`, send `ABORT (6)`. Because K6UP writes to a backup slot and only commits on `RESET` after `END` verification, interrupted transfers leave the active app intact.

#### Path B: Legacy MH HID Bootloader (`0483:5720`, Feature Reports, `hid_boot_command.exe`)
Used automatically if `37d7:2f05` does not appear within 5 s and `0483:5720` enumerates instead (older main firmware like `9.0.5.1` may use this path).

All commands use HID Feature Reports (`HIDIOCSFEATURE` / `HIDIOCGFEATURE`), 3 retries each:
1. **Set Address 0**: `SET_FEATURE` 9 bytes: `[0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]`
2. **Erase**: `SET_FEATURE` 5 bytes: `[0x04, file_size: u32_le]`
3. **Program**: Loop chunks of up to 60 (`0x3C`) bytes:
   `SET_FEATURE` 63 (`0x3F`) bytes: `[0x02, chunk_len: u8, 0x00, chunk[0..chunk_len], zero-pad]`
4. **Write Flag**: Compute **CRC-32/MPEG-2** (`poly=0x04C11DB7`, `init=0xFFFFFFFF`, MSB-first, no final XOR) over the raw file bytes.
   `SET_FEATURE` 13 (`0x0D`) bytes: `[0x03, 0xA5, 0xA5, 0xA5, 0xA5, crc32: u32_le, file_size: u32_le]`
5. **Verify**:
   - `Set Address 0` (`SET_FEATURE` `[0x01, 0..0]`, 9 bytes)
   - Loop `GET_FEATURE` Report ID `0x02` (63 bytes), compare `buf[3..3+chunk_len]` byte-for-byte with file
   - `GET_FEATURE` Report ID `0x03` (13 bytes), compare `buf[1..13]` with the 12-byte flag struct
6. **Reboot**: `SET_FEATURE` 5 bytes: `[0x05, 0xA5, 0xA5, 0xA5, 0xA5]`

---

### 4.2 RF (`Gamepad8208`) & 2.4 GHz Receiver Dongle (`Telink`, `ChipType=2`)

- **RF (`ChipRf=1`)**: Send GPA6 `0x1F` (`target=1`), then open `37d7:2502` UsagePage **`0xFFEF`**.
- **Dongle (`ChipDongle=6`)**: Skip `0x1F`, open `37d7:<dongle_pid>` UsagePage **`0xFFEE`**.

#### Image Validation
- Magic at offset `0x08..0x0C`: ASCII `"KNLT"` (`4B 4E 4C 54`).
- `source_bin_size = u32_le[24..28]` (must be `<= file.len()` and `>= 28`).
- `bin_crc = u32_le[source_bin_size - 4 .. source_bin_size]` (must not be `0x00000000` or `0xFFFFFFFF`).
- Append 16 bytes of `0xFF` padding after `source_bin_size`.

#### Wire Protocol (64-byte HID Output/Input Report, Report ID `0x05`)
Header: `[0x05, 0x02, payload_len, 0x00, payload...]` (zero-padded to 64 bytes).
Wait for an Input Report with `buf[0] == 0x05` after every write (stop-and-wait ACK).
If reply starts with `[0x05, 0x02, 0x03, 0x00, 0x06, 0xFF, err]`: `err == 0` → OTA Success, `err != 0` → OTA Fail.

1. **OTA Start**: `payload_len = 2`, `payload = [0x01, 0xFF]`
2. **OTA Data**: Pack up to 3 × 20-byte sub-packets per report (`payload_len = 20, 40, or 60`):
   - Each 20-byte sub-packet for 16-byte block `ota_index`:
     `[ota_index: u16_le, data[ota_index*16 .. ota_index*16+16], crc16_modbus: u16_le]`
   - `crc16_modbus`: reflected poly `0xA001`, init `0xFFFF` over the first 18 bytes.
   - Stop adding sub-packets once `(ota_index + 1) * 16 >= source_bin_size + 16` (matches `HidUpdater.cs:190`).
3. **OTA End**: Once no more data sub-packets remain:
   `last_idx = ota_index - 1`, `check = (65535 - last_idx + 1) as u16` (`wrapping_neg(last_idx)`):
   `payload_len = 6`, `payload = [0x02, 0xFF, last_idx: u16_le, check: u16_le]`.

---

### 4.3 SI Audio / HD Rumble MCU (`AC6951D8`, `ChipSi=2`, `ChipType=9`)

1. Send GPA6 `0x1F` (`target=2`), wait up to 5 s for `37d7:2f09` UsagePage `0xFFEF`, Usage `0x01`.
2. Compute **CRC16-CCITT** (`poly=0x1021`, `init=0x0000`, MSB-first) over raw `.bin` file.
3. All Output Reports: 64 bytes, Report ID `0xA1` (161), byte `[1]` = command.
   All Input Reports: 64 bytes, Report ID `0xA2` (162), byte `[1]` = command, `[2]` = status (`0` = OK), `[3..]` = body.
4. Sequence:
   - `START (1)`: `[0xA1, 0x01, file_size: u32_le, file_crc: u16_le, max_chunk(256): u16_le]` → read `accepted_chunk = body[1..3]` (clamped to `<= 256`).
   - `DATA (2)`: Split file into `accepted_chunk` chunks, and each chunk into `<= 54`-byte fragments:
     `[0xA1, 0x02, is_last_in_chunk(0/1), chunk_total: u16_le, offset: u32_le, frag_len: u8, payload[0..frag_len]]`.
     Wait for `DATA (2)` ACK after each fragment.
   - `VERIFY (3)`: `[0xA1, 0x03]` → submit verification.
   - `STATUS (4)`: Poll `[0xA1, 0x04]` every 200 ms (up to 60 s): `body[0]` = state (`5` = Success, `7` = Rebooting, `6` = Failed), `body[1]` = err, `body[2]` = progress %.
   - On error: send `ABORT (5)` (`[0xA1, 0x05]`).

---

## 5. Space Station 5 ↔ Flydigi-Engine Localhost Bridge Protocol

- **HTTP API**: `http://127.0.0.1:18757`
- **WebSocket**: `ws://127.0.0.1:18758` (subprotocols: `["gpa6.v1", "gpa6.ticket.<ticket>"]`)
- **CORS**: Must allow `https://space_station.flydigi.com` with headers `Authorization, Content-Type, X-Client-Name, X-Protocol-Version, X-Engine-Launch-Token, Idempotency-Key`.
- **Key Routes**:
  - `GET /api/engine/version` → `{ protocolVersion: 1, version: "5.0.2.12", engineProductVersion: "5.0.2.12", state: "running", accessToken: "<token>", capabilities: [...], engine: { version: "5.0.2.12", instanceId: "<uuid>" } }`
  - `GET /health` → `{ status: "ok" }`
  - `POST /api/engine/ws-ticket` `{ path }` → `{ ticket, expiresInSeconds }`
  - `WS /api/engine/status/stream` → `{ type, event_id, payload }`
  - `POST /api/device/controller/owner/{acquire,renew,release}` → `{ leaseId }`
  - `POST /api/firmware/batches`, `GET /api/firmware/batches?uid=...`, `GET /api/firmware/batches/:id`, `POST /api/firmware/batches/:id/{start,cancel}`, `WS /api/firmware/batches/:id/stream`
  - `POST /api/firmware/upgrade`, `WS /api/firmware/upgrade/:id/stream`

---

## 6. Flydigi V2 (`37d7:2501`, Report ID `0x03`) & Classic V1 (`0x05` DInput)

### 6.1 Flydigi V2 (`Apex 5`, `Direwolf 4`)
- Uses the same 32-byte `5A A5` GPA6 command framing wrapped with leading HID Report ID `0x03` (`33` bytes total on the wire).
- `connection_mode` in `0x01` reports `1` for USB wired and `2` for 2.4 GHz receiver (normalized to `0 = USB`, `1 = Dongle` by the daemon).
- Battery uses 20% steps (`0..=5`, or `100%` when `charge_state == 2`).
- Live 4-motor rumble: `[0x03, 0x5A, 0xA5, 0x12, 0x06, low, high, lt, rt, ...]` (unchecksummed).
- Live ForceAdapt trigger effect: `[0x03, 0x5A, 0xA5, 0x51, 10, 1, side, mode, p1..p5, ...]`.

### 6.2 Classic V1 (`Apex 2/3/4`, `Vader 2/3/4`, `Direwolf 1/2/3`, `Dune Fox`)
- Uses DInput vendor HID interface (`0xFFA0`) with Output Report ID `0x05` and 32-byte Input Report ID `0x04`.
- **Device info (`0xEC`)**: send `[0x05, 0xEC, 0..]` → reply has tag `buf[15] == 0xEC`, `device_id = buf[3]`, `active_slot = buf[4]`, MAC `buf[5..9]`, BCD firmware `buf[9..11]` (`n5.n4.n3.n2`), battery `buf[11]` (direct `0..=100%`), wired `buf[13] == 1`.
- **Onboard config blob (`790B` V3.0 / `840B` read, `830B` write cap V3.1)**:
  - Read: `[0x05, 0xEB, slot]` → 79 or 84 chunks with `buf[15] == 0xEB`, `pkg_idx = buf[3]`, 10-byte payload at `buf[5..15]`.
  - Write: `[0x05, 0xEA, chunk_count, 0xA0, slot]` (wait for `buf[15] == 0xEA`), then chunks `[0x05, 0x22, data[10], 0xA0, pkg_idx]` (wait for `buf[15] == 0x22 && buf[3] == pkg_idx`). Writes cap at 83 packages (`830B`) so bytes `830..840` (factory calibration/metadata) are never overwritten.
  - Note: parsers must dispatch `buf[15]` before checking `buf[3] == 0x50`, because chunk index `80` (`0x50`) in V3.1 transfers shares byte value `0x50`.
- **RGB LED blob (`500B`, 50 × 10B chunks)**: Read `0xE5`, start write `0xE7`, write chunks `0x33`.
- **Flash commit & slot switch (`0x50`)**:
  - Slot switch: `[0x05, 0x50, 0x05, slot, sum]`
  - Persist to flash: read random token `[0x05, 0x50, 0x02, slot, sum]` → `[0x05, 0x50, 0x03, rand_hi, rand_lo, sum]`.
- **Live rumble (`0x0F`) & Apex 4 ForceAdapt (`0xA0`)**:
  - Rumble: `[0x05, 0x0F, low, high, lt, rt]`
  - Apex 4 trigger (RAM-only `apply=0`): `[0x05, 0xA0, 0x01, 0x00, side, mode, p1..p5]`
- **Safety firewall**: Opcodes `0xF4`, `0xF5`, and `0xF6` (flash/bootloader erase/write) are rejected by `validate_safe_v1_command` before any HID write occurs.
