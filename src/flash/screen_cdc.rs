//! Flydigi Apex 6 Screen Bootloader (`ffaa:5555`) USB CDC Serial OTA updater (`OtaNewUpdater`).

use crate::error::{FlydigiError, Result};
use crate::flash::find_normal_controller_hid;
use crate::hid::{LinuxHidTransport, enumerate_hidraw};
use crate::protocol::screen::{SCREEN_FRAME_BYTES, SCREEN_MAX_FRAMES};
use crate::protocol::{APEX6_PID, ChipModule, FLYDIGI_VID, Gpa6Client, USAGE_PAGE_PRIVATE};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const SCREEN_CDC_VID: u16 = 0xFFAA;
pub const SCREEN_CDC_PID: u16 = 0x5555;
pub const ERASE_SECTOR_SIZE: usize = 4096;
pub const WRITE_CHUNK_LEN: usize = 55;

pub const PROGRAM_MAX_SIZE: usize = 716_800;
pub const SYS_PIC_SPLIT_FIRST_END: usize = 655_360;
pub const SYS_PIC_SPLIT_SECOND_START: usize = 1_331_200;

pub const CMD_GET_BASE_ADDR: u8 = 0x01;
pub const CMD_ERASE_SECTOR: u8 = 0x03;
pub const CMD_WRITE_DATA: u8 = 0x05;
pub const CMD_RESET_DEVICE: u8 = 0x09;
pub const CMD_PIC_GET_BASE_ADDR: u8 = 0x0B;
pub const CMD_PIC_RESET_DEVICE: u8 = 0x0C;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
pub enum ScreenUpgradeType {
    Program = 0,
    SysPic = 1,
    CustomPic = 2,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
pub enum ScreenUpgradePicType {
    None = 0,
    Gif = 1,
    Png = 2,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenUploadResult {
    pub upgrade_type: ScreenUpgradeType,
    pub base_addr: u32,
    pub bytes_written: usize,
    pub sectors_erased: usize,
    pub crc32: u32,
}

const IEEE_CRC32_TABLE: [u32; 256] = {
    let mut table = [0u32; 256];
    let mut i = 0usize;
    while i < 256 {
        let mut c = i as u32;
        let mut j = 0;
        while j < 8 {
            if (c & 1) != 0 {
                c = 0xEDB8_8320 ^ (c >> 1);
            } else {
                c >>= 1;
            }
            j += 1;
        }
        table[i] = c;
        i += 1;
    }
    table
};

/// Non-standard `OtaNewUpdater` CRC-32 (`AppOtasCrcCal` / `Crc32CalByByte`).
///
/// Uses the reflected IEEE 802.3 lookup table (`0xEDB88320`), signed 32-bit truncating division
/// (`crc / 256`), and NO final XOR.
pub fn app_otas_crc32(data: &[u8]) -> u32 {
    let mut crc: i32 = 0;
    for &b in data {
        let idx = (((crc / 256) ^ (b as i32)) & 0xFF) as usize;
        crc = crc.wrapping_shl(8) ^ (IEEE_CRC32_TABLE[idx] as i32);
    }
    crc as u32
}

pub trait SerialTransport: Send {
    fn write_all(&mut self, data: &[u8]) -> Result<()>;
    fn read_exact_timeout(&mut self, buf: &mut [u8], timeout: Duration) -> Result<()>;
    fn drain(&mut self) -> Result<()>;
}

/// Pure-`libc` Linux USB CDC ACM serial transport (921600 8N1 raw, DTR+RTS asserted).
pub struct LinuxCdcSerial {
    file: File,
    path: PathBuf,
}

impl LinuxCdcSerial {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref().to_path_buf();
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NOCTTY | libc::O_NONBLOCK)
            .open(&path)?;

        let fd = file.as_raw_fd();
        unsafe {
            let mut tio: libc::termios = std::mem::zeroed();
            if libc::tcgetattr(fd, &mut tio) != 0 {
                return Err(FlydigiError::Io(std::io::Error::last_os_error()));
            }
            libc::cfmakeraw(&mut tio);
            if libc::cfsetispeed(&mut tio, libc::B921600) != 0
                || libc::cfsetospeed(&mut tio, libc::B921600) != 0
            {
                return Err(FlydigiError::Io(std::io::Error::last_os_error()));
            }
            tio.c_cflag &= !(libc::CSIZE | libc::PARENB | libc::CSTOPB | libc::CRTSCTS);
            tio.c_cflag |= libc::CS8 | libc::CREAD | libc::CLOCAL;
            tio.c_cc[libc::VMIN] = 0;
            tio.c_cc[libc::VTIME] = 0;

            if libc::tcsetattr(fd, libc::TCSANOW, &tio) != 0 {
                return Err(FlydigiError::Io(std::io::Error::last_os_error()));
            }
            libc::tcflush(fd, libc::TCIOFLUSH);

            let mut modem: libc::c_int = 0;
            if libc::ioctl(fd, libc::TIOCMGET, &mut modem) == 0 {
                modem |= libc::TIOCM_DTR | libc::TIOCM_RTS;
                let _ = libc::ioctl(fd, libc::TIOCMSET, &modem);
            }
        }

        Ok(Self { file, path })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl SerialTransport for LinuxCdcSerial {
    fn write_all(&mut self, data: &[u8]) -> Result<()> {
        let fd = self.file.as_raw_fd();
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut written = 0;
        while written < data.len() {
            match self.file.write(&data[written..]) {
                Ok(0) => {
                    return Err(FlydigiError::Io(std::io::Error::new(
                        std::io::ErrorKind::WriteZero,
                        "serial port closed during write",
                    )));
                }
                Ok(n) => written += n,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    let rem = deadline.saturating_duration_since(Instant::now());
                    if rem.is_zero() {
                        return Err(FlydigiError::Timeout(format!(
                            "serial write timeout on {}",
                            self.path.display()
                        )));
                    }
                    let mut pfd = libc::pollfd {
                        fd,
                        events: libc::POLLOUT,
                        revents: 0,
                    };
                    let ms = rem.as_millis().min(i32::MAX as u128) as libc::c_int;
                    let rc = unsafe { libc::poll(&mut pfd, 1, ms) };
                    if rc < 0 {
                        let err = std::io::Error::last_os_error();
                        if err.kind() == std::io::ErrorKind::Interrupted {
                            continue;
                        }
                        return Err(FlydigiError::Io(err));
                    }
                }
                Err(e) => return Err(FlydigiError::Io(e)),
            }
        }
        Ok(())
    }

    fn read_exact_timeout(&mut self, buf: &mut [u8], timeout: Duration) -> Result<()> {
        let fd = self.file.as_raw_fd();
        let deadline = Instant::now() + timeout;
        let mut filled = 0;
        while filled < buf.len() {
            let rem = deadline.saturating_duration_since(Instant::now());
            if rem.is_zero() {
                return Err(FlydigiError::Timeout(format!(
                    "serial read timeout on {} ({filled}/{} bytes)",
                    self.path.display(),
                    buf.len()
                )));
            }
            let mut pfd = libc::pollfd {
                fd,
                events: libc::POLLIN,
                revents: 0,
            };
            let ms = rem.as_millis().min(i32::MAX as u128) as libc::c_int;
            let rc = unsafe { libc::poll(&mut pfd, 1, ms) };
            if rc < 0 {
                let err = std::io::Error::last_os_error();
                if err.kind() == std::io::ErrorKind::Interrupted {
                    continue;
                }
                return Err(FlydigiError::Io(err));
            }
            if rc == 0 {
                continue;
            }
            if (pfd.revents & (libc::POLLERR | libc::POLLHUP | libc::POLLNVAL)) != 0
                && (pfd.revents & libc::POLLIN) == 0
            {
                return Err(FlydigiError::Io(std::io::Error::new(
                    std::io::ErrorKind::BrokenPipe,
                    format!("serial device disconnected: {}", self.path.display()),
                )));
            }
            match self.file.read(&mut buf[filled..]) {
                Ok(0) => {
                    return Err(FlydigiError::Io(std::io::Error::new(
                        std::io::ErrorKind::UnexpectedEof,
                        format!("EOF reading {}", self.path.display()),
                    )));
                }
                Ok(n) => filled += n,
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::Interrupted
                    ) =>
                {
                    continue;
                }
                Err(e) => return Err(FlydigiError::Io(e)),
            }
        }
        Ok(())
    }

    fn drain(&mut self) -> Result<()> {
        let mut scratch = [0u8; 256];
        for _ in 0..32 {
            match self.file.read(&mut scratch) {
                Ok(0) => break,
                Ok(_) => continue,
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => break,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(FlydigiError::Io(e)),
            }
        }
        Ok(())
    }
}

#[derive(Default)]
pub struct MockSerialState {
    pub written_packets: Vec<Vec<u8>>,
    pub read_queue: VecDeque<u8>,
    #[allow(clippy::type_complexity)]
    pub on_write: Option<Box<dyn FnMut(&[u8], &mut VecDeque<u8>) + Send>>,
}

#[derive(Clone, Default)]
pub struct MockSerialTransport {
    state: Arc<Mutex<MockSerialState>>,
}

impl MockSerialTransport {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn state(&self) -> Arc<Mutex<MockSerialState>> {
        Arc::clone(&self.state)
    }
}

impl SerialTransport for MockSerialTransport {
    fn write_all(&mut self, data: &[u8]) -> Result<()> {
        let mut st = self.state.lock().unwrap();
        st.written_packets.push(data.to_vec());
        if let Some(mut handler) = st.on_write.take() {
            handler(data, &mut st.read_queue);
            st.on_write = Some(handler);
        }
        Ok(())
    }

    fn read_exact_timeout(&mut self, buf: &mut [u8], _timeout: Duration) -> Result<()> {
        let mut st = self.state.lock().unwrap();
        if st.read_queue.len() < buf.len() {
            return Err(FlydigiError::Timeout(format!(
                "mock serial underflow (need {}, have {})",
                buf.len(),
                st.read_queue.len()
            )));
        }
        for slot in buf.iter_mut() {
            *slot = st.read_queue.pop_front().unwrap();
        }
        Ok(())
    }

    fn drain(&mut self) -> Result<()> {
        self.state.lock().unwrap().read_queue.clear();
        Ok(())
    }
}

/// Scan `/sys/class/tty/ttyACM*` for the Flydigi screen bootloader (`ffaa:5555`).
pub fn find_screen_cdc_port() -> Result<PathBuf> {
    let entries = match fs::read_dir("/sys/class/tty") {
        Ok(e) => e,
        Err(e) => return Err(FlydigiError::Io(e)),
    };

    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if !name_str.starts_with("ttyACM") {
            continue;
        }
        let dev_dir = entry.path().join("device");
        let Ok(canon) = fs::canonicalize(&dev_dir) else {
            continue;
        };
        if let Some((vid, pid)) = read_usb_vid_pid_ancestors(&canon)
            && vid == SCREEN_CDC_VID
            && pid == SCREEN_CDC_PID
        {
            return Ok(PathBuf::from("/dev").join(name_str.as_ref()));
        }
    }

    Err(FlydigiError::DeviceNotFound(format!(
        "Flydigi screen CDC bootloader ({SCREEN_CDC_VID:04x}:{SCREEN_CDC_PID:04x}) not found on /dev/ttyACM*"
    )))
}

fn read_usb_vid_pid_ancestors(start: &Path) -> Option<(u16, u16)> {
    let mut cur = Some(start);
    for _ in 0..4 {
        let dir = cur?;
        let vid_path = dir.join("idVendor");
        let pid_path = dir.join("idProduct");
        if vid_path.exists() && pid_path.exists() {
            let vid = u16::from_str_radix(fs::read_to_string(vid_path).ok()?.trim(), 16).ok()?;
            let pid = u16::from_str_radix(fs::read_to_string(pid_path).ok()?.trim(), 16).ok()?;
            return Some((vid, pid));
        }
        cur = dir.parent();
    }
    None
}

pub struct ScreenCdcUpdater<S: SerialTransport> {
    serial: S,
    timeout: Duration,
}

impl<S: SerialTransport> ScreenCdcUpdater<S> {
    pub fn new(serial: S) -> Self {
        Self {
            serial,
            timeout: Duration::from_secs(5),
        }
    }

    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    pub fn into_inner(self) -> S {
        self.serial
    }

    pub fn get_base_addr(
        &mut self,
        upgrade_type: ScreenUpgradeType,
        pic_type: ScreenUpgradePicType,
        pic_num: u8,
        frame_rate: u8,
        is_restore_default: bool,
    ) -> Result<u32> {
        let cmd = if upgrade_type == ScreenUpgradeType::CustomPic {
            CMD_PIC_GET_BASE_ADDR
        } else {
            CMD_GET_BASE_ADDR
        };

        let mut req = Vec::with_capacity(7);
        req.push(cmd);
        if upgrade_type == ScreenUpgradeType::CustomPic {
            req.extend_from_slice(&4u16.to_le_bytes());
            req.push(pic_type as u8);
            req.push(pic_num);
            req.push(frame_rate);
            req.push(u8::from(is_restore_default));
        } else {
            req.extend_from_slice(&0u16.to_le_bytes());
        }

        self.serial.drain()?;
        self.serial.write_all(&req)?;

        let mut reply = [0u8; 8];
        self.serial.read_exact_timeout(&mut reply, self.timeout)?;
        if reply[0] != 0 || reply[1] != cmd {
            return Err(FlydigiError::Protocol(format!(
                "screen CDC get_base_addr (0x{cmd:02X}) failed: {:02x?}",
                reply
            )));
        }
        Ok(u32::from_le_bytes([reply[4], reply[5], reply[6], reply[7]]))
    }

    pub fn erase_sector(&mut self, addr: u32) -> Result<u32> {
        // OtaNewUpdater quirk: length field is 6 while payload is the 4-byte LE address.
        let mut req = [0u8; 7];
        req[0] = CMD_ERASE_SECTOR;
        req[1..3].copy_from_slice(&6u16.to_le_bytes());
        req[3..7].copy_from_slice(&addr.to_le_bytes());

        self.serial.write_all(&req)?;

        let mut reply = [0u8; 8];
        self.serial.read_exact_timeout(&mut reply, self.timeout)?;
        let reply_addr = u32::from_le_bytes([reply[4], reply[5], reply[6], reply[7]]);
        if reply[0] != 0 || reply[1] != CMD_ERASE_SECTOR || reply_addr != addr {
            return Err(FlydigiError::Protocol(format!(
                "screen CDC erase_sector 0x{addr:08X} failed: {:02x?}",
                reply
            )));
        }
        Ok(reply_addr)
    }

    pub fn write_data(&mut self, addr: u32, chunk: &[u8]) -> Result<()> {
        if chunk.is_empty() || chunk.len() > WRITE_CHUNK_LEN {
            return Err(FlydigiError::Protocol(format!(
                "invalid screen CDC write chunk len {} (expected 1..={WRITE_CHUNK_LEN})",
                chunk.len()
            )));
        }
        // OtaNewUpdater quirk: length field is 9 + chunk.len() while payload is addr(4) + len(2) + chunk.
        let wire_len = (9 + chunk.len()) as u16;
        let chunk_len = chunk.len() as u16;

        let mut req = Vec::with_capacity(9 + chunk.len());
        req.push(CMD_WRITE_DATA);
        req.extend_from_slice(&wire_len.to_le_bytes());
        req.extend_from_slice(&addr.to_le_bytes());
        req.extend_from_slice(&chunk_len.to_le_bytes());
        req.extend_from_slice(chunk);

        self.serial.write_all(&req)?;

        let mut reply = [0u8; 10];
        self.serial.read_exact_timeout(&mut reply, self.timeout)?;
        let reply_addr = u32::from_le_bytes([reply[4], reply[5], reply[6], reply[7]]);
        let reply_len = u16::from_le_bytes([reply[8], reply[9]]);
        if reply[0] != 0
            || reply[1] != CMD_WRITE_DATA
            || reply_addr != addr
            || reply_len != chunk_len
        {
            return Err(FlydigiError::Protocol(format!(
                "screen CDC write_data 0x{addr:08X} ({chunk_len}B) failed: {:02x?}",
                reply
            )));
        }
        Ok(())
    }

    pub fn reset_device(
        &mut self,
        upgrade_type: ScreenUpgradeType,
        total_len: u32,
        crc32: u32,
    ) -> Result<()> {
        let cmd = if upgrade_type == ScreenUpgradeType::CustomPic {
            CMD_PIC_RESET_DEVICE
        } else {
            CMD_RESET_DEVICE
        };

        let mut req = [0u8; 11];
        req[0] = cmd;
        req[1..3].copy_from_slice(&8u16.to_le_bytes());
        req[3..7].copy_from_slice(&total_len.to_le_bytes());
        req[7..11].copy_from_slice(&crc32.to_le_bytes());

        self.serial.write_all(&req)?;

        let mut reply = [0u8; 2];
        self.serial.read_exact_timeout(&mut reply, self.timeout)?;
        if reply[0] != 0 || reply[1] != cmd {
            return Err(FlydigiError::Protocol(format!(
                "screen CDC reset (0x{cmd:02X}) failed: {:02x?}",
                reply
            )));
        }
        Ok(())
    }

    /// Upload custom `160×80` LVGL RGB565 frames (PNG or GIF) via `CUSTOM_PIC` (`0x0B`/`0x0C`).
    pub fn upload_custom_animation(
        &mut self,
        frames: &[Vec<u8>],
        frame_interval_ms: u16,
        is_restore_default: bool,
        mut on_progress: impl FnMut(f64, &str),
    ) -> Result<ScreenUploadResult> {
        if !is_restore_default && frames.is_empty() {
            return Err(FlydigiError::InvalidImage(
                "at least one LVGL frame is required".into(),
            ));
        }
        if frames.len() > SCREEN_MAX_FRAMES {
            return Err(FlydigiError::InvalidImage(format!(
                "too many screen frames ({} > {SCREEN_MAX_FRAMES})",
                frames.len()
            )));
        }
        for (i, frame) in frames.iter().enumerate() {
            if frame.len() != SCREEN_FRAME_BYTES {
                return Err(FlydigiError::InvalidImage(format!(
                    "frame {i} length {} != {SCREEN_FRAME_BYTES}",
                    frame.len()
                )));
            }
        }

        let pic_type = if frames.is_empty() {
            ScreenUpgradePicType::None
        } else if frames.len() > 1 {
            ScreenUpgradePicType::Gif
        } else {
            ScreenUpgradePicType::Png
        };
        let pic_num = frames.len() as u8;
        let frame_rate = (frame_interval_ms.clamp(1, 2500) / 10).clamp(1, 250) as u8;

        on_progress(0.02, "Querying screen flash base address");
        let base_addr = self.get_base_addr(
            ScreenUpgradeType::CustomPic,
            pic_type,
            pic_num,
            frame_rate,
            is_restore_default,
        )?;

        let mut payload = Vec::with_capacity(frames.len() * SCREEN_FRAME_BYTES);
        for f in frames {
            payload.extend_from_slice(f);
        }

        let sectors_erased = payload.len().div_ceil(ERASE_SECTOR_SIZE);
        for s in 0..sectors_erased {
            let addr = base_addr.wrapping_add((s * ERASE_SECTOR_SIZE) as u32);
            self.erase_sector(addr)?;
            let frac = 0.05 + 0.15 * ((s + 1) as f64 / sectors_erased.max(1) as f64);
            on_progress(frac, &format!("Erasing sector {}/{sectors_erased}", s + 1));
        }

        let total_chunks = payload.len().div_ceil(WRITE_CHUNK_LEN);
        for (idx, chunk) in payload.chunks(WRITE_CHUNK_LEN).enumerate() {
            let addr = base_addr.wrapping_add((idx * WRITE_CHUNK_LEN) as u32);
            self.write_data(addr, chunk)?;
            if idx % 32 == 0 || idx + 1 == total_chunks {
                let frac = 0.20 + 0.75 * ((idx + 1) as f64 / total_chunks.max(1) as f64);
                on_progress(frac, &format!("Writing chunk {}/{total_chunks}", idx + 1));
            }
        }

        let crc32 = app_otas_crc32(&payload);
        on_progress(0.97, "Finalizing screen animation and resetting");
        self.reset_device(ScreenUpgradeType::CustomPic, payload.len() as u32, crc32)?;
        on_progress(1.0, "Screen animation upload complete");

        Ok(ScreenUploadResult {
            upgrade_type: ScreenUpgradeType::CustomPic,
            base_addr,
            bytes_written: payload.len(),
            sectors_erased,
            crc32,
        })
    }

    /// Flash a screen firmware or `K6FRK` system resource image (`PROGRAM` `< 716_800` B, or
    /// `SYS_PIC` split `0..655_360` + `1_331_200..EOF`).
    pub fn flash_screen_firmware(
        &mut self,
        image: &[u8],
        mut on_progress: impl FnMut(f64, &str),
    ) -> Result<ScreenUploadResult> {
        if image.is_empty() {
            return Err(FlydigiError::InvalidImage(
                "screen firmware image is empty".into(),
            ));
        }

        let is_program = image.len() < PROGRAM_MAX_SIZE;
        let upgrade_type = if is_program {
            ScreenUpgradeType::Program
        } else {
            ScreenUpgradeType::SysPic
        };

        on_progress(0.02, "Querying screen bootloader base address");
        let base_addr =
            self.get_base_addr(upgrade_type, ScreenUpgradePicType::None, 0, 0, false)?;

        let regions: Vec<(usize, &[u8])> = if is_program {
            vec![(0, image)]
        } else {
            let mut r = Vec::with_capacity(2);
            let first_end = SYS_PIC_SPLIT_FIRST_END.min(image.len());
            r.push((0, &image[..first_end]));
            if image.len() > SYS_PIC_SPLIT_SECOND_START {
                r.push((
                    SYS_PIC_SPLIT_SECOND_START,
                    &image[SYS_PIC_SPLIT_SECOND_START..],
                ));
            }
            r
        };

        let total_sectors: usize = regions
            .iter()
            .map(|(_, data)| data.len().div_ceil(ERASE_SECTOR_SIZE))
            .sum();
        let total_chunks: usize = regions
            .iter()
            .map(|(_, data)| data.len().div_ceil(WRITE_CHUNK_LEN))
            .sum();

        let mut erased = 0usize;
        for &(offset, data) in &regions {
            let count = data.len().div_ceil(ERASE_SECTOR_SIZE);
            for s in 0..count {
                let addr = base_addr.wrapping_add((offset + s * ERASE_SECTOR_SIZE) as u32);
                self.erase_sector(addr)?;
                erased += 1;
                let frac = 0.05 + 0.15 * (erased as f64 / total_sectors.max(1) as f64);
                on_progress(frac, &format!("Erasing sector {erased}/{total_sectors}"));
            }
        }

        let mut written_chunks = 0usize;
        let mut bytes_written = 0usize;
        let mut crc_buf = Vec::new();
        for &(offset, data) in &regions {
            crc_buf.extend_from_slice(data);
            for (i, chunk) in data.chunks(WRITE_CHUNK_LEN).enumerate() {
                let addr = base_addr.wrapping_add((offset + i * WRITE_CHUNK_LEN) as u32);
                self.write_data(addr, chunk)?;
                written_chunks += 1;
                bytes_written += chunk.len();
                if written_chunks % 32 == 0 || written_chunks == total_chunks {
                    let frac = 0.20 + 0.75 * (written_chunks as f64 / total_chunks.max(1) as f64);
                    on_progress(
                        frac,
                        &format!("Writing chunk {written_chunks}/{total_chunks}"),
                    );
                }
            }
        }

        let crc32 = app_otas_crc32(&crc_buf);
        on_progress(0.97, "Verifying CRC and resetting screen MCU");
        self.reset_device(upgrade_type, bytes_written as u32, crc32)?;
        on_progress(1.0, "Screen firmware flash complete");

        Ok(ScreenUploadResult {
            upgrade_type,
            base_addr,
            bytes_written,
            sectors_erased: total_sectors,
            crc32,
        })
    }
}

fn wait_for_screen_cdc_port(timeout: Duration) -> Result<PathBuf> {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if let Ok(port) = find_screen_cdc_port() {
            return Ok(port);
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    Err(FlydigiError::DeviceNotFound(format!(
        "timed out waiting for screen CDC bootloader ({SCREEN_CDC_VID:04x}:{SCREEN_CDC_PID:04x})"
    )))
}

fn wait_for_controller_return(timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if let Ok(devs) = enumerate_hidraw(Some(FLYDIGI_VID))
            && devs.iter().any(|d| {
                d.pid == APEX6_PID && d.descriptor.has_usage_page(USAGE_PAGE_PRIVATE)
            })
        {
            return true;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    false
}

/// Live hardware orchestration: enter Screen Upgrade Mode via GPA6 `0x1F` target `4`,
/// wait up to 15s for `ffaa:5555` `/dev/ttyACM*`, upload custom animation, and wait for
/// the controller to return to normal HID mode.
pub fn execute_live_screen_upload<F: FnMut(f64, &str)>(
    frames: &[Vec<u8>],
    frame_interval_ms: u16,
    is_restore_default: bool,
    mut on_progress: F,
) -> Result<ScreenUploadResult> {
    if find_screen_cdc_port().is_err() {
        let ctrl = find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(ctrl)?;
        let mut client = Gpa6Client::new(&mut tr);
        on_progress(0.01, "Entering Screen Upgrade Mode (GPA6 0x1F target 4)");
        client.send_enter_upgrade_mode(ChipModule::Screen)?;
        drop(tr);
        std::thread::sleep(Duration::from_millis(300));
    }

    on_progress(0.02, "Waiting for screen CDC port (ffaa:5555)");
    let port = wait_for_screen_cdc_port(Duration::from_secs(15))?;
    let serial = LinuxCdcSerial::open(&port)?;
    let mut updater = ScreenCdcUpdater::new(serial);
    let result = updater.upload_custom_animation(
        frames,
        frame_interval_ms,
        is_restore_default,
        |p, msg| on_progress(0.05 + p * 0.90, msg),
    )?;
    drop(updater);

    on_progress(0.96, "Waiting for controller to return to normal mode");
    let _ = wait_for_controller_return(Duration::from_secs(15));
    on_progress(1.0, "Screen upload finished");
    Ok(result)
}

/// Live hardware orchestration for flashing a screen firmware or `K6FRK` system picture image.
pub fn execute_live_screen_firmware_flash<F: FnMut(f64, &str)>(
    image: &[u8],
    mut on_progress: F,
) -> Result<ScreenUploadResult> {
    if find_screen_cdc_port().is_err() {
        let ctrl = find_normal_controller_hid()?;
        let mut tr = LinuxHidTransport::open(ctrl)?;
        let mut client = Gpa6Client::new(&mut tr);
        on_progress(0.01, "Entering Screen Upgrade Mode (GPA6 0x1F target 4)");
        client.send_enter_upgrade_mode(ChipModule::Screen)?;
        drop(tr);
        std::thread::sleep(Duration::from_millis(300));
    }

    on_progress(0.02, "Waiting for screen CDC port (ffaa:5555)");
    let port = wait_for_screen_cdc_port(Duration::from_secs(15))?;
    let serial = LinuxCdcSerial::open(&port)?;
    let mut updater = ScreenCdcUpdater::new(serial);
    let result = updater.flash_screen_firmware(image, |p, msg| {
        on_progress(0.05 + p * 0.90, msg);
    })?;
    drop(updater);

    on_progress(0.96, "Waiting for controller to return to normal mode");
    let _ = wait_for_controller_return(Duration::from_secs(15));
    on_progress(1.0, "Screen firmware flash finished");
    Ok(result)
}
