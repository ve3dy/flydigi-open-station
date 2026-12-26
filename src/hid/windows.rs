use crate::error::{FlydigiError, Result};
use crate::hid::descriptor::ParsedDescriptor;
use crate::hid::{HidDeviceInfo, HidTransport};
use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::time::Duration;
use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{
    DIGCF_DEVICEINTERFACE, DIGCF_PRESENT, HDEVINFO, SP_DEVICE_INTERFACE_DATA,
    SP_DEVICE_INTERFACE_DETAIL_DATA_W, SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInterfaces,
    SetupDiGetClassDevsW, SetupDiGetDeviceInterfaceDetailW,
};
use windows_sys::Win32::Devices::HumanInterfaceDevice::{
    HIDD_ATTRIBUTES, HIDP_CAPS, HIDP_STATUS_SUCCESS, HidD_FreePreparsedData, HidD_GetAttributes,
    HidD_GetFeature, HidD_GetHidGuid, HidD_GetPreparsedData, HidD_GetProductString,
    HidD_GetSerialNumberString, HidD_SetFeature, HidP_GetCaps, PHIDP_PREPARSED_DATA,
};
use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_IO_PENDING, GENERIC_READ, GENERIC_WRITE, GetLastError, HANDLE,
    INVALID_HANDLE_VALUE, WAIT_OBJECT_0, WAIT_TIMEOUT,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FILE_FLAG_OVERLAPPED, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING, ReadFile,
    WriteFile,
};
use windows_sys::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};
use windows_sys::Win32::System::Threading::{CreateEventW, WaitForSingleObject};
use windows_sys::core::GUID;

struct OwnedHandle(HANDLE);

// Win32 file/event handles are process-global kernel handles and safe to transfer across threads
// when exclusively owned.
unsafe impl Send for OwnedHandle {}

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}

struct DevInfoSet(HDEVINFO);

impl Drop for DevInfoSet {
    fn drop(&mut self) {
        if self.0 != 0 && self.0 != INVALID_HANDLE_VALUE as isize {
            unsafe {
                SetupDiDestroyDeviceInfoList(self.0);
            }
        }
    }
}

fn to_wide_null(s: &OsStr) -> Vec<u16> {
    s.encode_wide().chain(std::iter::once(0)).collect()
}

fn wide_buf_to_string(buf: &[u16]) -> String {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len])
}

fn create_overlapped_event() -> Result<OwnedHandle> {
    let event = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
    if event.is_null() || event == INVALID_HANDLE_VALUE {
        return Err(std::io::Error::last_os_error().into());
    }
    Ok(OwnedHandle(event))
}

pub fn enumerate_hid_devices(vid_filter: Option<u16>) -> Result<Vec<HidDeviceInfo>> {
    let mut hid_guid: GUID = unsafe { std::mem::zeroed() };
    unsafe {
        HidD_GetHidGuid(&mut hid_guid);
    }

    let raw_set = unsafe {
        SetupDiGetClassDevsW(
            &hid_guid,
            std::ptr::null(),
            std::ptr::null_mut(),
            DIGCF_PRESENT | DIGCF_DEVICEINTERFACE,
        )
    };
    if raw_set == 0 || raw_set == INVALID_HANDLE_VALUE as isize {
        return Err(std::io::Error::last_os_error().into());
    }
    let dev_info = DevInfoSet(raw_set);

    let mut devices = Vec::new();
    let mut index: u32 = 0;

    loop {
        let mut iface_data: SP_DEVICE_INTERFACE_DATA = unsafe { std::mem::zeroed() };
        iface_data.cbSize = std::mem::size_of::<SP_DEVICE_INTERFACE_DATA>() as u32;

        let ok = unsafe {
            SetupDiEnumDeviceInterfaces(
                dev_info.0,
                std::ptr::null(),
                &hid_guid,
                index,
                &mut iface_data,
            )
        };
        if ok == 0 {
            break;
        }
        index += 1;

        let mut required_size: u32 = 0;
        unsafe {
            SetupDiGetDeviceInterfaceDetailW(
                dev_info.0,
                &iface_data,
                std::ptr::null_mut(),
                0,
                &mut required_size,
                std::ptr::null_mut(),
            );
        }
        if required_size == 0 {
            continue;
        }

        let words = (required_size as usize).div_ceil(std::mem::size_of::<u64>());
        let mut detail_storage = vec![0u64; words];
        let detail_ptr = detail_storage.as_mut_ptr() as *mut SP_DEVICE_INTERFACE_DETAIL_DATA_W;
        unsafe {
            (*detail_ptr).cbSize = std::mem::size_of::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>() as u32;
        }

        let detail_ok = unsafe {
            SetupDiGetDeviceInterfaceDetailW(
                dev_info.0,
                &iface_data,
                detail_ptr,
                required_size,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if detail_ok == 0 {
            continue;
        }

        let path_offset = std::mem::offset_of!(SP_DEVICE_INTERFACE_DETAIL_DATA_W, DevicePath);
        if (required_size as usize) <= path_offset {
            continue;
        }
        let max_u16 = (required_size as usize - path_offset) / std::mem::size_of::<u16>();
        let path_slice = unsafe {
            let path_ptr = std::ptr::addr_of!((*detail_ptr).DevicePath) as *const u16;
            std::slice::from_raw_parts(path_ptr, max_u16)
        };
        let device_path = wide_buf_to_string(path_slice);
        if device_path.is_empty() {
            continue;
        }

        let wide_path = to_wide_null(OsStr::new(&device_path));
        let raw_handle = unsafe {
            CreateFileW(
                wide_path.as_ptr(),
                0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                std::ptr::null(),
                OPEN_EXISTING,
                0,
                std::ptr::null_mut(),
            )
        };
        if raw_handle.is_null() || raw_handle == INVALID_HANDLE_VALUE {
            continue;
        }
        let handle = OwnedHandle(raw_handle);

        let mut attrs: HIDD_ATTRIBUTES = unsafe { std::mem::zeroed() };
        attrs.Size = std::mem::size_of::<HIDD_ATTRIBUTES>() as u32;
        if unsafe { HidD_GetAttributes(handle.0, &mut attrs) } == 0 {
            continue;
        }

        if let Some(wanted) = vid_filter
            && attrs.VendorID != wanted
        {
            continue;
        }

        let mut product_buf = [0u16; 256];
        let name = if unsafe {
            HidD_GetProductString(
                handle.0,
                product_buf.as_mut_ptr().cast(),
                std::mem::size_of_val(&product_buf) as u32,
            )
        } != 0
        {
            wide_buf_to_string(&product_buf)
        } else {
            String::new()
        };

        let mut serial_buf = [0u16; 256];
        let uniq = if unsafe {
            HidD_GetSerialNumberString(
                handle.0,
                serial_buf.as_mut_ptr().cast(),
                std::mem::size_of_val(&serial_buf) as u32,
            )
        } != 0
        {
            wide_buf_to_string(&serial_buf)
        } else {
            String::new()
        };

        let mut descriptor = ParsedDescriptor {
            uses_report_ids: true,
            ..ParsedDescriptor::default()
        };

        let mut preparsed: PHIDP_PREPARSED_DATA = unsafe { std::mem::zeroed() };
        if unsafe { HidD_GetPreparsedData(handle.0, &mut preparsed) } != 0 {
            let mut caps: HIDP_CAPS = unsafe { std::mem::zeroed() };
            let status = unsafe { HidP_GetCaps(preparsed, &mut caps) };
            unsafe {
                HidD_FreePreparsedData(preparsed);
            }
            if status == HIDP_STATUS_SUCCESS {
                descriptor.usages.push((caps.UsagePage, caps.Usage));
                descriptor.max_input_len = caps.InputReportByteLength as usize;
                descriptor.max_output_len = caps.OutputReportByteLength as usize;
                descriptor.max_feature_len = caps.FeatureReportByteLength as usize;
            }
        }

        devices.push(HidDeviceInfo {
            path: PathBuf::from(&device_path),
            vid: attrs.VendorID,
            pid: attrs.ProductID,
            name,
            phys: device_path,
            uniq,
            descriptor,
        });
    }

    devices.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(devices)
}

pub struct WindowsHidTransport {
    info: HidDeviceInfo,
    handle: OwnedHandle,
}

impl WindowsHidTransport {
    pub fn open(info: HidDeviceInfo) -> Result<Self> {
        let wide_path = to_wide_null(info.path.as_os_str());
        let raw_handle = unsafe {
            CreateFileW(
                wide_path.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                std::ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_OVERLAPPED,
                std::ptr::null_mut(),
            )
        };
        if raw_handle.is_null() || raw_handle == INVALID_HANDLE_VALUE {
            let e = std::io::Error::last_os_error();
            return Err(FlydigiError::Io(std::io::Error::new(
                e.kind(),
                format!("failed to open {}: {e}", info.path.display()),
            )));
        }
        Ok(Self {
            info,
            handle: OwnedHandle(raw_handle),
        })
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

impl HidTransport for WindowsHidTransport {
    fn info(&self) -> &HidDeviceInfo {
        &self.info
    }

    fn write_report(&mut self, data: &[u8]) -> Result<usize> {
        let target_len = self.info.descriptor.max_output_len.max(data.len());
        let mut padded;
        let payload = if target_len > data.len() {
            padded = vec![0u8; target_len];
            padded[..data.len()].copy_from_slice(data);
            &padded[..]
        } else {
            data
        };

        let event = create_overlapped_event()?;
        let mut ov: OVERLAPPED = unsafe { std::mem::zeroed() };
        ov.hEvent = event.0;
        let mut written: u32 = 0;

        let ok = unsafe {
            WriteFile(
                self.handle.0,
                payload.as_ptr(),
                payload.len() as u32,
                &mut written,
                &mut ov,
            )
        };
        if ok == 0 {
            let err = unsafe { GetLastError() };
            if err != ERROR_IO_PENDING {
                return Err(std::io::Error::from_raw_os_error(err as i32).into());
            }
            let wait = unsafe { WaitForSingleObject(event.0, 1500) };
            if wait == WAIT_OBJECT_0 {
                if unsafe { GetOverlappedResult(self.handle.0, &ov, &mut written, 0) } == 0 {
                    return Err(std::io::Error::last_os_error().into());
                }
            } else {
                unsafe {
                    CancelIoEx(self.handle.0, &ov);
                    let mut ignored: u32 = 0;
                    GetOverlappedResult(self.handle.0, &ov, &mut ignored, 1);
                }
                if wait == WAIT_TIMEOUT {
                    return Err(FlydigiError::Timeout("Windows HID write timed out".into()));
                }
                return Err(std::io::Error::last_os_error().into());
            }
        }
        Ok(written as usize)
    }

    fn read_report(&mut self, buf: &mut [u8], timeout: Duration) -> Result<Option<usize>> {
        let min_len = self.info.descriptor.max_input_len;
        let mut scratch = if min_len > buf.len() {
            Some(vec![0u8; min_len])
        } else {
            None
        };
        let target: &mut [u8] = match scratch.as_deref_mut() {
            Some(s) => s,
            None => buf,
        };

        let event = create_overlapped_event()?;
        let mut ov: OVERLAPPED = unsafe { std::mem::zeroed() };
        ov.hEvent = event.0;
        let mut read_bytes: u32 = 0;

        let ok = unsafe {
            ReadFile(
                self.handle.0,
                target.as_mut_ptr(),
                target.len() as u32,
                &mut read_bytes,
                &mut ov,
            )
        };
        if ok == 0 {
            let err = unsafe { GetLastError() };
            if err != ERROR_IO_PENDING {
                return Err(std::io::Error::from_raw_os_error(err as i32).into());
            }
            let wait_ms = timeout.as_millis().min(u32::MAX as u128) as u32;
            let wait = unsafe { WaitForSingleObject(event.0, wait_ms) };
            if wait == WAIT_OBJECT_0 {
                if unsafe { GetOverlappedResult(self.handle.0, &ov, &mut read_bytes, 0) } == 0 {
                    return Err(std::io::Error::last_os_error().into());
                }
            } else {
                unsafe {
                    CancelIoEx(self.handle.0, &ov);
                    let mut ignored: u32 = 0;
                    GetOverlappedResult(self.handle.0, &ov, &mut ignored, 1);
                }
                if wait == WAIT_TIMEOUT {
                    return Ok(None);
                }
                return Err(std::io::Error::last_os_error().into());
            }
        }

        let n = read_bytes as usize;
        if let Some(s) = scratch {
            let copy_len = n.min(buf.len());
            buf[..copy_len].copy_from_slice(&s[..copy_len]);
            Ok(Some(copy_len))
        } else {
            Ok(Some(n))
        }
    }

    fn send_feature_report(&mut self, data: &[u8]) -> Result<usize> {
        let target_len = self.info.descriptor.max_feature_len.max(data.len());
        let mut buf = vec![0u8; target_len];
        buf[..data.len()].copy_from_slice(data);
        let ok = unsafe {
            HidD_SetFeature(
                self.handle.0,
                buf.as_ptr().cast(),
                buf.len() as u32,
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        Ok(buf.len())
    }

    fn get_feature_report(&mut self, report_id: u8, len: usize) -> Result<Vec<u8>> {
        let alloc_len = len.max(self.info.descriptor.max_feature_len).max(1);
        let mut buf = vec![0u8; alloc_len];
        buf[0] = report_id;
        let ok = unsafe {
            HidD_GetFeature(
                self.handle.0,
                buf.as_mut_ptr().cast(),
                buf.len() as u32,
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        if len > 0 && buf.len() > len {
            buf.truncate(len);
        }
        Ok(buf)
    }
}
