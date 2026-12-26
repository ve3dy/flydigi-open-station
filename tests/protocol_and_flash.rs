use axum::http::StatusCode;
use flydigi_linux::daemon::{self, EngineState};
use flydigi_linux::flash::{jieli, mh_k6up, mh_legacy, telink};
use flydigi_linux::hid::descriptor::{ParsedDescriptor, parse_report_descriptor};
use flydigi_linux::hid::{HidDeviceInfo, MockHidTransport};
use flydigi_linux::protocol::crc::{crc16_ccitt, crc16_modbus, crc32_ieee, crc32_mpeg2};
use flydigi_linux::protocol::{
    ChipModule, Gpa6Client, build_enter_upgrade_mode_body, parse_device_info_reply,
    parse_gpa6_reply,
};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

fn dummy_info(uses_report_ids: bool) -> HidDeviceInfo {
    HidDeviceInfo {
        path: PathBuf::from("/dev/mock0"),
        vid: 0x37D7,
        pid: 0x2502,
        name: "Mock Flydigi".into(),
        phys: "usb-mock-1/input2".into(),
        uniq: "mock".into(),
        descriptor: ParsedDescriptor {
            usages: vec![(0xFFA0, 0x0001), (0xFFEF, 0x0001)],
            uses_report_ids,
            input_report_ids: if uses_report_ids { vec![5, 0xA2] } else { vec![] },
            output_report_ids: if uses_report_ids { vec![5, 0xA1] } else { vec![] },
            feature_report_ids: vec![],
            max_input_len: 64,
            max_output_len: 64,
            max_feature_len: 64,
        },
    }
}

#[test]
fn test_crc_vectors() {
    let check = b"123456789";
    assert_eq!(crc16_modbus(check), 0x4B37);
    assert_eq!(crc16_ccitt(check, 0x0000), 0x31C3); // XMODEM / JieLi
    assert_eq!(crc16_ccitt(check, 0xFFFF), 0x29B1); // CCITT-FALSE / GPA6
    assert_eq!(crc32_mpeg2(check), 0x0376_E6E7); // Legacy MH
    assert_eq!(crc32_ieee(check), 0xCBF4_3926); // GPA6 A3/A4
}

#[test]
fn test_captured_apex6_descriptors() {
    // Captured from live Apex 6 Pro ZZZ /dev/hidraw16 (0xFFA0 unnumbered 32B)
    let desc_ffa0 = hex::decode(
        "06a0ff0901a1010903150026ff007508952081020905150026ff00750895209102c0",
    )
    .unwrap();
    let p1 = parse_report_descriptor(&desc_ffa0);
    assert!(p1.has_usage_page(0xFFA0));
    assert!(!p1.uses_report_ids);
    assert_eq!(p1.max_input_len, 32);
    assert_eq!(p1.max_output_len, 32);

    // Captured from live Apex 6 Pro ZZZ /dev/hidraw17 (0xFFEF Report ID 5, 64B total)
    let desc_ffef = hex::decode(
        "06efff0900a1018505150026ff00953f750809018102090291020903b102c0",
    )
    .unwrap();
    let p2 = parse_report_descriptor(&desc_ffef);
    assert!(p2.has_usage_page(0xFFEF));
    assert!(p2.uses_report_ids);
    assert_eq!(p2.input_report_ids, vec![5]);
    assert_eq!(p2.output_report_ids, vec![5]);
    assert_eq!(p2.max_input_len, 64);
    assert_eq!(p2.max_output_len, 64);
}

#[test]
fn test_gpa6_live_reply_and_enter_upgrade_frames() {
    // Actual captured GetInfo 0x01 reply from user's Apex 6 Pro ZZZ
    let raw = hex::decode("5aa50101009900000000002a45010090510000010900000146000010569f0042")
        .unwrap();
    let body = parse_gpa6_reply(&raw).expect("valid checksum");
    let info = parse_device_info_reply(&body).unwrap();
    assert_eq!(info.device_id, 153);
    assert_eq!(info.device_code, "k6");
    assert_eq!(info.fw_main.to_dotted(), "9.0.5.1");
    assert_eq!(info.fw_rf.to_dotted(), "1.0.5.6");
    assert_eq!(info.fw_si.to_dotted(), "0.1.0.9");
    assert_eq!(info.fw_screen.to_dotted(), "0.1.4.6");
    assert_eq!(info.features, 0x9F);

    // Upgrade mode target frames (verified against xHaptics Engine.exe 0x14027d080)
    let f_main = build_enter_upgrade_mode_body(ChipModule::Main.upgrade_mode_target().unwrap());
    assert_eq!(&f_main[..5], &[0x5A, 0xA5, 0x1F, 0x03, 0x00]);
    assert_eq!(f_main[31], 0x22);

    let f_rf = build_enter_upgrade_mode_body(ChipModule::Rf.upgrade_mode_target().unwrap());
    assert_eq!(&f_rf[..5], &[0x5A, 0xA5, 0x1F, 0x03, 0x01]);
    assert_eq!(f_rf[31], 0x23);

    let f_si = build_enter_upgrade_mode_body(ChipModule::Si.upgrade_mode_target().unwrap());
    assert_eq!(&f_si[..5], &[0x5A, 0xA5, 0x1F, 0x03, 0x02]);
    assert_eq!(f_si[31], 0x24);

    assert_eq!(ChipModule::Dongle.upgrade_mode_target(), None);
}

#[test]
fn test_gpa6_a3_ram_read_and_crc_verification() {
    let payload: Vec<u8> = (0u8..42).collect();
    let expected_crc = crc32_ieee(&payload);
    let payload_clone = payload.clone();

    let mut mock = MockHidTransport::new(dummy_info(false));
    mock.state().lock().unwrap().on_write = Some(Box::new(move |req, q| {
        // req[0] is report_id 0x00, body starts at req[1..33]
        assert_eq!(req[1], 0x5A);
        assert_eq!(req[2], 0xA5);
        assert_eq!(req[3], 0xA3);
        let op = req[5];
        let ram_id = req[6];
        let mut resp = [0u8; 32];
        resp[0] = 0x5A;
        resp[1] = 0xA5;
        resp[2] = 0xA3;
        if op == 1 {
            resp[3] = 1;
            resp[4] = 0;
            resp[5] = ram_id;
            resp[6] = 0; // slot 0
            resp[7..9].copy_from_slice(&(payload_clone.len() as u16).to_le_bytes());
            resp[9..13].copy_from_slice(&expected_crc.to_le_bytes());
        } else {
            let chunk_idx = req[7] as usize;
            let start = chunk_idx * 16;
            let end = (start + 16).min(payload_clone.len());
            let slice = &payload_clone[start..end];
            resp[3] = 0;
            resp[4] = 0;
            resp[5] = ram_id;
            resp[6] = 0;
            resp[7..9].copy_from_slice(&(payload_clone.len() as u16).to_le_bytes());
            resp[9] = chunk_idx as u8;
            resp[10] = slice.len() as u8;
            resp[11..11 + slice.len()].copy_from_slice(slice);
        }
        resp[31] = resp[2..31].iter().fold(0u8, |a, &b| a.wrapping_add(b));
        q.push_back(resp.to_vec());
    }));

    let mut client = Gpa6Client::new(&mut mock);
    let read_back = client.read_ram_block(5).unwrap();
    assert_eq!(read_back, payload);
}

fn synthetic_mh_image(size: usize) -> Vec<u8> {
    let mut img = vec![0x5Au8; size];
    // Initial SP = 0x2000FBB8
    img[0..4].copy_from_slice(&0x2000_FBB8u32.to_le_bytes());
    // Reset vector = 0x08005085 (Thumb bit set, inside APP)
    img[4..8].copy_from_slice(&0x0800_5085u32.to_le_bytes());
    for (i, b) in img.iter_mut().enumerate().skip(8) {
        *b = (i as u8).wrapping_mul(37).wrapping_add(11);
    }
    img
}

#[test]
fn test_mh_image_validation_guards() {
    let valid = synthetic_mh_image(257); // unaligned -> padded to 260
    let (padded, info) = mh_k6up::prepare_mh_image(&valid, Some("OTA_K6_MH2213_V9086.bin")).unwrap();
    assert_eq!(info.raw_len, 257);
    assert_eq!(padded.len(), 260);
    assert_eq!(&padded[257..], &[0xFF, 0xFF, 0xFF]);

    // Reject *_ALL_* SWD images
    assert!(mh_k6up::prepare_mh_image(&valid, Some("K6_MH2213_ALL_V9086.bin")).is_err());

    // Reject invalid SP
    let mut bad_sp = valid.clone();
    bad_sp[0..4].copy_from_slice(&0x1000_0000u32.to_le_bytes());
    assert!(mh_k6up::prepare_mh_image(&bad_sp, None).is_err());

    // Reject non-Thumb reset vector
    let mut bad_rv = valid.clone();
    bad_rv[4..8].copy_from_slice(&0x0800_5084u32.to_le_bytes());
    assert!(mh_k6up::prepare_mh_image(&bad_rv, None).is_err());
}

#[test]
fn test_mh_k6up_full_flash_with_busy_and_offset_rollback() {
    let raw = synthetic_mh_image(1024);
    let (padded, _) = mh_k6up::prepare_mh_image(&raw, Some("OTA_K6_MH2213_V9086.bin")).unwrap();

    let received_buf = Arc::new(Mutex::new(Vec::<u8>::new()));
    let expected_len = Arc::new(Mutex::new(0u32));
    let injected_rollback = Arc::new(Mutex::new(false));
    let reset_called = Arc::new(Mutex::new(false));

    let rb = Arc::clone(&received_buf);
    let el = Arc::clone(&expected_len);
    let ir = Arc::clone(&injected_rollback);
    let rc = Arc::clone(&reset_called);

    let mut mock = MockHidTransport::new(dummy_info(true));
    mock.state().lock().unwrap().on_write = Some(Box::new(move |pkt, q| {
        assert_eq!(pkt.len(), 64);
        assert_eq!(pkt[0], mh_k6up::REPORT_ID);
        assert_eq!(&pkt[1..5], b"K6UP");
        let cmd = pkt[5];
        let seq = u16::from_le_bytes([pkt[6], pkt[7]]);

        let make_resp = |status: u8, state: u8, exp: u32, rec: u32, crc: u32| -> Vec<u8> {
            let mut r = vec![0u8; 64];
            r[0] = mh_k6up::REPORT_ID;
            r[1..5].copy_from_slice(b"K6UP");
            r[5] = cmd;
            r[6..8].copy_from_slice(&seq.to_le_bytes());
            r[8] = status;
            r[9] = state;
            r[10..14].copy_from_slice(&exp.to_le_bytes());
            r[14..18].copy_from_slice(&rec.to_le_bytes());
            r[18..22].copy_from_slice(&crc.to_le_bytes());
            r[24..28].copy_from_slice(&0x0800_5000u32.to_le_bytes());
            r[28..32].copy_from_slice(&0x0804_FFFFu32.to_le_bytes());
            r[32..36].copy_from_slice(&0x0805_0000u32.to_le_bytes());
            r[36..40].copy_from_slice(&0x0809_FFFFu32.to_le_bytes());
            r[40..42].copy_from_slice(&48u16.to_le_bytes()); // max_chunk = 48
            r[42] = 1; // protocol version 1
            r
        };

        match cmd {
            mh_k6up::CMD_HELLO => {
                q.push_back(make_resp(0, 0, 0, 0, 0));
            }
            mh_k6up::CMD_BEGIN => {
                let len = u32::from_le_bytes([pkt[8], pkt[9], pkt[10], pkt[11]]);
                *el.lock().unwrap() = len;
                rb.lock().unwrap().clear();
                q.push_back(make_resp(0, 1, len, 0, 0));
            }
            mh_k6up::CMD_DATA => {
                let off = u32::from_le_bytes([pkt[8], pkt[9], pkt[10], pkt[11]]) as usize;
                let dlen = u16::from_le_bytes([pkt[12], pkt[13]]) as usize;
                let mut buf = rb.lock().unwrap();
                let exp = *el.lock().unwrap();
                // Simulate a single BUSY rollback at offset 240 to test recovery
                let mut inj = ir.lock().unwrap();
                if off == 240 && !*inj {
                    *inj = true;
                    q.push_back(make_resp(mh_k6up::STATUS_BUSY, 1, exp, buf.len() as u32, 0));
                    return;
                }
                if off == buf.len() {
                    buf.extend_from_slice(&pkt[14..14 + dlen]);
                    q.push_back(make_resp(0, 1, exp, buf.len() as u32, 0));
                } else {
                    q.push_back(make_resp(
                        mh_k6up::STATUS_BAD_OFFSET,
                        1,
                        exp,
                        buf.len() as u32,
                        0,
                    ));
                }
            }
            mh_k6up::CMD_STATUS => {
                let rec = rb.lock().unwrap().len() as u32;
                let exp = *el.lock().unwrap();
                q.push_back(make_resp(0, 1, exp, rec, 0));
            }
            mh_k6up::CMD_END => {
                let buf = rb.lock().unwrap();
                let exp = *el.lock().unwrap();
                let crc = crc32_ieee(&buf);
                q.push_back(make_resp(0, 2, exp, buf.len() as u32, crc));
            }
            mh_k6up::CMD_RESET => {
                *rc.lock().unwrap() = true;
                let exp = *el.lock().unwrap();
                q.push_back(make_resp(0, 2, exp, exp, 0));
            }
            _ => {}
        }
    }));

    let cfg = mh_k6up::K6upConfig {
        data_window_chunks: 4,
        ..Default::default()
    };
    let res = mh_k6up::flash_k6up(&mut mock, &padded, &cfg, |_, _| {}).unwrap();
    assert_eq!(res.image_len, padded.len());
    assert_eq!(res.device_crc, crc32_ieee(&padded));
    assert_eq!(res.max_chunk, 48);
    assert!(res.reset_sent);
    assert!(*reset_called.lock().unwrap());
    assert_eq!(*received_buf.lock().unwrap(), padded);
}

#[test]
fn test_mh_legacy_feature_bootloader_full_cycle() {
    let raw = synthetic_mh_image(512);
    let flash_mem = Arc::new(Mutex::new(Vec::<u8>::new()));
    let read_cursor = Arc::new(Mutex::new(0usize));
    let flag_mem = Arc::new(Mutex::new([0u8; 12]));
    let rebooted = Arc::new(Mutex::new(false));

    let fm_w = Arc::clone(&flash_mem);
    let rc_w = Arc::clone(&read_cursor);
    let fl_w = Arc::clone(&flag_mem);
    let rb_w = Arc::clone(&rebooted);

    let fm_r = Arc::clone(&flash_mem);
    let rc_r = Arc::clone(&read_cursor);
    let fl_r = Arc::clone(&flag_mem);

    let mut mock = MockHidTransport::new(dummy_info(true));
    {
        let st = mock.state();
        let mut g = st.lock().unwrap();
        g.on_send_feature = Some(Box::new(move |pkt| {
            match pkt[0] {
                mh_legacy::REPORT_ADDR => {
                    assert_eq!(pkt.len(), 9);
                    let addr = u32::from_le_bytes([pkt[1], pkt[2], pkt[3], pkt[4]]) as usize;
                    *rc_w.lock().unwrap() = addr;
                }
                mh_legacy::REPORT_ERASE => {
                    assert_eq!(pkt.len(), 5);
                    fm_w.lock().unwrap().clear();
                }
                mh_legacy::REPORT_DATA => {
                    assert_eq!(pkt.len(), 63);
                    let len = pkt[1] as usize;
                    fm_w.lock().unwrap().extend_from_slice(&pkt[3..3 + len]);
                }
                mh_legacy::REPORT_FLAG => {
                    assert_eq!(pkt.len(), 13);
                    fl_w.lock().unwrap().copy_from_slice(&pkt[1..13]);
                }
                mh_legacy::REPORT_REBOOT => {
                    assert_eq!(pkt, &[0x05, 0xA5, 0xA5, 0xA5, 0xA5]);
                    *rb_w.lock().unwrap() = true;
                }
                other => panic!("unexpected feature report 0x{other:02X}"),
            }
            Ok(())
        }));
        g.on_get_feature = Some(Box::new(move |rid, len| {
            match rid {
                mh_legacy::REPORT_DATA => {
                    assert_eq!(len, 63);
                    let mem = fm_r.lock().unwrap();
                    let mut cur = rc_r.lock().unwrap();
                    let take = mh_legacy::CHUNK_LEN.min(mem.len().saturating_sub(*cur));
                    let mut out = vec![0u8; 63];
                    out[0] = mh_legacy::REPORT_DATA;
                    out[1] = take as u8;
                    out[3..3 + take].copy_from_slice(&mem[*cur..*cur + take]);
                    *cur += take;
                    Ok(out)
                }
                mh_legacy::REPORT_FLAG => {
                    assert_eq!(len, 13);
                    let mut out = vec![0u8; 13];
                    out[0] = mh_legacy::REPORT_FLAG;
                    out[1..13].copy_from_slice(&*fl_r.lock().unwrap());
                    Ok(out)
                }
                other => panic!("unexpected get_feature 0x{other:02X}"),
            }
        }));
    }

    let res = mh_legacy::flash_mh_legacy(&mut mock, &raw, true, |_, _| {}).unwrap();
    assert_eq!(res.bytes_written, raw.len());
    assert_eq!(res.crc32_mpeg2, crc32_mpeg2(&raw));
    assert!(res.verified);
    assert!(*rebooted.lock().unwrap());
    assert_eq!(*flash_mem.lock().unwrap(), raw);
}

#[test]
fn test_telink_full_flash_and_crc_verification() {
    // Build synthetic valid Telink KNLT binary (size = 100 bytes = 0x64)
    let declared_size = 100usize;
    let mut raw = vec![0x33u8; declared_size];
    raw[8..12].copy_from_slice(b"KNLT");
    raw[24..28].copy_from_slice(&(declared_size as u32).to_le_bytes());
    raw[declared_size - 4..declared_size].copy_from_slice(&0x1234_5678u32.to_le_bytes());

    let (padded, info) = telink::prepare_telink_image(&raw).unwrap();
    assert_eq!(info.declared_size, declared_size);
    assert_eq!(padded.len(), declared_size + 16);

    let received = Arc::new(Mutex::new(Vec::<u8>::new()));
    let got_start = Arc::new(Mutex::new(false));
    let got_end = Arc::new(Mutex::new(None::<u16>));

    let r_buf = Arc::clone(&received);
    let r_start = Arc::clone(&got_start);
    let r_end = Arc::clone(&got_end);

    let mut mock = MockHidTransport::new(dummy_info(true));
    mock.state().lock().unwrap().on_write = Some(Box::new(move |pkt, q| {
        assert_eq!(pkt.len(), 64);
        assert_eq!(pkt[0], 0x05);
        assert_eq!(pkt[1], 0x02);
        let plen = pkt[2] as usize;
        if plen == 2 && pkt[4] == 0x01 && pkt[5] == 0xFF {
            *r_start.lock().unwrap() = true;
            q.push_back(vec![0x05, 0x02, 0x01, 0x00, 0x00]);
        } else if plen == 6 && pkt[4] == 0x02 && pkt[5] == 0xFF {
            let last_idx = u16::from_le_bytes([pkt[6], pkt[7]]);
            let check = u16::from_le_bytes([pkt[8], pkt[9]]);
            assert_eq!(last_idx.wrapping_add(check), 0);
            *r_end.lock().unwrap() = Some(last_idx);
            q.push_back(vec![0x05, 0x02, 0x03, 0x00, 0x06, 0xFF, 0x00]);
        } else {
            assert_eq!(plen % 20, 0);
            for i in 0..(plen / 20) {
                let sp = &pkt[4 + i * 20..4 + (i + 1) * 20];
                let crc_calc = crc16_modbus(&sp[0..18]);
                let crc_pkt = u16::from_le_bytes([sp[18], sp[19]]);
                assert_eq!(crc_calc, crc_pkt, "Telink subpacket Modbus CRC mismatch");
                r_buf.lock().unwrap().extend_from_slice(&sp[2..18]);
            }
            q.push_back(vec![0x05, 0x02, 0x01, 0x00, 0x00]);
        }
    }));

    let res = telink::flash_telink(
        &mut mock,
        &padded,
        info.declared_size,
        Duration::from_secs(2),
        |_, _| {},
    )
    .unwrap();
    assert!(*got_start.lock().unwrap());
    assert!(got_end.lock().unwrap().is_some());
    assert_eq!(res.blocks_sent, 7); // ceil(100/16) = 7 blocks -> 112 bytes (< 116)
    let rec = received.lock().unwrap();
    assert_eq!(&rec[..declared_size], &raw[..]);
}

#[test]
fn test_jieli_full_flash_and_status_polling() {
    let firmware: Vec<u8> = (0..600).map(|i| (i * 19 + 7) as u8).collect();
    let expected_crc = crc16_ccitt(&firmware, 0x0000);

    let received = Arc::new(Mutex::new(Vec::<u8>::new()));
    let poll_count = Arc::new(Mutex::new(0u8));
    let r_buf = Arc::clone(&received);
    let pc = Arc::clone(&poll_count);

    let mut mock = MockHidTransport::new(dummy_info(true));
    mock.state().lock().unwrap().on_write = Some(Box::new(move |pkt, q| {
        assert_eq!(pkt[0], jieli::REPORT_OUT_ID);
        let cmd = pkt[1];
        let mut resp = vec![0u8; 64];
        resp[0] = jieli::REPORT_IN_ID;
        resp[1] = cmd;
        resp[2] = 0; // status OK
        match cmd {
            jieli::CMD_START => {
                let sz = u32::from_le_bytes([pkt[2], pkt[3], pkt[4], pkt[5]]);
                let crc = u16::from_le_bytes([pkt[6], pkt[7]]);
                assert_eq!(sz, 600);
                assert_eq!(crc, expected_crc);
                resp[4..6].copy_from_slice(&128u16.to_le_bytes()); // device negotiates 128-byte chunk
            }
            jieli::CMD_DATA => {
                let off = u32::from_le_bytes([pkt[5], pkt[6], pkt[7], pkt[8]]) as usize;
                let flen = pkt[9] as usize;
                let mut buf = r_buf.lock().unwrap();
                assert_eq!(off, buf.len());
                buf.extend_from_slice(&pkt[10..10 + flen]);
                resp[5..9].copy_from_slice(&(buf.len() as u32).to_le_bytes());
            }
            jieli::CMD_VERIFY => {}
            jieli::CMD_STATUS => {
                let mut c = pc.lock().unwrap();
                *c += 1;
                if *c < 2 {
                    resp[3] = 2; // verifying
                    resp[4] = 0;
                    resp[5] = 50;
                } else {
                    resp[3] = jieli::STATE_SUCCESS;
                    resp[4] = 0;
                    resp[5] = 100;
                }
            }
            _ => {}
        }
        q.push_back(resp);
    }));

    let cfg = jieli::JieliConfig {
        status_poll_interval: Duration::from_millis(1),
        ..Default::default()
    };
    let res = jieli::flash_jieli(&mut mock, &firmware, &cfg, |_, _| {}).unwrap();
    assert_eq!(res.bytes_sent, 600);
    assert_eq!(res.accepted_chunk, 128);
    assert_eq!(res.final_state, jieli::STATE_SUCCESS);
    assert_eq!(*received.lock().unwrap(), firmware);
}

#[tokio::test]
async fn test_daemon_engine_http_contract() {
    use futures_util::FutureExt;
    let state = EngineState::new(true);
    let app = daemon::build_http_router(Arc::clone(&state));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let client = reqwest::Client::new();
    let base = format!("http://{addr}");

    // 1. /api/engine/version matches Space Station 5 contract
    let ver: serde_json::Value = client
        .get(format!("{base}/api/engine/version"))
        .header("X-Client-Name", "space-station-web")
        .header("X-Protocol-Version", "1")
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(ver["protocolVersion"], 1);
    assert_eq!(ver["version"], daemon::ENGINE_VERSION);
    let token = ver["accessToken"].as_str().unwrap().to_string();
    assert!(!token.is_empty());

    // 2. Unauthorized owner acquire rejected with 401
    let unauth = client
        .post(format!("{base}/api/device/controller/owner/acquire"))
        .json(&serde_json::json!({ "uid": "test-uid" }))
        .send()
        .await
        .unwrap();
    assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

    // 3. Authorized owner lease acquire -> renew -> release
    let acq: serde_json::Value = client
        .post(format!("{base}/api/device/controller/owner/acquire"))
        .bearer_auth(&token)
        .json(&serde_json::json!({ "uid": "test-uid" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let lease_id = acq["leaseId"].as_str().unwrap();

    let ren = client
        .post(format!("{base}/api/device/controller/owner/renew"))
        .bearer_auth(&token)
        .json(&serde_json::json!({ "uid": "test-uid", "leaseId": lease_id }))
        .send()
        .await
        .unwrap();
    assert_eq!(ren.status(), StatusCode::OK);

    // 4. Create, list, and cancel a firmware batch
    let created: serde_json::Value = client
        .post(format!("{base}/api/firmware/batches"))
        .bearer_auth(&token)
        .header("Idempotency-Key", "k1")
        .json(&serde_json::json!({
            "uid": "test-uid",
            "stages": [{
                "id": "5",
                "kind": "firmware",
                "firmware": {
                    "deviceCode": "k6",
                    "chipModule": 0,
                    "chipType": 5,
                    "binUrl": "http://example.invalid/fw.bin"
                }
            }]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let batch_id = created["batch"]["id"].as_str().unwrap();
    assert_eq!(created["batch"]["state"], "ready");

    let cancelled: serde_json::Value = client
        .post(format!("{base}/api/firmware/batches/{batch_id}/cancel"))
        .bearer_auth(&token)
        .header("Idempotency-Key", "k2")
        .json(&serde_json::json!({ "revision": 1 }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(cancelled["batch"]["state"], "cancelled");

    server.abort();
    let _ = server.now_or_never();
}
