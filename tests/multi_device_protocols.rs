//! Mock-transport round-trip & capability matrix tests spanning all three
//! Flydigi protocol generations:
//! - Classic V1 (`0x05` DInput HID, `04b4:2412` — Apex 4 / Vader 4 Pro / Direwolf 3)
//! - Flydigi V2 (`0x03` numbered `5A A5`, `37d7:2501` — Apex 5 / Direwolf 4)
//! - Space Station 5 GPA6 (`5A A5`, `37d7:2502` Apex 6 / `37d7:2401` Vader 5)

use flydigi_linux::hid::descriptor::ParsedDescriptor;
use flydigi_linux::hid::{HidDeviceInfo, MockHidTransport};
use flydigi_linux::protocol::catalog::{
    APEX5_V2_PID, APEX6_PID, CLASSIC_V1_VID_PRIMARY, FLYDIGI_VID, ProtocolFamily, VADER5_PID,
    capabilities_for_device, lookup_device,
};
use flydigi_linux::protocol::classic_v1::{
    CHUNK_DATA_LEN, ClassicV1Client, DINPUT_REPORT_ID, DINPUT_RESP_REPORT_ID, NEW_LED_LEN,
    NEW_LED_PACKAGES, SPECIFY_CONFIG_ID, V30_CONFIG_LEN, V31_CONFIG_READ_LEN,
    V31_CONFIG_WRITE_LEN, decode_v1_config_blob, decode_v1_led_blob, encode_v1_config_blob,
    encode_v1_led_blob, validate_safe_v1_command,
};
use flydigi_linux::protocol::station_codec::{UiLightingConfig, UiMappingConfig, UiRgbStop};
use flydigi_linux::protocol::{DeviceInfo, FirmwareVersion, Gpa6Client, build_gpa6_body};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

fn mock_hid_info(vid: u16, pid: u16, uses_report_ids: bool, name: &str) -> HidDeviceInfo {
    HidDeviceInfo {
        path: PathBuf::from(format!("/dev/mock-{vid:04x}-{pid:04x}")),
        vid,
        pid,
        name: name.into(),
        phys: "usb-mock/input0".into(),
        uniq: "mock-uniq".into(),
        descriptor: ParsedDescriptor {
            usages: vec![(0xFFA0, 0x0001)],
            uses_report_ids,
            input_report_ids: if uses_report_ids { vec![3, 4] } else { vec![] },
            output_report_ids: if uses_report_ids { vec![3, 5] } else { vec![] },
            feature_report_ids: vec![],
            max_input_len: 32,
            max_output_len: 32,
            max_feature_len: 32,
        },
    }
}

fn make_v1_info_reply(device_id: u8, active_slot: u8, fw_bcd: u16, battery: u8, wired: bool) -> Vec<u8> {
    let mut r = vec![0u8; 32];
    r[0] = DINPUT_RESP_REPORT_ID;
    r[3] = device_id;
    r[4] = active_slot;
    r[5..9].copy_from_slice(&[0x11, 0x22, 0x33, 0x44]);
    r[9] = (fw_bcd & 0xFF) as u8;
    r[10] = ((fw_bcd >> 8) & 0xFF) as u8;
    r[11] = battery;
    r[13] = u8::from(wired);
    r[15] = 0xEC;
    r
}

#[allow(clippy::too_many_arguments)]
fn attach_v1_responder(
    mock: &MockHidTransport,
    device_id: u8,
    active_slot: u8,
    fw_bcd: u16,
    battery: u8,
    wired: bool,
    config_blob: Arc<Mutex<Vec<u8>>>,
    led_blob: Arc<Mutex<Vec<u8>>>,
) {
    let st = mock.state();
    st.lock().unwrap().on_write = Some(Box::new(move |data: &[u8], rx: &mut VecDeque<Vec<u8>>| {
        if data.len() < 3 || data[0] != DINPUT_REPORT_ID {
            return;
        }
        match data[1] {
            0xEC => {
                rx.push_back(make_v1_info_reply(
                    device_id,
                    active_slot,
                    fw_bcd,
                    battery,
                    wired,
                ));
            }
            0xEB => {
                if data[2] == SPECIFY_CONFIG_ID {
                    let mut r = vec![0u8; 32];
                    r[0] = DINPUT_RESP_REPORT_ID;
                    r[3] = SPECIFY_CONFIG_ID;
                    r[5] = active_slot;
                    r[15] = 0xEB;
                    rx.push_back(r);
                } else {
                    let blob = config_blob.lock().unwrap();
                    let count = blob.len() / CHUNK_DATA_LEN;
                    for idx in 0..count {
                        let mut r = vec![0u8; 32];
                        r[0] = DINPUT_RESP_REPORT_ID;
                        r[3] = idx as u8;
                        let start = idx * CHUNK_DATA_LEN;
                        r[5..15].copy_from_slice(&blob[start..start + CHUNK_DATA_LEN]);
                        r[15] = 0xEB;
                        rx.push_back(r);
                    }
                }
            }
            0xEA => {
                let mut r = vec![0u8; 32];
                r[0] = DINPUT_RESP_REPORT_ID;
                r[15] = 0xEA;
                rx.push_back(r);
            }
            0x22 => {
                let mut r = vec![0u8; 32];
                r[0] = DINPUT_RESP_REPORT_ID;
                r[3] = data[13];
                r[15] = 0x22;
                rx.push_back(r);
            }
            0xE5 => {
                let blob = led_blob.lock().unwrap();
                for idx in 0..NEW_LED_PACKAGES {
                    let mut r = vec![0u8; 32];
                    r[0] = DINPUT_RESP_REPORT_ID;
                    r[3] = idx as u8;
                    let start = idx * CHUNK_DATA_LEN;
                    r[5..15].copy_from_slice(&blob[start..start + CHUNK_DATA_LEN]);
                    r[15] = 0xE5;
                    rx.push_back(r);
                }
            }
            0xE7 => {
                let mut r = vec![0u8; 32];
                r[0] = DINPUT_RESP_REPORT_ID;
                r[15] = 0xE7;
                rx.push_back(r);
            }
            0x33 => {
                let mut r = vec![0u8; 32];
                r[0] = DINPUT_RESP_REPORT_ID;
                r[3] = data[13];
                r[15] = 0x33;
                rx.push_back(r);
            }
            0x50 => match data[2] {
                2 => {
                    let mut r = vec![0u8; 32];
                    r[0] = DINPUT_RESP_REPORT_ID;
                    r[3] = 0x50;
                    r[4] = 2;
                    r[5] = 0xAB;
                    r[6] = 0xCD;
                    r[7] = active_slot;
                    rx.push_back(r);
                }
                3 => {
                    let mut r = vec![0u8; 32];
                    r[0] = DINPUT_RESP_REPORT_ID;
                    r[3] = 0x50;
                    r[4] = 3;
                    r[5] = 1;
                    rx.push_back(r);
                }
                5 => {
                    let mut r = vec![0u8; 32];
                    r[0] = DINPUT_RESP_REPORT_ID;
                    r[3] = 0x50;
                    r[4] = 5;
                    r[5] = 0;
                    rx.push_back(r);
                }
                _ => {}
            },
            _ => {}
        }
    }));
}

#[test]
fn classic_v1_mock_transport_round_trip_vader4_pro() {
    let info = mock_hid_info(CLASSIC_V1_VID_PRIMARY, 0x2412, true, "Flydigi VADER4P");
    let mut mock = MockHidTransport::new(info);
    let mock_state = mock.state();

    let mut ui_map = UiMappingConfig::default();
    ui_map.left_stick.inner_deadzone = 10;
    ui_map.gyro.enabled = true;
    ui_map.gyro.sensitivity_x = 64;
    let initial_cfg = encode_v1_config_blob(&ui_map, Some(&vec![0xFFu8; V30_CONFIG_LEN]));
    assert_eq!(initial_cfg.len(), V30_CONFIG_LEN);

    let ui_led = UiLightingConfig {
        effect: "solid".into(),
        brightness: 80,
        speed: 50,
        vibration_sync: false,
        colors: vec![UiRgbStop { r: 255, g: 64, b: 0 }],
    };
    let initial_led = encode_v1_led_blob(&ui_led, None);
    assert_eq!(initial_led.len(), NEW_LED_LEN);

    attach_v1_responder(
        &mock,
        85,
        1,
        0x6955,
        84,
        true,
        Arc::new(Mutex::new(initial_cfg)),
        Arc::new(Mutex::new(initial_led)),
    );

    // 1. Device info (Vader 4 Pro, id=85, slot=1, fw=6.9.5.5, battery=84%, wired=true)
    {
        let mut client = ClassicV1Client::new(&mut mock);
        let (dev, active_slot) = client.get_device_info().expect("get_device_info");
        assert_eq!(dev.device_id, 85);
        assert_eq!(dev.device_code, "f4");
        assert_eq!(dev.model_name, "Flydigi Vader 4 Pro");
        assert_eq!(dev.fw_main, FirmwareVersion(0x6955));
        assert_eq!(dev.battery_percent(), Some(84));
        assert_eq!(active_slot, 1);

        // 2. Read 790B config blob and decode
        let read_back = client.read_config_blob(1).expect("read_config_blob");
        assert_eq!(read_back.len(), V30_CONFIG_LEN);
        let decoded = decode_v1_config_blob(&read_back, "Slot 2");
        assert!((decoded.left_stick.inner_deadzone as i16 - 10).abs() <= 1);
        assert!(decoded.gyro.enabled);
        assert_eq!(decoded.gyro.sensitivity_x, 64);

        // 3. Write 790B config blob back
        mock_state.lock().unwrap().written_reports.clear();
        client
            .write_config_blob(1, &read_back)
            .expect("write_config_blob");
    }
    {
        let st = mock.state();
        let writes = &st.lock().unwrap().written_reports;
        assert_eq!(writes.len(), 80); // 1 start + 79 chunks
        assert_eq!(writes[0][0], DINPUT_REPORT_ID);
        assert_eq!(writes[0][1], 0xEA);
        assert_eq!(writes[0][2], 79);
        assert_eq!(writes[0][3], SPECIFY_CONFIG_ID);
    }

    // 4. LED blob read + write + save_flash + rumble + Apex 4 trigger
    {
        let mut client = ClassicV1Client::new(&mut mock);
        let read_led = client.read_led_blob(1).expect("read_led_blob");
        assert_eq!(read_led.len(), NEW_LED_LEN);
        let dec_led = decode_v1_led_blob(&read_led);
        assert_eq!(dec_led.effect, "solid");
        assert_eq!(dec_led.brightness, 80);

        client.write_led_blob(1, &read_led).expect("write_led_blob");
        client.save_flash(1).expect("save_flash");

        mock_state.lock().unwrap().written_reports.clear();
        client.send_rumble(200, 150, 80, 90).expect("send_rumble");
        client
            .send_apex4_trigger(1, 2, [50, 80, 30, 10, 0])
            .expect("send_apex4_trigger");
    }
    {
        let st = mock.state();
        let writes = &st.lock().unwrap().written_reports;
        assert_eq!(writes.len(), 2);
        assert_eq!(&writes[0][..6], &[0x05, 0x0F, 200, 150, 80, 90]);
        assert_eq!(
            &writes[1][..11],
            &[0x05, 0xA0, 0x01, 0x00, 1, 2, 50, 80, 30, 10, 0]
        );
    }

    // 5. Safety firewall blocks brick-risk opcodes (0xF4 / 0xF5 / 0xF6)
    assert!(validate_safe_v1_command(&[0x05, 0xF4, 0, 0]).is_err());
    assert!(validate_safe_v1_command(&[0x05, 0xF5, 0, 0]).is_err());
    assert!(validate_safe_v1_command(&[0x05, 0xF6, 0, 0]).is_err());
}

#[test]
fn classic_v1_capture_backup_and_v31_write_length_cap() {
    let info = mock_hid_info(CLASSIC_V1_VID_PRIMARY, 0x2412, true, "Flydigi APEX4");
    let mut mock = MockHidTransport::new(info);
    let mock_state = mock.state();
    let cfg_blob = encode_v1_config_blob(&UiMappingConfig::default(), None);
    assert_eq!(cfg_blob.len(), V31_CONFIG_READ_LEN);
    let led_blob = encode_v1_led_blob(&UiLightingConfig::default(), None);
    attach_v1_responder(
        &mock,
        84,
        0,
        0x6708,
        95,
        false,
        Arc::new(Mutex::new(cfg_blob)),
        Arc::new(Mutex::new(led_blob)),
    );

    {
        let mut client = ClassicV1Client::new(&mut mock);
        let backup = client.capture_backup().expect("capture_backup");
        assert_eq!(backup.device_info.device_id, 84);
        assert_eq!(backup.device_info.model_name, "Flydigi Apex 4");
        assert_eq!(backup.ram_mapping_hex.len(), V31_CONFIG_READ_LEN * 2);
        assert_eq!(backup.ram_lighting_hex.len(), NEW_LED_LEN * 2);
        assert_eq!(backup.protocol_versions.mapping, 31);

        // Verify V3.1 840B buffer caps writes to 830B (83 packages) to protect factory area
        mock_state.lock().unwrap().written_reports.clear();
        let v31_blob = vec![0xAAu8; V31_CONFIG_READ_LEN];
        client
            .write_config_blob(0, &v31_blob)
            .expect("v31 write_config_blob");
    }
    let st = mock.state();
    let writes = &st.lock().unwrap().written_reports;
    assert_eq!(writes.len(), (V31_CONFIG_WRITE_LEN / CHUNK_DATA_LEN) + 1); // 1 start + 83 chunks
    assert_eq!(writes[0][2], 83);
}

#[test]
fn v2_numbered_report_03_round_trip_apex5_and_direwolf4() {
    let info = mock_hid_info(FLYDIGI_VID, APEX5_V2_PID, true, "Flydigi APEX5");
    let mut mock = MockHidTransport::new(info);

    mock.state().lock().unwrap().on_write = Some(Box::new(|data: &[u8], rx: &mut VecDeque<Vec<u8>>| {
        if data.len() >= 4 && data[0] == 0x03 && data[1] == 0x5A && data[2] == 0xA5 && data[3] == 0x01
        {
            let mut body = build_gpa6_body(0x01, &[]).unwrap();
            body[3] = 0x01; // ok
            body[4] = 0x00;
            body[5] = 128; // Apex 5 (k5)
            body[6] = 1; // V2 wired
            body[11] = 0x04; // charge_state=0 (upper nibble), battery_level=4 (lower nibble -> 80%)
            body[15] = 0x70;
            body[16] = 0x42; // fw 7.0.4.2
            body[31] = body[2..31].iter().fold(0u8, |a, &b| a.wrapping_add(b));
            let mut report = Vec::with_capacity(33);
            report.push(0x03);
            report.extend_from_slice(&body);
            rx.push_back(report);
        }
    }));

    {
        let mut client = Gpa6Client::new(&mut mock);
        let dev = client.get_device_info().expect("v2 get_device_info");
        assert_eq!(dev.device_id, 128);
        assert_eq!(dev.model_name, "Flydigi Apex 5");
        assert_eq!(dev.device_code, "k5");
        assert_eq!(dev.battery_percent(), Some(80));

        // Verify full-charge override for 20%-step V2 battery
        let mut charged = dev.clone();
        charged.charge_state = 2;
        assert_eq!(charged.battery_percent(), Some(100));

        client.send_v2_rumble(180, 120, 60, 40).expect("v2 rumble");
        client
            .send_v2_trigger_effect(2, 3, [40, 60, 80, 20, 10])
            .expect("v2 trigger");
    }

    let st = mock.state();
    let writes = &st.lock().unwrap().written_reports;
    assert_eq!(writes[0][0], 0x03);
    assert_eq!(&writes[0][1..4], &[0x5A, 0xA5, 0x01]);
    assert_eq!(writes[1][0], 0x03);
    assert_eq!(
        &writes[1][1..9],
        &[0x5A, 0xA5, 0x12, 0x06, 180, 120, 60, 40]
    );
    assert_eq!(writes[2][0], 0x03);
    assert_eq!(&writes[2][1..8], &[0x5A, 0xA5, 0x51, 10, 1, 2, 3]);
}

#[test]
fn capability_matrix_and_protocol_classification_for_full_lineup() {
    let cases: &[(u8, &str, ProtocolFamily, bool, bool, bool, u8)] = &[
        (153, "k6", ProtocolFamily::Gpa6, true, true, false, 4), // Apex 6 Pro ZZZ
        (150, "k6", ProtocolFamily::Gpa6, true, true, false, 4), // Apex 6 Standard
        (130, "f5", ProtocolFamily::Gpa6, false, false, true, 4), // Vader 5 Pro
        (128, "k5", ProtocolFamily::V2Numbered, true, false, false, 4), // Apex 5
        (132, "fp4", ProtocolFamily::V2Numbered, false, false, false, 2), // Direwolf 4
        (84, "k2", ProtocolFamily::ClassicV1, true, false, false, 4), // Apex 4
        (85, "f4", ProtocolFamily::ClassicV1, false, false, true, 4), // Vader 4 Pro
        (80, "f3p", ProtocolFamily::ClassicV1, false, false, true, 4), // Vader 3 Pro
        (95, "fp3", ProtocolFamily::ClassicV1, false, false, false, 2), // Direwolf 3
        (90, "fp2", ProtocolFamily::ClassicV1, false, false, false, 2), // Direwolf 2
    ];

    for &(id, code, proto, screen, vcm, cz, paddles) in cases {
        let entry = lookup_device(id).unwrap_or_else(|| panic!("missing device id {id}"));
        assert_eq!(entry.code, code, "code mismatch for id {id}");
        assert_eq!(entry.protocol, proto, "protocol mismatch for id {id}");
        let caps = capabilities_for_device(id, proto, None);
        assert_eq!(caps.has_screen, screen, "screen mismatch for id {id}");
        assert_eq!(caps.has_vcm_triggers, vcm, "vcm mismatch for id {id}");
        assert_eq!(caps.has_cz_buttons, cz, "cz mismatch for id {id}");
        assert_eq!(caps.paddle_count, paddles, "paddles mismatch for id {id}");
        assert_eq!(caps.protocol, proto.as_str());
    }

    assert_eq!(
        ProtocolFamily::for_vid_pid(FLYDIGI_VID, APEX6_PID),
        Some(ProtocolFamily::Gpa6)
    );
    assert_eq!(
        ProtocolFamily::for_vid_pid(FLYDIGI_VID, VADER5_PID),
        Some(ProtocolFamily::Gpa6)
    );
    assert_eq!(
        ProtocolFamily::for_vid_pid(FLYDIGI_VID, APEX5_V2_PID),
        Some(ProtocolFamily::V2Numbered)
    );
    assert_eq!(
        ProtocolFamily::for_vid_pid(CLASSIC_V1_VID_PRIMARY, 0x2412),
        Some(ProtocolFamily::ClassicV1)
    );

    let (name, code) = DeviceInfo::model_for_device_id(85);
    assert_eq!(name, "Flydigi Vader 4 Pro");
    assert_eq!(code, "f4");
}
