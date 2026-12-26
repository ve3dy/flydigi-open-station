//! Verified checksum & CRC routines matching Flydigi firmware & updater binaries.

/// Modbus CRC-16 (reflected polynomial 0xA001, init 0xFFFF, no final XOR).
/// Used by Telink TLSR8208 (`HidUpdater.Crc16`) for RF and Dongle OTA sub-packets.
pub fn crc16_modbus(data: &[u8]) -> u16 {
    let mut crc: u16 = 0xFFFF;
    for &b in data {
        let mut x = b as u16;
        for _ in 0..8 {
            let lsb = (crc ^ x) & 1;
            crc >>= 1;
            if lsb != 0 {
                crc ^= 0xA001;
            }
            x >>= 1;
        }
    }
    crc
}

/// CRC16-CCITT (MSB-first polynomial 0x1021, configurable initial value, no final XOR).
/// - `init = 0x0000`: JieLi AC6951D8 (`JieliHidOtaProtocol.Crc16Ccitt`)
/// - `init = 0xFFFF`: GPA6 XMUL/LGHT/Global RAM envelope checksums
pub fn crc16_ccitt(data: &[u8], init: u16) -> u16 {
    let mut crc = init;
    for &b in data {
        crc ^= (b as u16) << 8;
        for _ in 0..8 {
            if (crc & 0x8000) != 0 {
                crc = (crc << 1) ^ 0x1021;
            } else {
                crc <<= 1;
            }
        }
    }
    crc
}

/// CRC-32/MPEG-2 (MSB-first polynomial 0x04C11DB7, init 0xFFFFFFFF, no reflection, no final XOR).
/// Used by legacy MegaHunt `hid_boot_command.exe` (`0x0483:0x5720`) for flag verification.
pub fn crc32_mpeg2(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &b in data {
        crc ^= (b as u32) << 24;
        for _ in 0..8 {
            if (crc & 0x8000_0000) != 0 {
                crc = (crc << 1) ^ 0x04C1_1DB7;
            } else {
                crc <<= 1;
            }
        }
    }
    crc
}

/// Standard reflected IEEE CRC-32 (`zlib.crc32`, poly 0xEDB88320, init 0xFFFFFFFF, xorout 0xFFFFFFFF).
/// Used by GPA6 `0xA3` / `0xA4` RAM block transfers.
pub fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}
