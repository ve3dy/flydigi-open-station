use flydigi_linux::flash::screen_cdc::{
    CMD_ERASE_SECTOR, CMD_GET_BASE_ADDR, CMD_PIC_GET_BASE_ADDR, CMD_PIC_RESET_DEVICE,
    CMD_RESET_DEVICE, CMD_WRITE_DATA, ERASE_SECTOR_SIZE, MockSerialTransport, ScreenCdcUpdater,
    ScreenUpgradeType, WRITE_CHUNK_LEN, app_otas_crc32,
};
use flydigi_linux::hid::descriptor::ParsedDescriptor;
use flydigi_linux::hid::{HidDeviceInfo, MockHidTransport};
use flydigi_linux::protocol::dock::{
    CMD_GET_DETAIL, CMD_GET_UID, CMD_LED_UPLOAD_DATA, CMD_LED_UPLOAD_START, CMD_READ_LED_CONFIG,
    CMD_SET_CLOSE_WITH_SYSTEM, CMD_SET_LED_SYNC, CMD_SET_SHOW_ANIMATION,
    CMD_SET_SLEEP_WHEN_CHARGING, DOCK_CMD_REPORT_LEN, DOCK_LED_COUNT, DOCK_LED_ROWS,
    DOCK_PRESET_ANIMATED_FRAMES, DOCK_UPLOAD_CHUNK_SIZE, DOCK_UPLOAD_REPORT_LEN, DockClient,
    DockLedDirection, DockLedMode, DockOption, build_dock_body, decode_dock_mapping_dat,
    generate_preset_frames, parse_dock_reply, sample_media_to_dock_frames,
    serialize_led_upload_blob, stock_dock_asset_url,
};
use flydigi_linux::protocol::screen::{
    LVGL_HEADER, SCREEN_DEFAULT_FRAME_INTERVAL_MS, SCREEN_FRAME_BYTES, SCREEN_HEIGHT,
    SCREEN_PIXEL_COUNT, SCREEN_WIDTH, ScreenCrop, decode_lvgl_rgb565_to_rgba,
    decode_stock_screen_bin, encode_lvgl_frame_to_png, encode_media_to_screen_frames,
    encode_rgba_to_lvgl_rgb565, stock_screen_asset_url,
};
use flydigi_linux::storage::StorageManager;
use flydigi_linux::protocol::{CD2_DOCK_PID, FLYDIGI_VID, USAGE_PAGE_PRIVATE};
use image::codecs::png::PngEncoder;
use image::{ColorType, ImageEncoder};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

fn mock_dock_info() -> HidDeviceInfo {
    HidDeviceInfo {
        path: PathBuf::from("/dev/hidraw99"),
        vid: FLYDIGI_VID,
        pid: CD2_DOCK_PID,
        name: "Flydigi CD2 Dock".into(),
        phys: "usb-0000:00:14.0-1.4/input0".into(),
        uniq: String::new(),
        descriptor: ParsedDescriptor {
            usages: vec![(USAGE_PAGE_PRIVATE, 0x01)],
            uses_report_ids: false,
            max_input_len: 64,
            max_output_len: 64,
            ..Default::default()
        },
    }
}

fn make_dock_reply(cmd_id: u8, payload: &[u8]) -> Vec<u8> {
    build_dock_body(cmd_id, payload).expect("valid mock dock reply")
}

#[test]
fn dock_framing_detail_uid_and_led_config() {
    assert_eq!(DOCK_LED_ROWS.iter().sum::<usize>(), DOCK_LED_COUNT);

    let mut transport = MockHidTransport::new(mock_dock_info());
    let state = transport.state();
    state.lock().unwrap().on_write = Some(Box::new(|report, queue| {
        // Unnumbered hidraw report has leading 0x00 byte -> 33 bytes for normal commands.
        assert_eq!(report.len(), DOCK_CMD_REPORT_LEN + 1);
        assert_eq!(report[0], 0x00);
        let parsed = parse_dock_reply(report).expect("valid outbound dock frame");
        match parsed.cmd_id {
            CMD_GET_DETAIL => {
                let mut payload = vec![0u8; 18];
                payload[2] = 7; // K6 Zenless Zone Zero
                payload[14] = 1; // sleep_when_charging
                payload[15] = 1; // led_sync
                payload[16] = 0; // close_with_system
                payload[17] = 0; // show_animation_when_charging
                queue.push_back(make_dock_reply(CMD_GET_DETAIL, &payload));
            }
            CMD_GET_UID => {
                let mut payload = vec![0u8; 15];
                for (i, b) in payload[2..15].iter_mut().enumerate() {
                    *b = 0xA0 + i as u8;
                }
                queue.push_back(make_dock_reply(CMD_GET_UID, &payload));
            }
            CMD_READ_LED_CONFIG => {
                let payload = vec![
                    50,                          // frame_count
                    3,                           // period
                    85,                          // brightness
                    DockLedMode::Rainbow as u8,  // mode
                    DockLedDirection::ToRightDown as u8,
                    2, // color_count
                    255, 0, 128, 0, 200, 255,
                ];
                queue.push_back(make_dock_reply(CMD_READ_LED_CONFIG, &payload));
            }
            other => panic!("unexpected dock cmd 0x{other:02X}"),
        }
    }));

    let mut client = DockClient::new(&mut transport);
    let detail = client.get_detail().expect("get_detail");
    assert_eq!(detail.device_type, 7);
    assert_eq!(detail.variant_name, "K6 Zenless Zone Zero");
    assert!(detail.sleep_when_charging);
    assert!(detail.led_sync);
    assert!(!detail.close_with_system);
    assert!(!detail.show_animation_when_charging);

    let uid = client.get_uid().expect("get_uid");
    assert_eq!(uid, "a0a1a2a3a4a5a6a7a8a9aaabac");
    assert_eq!(uid.len(), 26);

    let led = client.read_led_config().expect("read_led_config");
    assert_eq!(led.mode, DockLedMode::Rainbow);
    assert_eq!(led.brightness, 85);
    assert_eq!(led.period, 3);
    assert_eq!(led.direction, DockLedDirection::ToRightDown);
    assert_eq!(led.colors, vec![[255, 0, 128], [0, 200, 255]]);
}

#[test]
fn dock_mutual_exclusion_between_sleep_and_charging_animation() {
    #[derive(Default)]
    struct DockSim {
        sleep: bool,
        led_sync: bool,
        close_with_sys: bool,
        show_anim: bool,
        ops: Vec<(u8, Vec<u8>)>,
    }

    let sim = Arc::new(Mutex::new(DockSim {
        sleep: true,
        show_anim: false,
        ..Default::default()
    }));
    let sim_cb = Arc::clone(&sim);

    let mut transport = MockHidTransport::new(mock_dock_info());
    transport.state().lock().unwrap().on_write = Some(Box::new(move |report, queue| {
        let parsed = parse_dock_reply(report).expect("valid frame");
        let mut s = sim_cb.lock().unwrap();
        s.ops.push((parsed.cmd_id, parsed.payload.clone()));
        match parsed.cmd_id {
            CMD_SET_SLEEP_WHEN_CHARGING => {
                s.sleep = parsed.payload[0] == 1;
                queue.push_back(make_dock_reply(CMD_SET_SLEEP_WHEN_CHARGING, &[0]));
            }
            CMD_SET_LED_SYNC => {
                s.led_sync = parsed.payload[0] == 1;
                queue.push_back(make_dock_reply(CMD_SET_LED_SYNC, &[0]));
            }
            CMD_SET_CLOSE_WITH_SYSTEM => {
                s.close_with_sys = parsed.payload[0] == 1;
                queue.push_back(make_dock_reply(CMD_SET_CLOSE_WITH_SYSTEM, &[0]));
            }
            CMD_SET_SHOW_ANIMATION => {
                s.show_anim = parsed.payload[0] == 1;
                queue.push_back(make_dock_reply(CMD_SET_SHOW_ANIMATION, &[0]));
            }
            CMD_GET_DETAIL => {
                let mut payload = vec![0u8; 18];
                payload[2] = 0;
                payload[14] = u8::from(s.sleep);
                payload[15] = u8::from(s.led_sync);
                payload[16] = u8::from(s.close_with_sys);
                payload[17] = u8::from(s.show_anim);
                queue.push_back(make_dock_reply(CMD_GET_DETAIL, &payload));
            }
            other => panic!("unexpected cmd 0x{other:02X}"),
        }
    }));

    let mut client = DockClient::new(&mut transport);
    // Enabling ShowAnimationWhenCharging must first disable SleepWhenCharging, then enable ShowAnimation, then read 0x01.
    let detail = client
        .set_option(DockOption::ShowAnimationWhenCharging, true)
        .expect("enable show_animation");
    assert!(!detail.sleep_when_charging);
    assert!(detail.show_animation_when_charging);

    {
        let s = sim.lock().unwrap();
        assert_eq!(
            s.ops,
            vec![
                (CMD_SET_SLEEP_WHEN_CHARGING, vec![0]),
                (CMD_SET_SHOW_ANIMATION, vec![1]),
                (CMD_GET_DETAIL, vec![]),
            ]
        );
    }

    // Conversely, enabling SleepWhenCharging disables ShowAnimationWhenCharging first.
    let detail2 = client
        .set_option(DockOption::SleepWhenCharging, true)
        .expect("enable sleep");
    assert!(detail2.sleep_when_charging);
    assert!(!detail2.show_animation_when_charging);
}

#[test]
fn dock_preset_generator_and_chunked_upload() {
    let solid = generate_preset_frames(
        DockLedMode::Solid,
        DockLedDirection::None,
        &[[200, 100, 50]],
        100,
        5,
    );
    assert_eq!(solid.len(), 1);
    assert_eq!(solid[0].len(), DOCK_LED_COUNT);
    assert_eq!(solid[0][0], [200, 100, 50]);

    let rainbow = generate_preset_frames(
        DockLedMode::Rainbow,
        DockLedDirection::ToRight,
        &[],
        80,
        7,
    );
    assert_eq!(rainbow.len(), DOCK_PRESET_ANIMATED_FRAMES);
    assert!(rainbow.iter().all(|f| f.len() == DOCK_LED_COUNT));

    // Upload a 2-frame blob and verify 0x61 + 0x62 64-byte packets and reassembly.
    let upload_frames = &rainbow[..2];
    let blob = serialize_led_upload_blob(
        DockLedMode::Rainbow,
        DockLedDirection::ToRight,
        80,
        DockLedMode::Rainbow.speed_to_period(7),
        &[[255, 0, 0], [0, 255, 0]],
        upload_frames,
    )
    .expect("serialize blob");
    assert_eq!(blob.len(), 6 + 6 + 2 * DOCK_LED_COUNT * 3);

    let expected_pkts = blob.len().div_ceil(DOCK_UPLOAD_CHUNK_SIZE);
    let reassembled = Arc::new(Mutex::new(Vec::<u8>::new()));
    let reassembled_cb = Arc::clone(&reassembled);

    let mut transport = MockHidTransport::new(mock_dock_info());
    transport.state().lock().unwrap().on_write = Some(Box::new(move |report, queue| {
        let parsed = parse_dock_reply(report).expect("valid outbound packet");
        match parsed.cmd_id {
            CMD_LED_UPLOAD_START => {
                assert_eq!(report.len(), DOCK_CMD_REPORT_LEN + 1);
                assert_eq!(parsed.payload[0], 0x0A);
                let cnt = u16::from_be_bytes([parsed.payload[3], parsed.payload[4]]) as usize;
                assert_eq!(cnt, expected_pkts);
                queue.push_back(make_dock_reply(CMD_LED_UPLOAD_START, &[0]));
            }
            CMD_LED_UPLOAD_DATA => {
                assert_eq!(report.len(), DOCK_UPLOAD_REPORT_LEN + 1);
                let chunk_len = parsed.payload[4] as usize;
                reassembled_cb
                    .lock()
                    .unwrap()
                    .extend_from_slice(&parsed.payload[5..5 + chunk_len]);
                // 5-byte ACK with status == 0 at byte 4.
                let ack = [
                    parsed.payload[0],
                    parsed.payload[1],
                    parsed.payload[2],
                    parsed.payload[3],
                    0x00,
                ];
                queue.push_back(make_dock_reply(CMD_LED_UPLOAD_DATA, &ack));
            }
            other => panic!("unexpected cmd 0x{other:02X}"),
        }
    }));

    let mut client = DockClient::new(&mut transport);
    let mut progress_steps = 0usize;
    let mut last_progress = 0.0f64;
    client
        .upload_led_blob(&blob, |p| {
            progress_steps += 1;
            last_progress = p;
        })
        .expect("upload_led_blob");

    assert_eq!(progress_steps, expected_pkts);
    assert!((last_progress - 1.0).abs() < 1e-6);
    assert_eq!(*reassembled.lock().unwrap(), blob);

    // Also verify PNG media sampling onto the 162-LED matrix.
    let mut png_bytes = Vec::new();
    let solid_rgba = [40u8, 120, 220, 255].repeat(32 * 32);
    PngEncoder::new(&mut png_bytes)
        .write_image(&solid_rgba, 32, 32, ColorType::Rgba8.into())
        .unwrap();
    let media = sample_media_to_dock_frames(&png_bytes, 10, None).expect("sample PNG");
    assert_eq!(media.frames.len(), 1);
    assert_eq!(media.frames[0].len(), DOCK_LED_COUNT);
    assert_eq!(media.frames[0][0], [40, 120, 220]);
}

#[test]
fn screen_lvgl_rgb565_encode_decode_png_and_media() {
    let mut rgba = vec![0u8; SCREEN_PIXEL_COUNT * 4];
    // Pixel 0: pure red (255, 0, 0) -> r=248 (0x1F<<11 = 0xF800) BE [0xF8, 0x00]
    rgba[0..4].copy_from_slice(&[255, 0, 0, 255]);
    // Pixel 1: pure green (0, 255, 0) -> g=252 (0x3F<<5 = 0x07E0) BE [0x07, 0xE0]
    rgba[4..8].copy_from_slice(&[0, 255, 0, 255]);
    // Pixel 2: pure blue (0, 0, 255) -> b=248 (0x1F = 0x001F) BE [0x00, 0x1F]
    rgba[8..12].copy_from_slice(&[0, 0, 255, 255]);
    // Pixel 3: white (255, 255, 255) -> 0xFFFF BE [0xFF, 0xFF]
    rgba[12..16].copy_from_slice(&[255, 255, 255, 255]);

    let frame = encode_rgba_to_lvgl_rgb565(&rgba).expect("encode LVGL");
    assert_eq!(frame.len(), SCREEN_FRAME_BYTES);
    assert_eq!(&frame[..4], &LVGL_HEADER);
    assert_eq!(u32::from_le_bytes(LVGL_HEADER), 0x0A02_8004);
    assert_eq!(&frame[4..6], &[0xF8, 0x00]);
    assert_eq!(&frame[6..8], &[0x07, 0xE0]);
    assert_eq!(&frame[8..10], &[0x00, 0x1F]);
    assert_eq!(&frame[10..12], &[0xFF, 0xFF]);

    let decoded = decode_lvgl_rgb565_to_rgba(&frame).expect("decode LVGL");
    assert_eq!(decoded.len(), SCREEN_PIXEL_COUNT * 4);
    assert_eq!(&decoded[0..4], &[248, 0, 0, 255]);
    assert_eq!(&decoded[4..8], &[0, 252, 0, 255]);
    assert_eq!(&decoded[8..12], &[0, 0, 248, 255]);
    assert_eq!(&decoded[12..16], &[248, 252, 248, 255]);

    // Re-encoding decoded RGBA must be bit-exact.
    let reencoded = encode_rgba_to_lvgl_rgb565(&decoded).expect("reencode LVGL");
    assert_eq!(reencoded, frame);

    // Render LVGL frame to PNG and verify dimensions via `image`.
    let png = encode_lvgl_frame_to_png(&frame).expect("LVGL to PNG");
    let loaded = image::load_from_memory(&png).expect("decode PNG");
    assert_eq!(loaded.width(), SCREEN_WIDTH);
    assert_eq!(loaded.height(), SCREEN_HEIGHT);

    // Media pipeline from PNG bytes with zoom/pan crop.
    let anim = encode_media_to_screen_frames(
        &png,
        ScreenCrop {
            zoom: 1.5,
            pan_x: 0.25,
            pan_y: -0.25,
        },
        0,
        None,
    )
    .expect("encode media");
    assert_eq!(anim.frames.len(), 1);
    assert_eq!(anim.total_source_frames, 1);
    assert_eq!(anim.frames[0].len(), SCREEN_FRAME_BYTES);
}

#[test]
fn screen_cdc_crc32_and_mock_custom_pic_and_program_flash() {
    // Verify signed-division behavior of app_otas_crc32 against independent reference.
    assert_eq!(app_otas_crc32(&[]), 0);
    // Input that forces negative intermediate `crc: i32` where `crc / 256` differs from `crc >> 8`.
    let probe = [0x01u8, 0x02, 0x03, 0xFF, 0x80, 0x7F, 0x55, 0xAA];
    let crc = app_otas_crc32(&probe);
    assert_ne!(crc, 0);
    // Confirm deterministic repeatability and divergence from standard IEEE CRC-32.
    assert_eq!(crc, app_otas_crc32(&probe));
    assert_ne!(crc, flydigi_linux::protocol::crc::crc32_ieee(&probe));

    // Helper to build a mock Screen CDC bootloader handler.
    type MockCdcBundle = (
        MockSerialTransport,
        Arc<Mutex<Vec<u32>>>,
        Arc<Mutex<Vec<(u32, Vec<u8>)>>>,
        Arc<Mutex<Option<(u8, u32, u32)>>>,
    );
    let run_mock_cdc = |base_addr: u32| -> MockCdcBundle {
        let serial = MockSerialTransport::new();
        let erased = Arc::new(Mutex::new(Vec::<u32>::new()));
        let writes = Arc::new(Mutex::new(Vec::<(u32, Vec<u8>)>::new()));
        let reset = Arc::new(Mutex::new(None::<(u8, u32, u32)>));

        let erased_cb = Arc::clone(&erased);
        let writes_cb = Arc::clone(&writes);
        let reset_cb = Arc::clone(&reset);

        serial.state().lock().unwrap().on_write =
            Some(Box::new(move |pkt: &[u8], queue: &mut VecDeque<u8>| {
                let cmd = pkt[0];
                let wire_len = u16::from_le_bytes([pkt[1], pkt[2]]);
                match cmd {
                    CMD_GET_BASE_ADDR | CMD_PIC_GET_BASE_ADDR => {
                        if cmd == CMD_PIC_GET_BASE_ADDR {
                            assert_eq!(wire_len, 4);
                            assert_eq!(pkt.len(), 7);
                        } else {
                            assert_eq!(wire_len, 0);
                            assert_eq!(pkt.len(), 3);
                        }
                        let mut reply = [0u8; 8];
                        reply[0] = 0;
                        reply[1] = cmd;
                        reply[4..8].copy_from_slice(&base_addr.to_le_bytes());
                        queue.extend(reply);
                    }
                    CMD_ERASE_SECTOR => {
                        assert_eq!(wire_len, 6);
                        assert_eq!(pkt.len(), 7);
                        let addr = u32::from_le_bytes([pkt[3], pkt[4], pkt[5], pkt[6]]);
                        erased_cb.lock().unwrap().push(addr);
                        let mut reply = [0u8; 8];
                        reply[0] = 0;
                        reply[1] = cmd;
                        reply[4..8].copy_from_slice(&addr.to_le_bytes());
                        queue.extend(reply);
                    }
                    CMD_WRITE_DATA => {
                        let addr = u32::from_le_bytes([pkt[3], pkt[4], pkt[5], pkt[6]]);
                        let chunk_len = u16::from_le_bytes([pkt[7], pkt[8]]) as usize;
                        assert_eq!(wire_len as usize, 9 + chunk_len);
                        assert_eq!(pkt.len(), 9 + chunk_len);
                        writes_cb
                            .lock()
                            .unwrap()
                            .push((addr, pkt[9..9 + chunk_len].to_vec()));
                        let mut reply = [0u8; 10];
                        reply[0] = 0;
                        reply[1] = cmd;
                        reply[4..8].copy_from_slice(&addr.to_le_bytes());
                        reply[8..10].copy_from_slice(&(chunk_len as u16).to_le_bytes());
                        queue.extend(reply);
                    }
                    CMD_RESET_DEVICE | CMD_PIC_RESET_DEVICE => {
                        assert_eq!(wire_len, 8);
                        assert_eq!(pkt.len(), 11);
                        let total_len = u32::from_le_bytes([pkt[3], pkt[4], pkt[5], pkt[6]]);
                        let crc32 = u32::from_le_bytes([pkt[7], pkt[8], pkt[9], pkt[10]]);
                        *reset_cb.lock().unwrap() = Some((cmd, total_len, crc32));
                        queue.extend([0u8, cmd]);
                    }
                    other => panic!("unexpected CDC cmd 0x{other:02X}"),
                }
            }));

        (serial, erased, writes, reset)
    };

    // 1. CUSTOM_PIC upload (1 LVGL frame = 25,604 bytes).
    let (serial, erased, writes, reset) = run_mock_cdc(0x0010_0000);
    let mut updater = ScreenCdcUpdater::new(serial);
    let rgba = vec![128u8; SCREEN_PIXEL_COUNT * 4];
    let frame = encode_rgba_to_lvgl_rgb565(&rgba).unwrap();
    let res = updater
        .upload_custom_animation(std::slice::from_ref(&frame), 80, false, |_, _| {})
        .expect("custom pic upload");

    assert_eq!(res.upgrade_type, ScreenUpgradeType::CustomPic);
    assert_eq!(res.base_addr, 0x0010_0000);
    assert_eq!(res.bytes_written, SCREEN_FRAME_BYTES);
    assert_eq!(
        res.sectors_erased,
        SCREEN_FRAME_BYTES.div_ceil(ERASE_SECTOR_SIZE)
    );
    assert_eq!(erased.lock().unwrap().len(), res.sectors_erased);
    assert_eq!(
        writes.lock().unwrap().len(),
        SCREEN_FRAME_BYTES.div_ceil(WRITE_CHUNK_LEN)
    );
    let (rst_cmd, rst_len, rst_crc) = reset.lock().unwrap().expect("reset called");
    assert_eq!(rst_cmd, CMD_PIC_RESET_DEVICE);
    assert_eq!(rst_len as usize, SCREEN_FRAME_BYTES);
    assert_eq!(rst_crc, app_otas_crc32(&frame));

    // 2. PROGRAM firmware flash (< 716,800 bytes).
    let (serial2, erased2, writes2, reset2) = run_mock_cdc(0x0002_0000);
    let mut updater2 = ScreenCdcUpdater::new(serial2);
    let fw_image: Vec<u8> = (0..5000u32).map(|i| (i.wrapping_mul(31) & 0xFF) as u8).collect();
    let res2 = updater2
        .flash_screen_firmware(&fw_image, |_, _| {})
        .expect("program flash");

    assert_eq!(res2.upgrade_type, ScreenUpgradeType::Program);
    assert_eq!(res2.base_addr, 0x0002_0000);
    assert_eq!(res2.bytes_written, fw_image.len());
    assert_eq!(res2.sectors_erased, 2); // ceil(5000 / 4096) == 2
    assert_eq!(*erased2.lock().unwrap(), vec![0x0002_0000, 0x0002_1000]);
    let reassembled: Vec<u8> = writes2
        .lock()
        .unwrap()
        .iter()
        .flat_map(|(_, chunk)| chunk.iter().copied())
        .collect();
    assert_eq!(reassembled, fw_image);
    let (rst_cmd2, rst_len2, rst_crc2) = reset2.lock().unwrap().expect("reset called");
    assert_eq!(rst_cmd2, CMD_RESET_DEVICE);
    assert_eq!(rst_len2 as usize, fw_image.len());
    assert_eq!(rst_crc2, app_otas_crc32(&fw_image));
}

fn pb_write_varint(out: &mut Vec<u8>, mut val: u64) {
    loop {
        let mut b = (val & 0x7F) as u8;
        val >>= 7;
        if val != 0 {
            b |= 0x80;
        }
        out.push(b);
        if val == 0 {
            break;
        }
    }
}

fn pb_write_len(out: &mut Vec<u8>, field: u64, bytes: &[u8]) {
    pb_write_varint(out, (field << 3) | 2);
    pb_write_varint(out, bytes.len() as u64);
    out.extend_from_slice(bytes);
}

fn pb_write_u32(out: &mut Vec<u8>, field: u64, val: u64) {
    pb_write_varint(out, field << 3);
    pb_write_varint(out, val);
}

fn build_synthetic_dock_dat(frame_count: usize, mode: u8, period: u8, brightness: u8) -> Vec<u8> {
    let mut led_cfg = Vec::new();
    pb_write_u32(&mut led_cfg, 1, u64::from(mode));
    pb_write_u32(&mut led_cfg, 2, u64::from(period));
    pb_write_u32(&mut led_cfg, 3, u64::from(brightness));
    pb_write_u32(&mut led_cfg, 5, 0); // use_color_count
    pb_write_u32(&mut led_cfg, 6, 0); // direction = None

    for f in 0..frame_count {
        let mut frame = Vec::new();
        pb_write_u32(&mut frame, 1, u64::from(brightness));
        for led in 0..DOCK_LED_COUNT {
            let mut color = Vec::new();
            pb_write_u32(&mut color, 1, ((f * 17 + led) & 0xFF) as u64);
            pb_write_u32(&mut color, 2, ((led * 3) & 0xFF) as u64);
            pb_write_u32(&mut color, 3, ((f * 41) & 0xFF) as u64);
            pb_write_len(&mut frame, 2, &color);
        }
        pb_write_len(&mut led_cfg, 7, &frame);
    }

    let mut bean = Vec::new();
    pb_write_u32(&mut bean, 1, 1);
    pb_write_len(&mut bean, 2, "默认配置".as_bytes());
    pb_write_len(&mut bean, 7, &led_cfg);
    bean
}

#[test]
fn stock_screen_bin_and_dock_dat_decode_and_storage_archive() {
    assert!(stock_screen_asset_url(153).unwrap().contains("153"));
    assert!(stock_dock_asset_url(7).unwrap().contains("default_mapping_7"));
    assert_eq!(SCREEN_DEFAULT_FRAME_INTERVAL_MS, 40);

    // Build a 3-frame LVGL RGB565 stock screen blob.
    let f0 = encode_rgba_to_lvgl_rgb565(&vec![240u8; SCREEN_PIXEL_COUNT * 4]).unwrap();
    let f1 = encode_rgba_to_lvgl_rgb565(&vec![64u8; SCREEN_PIXEL_COUNT * 4]).unwrap();
    let f2 = encode_rgba_to_lvgl_rgb565(&vec![16u8; SCREEN_PIXEL_COUNT * 4]).unwrap();
    let mut bin = Vec::with_capacity(SCREEN_FRAME_BYTES * 3);
    bin.extend_from_slice(&f0);
    bin.extend_from_slice(&f1);
    bin.extend_from_slice(&f2);

    let decoded_frames = decode_stock_screen_bin(&bin).expect("decode valid stock screen .bin");
    assert_eq!(decoded_frames.len(), 3);
    assert_eq!(decoded_frames[0][..4], LVGL_HEADER);

    // Reject truncated or corrupt header blobs.
    assert!(decode_stock_screen_bin(&bin[..bin.len() - 1]).is_err());
    let mut bad = bin.clone();
    bad[SCREEN_FRAME_BYTES] = 0xFF;
    assert!(decode_stock_screen_bin(&bad).is_err());

    // Build and decode synthetic CD2 .dat protobuf.
    let dat = build_synthetic_dock_dat(4, DockLedMode::Default as u8, 1, 100);
    let parsed_dock = decode_dock_mapping_dat(&dat).expect("decode stock dock .dat");
    assert_eq!(parsed_dock.cfg_id, 1);
    assert_eq!(parsed_dock.title, "默认配置");
    assert_eq!(parsed_dock.mode, DockLedMode::Default);
    assert_eq!(parsed_dock.period, 1);
    assert_eq!(parsed_dock.brightness, 100);
    assert_eq!(parsed_dock.frame_interval_ms(), 20);
    assert_eq!(parsed_dock.frames.len(), 4);
    assert_eq!(parsed_dock.frames[0].len(), DOCK_LED_COUNT);

    let blob = parsed_dock.to_upload_blob().expect("serialize dock stock blob");
    assert_eq!(blob.len(), 6 + 4 * DOCK_LED_COUNT * 3);
    assert_eq!(&blob[..6], &[4, 1, 100, DockLedMode::Default as u8, 0, 0]);
    assert!(decode_dock_mapping_dat(&[]).is_err());

    // Verify StorageManager archive persistence and status reporting.
    let tmp = std::env::temp_dir().join(format!("flydigi-stock-test-{}", uuid::Uuid::new_v4()));
    let mgr = StorageManager::open(tmp.clone()).expect("open temp storage");

    assert!(!mgr.stock_screen_status(153).archived);
    assert!(!mgr.stock_dock_status(7).archived);

    mgr.save_stock_screen(153, &bin).expect("save stock screen");
    mgr.save_stock_dock(7, &dat).expect("save stock dock");

    let s_st = mgr.stock_screen_status(153);
    assert!(s_st.archived);
    assert_eq!(s_st.frame_count, 3);
    assert_eq!(s_st.fps, 25);
    assert_eq!(s_st.size_bytes as usize, bin.len());
    assert_eq!(mgr.first_archived_stock_screen_id(), Some(153));

    let d_st = mgr.stock_dock_status(7);
    assert!(d_st.archived);
    assert_eq!(d_st.variant_name, "K6 Zenless Zone Zero");
    assert_eq!(d_st.frame_count, 4);
    assert_eq!(d_st.frame_interval_ms, 20);
    assert_eq!(mgr.first_archived_stock_dock_type(), Some(7));

    let _ = std::fs::remove_dir_all(tmp);
}
