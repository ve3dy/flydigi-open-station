pub mod descriptor;

use crate::error::{FlydigiError, Result};
use descriptor::{ParsedDescriptor, parse_report_descriptor};
use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub struct HidDeviceInfo {
    pub path: PathBuf,
    pub vid: u16,
    pub pid: u16,
    pub name: String,
    pub phys: String,
    pub uniq: String,
    pub descriptor: ParsedDescriptor,
}

impl HidDeviceInfo {
    /// Physical USB topology prefix (e.g. `usb-0000:0a:00.0-4` stripped of `/inputN`).
    pub fn usb_port_id(&self) -> &str {
        self.phys.split('/').next().unwrap_or(&self.phys)
    }
}

pub trait HidTransport: Send {
    fn info(&self) -> &HidDeviceInfo;
    fn write_report(&mut self, data: &[u8]) -> Result<usize>;
    fn read_report(&mut self, buf: &mut [u8], timeout: Duration) -> Result<Option<usize>>;
    fn send_feature_report(&mut self, data: &[u8]) -> Result<usize>;
    fn get_feature_report(&mut self, report_id: u8, len: usize) -> Result<Vec<u8>>;
    fn drain(&mut self) -> Result<()> {
        let mut scratch = [0u8; 128];
        while self
            .read_report(&mut scratch, Duration::from_millis(5))?
            .is_some()
        {}
        Ok(())
    }
}

pub fn enumerate_hidraw(vid_filter: Option<u16>) -> Result<Vec<HidDeviceInfo>> {
    let mut devices = Vec::new();
    let entries = match fs::read_dir("/sys/class/hidraw") {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(devices),
        Err(e) => return Err(e.into()),
    };

    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.starts_with("hidraw") {
            continue;
        }
        let sys_dev = entry.path().join("device");
        let Ok(uevent) = fs::read_to_string(sys_dev.join("uevent")) else {
            continue;
        };
        let Some((vid, pid)) = parse_hid_id(&uevent) else {
            continue;
        };
        if let Some(wanted) = vid_filter
            && vid != wanted
        {
            continue;
        }
        let hid_name = extract_kv(&uevent, "HID_NAME").unwrap_or_default();
        let hid_phys = extract_kv(&uevent, "HID_PHYS").unwrap_or_default();
        let hid_uniq = extract_kv(&uevent, "HID_UNIQ").unwrap_or_default();
        let desc_bytes = fs::read(sys_dev.join("report_descriptor")).unwrap_or_default();
        let descriptor = parse_report_descriptor(&desc_bytes);

        devices.push(HidDeviceInfo {
            path: PathBuf::from("/dev").join(&name),
            vid,
            pid,
            name: hid_name,
            phys: hid_phys,
            uniq: hid_uniq,
            descriptor,
        });
    }

    devices.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(devices)
}

fn parse_hid_id(uevent: &str) -> Option<(u16, u16)> {
    let val = extract_kv(uevent, "HID_ID")?;
    let mut parts = val.split(':');
    let _bus = parts.next()?;
    let vid = u16::from_str_radix(parts.next()?, 16).ok()?;
    let pid = u16::from_str_radix(parts.next()?, 16).ok()?;
    Some((vid, pid))
}

fn extract_kv(uevent: &str, key: &str) -> Option<String> {
    let prefix = format!("{key}=");
    for line in uevent.lines() {
        if let Some(rest) = line.strip_prefix(&prefix) {
            return Some(rest.trim().to_string());
        }
    }
    None
}

const fn hidraw_iowr(nr: u8, len: usize) -> libc::Ioctl {
    ((3u64 << 30) | ((len as u64) << 16) | ((b'H' as u64) << 8) | (nr as u64)) as libc::Ioctl
}

const USBDEVFS_RESET: libc::Ioctl = (((b'U' as u64) << 8) | 20) as libc::Ioctl;

/// Resolve the underlying `/dev/bus/usb/BBB/DDD` character device node for a `/dev/hidrawN` path.
pub fn usb_devnode_for_hidraw(hidraw_path: &Path) -> Option<PathBuf> {
    let name = hidraw_path.file_name()?.to_str()?;
    let sys_dev = fs::canonicalize(Path::new("/sys/class/hidraw").join(name).join("device")).ok()?;
    for ancestor in sys_dev.ancestors() {
        let bus_path = ancestor.join("busnum");
        let dev_path = ancestor.join("devnum");
        if bus_path.is_file() && dev_path.is_file() {
            let bus: u32 = fs::read_to_string(bus_path).ok()?.trim().parse().ok()?;
            let dev: u32 = fs::read_to_string(dev_path).ok()?.trim().parse().ok()?;
            return Some(PathBuf::from(format!("/dev/bus/usb/{bus:03}/{dev:03}")));
        }
    }
    None
}

/// Issue a Linux `USBDEVFS_RESET` ioctl on `/dev/bus/usb/BBB/DDD` so xHCI re-enumerates
/// after the Apex 6 internal USB mux switches chips without dropping D+ long enough.
/// Returns `Ok(())` when the reset succeeds or triggers expected disconnect (`ENODEV`).
pub fn reset_usb_devnode(usb_devnode: &Path) -> Result<()> {
    let file = OpenOptions::new().write(true).open(usb_devnode)?;
    let rc = unsafe { libc::ioctl(file.as_raw_fd(), USBDEVFS_RESET, 0) };
    if rc < 0 {
        let err = std::io::Error::last_os_error();
        if err.raw_os_error() == Some(libc::ENODEV) {
            return Ok(());
        }
        return Err(err.into());
    }
    Ok(())
}

pub struct LinuxHidTransport {
    info: HidDeviceInfo,
    file: File,
}

impl LinuxHidTransport {
    pub fn open(info: HidDeviceInfo) -> Result<Self> {
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(&info.path)
            .map_err(|e| {
                FlydigiError::Io(std::io::Error::new(
                    e.kind(),
                    format!("failed to open {}: {e}", info.path.display()),
                ))
            })?;
        Ok(Self { info, file })
    }

    pub fn open_path(path: &Path) -> Result<Self> {
        let all = enumerate_hidraw(None)?;
        let info = all
            .into_iter()
            .find(|d| d.path == path)
            .ok_or_else(|| FlydigiError::DeviceNotFound(path.display().to_string()))?;
        Self::open(info)
    }
}

impl HidTransport for LinuxHidTransport {
    fn info(&self) -> &HidDeviceInfo {
        &self.info
    }

    fn write_report(&mut self, data: &[u8]) -> Result<usize> {
        let n = self.file.write(data)?;
        Ok(n)
    }

    fn read_report(&mut self, buf: &mut [u8], timeout: Duration) -> Result<Option<usize>> {
        let deadline = Instant::now() + timeout;
        loop {
            let now = Instant::now();
            let rem = deadline.saturating_duration_since(now);
            let mut pfd = libc::pollfd {
                fd: self.file.as_raw_fd(),
                events: libc::POLLIN,
                revents: 0,
            };
            let wait_ms = rem.as_millis().min(i32::MAX as u128) as i32;
            let rc = unsafe { libc::poll(&mut pfd, 1, wait_ms) };
            if rc < 0 {
                let err = std::io::Error::last_os_error();
                if err.kind() == std::io::ErrorKind::Interrupted {
                    continue;
                }
                return Err(err.into());
            }
            if rc == 0 {
                return Ok(None);
            }
            if (pfd.revents & (libc::POLLERR | libc::POLLHUP | libc::POLLNVAL)) != 0 {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::BrokenPipe,
                    "hidraw device disconnected",
                )
                .into());
            }
            match self.file.read(buf) {
                Ok(n) => return Ok(Some(n)),
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    if Instant::now() >= deadline {
                        return Ok(None);
                    }
                }
                Err(e) => return Err(e.into()),
            }
        }
    }

    fn send_feature_report(&mut self, data: &[u8]) -> Result<usize> {
        let mut buf = data.to_vec();
        let req = hidraw_iowr(0x06, buf.len());
        let rc = unsafe { libc::ioctl(self.file.as_raw_fd(), req, buf.as_mut_ptr()) };
        if rc < 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        Ok(rc as usize)
    }

    fn get_feature_report(&mut self, report_id: u8, len: usize) -> Result<Vec<u8>> {
        let mut buf = vec![0u8; len];
        buf[0] = report_id;
        let req = hidraw_iowr(0x07, buf.len());
        let rc = unsafe { libc::ioctl(self.file.as_raw_fd(), req, buf.as_mut_ptr()) };
        if rc < 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        buf.truncate(rc as usize);
        Ok(buf)
    }
}

#[derive(Clone)]
pub struct MockHidTransport {
    info: HidDeviceInfo,
    state: Arc<Mutex<MockHidState>>,
}

#[derive(Default)]
pub struct MockHidState {
    pub written_reports: Vec<Vec<u8>>,
    pub sent_features: Vec<Vec<u8>>,
    pub read_queue: VecDeque<Vec<u8>>,
    pub feature_read_queue: VecDeque<Vec<u8>>,
    #[allow(clippy::type_complexity)]
    pub on_write: Option<Box<dyn FnMut(&[u8], &mut VecDeque<Vec<u8>>) + Send>>,
    #[allow(clippy::type_complexity)]
    pub on_send_feature: Option<Box<dyn FnMut(&[u8]) -> Result<()> + Send>>,
    #[allow(clippy::type_complexity)]
    pub on_get_feature: Option<Box<dyn FnMut(u8, usize) -> Result<Vec<u8>> + Send>>,
}

impl MockHidTransport {
    pub fn new(info: HidDeviceInfo) -> Self {
        Self {
            info,
            state: Arc::new(Mutex::new(MockHidState::default())),
        }
    }

    pub fn state(&self) -> Arc<Mutex<MockHidState>> {
        Arc::clone(&self.state)
    }
}

impl HidTransport for MockHidTransport {
    fn info(&self) -> &HidDeviceInfo {
        &self.info
    }

    fn write_report(&mut self, data: &[u8]) -> Result<usize> {
        let mut st = self.state.lock().unwrap();
        st.written_reports.push(data.to_vec());
        if let Some(mut handler) = st.on_write.take() {
            handler(data, &mut st.read_queue);
            st.on_write = Some(handler);
        }
        Ok(data.len())
    }

    fn read_report(&mut self, buf: &mut [u8], _timeout: Duration) -> Result<Option<usize>> {
        let mut st = self.state.lock().unwrap();
        if let Some(pkt) = st.read_queue.pop_front() {
            let n = pkt.len().min(buf.len());
            buf[..n].copy_from_slice(&pkt[..n]);
            Ok(Some(n))
        } else {
            Ok(None)
        }
    }

    fn send_feature_report(&mut self, data: &[u8]) -> Result<usize> {
        let mut st = self.state.lock().unwrap();
        st.sent_features.push(data.to_vec());
        if let Some(mut handler) = st.on_send_feature.take() {
            let res = handler(data);
            st.on_send_feature = Some(handler);
            res?;
        }
        Ok(data.len())
    }

    fn get_feature_report(&mut self, report_id: u8, len: usize) -> Result<Vec<u8>> {
        let mut st = self.state.lock().unwrap();
        if let Some(mut handler) = st.on_get_feature.take() {
            let res = handler(report_id, len);
            st.on_get_feature = Some(handler);
            return res;
        }
        st.feature_read_queue
            .pop_front()
            .ok_or_else(|| FlydigiError::Timeout(format!("mock feature 0x{report_id:02x} empty")))
    }
}
