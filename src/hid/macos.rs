use crate::error::{FlydigiError, Result};
use crate::hid::descriptor::ParsedDescriptor;
use crate::hid::{HidDeviceInfo, HidTransport};
use std::ffi::CString;
use std::path::{Path, PathBuf};
use std::time::Duration;

fn hid_err(err: hidapi::HidError) -> FlydigiError {
    FlydigiError::Io(std::io::Error::other(err.to_string()))
}

pub fn enumerate_hid_devices(vid_filter: Option<u16>) -> Result<Vec<HidDeviceInfo>> {
    let api = hidapi::HidApi::new().map_err(hid_err)?;
    let mut devices = Vec::new();

    for dev in api.device_list() {
        let vid = dev.vendor_id();
        if let Some(wanted) = vid_filter
            && vid != wanted
        {
            continue;
        }
        let path = PathBuf::from(dev.path().to_string_lossy().into_owned());
        let name = dev.product_string().unwrap_or_default().to_string();
        let uniq = dev.serial_number().unwrap_or_default().to_string();
        let phys = if !uniq.is_empty() {
            uniq.clone()
        } else {
            format!("if{}", dev.interface_number())
        };
        let descriptor = ParsedDescriptor {
            usages: vec![(dev.usage_page(), dev.usage())],
            uses_report_ids: true,
            input_report_ids: Vec::new(),
            output_report_ids: Vec::new(),
            feature_report_ids: Vec::new(),
            max_input_len: 64,
            max_output_len: 64,
            max_feature_len: 64,
        };

        devices.push(HidDeviceInfo {
            path,
            vid,
            pid: dev.product_id(),
            name,
            phys,
            uniq,
            descriptor,
        });
    }

    devices.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(devices)
}

pub struct MacosHidTransport {
    info: HidDeviceInfo,
    device: hidapi::HidDevice,
}

impl MacosHidTransport {
    pub fn open(info: HidDeviceInfo) -> Result<Self> {
        let api = hidapi::HidApi::new().map_err(hid_err)?;
        let path_str = info.path.to_string_lossy();
        let cstr = CString::new(path_str.as_ref()).map_err(|e| {
            FlydigiError::Io(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                format!("invalid HID path {}: {e}", info.path.display()),
            ))
        })?;
        let device = api.open_path(&cstr).map_err(|e| {
            FlydigiError::Io(std::io::Error::other(format!(
                "failed to open {}: {e}",
                info.path.display()
            )))
        })?;
        Ok(Self { info, device })
    }

    pub fn open_path(path: &Path) -> Result<Self> {
        let all = enumerate_hid_devices(None)?;
        let info = all
            .into_iter()
            .find(|d| d.path == path)
            .ok_or_else(|| FlydigiError::DeviceNotFound(path.display().to_string()))?;
        Self::open(info)
    }
}

impl HidTransport for MacosHidTransport {
    fn info(&self) -> &HidDeviceInfo {
        &self.info
    }

    fn write_report(&mut self, data: &[u8]) -> Result<usize> {
        self.device.write(data).map_err(hid_err)
    }

    fn read_report(&mut self, buf: &mut [u8], timeout: Duration) -> Result<Option<usize>> {
        let wait_ms = timeout.as_millis().min(i32::MAX as u128) as i32;
        let n = self.device.read_timeout(buf, wait_ms).map_err(hid_err)?;
        if n == 0 { Ok(None) } else { Ok(Some(n)) }
    }

    fn send_feature_report(&mut self, data: &[u8]) -> Result<usize> {
        self.device.send_feature_report(data).map_err(hid_err)?;
        Ok(data.len())
    }

    fn get_feature_report(&mut self, report_id: u8, len: usize) -> Result<Vec<u8>> {
        let mut buf = vec![0u8; len.max(1)];
        buf[0] = report_id;
        let n = self.device.get_feature_report(&mut buf).map_err(hid_err)?;
        buf.truncate(n);
        Ok(buf)
    }
}
