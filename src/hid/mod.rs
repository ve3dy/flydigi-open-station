pub mod descriptor;

#[cfg(target_os = "linux")]
pub mod linux;
#[cfg(target_os = "macos")]
pub mod macos;
#[cfg(target_os = "windows")]
pub mod windows;

#[cfg(target_os = "linux")]
pub use linux::LinuxHidTransport;
#[cfg(target_os = "macos")]
pub use macos::MacosHidTransport;
#[cfg(target_os = "windows")]
pub use windows::WindowsHidTransport;

#[cfg(target_os = "linux")]
pub type PlatformHidTransport = linux::LinuxHidTransport;
#[cfg(target_os = "macos")]
pub type PlatformHidTransport = macos::MacosHidTransport;
#[cfg(target_os = "windows")]
pub type PlatformHidTransport = windows::WindowsHidTransport;

use crate::error::{FlydigiError, Result};
use descriptor::ParsedDescriptor;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard};
use std::time::Duration;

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

impl<T: HidTransport + ?Sized> HidTransport for Box<T> {
    fn info(&self) -> &HidDeviceInfo {
        (**self).info()
    }

    fn write_report(&mut self, data: &[u8]) -> Result<usize> {
        (**self).write_report(data)
    }

    fn read_report(&mut self, buf: &mut [u8], timeout: Duration) -> Result<Option<usize>> {
        (**self).read_report(buf, timeout)
    }

    fn send_feature_report(&mut self, data: &[u8]) -> Result<usize> {
        (**self).send_feature_report(data)
    }

    fn get_feature_report(&mut self, report_id: u8, len: usize) -> Result<Vec<u8>> {
        (**self).get_feature_report(report_id, len)
    }

    fn drain(&mut self) -> Result<()> {
        (**self).drain()
    }
}

pub trait HidBackend: Send + Sync {
    fn enumerate(&self, vid_filter: Option<u16>) -> Result<Vec<HidDeviceInfo>>;
    fn open(&self, info: HidDeviceInfo) -> Result<Box<dyn HidTransport>>;

    fn usb_devnode_for_hid(&self, _hid_path: &Path) -> Option<PathBuf> {
        None
    }

    fn reset_usb_devnode(&self, _devnode: &Path) -> Result<()> {
        Ok(())
    }
}

#[derive(Debug, Default, Clone, Copy)]
pub struct PlatformHidBackend;

impl HidBackend for PlatformHidBackend {
    fn enumerate(&self, vid_filter: Option<u16>) -> Result<Vec<HidDeviceInfo>> {
        enumerate_hid_devices(vid_filter)
    }

    fn open(&self, info: HidDeviceInfo) -> Result<Box<dyn HidTransport>> {
        open_hid_device(info)
    }

    fn usb_devnode_for_hid(&self, hid_path: &Path) -> Option<PathBuf> {
        usb_devnode_for_hidraw(hid_path)
    }

    fn reset_usb_devnode(&self, devnode: &Path) -> Result<()> {
        reset_usb_devnode(devnode)
    }
}

pub struct DeviceSession {
    backend: Arc<dyn HidBackend>,
    hw_lock: Mutex<()>,
}

impl DeviceSession {
    pub fn global() -> &'static Self {
        static GLOBAL: LazyLock<DeviceSession> =
            LazyLock::new(|| DeviceSession::new(Arc::new(PlatformHidBackend)));
        &GLOBAL
    }

    pub fn new(backend: Arc<dyn HidBackend>) -> Self {
        Self {
            backend,
            hw_lock: Mutex::new(()),
        }
    }

    pub fn enumerate(&self, vid_filter: Option<u16>) -> Result<Vec<HidDeviceInfo>> {
        self.backend.enumerate(vid_filter)
    }

    pub fn enumerate_flydigi(&self) -> Result<Vec<HidDeviceInfo>> {
        let mut devs = self.enumerate(Some(crate::protocol::FLYDIGI_VID))?;

        // Classic V1 Flydigi controllers (Apex 2/3/4, Vader 2/3/4 Pro, Direwolf 1/2/3, Dune Fox)
        for vid in [
            crate::protocol::catalog::CLASSIC_V1_VID_PRIMARY,
            crate::protocol::catalog::CLASSIC_V1_VID_SECONDARY,
        ] {
            if let Ok(v1_devs) = self.enumerate(Some(vid)) {
                devs.extend(
                    v1_devs
                        .into_iter()
                        .filter(|d| crate::protocol::catalog::is_classic_v1_vid_pid(d.vid, d.pid)),
                );
            }
        }

        // Legacy MegaHunt MH2213 bootloader
        if let Ok(legacy) = self.enumerate(Some(crate::protocol::MH_LEGACY_VID)) {
            devs.extend(
                legacy
                    .into_iter()
                    .filter(|d| d.pid == crate::protocol::MH_LEGACY_PID),
            );
        }
        Ok(devs)
    }

    pub fn open(&self, info: HidDeviceInfo) -> Result<Box<dyn HidTransport>> {
        self.backend.open(info)
    }

    pub fn lock_hardware(&self) -> MutexGuard<'_, ()> {
        self.hw_lock.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn usb_devnode_for_hid(&self, hid_path: &Path) -> Option<PathBuf> {
        self.backend.usb_devnode_for_hid(hid_path)
    }

    pub fn reset_usb_devnode(&self, devnode: &Path) -> Result<()> {
        self.backend.reset_usb_devnode(devnode)
    }
}

pub fn enumerate_hid_devices(vid_filter: Option<u16>) -> Result<Vec<HidDeviceInfo>> {
    #[cfg(target_os = "linux")]
    {
        linux::enumerate_hid_devices(vid_filter)
    }
    #[cfg(target_os = "windows")]
    {
        windows::enumerate_hid_devices(vid_filter)
    }
    #[cfg(target_os = "macos")]
    {
        macos::enumerate_hid_devices(vid_filter)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        let _ = vid_filter;
        Ok(Vec::new())
    }
}

pub fn enumerate_hidraw(vid_filter: Option<u16>) -> Result<Vec<HidDeviceInfo>> {
    enumerate_hid_devices(vid_filter)
}

pub fn open_hid_device(info: HidDeviceInfo) -> Result<Box<dyn HidTransport>> {
    #[cfg(target_os = "linux")]
    {
        Ok(Box::new(linux::LinuxHidTransport::open(info)?))
    }
    #[cfg(target_os = "windows")]
    {
        Ok(Box::new(windows::WindowsHidTransport::open(info)?))
    }
    #[cfg(target_os = "macos")]
    {
        Ok(Box::new(macos::MacosHidTransport::open(info)?))
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        Err(FlydigiError::DeviceNotFound(format!(
            "unsupported platform for HID device {}",
            info.path.display()
        )))
    }
}

pub fn usb_devnode_for_hidraw(hidraw_path: &Path) -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    {
        linux::usb_devnode_for_hidraw(hidraw_path)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = hidraw_path;
        None
    }
}

pub fn reset_usb_devnode(usb_devnode: &Path) -> Result<()> {
    #[cfg(target_os = "linux")]
    {
        linux::reset_usb_devnode(usb_devnode)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = usb_devnode;
        Ok(())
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

    pub fn from_state(info: HidDeviceInfo, state: Arc<Mutex<MockHidState>>) -> Self {
        Self { info, state }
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

#[derive(Default)]
pub struct MockHidBackend {
    devices: Mutex<Vec<(HidDeviceInfo, Arc<Mutex<MockHidState>>)>>,
}

impl MockHidBackend {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add_device(&self, info: HidDeviceInfo) -> Arc<Mutex<MockHidState>> {
        let state = Arc::new(Mutex::new(MockHidState::default()));
        self.devices
            .lock()
            .unwrap()
            .push((info, Arc::clone(&state)));
        state
    }

    pub fn add_transport(&self, transport: MockHidTransport) {
        let state = transport.state();
        self.devices.lock().unwrap().push((transport.info, state));
    }
}

impl HidBackend for MockHidBackend {
    fn enumerate(&self, vid_filter: Option<u16>) -> Result<Vec<HidDeviceInfo>> {
        let guard = self.devices.lock().unwrap();
        let mut list: Vec<HidDeviceInfo> = guard
            .iter()
            .map(|(info, _)| info.clone())
            .filter(|info| vid_filter.is_none_or(|wanted| info.vid == wanted))
            .collect();
        list.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(list)
    }

    fn open(&self, info: HidDeviceInfo) -> Result<Box<dyn HidTransport>> {
        let guard = self.devices.lock().unwrap();
        let (_, state) = guard
            .iter()
            .find(|(d, _)| d.path == info.path)
            .ok_or_else(|| FlydigiError::DeviceNotFound(info.path.display().to_string()))?;
        Ok(Box::new(MockHidTransport::from_state(
            info,
            Arc::clone(state),
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{APEX6_PID, FLYDIGI_VID, MH_LEGACY_PID, MH_LEGACY_VID};

    fn sample_device(path: &str, vid: u16, pid: u16, name: &str) -> HidDeviceInfo {
        HidDeviceInfo {
            path: PathBuf::from(path),
            vid,
            pid,
            name: name.to_string(),
            phys: "usb-0000:0a:00.0-4/input0".to_string(),
            uniq: "SN001".to_string(),
            descriptor: ParsedDescriptor::default(),
        }
    }

    #[test]
    fn session_enumerates_and_filters_by_vid() {
        let backend = Arc::new(MockHidBackend::new());
        backend.add_device(sample_device("/dev/hidraw2", FLYDIGI_VID, APEX6_PID, "Apex 6"));
        backend.add_device(sample_device(
            "/dev/hidraw1",
            MH_LEGACY_VID,
            MH_LEGACY_PID,
            "MegaHunt Boot",
        ));
        backend.add_device(sample_device("/dev/hidraw3", MH_LEGACY_VID, 0x9999, "Other STM"));
        backend.add_device(sample_device("/dev/hidraw0", 0x1234, 0x5678, "Generic HID"));

        let session = DeviceSession::new(backend);

        let all = session.enumerate(None).unwrap();
        assert_eq!(all.len(), 4);
        assert_eq!(all[0].path, PathBuf::from("/dev/hidraw0"));

        let flydigi_only = session.enumerate(Some(FLYDIGI_VID)).unwrap();
        assert_eq!(flydigi_only.len(), 1);
        assert_eq!(flydigi_only[0].pid, APEX6_PID);

        let flydigi_all = session.enumerate_flydigi().unwrap();
        assert_eq!(flydigi_all.len(), 2);
        assert!(flydigi_all.iter().any(|d| d.vid == FLYDIGI_VID && d.pid == APEX6_PID));
        assert!(flydigi_all.iter().any(|d| d.vid == MH_LEGACY_VID && d.pid == MH_LEGACY_PID));
    }

    #[test]
    fn session_opens_transport_and_routes_io() {
        let backend = Arc::new(MockHidBackend::new());
        let info = sample_device("/dev/hidraw5", FLYDIGI_VID, APEX6_PID, "Apex 6");
        let state = backend.add_device(info.clone());
        state.lock().unwrap().read_queue.push_back(vec![0x5A, 0xA5, 0x01]);

        let session = DeviceSession::new(backend);
        let mut tr = session.open(info).unwrap();
        assert_eq!(tr.write_report(&[0x05, 0x5A, 0xA5]).unwrap(), 3);

        let mut buf = [0u8; 16];
        let n = tr
            .read_report(&mut buf, Duration::from_millis(10))
            .unwrap()
            .unwrap();
        assert_eq!(&buf[..n], &[0x5A, 0xA5, 0x01]);
        assert_eq!(state.lock().unwrap().written_reports, vec![vec![0x05, 0x5A, 0xA5]]);

        let missing = sample_device("/dev/hidraw99", FLYDIGI_VID, APEX6_PID, "Missing");
        assert!(matches!(
            session.open(missing),
            Err(FlydigiError::DeviceNotFound(_))
        ));
    }

    #[test]
    fn session_hardware_lock_serializes_access() {
        let session = Arc::new(DeviceSession::new(Arc::new(MockHidBackend::new())));
        let guard = session.lock_hardware();
        let acquired = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let acquired_bg = Arc::clone(&acquired);
        let session_bg = Arc::clone(&session);

        let handle = std::thread::spawn(move || {
            let _bg_guard = session_bg.lock_hardware();
            acquired_bg.store(true, std::sync::atomic::Ordering::SeqCst);
        });

        std::thread::sleep(Duration::from_millis(20));
        assert!(!acquired.load(std::sync::atomic::Ordering::SeqCst));
        drop(guard);
        handle.join().unwrap();
        assert!(acquired.load(std::sync::atomic::Ordering::SeqCst));
    }
}
