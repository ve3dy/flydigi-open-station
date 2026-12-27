pub mod jieli;
pub mod mh_k6up;
pub mod mh_legacy;
pub mod screen_cdc;
pub mod screen_job;
pub mod telink;

use crate::error::{FlydigiError, Result};
use crate::hid::{DeviceSession, HidDeviceInfo};
use crate::protocol::catalog::{
    APEX5_V2_PID, ProtocolFamily, VADER5_PID, is_classic_v1_vid_pid, is_v2_or_gpa6_controller,
};
use crate::protocol::{
    APEX6_PID, ChipModule, FLYDIGI_VID, Gpa6Client, JIELI_OTA_PID, MH_K6UP_OTA_PID, MH_LEGACY_PID,
    MH_LEGACY_VID, USAGE_PAGE_OTA_CTRL, USAGE_PAGE_OTA_DONGLE, USAGE_PAGE_PRIVATE,
};
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FlashTarget {
    Main,
    Rf,
    Dongle,
    Si,
    Screen,
}

impl FlashTarget {
    pub fn chip_module(self) -> ChipModule {
        match self {
            Self::Main => ChipModule::Main,
            Self::Rf => ChipModule::Rf,
            Self::Dongle => ChipModule::Dongle,
            Self::Si => ChipModule::Si,
            Self::Screen => ChipModule::Screen,
        }
    }

    pub fn from_module(m: ChipModule) -> Option<Self> {
        match m {
            ChipModule::Main => Some(Self::Main),
            ChipModule::Rf => Some(Self::Rf),
            ChipModule::Dongle => Some(Self::Dongle),
            ChipModule::Si => Some(Self::Si),
            ChipModule::Screen => Some(Self::Screen),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ImageVerificationSummary {
    pub target: FlashTarget,
    pub raw_size: usize,
    pub detail: String,
}

/// Offline validation of a firmware image without touching any hardware.
pub fn verify_image_for_target(
    target: FlashTarget,
    raw: &[u8],
    file_name: Option<&str>,
) -> Result<ImageVerificationSummary> {
    match target {
        FlashTarget::Main => {
            let (_padded, info) = mh_k6up::prepare_mh_image(raw, file_name)?;
            Ok(ImageVerificationSummary {
                target,
                raw_size: info.raw_len,
                detail: format!(
                    "MH2213 APP valid: raw={}B padded={}B SP=0x{:08X} Reset=0x{:08X} CRC32-MPEG2=0x{:08X}",
                    info.raw_len, info.padded_len, info.initial_sp, info.reset_vector, info.crc32_mpeg2
                ),
            })
        }
        FlashTarget::Rf | FlashTarget::Dongle => {
            let (_padded, info) = telink::prepare_telink_image(raw)?;
            Ok(ImageVerificationSummary {
                target,
                raw_size: info.file_len,
                detail: format!(
                    "Telink KNLT valid: file={}B declared={}B hdr_ver=0x{:08X} trailing_crc=0x{:08X}",
                    info.file_len, info.declared_size, info.header_version, info.trailing_crc
                ),
            })
        }
        FlashTarget::Si => {
            let info = jieli::inspect_jieli_image(raw)?;
            Ok(ImageVerificationSummary {
                target,
                raw_size: info.len,
                detail: format!(
                    "JieLi DFU valid: size={}B CRC16-CCITT=0x{:04X}",
                    info.len, info.crc16_ccitt
                ),
            })
        }
        FlashTarget::Screen => {
            if raw.is_empty() {
                return Err(FlydigiError::InvalidImage(
                    "screen firmware image is empty".into(),
                ));
            }
            let crc = screen_cdc::app_otas_crc32(raw);
            let kind = if raw.len() < screen_cdc::PROGRAM_MAX_SIZE {
                "PROGRAM"
            } else {
                "SYS_PIC"
            };
            Ok(ImageVerificationSummary {
                target,
                raw_size: raw.len(),
                detail: format!(
                    "Screen CDC {kind} image valid: size={}B OtaNewUpdater-CRC32=0x{crc:08X}",
                    raw.len()
                ),
            })
        }
    }
}

#[derive(Debug, Clone)]
pub struct ControllerHidMatch {
    pub info: HidDeviceInfo,
    pub protocol: ProtocolFamily,
}

/// Locate any connected normal-mode Flydigi controller's vendor control HID interface
/// (UsagePage `0xFFA0`), prioritizing GPA6 (`37d7:2502`, `37d7:2401`), then Flydigi V2
/// (`37d7:2501`), then Classic V1 DInput (`04b4:2410..2414`, `04b5:2413/2415`).
pub fn find_any_controller_hid() -> Result<ControllerHidMatch> {
    let devs = DeviceSession::global().enumerate_flydigi()?;
    let candidates: Vec<HidDeviceInfo> = devs
        .into_iter()
        .filter(|d| d.descriptor.has_usage_page(USAGE_PAGE_PRIVATE))
        .collect();

    // Priority 1: Apex 6 / 6 Pro (37d7:2502)
    if let Some(info) = candidates
        .iter()
        .find(|d| d.vid == FLYDIGI_VID && d.pid == APEX6_PID)
    {
        return Ok(ControllerHidMatch {
            info: info.clone(),
            protocol: ProtocolFamily::Gpa6,
        });
    }
    // Priority 2: Vader 5 / 5 Pro (37d7:2401)
    if let Some(info) = candidates
        .iter()
        .find(|d| d.vid == FLYDIGI_VID && d.pid == VADER5_PID)
    {
        return Ok(ControllerHidMatch {
            info: info.clone(),
            protocol: ProtocolFamily::Gpa6,
        });
    }
    // Priority 3: Apex 5 / Direwolf 4 (37d7:2501)
    if let Some(info) = candidates
        .iter()
        .find(|d| d.vid == FLYDIGI_VID && d.pid == APEX5_V2_PID)
    {
        return Ok(ControllerHidMatch {
            info: info.clone(),
            protocol: ProtocolFamily::V2Numbered,
        });
    }
    // Priority 4: Classic V1 (04b4:2410..2414, 04b5:2413/2415 — Apex 2/3/4, Vader 2/3/4, Direwolf 1/2/3)
    if let Some(info) = candidates
        .iter()
        .find(|d| is_classic_v1_vid_pid(d.vid, d.pid))
    {
        return Ok(ControllerHidMatch {
            info: info.clone(),
            protocol: ProtocolFamily::ClassicV1,
        });
    }

    Err(FlydigiError::DeviceNotFound(
        "No Flydigi controller vendor HID interface (usage page 0xFFA0) found".into(),
    ))
}

/// Locate a normal-mode GPA6/V2 private control HID interface (`37d7:2502`, `37d7:2401`, or `37d7:2501`,
/// UsagePage `0xFFA0`).
pub fn find_normal_controller_hid() -> Result<HidDeviceInfo> {
    let devs = DeviceSession::global().enumerate(Some(FLYDIGI_VID))?;
    devs.into_iter()
        .find(|d| is_v2_or_gpa6_controller(d.vid, d.pid) && d.descriptor.has_usage_page(USAGE_PAGE_PRIVATE))
        .ok_or_else(|| {
            FlydigiError::DeviceNotFound(
                "Flydigi GPA6/V2 normal-mode HID (37d7:2502 / 2401 / 2501, usage page 0xFFA0) not found"
                    .into(),
            )
        })
}

/// Execute a verified live hardware flash for `target`.
/// Callers MUST enforce dry-run / explicit user confirmation + backup before invoking this.
pub fn execute_live_flash<F: FnMut(f64, &str)>(
    target: FlashTarget,
    raw_image: &[u8],
    file_name: Option<&str>,
    mut on_progress: F,
) -> Result<String> {
    let summary = verify_image_for_target(target, raw_image, file_name)?;
    on_progress(1.0, &format!("Image verified: {}", summary.detail));

    let session = DeviceSession::global();

    match target {
        FlashTarget::Main => {
            let (padded, _) = mh_k6up::prepare_mh_image(raw_image, file_name)?;

            let already_k6up = find_hid(FLYDIGI_VID, MH_K6UP_OTA_PID, Some(USAGE_PAGE_OTA_CTRL))?;
            let already_legacy = find_hid(MH_LEGACY_VID, MH_LEGACY_PID, None)?;

            let mut pre_switch_usb = None;
            if already_k6up.is_none() && already_legacy.is_none() {
                let ctrl = find_normal_controller_hid()?;
                pre_switch_usb = session.usb_devnode_for_hid(&ctrl.path);
                let mut tr = session.open(ctrl)?;
                let mut client = Gpa6Client::new(&mut tr);
                on_progress(2.0, "Sending GPA6 0x1F (ChipMain=0) to enter bootloader");
                client.send_enter_upgrade_mode(ChipModule::Main)?;
                drop(tr);
            }

            let start = Instant::now();
            let deadline = start + Duration::from_secs(15);
            let k6up_deadline = start + Duration::from_secs(6);
            let mut k6up_dev = None;
            let mut legacy_dev = None;
            let mut reset_tried = false;
            while Instant::now() < deadline {
                if let Some(d) = find_hid(FLYDIGI_VID, MH_K6UP_OTA_PID, Some(USAGE_PAGE_OTA_CTRL))? {
                    k6up_dev = Some(d);
                    break;
                }
                if !reset_tried
                    && start.elapsed() >= Duration::from_millis(1500)
                    && let Some(usb_node) = &pre_switch_usb
                    && usb_node.exists()
                {
                    reset_tried = true;
                    on_progress(
                        3.0,
                        &format!(
                            "Triggering USB port reset on {} to enumerate switched USB mux",
                            usb_node.display()
                        ),
                    );
                    let _ = session.reset_usb_devnode(usb_node);
                }
                if Instant::now() >= k6up_deadline
                    && let Some(d) = find_hid(MH_LEGACY_VID, MH_LEGACY_PID, None)?
                {
                    legacy_dev = Some(d);
                    break;
                }
                std::thread::sleep(Duration::from_millis(200));
            }

            if let Some(dev) = k6up_dev {
                let ota_usb = session.usb_devnode_for_hid(&dev.path);
                on_progress(4.0, &format!("Opened K6UP OTA at {}", dev.path.display()));
                let mut tr = session.open(dev)?;
                let res = mh_k6up::flash_k6up(
                    &mut tr,
                    &padded,
                    &mh_k6up::K6upConfig::default(),
                    &mut on_progress,
                )?;
                drop(tr);
                let post = wait_post_reset_info(Duration::from_secs(30), ota_usb.as_deref());
                let ver_note = post
                    .map(|i| format!(", post-reset main={}", i.fw_main))
                    .unwrap_or_else(|_| " (post-reset version pending)".into());
                Ok(format!(
                    "Main MCU flashed via K6UP ({}B, CRC=0x{:08X}){ver_note}",
                    res.image_len, res.device_crc
                ))
            } else if let Some(dev) = legacy_dev {
                let ota_usb = session.usb_devnode_for_hid(&dev.path);
                on_progress(
                    4.0,
                    &format!("Opened Legacy MH Bootloader (0483:5720) at {}", dev.path.display()),
                );
                let mut tr = session.open(dev)?;
                let res = mh_legacy::flash_mh_legacy(&mut tr, raw_image, true, &mut on_progress)?;
                drop(tr);
                let post = wait_post_reset_info(Duration::from_secs(30), ota_usb.as_deref());
                let ver_note = post
                    .map(|i| format!(", post-reset main={}", i.fw_main))
                    .unwrap_or_else(|_| " (post-reset version pending)".into());
                Ok(format!(
                    "Main MCU flashed via Legacy MH ({}B, CRC=0x{:08X}, verified={}){ver_note}",
                    res.bytes_written, res.crc32_mpeg2, res.verified
                ))
            } else {
                Err(FlydigiError::DeviceNotFound(
                    "neither K6UP (37d7:2f05) nor legacy MH (0483:5720) bootloader appeared (check udev rules)".into(),
                ))
            }
        }
        FlashTarget::Rf => {
            let (padded, info) = telink::prepare_telink_image(raw_image)?;
            let ctrl = find_normal_controller_hid()?;
            let mut tr = session.open(ctrl)?;
            let mut client = Gpa6Client::new(&mut tr);
            on_progress(2.0, "Sending GPA6 0x1F (ChipRf=1) to enter RF OTA mode");
            client.send_enter_upgrade_mode(ChipModule::Rf)?;
            drop(tr);
            std::thread::sleep(Duration::from_millis(500));

            let ota = wait_for_hid(
                FLYDIGI_VID,
                Some(APEX6_PID),
                Some(USAGE_PAGE_OTA_CTRL),
                Duration::from_secs(10),
            )?;
            let mut ota_tr = session.open(ota)?;
            let res = telink::flash_telink(
                &mut ota_tr,
                &padded,
                info.declared_size,
                Duration::from_secs(5),
                &mut on_progress,
            )?;
            Ok(format!(
                "RF MCU flashed via Telink HID ({} blocks, {}B)",
                res.blocks_sent, res.declared_size
            ))
        }
        FlashTarget::Dongle => {
            let (padded, info) = telink::prepare_telink_image(raw_image)?;
            let ota = wait_for_hid(
                FLYDIGI_VID,
                None,
                Some(USAGE_PAGE_OTA_DONGLE),
                Duration::from_secs(10),
            )?;
            let mut ota_tr = session.open(ota)?;
            let res = telink::flash_telink(
                &mut ota_tr,
                &padded,
                info.declared_size,
                Duration::from_secs(5),
                &mut on_progress,
            )?;
            Ok(format!(
                "Receiver Dongle flashed via Telink HID ({} blocks, {}B)",
                res.blocks_sent, res.declared_size
            ))
        }
        FlashTarget::Si => {
            if find_hid(FLYDIGI_VID, JIELI_OTA_PID, Some(USAGE_PAGE_OTA_CTRL))?.is_none() {
                let ctrl = find_normal_controller_hid()?;
                let pre_switch_usb = session.usb_devnode_for_hid(&ctrl.path);
                let mut tr = session.open(ctrl)?;
                let mut client = Gpa6Client::new(&mut tr);
                on_progress(
                    2.0,
                    "Sending GPA6 0x1F (ChipSi=2) to enter JieLi OTA mode",
                );
                client.send_enter_upgrade_mode(ChipModule::Si)?;
                drop(tr);
                // MH2213 switches USB_MUX=3 and powers on AC6951D8 immediately, then defers
                // SPI SET_MODE(DFU) by 4000ms so the host can enumerate AC6951D8 first.
                // On xhci-pci-prom21, USBDEVFS_RESET takes ~2.8s to clear the cached 37d7:2502
                // address and enumerate the mux target, so trigger it promptly at 300ms so
                // AC6951D8 is USB-configured before MH2213's 4000ms timer fires SET_MODE(DFU).
                std::thread::sleep(Duration::from_millis(300));
                if find_hid(FLYDIGI_VID, JIELI_OTA_PID, Some(USAGE_PAGE_OTA_CTRL))?.is_none()
                    && let Some(usb_node) = &pre_switch_usb
                    && usb_node.exists()
                {
                    on_progress(
                        3.0,
                        &format!(
                            "Triggering USB port reset on {} to enumerate JieLi USB mux before 4s DFU handoff",
                            usb_node.display()
                        ),
                    );
                    let _ = session.reset_usb_devnode(usb_node);
                }
            }
            let ota = wait_for_hid(
                FLYDIGI_VID,
                Some(JIELI_OTA_PID),
                Some(USAGE_PAGE_OTA_CTRL),
                Duration::from_secs(15),
            )?;
            let ota_usb = session.usb_devnode_for_hid(&ota.path);
            let mut ota_tr = session.open(ota)?;
            let res = jieli::flash_jieli(
                &mut ota_tr,
                raw_image,
                &jieli::JieliConfig::default(),
                &mut on_progress,
            )?;
            drop(ota_tr);
            let post = wait_post_reset_info(Duration::from_secs(20), ota_usb.as_deref());
            let ver_note = post
                .map(|i| format!(", post-reset si={}", i.fw_si))
                .unwrap_or_else(|_| " (post-reset version pending)".into());
            Ok(format!(
                "SI MCU flashed via JieLi HID ({}B, CRC16=0x{:04X}, state={}){ver_note}",
                res.bytes_sent, res.crc16_ccitt, res.final_state
            ))
        }
        FlashTarget::Screen => {
            let res = screen_cdc::execute_live_screen_firmware_flash(raw_image, &mut on_progress)?;
            Ok(format!(
                "Screen MCU flashed via USB CDC ({}B, {} sectors, CRC32=0x{:08X})",
                res.bytes_written, res.sectors_erased, res.crc32
            ))
        }
    }
}

fn find_hid(vid: u16, pid: u16, usage_page: Option<u16>) -> Result<Option<HidDeviceInfo>> {
    let devs = DeviceSession::global().enumerate(Some(vid))?;
    Ok(devs.into_iter().find(|d| {
        d.pid == pid && usage_page.is_none_or(|up| d.descriptor.has_usage_page(up))
    }))
}

fn wait_for_hid(
    vid: u16,
    pid: Option<u16>,
    usage_page: Option<u16>,
    timeout: Duration,
) -> Result<HidDeviceInfo> {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        let devs = DeviceSession::global().enumerate(Some(vid))?;
        if let Some(d) = devs.into_iter().find(|d| {
            pid.is_none_or(|p| d.pid == p)
                && usage_page.is_none_or(|up| d.descriptor.has_usage_page(up))
        }) {
            return Ok(d);
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    Err(FlydigiError::DeviceNotFound(format!(
        "timed out waiting for HID VID=0x{vid:04X} PID={pid:04X?} UsagePage={usage_page:04X?}"
    )))
}

fn wait_post_reset_info(
    timeout: Duration,
    old_ota_usb: Option<&std::path::Path>,
) -> Result<crate::protocol::DeviceInfo> {
    let session = DeviceSession::global();
    let start = Instant::now();
    let deadline = start + timeout;
    let mut reset_tried = false;
    std::thread::sleep(Duration::from_secs(2));
    while Instant::now() < deadline {
        if let Ok(dev) = find_normal_controller_hid()
            && let Ok(mut tr) = session.open(dev)
        {
            let mut client = Gpa6Client::new(&mut tr);
            if let Ok(info) = client.get_device_info() {
                return Ok(info);
            }
        }
        if !reset_tried
            && start.elapsed() >= Duration::from_secs(3)
            && let Some(usb_node) = old_ota_usb
            && usb_node.exists()
        {
            reset_tried = true;
            let _ = session.reset_usb_devnode(usb_node);
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    Err(FlydigiError::Timeout(
        "controller did not return to normal HID after reset".into(),
    ))
}
