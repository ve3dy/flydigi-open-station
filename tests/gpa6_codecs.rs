use flydigi_linux::hid::descriptor::ParsedDescriptor;
use flydigi_linux::hid::{HidDeviceInfo, MockHidTransport};
use flydigi_linux::protocol::crc::crc32_ieee;
use flydigi_linux::protocol::global_config::{GlobalConfig, GlobalField};
use flydigi_linux::protocol::gpa6_ops::{
    FirmwareEvent, LcdSettings, ResetTarget, ThirdPartyStatus, parse_firmware_event_report,
    parse_firmware_event_text, parse_private_input_report,
};
use flydigi_linux::protocol::lighting::{
    LightingBase, LightingConfig, RgbColor, decode_lighting_ram, encode_lighting_ram,
};
use flydigi_linux::protocol::mapping::{
    ActivationMode, ActivationSlot, Activator, ActivatorMapping, ActivatorType, ButtonId, Curve,
    CurvePoint, GyroAxisSource, GyroMode, GyroscopeConfig, JoystickConfig, MacroAction,
    MacroActionType, MacroDefinition, MacroTriggerMode, MappingConfig, MappingLayer, MappingTarget,
    MappingVersion, RuntimePolicies, StickAngleMode, StickDirection, StickMouseConfig,
    StickMouseSource, StickZone, StickZones, TiltAxis, TiltOutput, TiltStickConfig, TriggerConfig,
    TriggerZone, TriggerZones, VibrationMotorConfig, VibrationTriggerConfig, decode_mapping_ram,
    encode_mapping_ram,
};
use flydigi_linux::protocol::motor::{
    BIND_GRIP_PARAMS, K6RealtimeSample, MotorArea, MotorRamState, MotorTarget,
    TRIGGER_HAPTIC_SCENES, TRIGGER_MODE_SCENE, TriggerMotorState, build_realtime_haptics_body,
    build_scene_params, match_scene,
};
use flydigi_linux::protocol::{APEX6_PID, FLYDIGI_VID, Gpa6Client, USAGE_PAGE_PRIVATE};
use std::collections::VecDeque;
use std::path::PathBuf;

// Real live Apex 6 Pro (Zenless Zone Zero) RAM dumps captured in work/apex6-live-backup.json
const LIVE_RAM_GLOBAL_HEX: &str = "01000000000f000000466c7964696769204150455820362050726f00000000000000000000000000000100e8030c000000000102020200000000000000000000000000000000000000000000000000000000";
const LIVE_RAM_LIGHTING_HEX: &str = "1800f4414c4748540200060000003701018000156400fa00";
const LIVE_RAM_MAPPING_HEX: &str = "ba001241584d554c09000000010000002c019001000000000000000001000000000000000000000000000000010c0000ffff0000000000000000020c0000ffff0000000000000000030b0000ffff00000000000000040b0000ffff0000000000000005180000ffff000000000000000000000400ff00ff00ff010220060c000000ff0000000000000000070c000000ff0000000000000000080c010000ffff00000000000000090c010000ffff0000000000000020020000ff00";
const LIVE_RAM_MOTORS_HEX: &str = "02020040060000000000000002004006000000000000000140014000000000000200000000000000000000000000000000000000000000000000000000000000";

fn make_mock_transport() -> MockHidTransport {
    let info = HidDeviceInfo {
        path: PathBuf::from("/dev/hidraw99"),
        vid: FLYDIGI_VID,
        pid: APEX6_PID,
        name: "Flydigi Apex 6 Pro".to_string(),
        phys: "usb-0000:00:14.0-1/input0".to_string(),
        uniq: String::new(),
        descriptor: ParsedDescriptor {
            usages: vec![(USAGE_PAGE_PRIVATE, 1)],
            uses_report_ids: false,
            ..Default::default()
        },
    };
    MockHidTransport::new(info)
}

fn make_gpa6_reply(cmd: u8, b3: u8, b4: u8, payload: &[u8]) -> Vec<u8> {
    let mut body = [0u8; 32];
    body[0] = 0x5A;
    body[1] = 0xA5;
    body[2] = cmd;
    body[3] = b3;
    body[4] = b4;
    let n = payload.len().min(26);
    body[5..5 + n].copy_from_slice(&payload[..n]);
    let cs = body[2..31].iter().fold(0u8, |acc, &b| acc.wrapping_add(b));
    body[31] = cs;
    body.to_vec()
}

#[test]
fn decode_live_apex6_global_ram() {
    let raw = hex::decode(LIVE_RAM_GLOBAL_HEX).unwrap();
    assert_eq!(raw.len(), 82);
    let cfg = GlobalConfig::decode_ram(&raw).unwrap();
    assert_eq!(cfg.display_name, "Flydigi APEX 6 Pro");
    assert_eq!(cfg.sleep_time, 15);
    assert!(!cfg.enable_quick_switch);
    assert!(cfg.enable_js_center_auto_adjust);
    assert!(!cfg.enable_local_map);
    assert_eq!(cfg.usb_return_rate_hz, 1000);
    assert_eq!(cfg.js_resolution, 12);
    assert!(!cfg.allow_thirdparty);
    assert!(!cfg.enable_xinput_home);
    assert_eq!(cfg.raw_blob.len(), 80);

    // Also decode direct 80-byte slice
    let cfg2 = GlobalConfig::decode_ram(&raw[2..82]).unwrap();
    assert_eq!(cfg, cfg2);
}

#[test]
fn decode_and_roundtrip_live_apex6_lighting_ram() {
    let raw = hex::decode(LIVE_RAM_LIGHTING_HEX).unwrap();
    let cfg = decode_lighting_ram(&raw).unwrap();
    assert_eq!(cfg.version, 2);
    assert!(!cfg.vibration);
    assert_eq!(
        cfg.base,
        LightingBase::Solid {
            color: RgbColor::new(0x80, 0x00, 0x15),
            brightness: 100,
        }
    );

    let reencoded = encode_lighting_ram(&cfg).unwrap();
    assert_eq!(reencoded, raw);

    // Empty RGBD marker returns default
    let empty = decode_lighting_ram(b"RGBD\x00\x00\x00\x00").unwrap();
    assert_eq!(empty, LightingConfig::default());

    // Round-trip multi-color breathing and streaming
    let breathing = LightingConfig {
        version: 2,
        base: LightingBase::Breathing {
            colors: vec![RgbColor::new(255, 0, 0), RgbColor::new(0, 128, 255)],
            brightness: 80,
            speed: LightingBase::speed_step_to_raw(4),
        },
        vibration: true,
    };
    assert_eq!(breathing.base.speed_step(), Some(4));
    let enc = encode_lighting_ram(&breathing).unwrap();
    assert_eq!(decode_lighting_ram(&enc).unwrap(), breathing);
}

#[test]
fn decode_and_roundtrip_live_apex6_mapping_ram() {
    let raw = hex::decode(LIVE_RAM_MAPPING_HEX).unwrap();
    let cfg = decode_mapping_ram(&raw).unwrap();
    assert_eq!(cfg.version, MappingVersion::V1_9);
    assert_eq!(cfg.runtime_policies.long_ms, 300);
    assert_eq!(cfg.runtime_policies.double_ms, 400);
    assert_eq!(cfg.layers.len(), 1);
    assert_eq!(cfg.layers[0].layer_id, 0);
    assert!(cfg.joystick_left.is_some());
    assert!(cfg.joystick_right.is_some());
    assert!(cfg.trigger_left.is_some());
    assert!(cfg.trigger_right.is_some());

    let gyro = cfg.gyroscope.as_ref().unwrap();
    assert_eq!(gyro.mode, GyroMode::Disable);
    assert_eq!(gyro.axis_x, GyroAxisSource::ImuX);
    assert_eq!(gyro.axis_y, GyroAxisSource::ImuY);
    assert_eq!(gyro.mouse_window_radius, 32);
    assert_eq!(gyro.activation_slots[0].button, ButtonId::ButtonLb);
    assert_eq!(gyro.activation_slots[0].activation, ActivationMode::Hold);

    assert!(cfg.vibration_motor_left.as_ref().unwrap().enabled);
    assert!(cfg.vibration_motor_right.as_ref().unwrap().enabled);

    let reencoded = encode_mapping_ram(&cfg).unwrap();
    assert_eq!(reencoded, raw);
}

#[test]
fn decode_live_apex6_motors_ram() {
    let raw = hex::decode(LIVE_RAM_MOTORS_HEX).unwrap();
    assert_eq!(raw.len(), 64);
    let state = MotorRamState::decode_ram(&raw).unwrap();
    assert!(state.left_trigger.is_bind_grip());
    assert!(state.right_trigger.is_bind_grip());
    assert_eq!(state.left_grip_mode, 1);
    assert_eq!(state.left_grip_gain, 64);
    assert_eq!(state.right_grip_mode, 1);
    assert_eq!(state.right_grip_gain, 64);
    assert!(match_scene(&state.left_trigger).is_none());
}

#[test]
fn xmul_v110_full_feature_roundtrip() {
    let cfg = MappingConfig {
        version: MappingVersion::V1_10,
        name: Some("Apex6 Competitive".to_string()),
        runtime_policies: RuntimePolicies {
            long_ms: 250,
            double_ms: 350,
            turbo_default_interval_ms: 100,
        },
        layers: vec![
            MappingLayer {
                layer_id: 0,
                activator_mappings: vec![
                    ActivatorMapping {
                        source: ButtonId::ButtonM1,
                        activators: vec![
                            Activator {
                                kind: ActivatorType::Simple,
                                target: MappingTarget::BtnKeyboard {
                                    key_id: 0x04,
                                    modifier: 0x02,
                                },
                            },
                            Activator {
                                kind: ActivatorType::TimingLong,
                                target: MappingTarget::LayerHold { layer_id: 1 },
                            },
                            Activator {
                                kind: ActivatorType::TimingDouble,
                                target: MappingTarget::Macro { macro_id: 1 },
                            },
                        ],
                    },
                    ActivatorMapping {
                        source: ButtonId::ButtonM2,
                        activators: vec![
                            Activator {
                                kind: ActivatorType::TimingSingle,
                                target: MappingTarget::TurboGamepad {
                                    button_id: ButtonId::ButtonA,
                                    turbo_interval_10ms: 15,
                                },
                            },
                            Activator {
                                kind: ActivatorType::PulsePress,
                                target: MappingTarget::BtnMouse { mouse_id: 1 },
                            },
                            Activator {
                                kind: ActivatorType::PulseRelease,
                                target: MappingTarget::BtnConsumer { consumer_id: 0xE2 },
                            },
                            Activator {
                                kind: ActivatorType::Toggle,
                                target: MappingTarget::LayerToggle { layer_id: 1 },
                            },
                        ],
                    },
                ],
                macro_definitions: vec![MacroDefinition {
                    macro_id: 1,
                    name: Some("JumpShot".to_string()),
                    trigger_mode: MacroTriggerMode::PressLoopWait,
                    loop_interval_ms: 120,
                    actions: vec![
                        MacroAction {
                            action_type: MacroActionType::Press,
                            target: MappingTarget::BtnGamepad {
                                id: ButtonId::ButtonA,
                            },
                            timestamp_ms: 0,
                        },
                        MacroAction {
                            action_type: MacroActionType::Release,
                            target: MappingTarget::BtnGamepad {
                                id: ButtonId::ButtonA,
                            },
                            timestamp_ms: 40,
                        },
                        MacroAction {
                            action_type: MacroActionType::Press,
                            target: MappingTarget::SimulateMouseMove {
                                delta_x: -12,
                                delta_y: 8,
                            },
                            timestamp_ms: 50,
                        },
                        MacroAction {
                            action_type: MacroActionType::Press,
                            target: MappingTarget::SimulateMouseWheel { delta_wheel: -3 },
                            timestamp_ms: 60,
                        },
                    ],
                }],
                trigger_zones_left: Some(TriggerZones {
                    zones: vec![TriggerZone {
                        start: 20,
                        stop: 200,
                        target: MappingTarget::SimulateLinearLeft { linear_value: 255 },
                    }],
                    suspend_native_output: Some(true),
                }),
                trigger_zones_right: Some(TriggerZones {
                    zones: vec![TriggerZone {
                        start: 30,
                        stop: 240,
                        target: MappingTarget::SimulateLinearRight { linear_value: 180 },
                    }],
                    suspend_native_output: Some(false),
                }),
                stick_zones_left: Some(StickZones {
                    angle_mode: StickAngleMode::EightWay,
                    zones: vec![StickZone {
                        start: 40,
                        stop: 255,
                        dir: StickDirection::UpRight,
                        target: MappingTarget::SimulateJoystickLeft {
                            axis_x: 100,
                            axis_y: -100,
                        },
                    }],
                    suspend_native_output: Some(true),
                }),
                stick_zones_right: Some(StickZones {
                    angle_mode: StickAngleMode::FourWayOverlap,
                    zones: vec![StickZone {
                        start: 50,
                        stop: 250,
                        dir: StickDirection::DownLeft,
                        target: MappingTarget::SimulateJoystickRight {
                            axis_x: -64,
                            axis_y: 64,
                        },
                    }],
                    suspend_native_output: Some(false),
                }),
            },
            MappingLayer {
                layer_id: 1,
                activator_mappings: vec![ActivatorMapping {
                    source: ButtonId::ButtonC,
                    activators: vec![Activator {
                        kind: ActivatorType::Simple,
                        target: MappingTarget::SimulateMoto {
                            motor_value_left: 120,
                            motor_value_right: 200,
                        },
                    }],
                }],
                macro_definitions: vec![],
                trigger_zones_left: None,
                trigger_zones_right: None,
                stick_zones_left: None,
                stick_zones_right: None,
            },
        ],
        joystick_left: Some(JoystickConfig {
            curve: Curve {
                start_x: 5,
                start_y: 0,
                end_x: 250,
                end_y: 255,
                mid_points: vec![CurvePoint { x: 80, y: 100 }, CurvePoint { x: 180, y: 210 }],
            },
            invert_x: false,
            invert_y: true,
            is_round: true,
        }),
        joystick_right: Some(JoystickConfig::default()),
        trigger_left: Some(TriggerConfig::default()),
        trigger_right: Some(TriggerConfig::default()),
        gyroscope: Some(GyroscopeConfig {
            curve: Curve::default(),
            invert_x: true,
            invert_y: false,
            mode: GyroMode::Mouse,
            axis_x: GyroAxisSource::ImuX,
            axis_y: GyroAxisSource::ImuZ,
            mouse_window_radius: 48,
            activation_slots: vec![
                ActivationSlot {
                    activation: ActivationMode::Hold,
                    button: ButtonId::ButtonLtActive,
                },
                ActivationSlot {
                    activation: ActivationMode::Toggle,
                    button: ButtonId::ButtonRb,
                },
                ActivationSlot {
                    activation: ActivationMode::Hold,
                    button: ButtonId::None,
                },
                ActivationSlot {
                    activation: ActivationMode::Hold,
                    button: ButtonId::None,
                },
            ],
        }),
        vibration_trigger_left: Some(VibrationTriggerConfig::default()),
        vibration_trigger_right: Some(VibrationTriggerConfig::default()),
        vibration_motor_left: Some(VibrationMotorConfig {
            enabled: true,
            curve: Curve::default(),
        }),
        vibration_motor_right: Some(VibrationMotorConfig {
            enabled: false,
            curve: Curve::default(),
        }),
        tilt_stick: Some(TiltStickConfig {
            axis_x: TiltAxis::AccX,
            axis_y: TiltAxis::AccY,
            output: TiltOutput::LeftJoystick,
            invert_x: true,
            invert_y: false,
            curve: Curve {
                start_x: 10,
                start_y: 0,
                end_x: 240,
                end_y: 255,
                mid_points: vec![CurvePoint { x: 120, y: 140 }],
            },
            activation_slots: Some(vec![ActivationSlot {
                activation: ActivationMode::Toggle,
                button: ButtonId::ButtonM3,
            }]),
        }),
        stick_mouse: Some(StickMouseConfig {
            source: StickMouseSource::RightStick,
            suspend_native_output: true,
            curve: Curve {
                start_x: 8,
                start_y: 0,
                end_x: 255,
                end_y: 255,
                mid_points: vec![],
            },
        }),
    };

    let wrapped = encode_mapping_ram(&cfg).unwrap();
    let decoded = decode_mapping_ram(&wrapped).unwrap();
    assert_eq!(decoded, cfg);
}

#[test]
fn all_12_trigger_haptic_scenes_build_and_match() {
    assert_eq!(TRIGGER_HAPTIC_SCENES.len(), 12);
    for scene in &TRIGGER_HAPTIC_SCENES {
        for tl in 1u8..=3 {
            if scene.is_loop {
                for fl in 1u8..=3 {
                    let params = build_scene_params(scene.id, Some(tl), Some(fl)).unwrap();
                    let state = TriggerMotorState {
                        mode: TRIGGER_MODE_SCENE,
                        params,
                    };
                    let matched = match_scene(&state).expect("loop scene must match");
                    assert_eq!(matched.scene.id, scene.id);
                    assert_eq!(matched.travel_level, tl);
                    assert_eq!(matched.frequency_level, Some(fl));
                }
            } else {
                let params = build_scene_params(scene.id, Some(tl), None).unwrap();
                let state = TriggerMotorState {
                    mode: TRIGGER_MODE_SCENE,
                    params,
                };
                let matched = match_scene(&state).expect("single scene must match");
                assert_eq!(matched.scene.id, scene.id);
                assert_eq!(matched.travel_level, tl);
                assert_eq!(matched.frequency_level, None);
                assert!(build_scene_params(scene.id, Some(tl), Some(2)).is_err());
            }
        }
    }
}

#[test]
fn realtime_haptics_body_format() {
    let mut samples = [K6RealtimeSample::NEUTRAL; 8];
    samples[0] = K6RealtimeSample {
        trigger: 200,
        left_grip: 150,
        right_grip: 100,
    };
    samples[7] = K6RealtimeSample {
        trigger: 10,
        left_grip: 20,
        right_grip: 30,
    };
    let body = build_realtime_haptics_body(&samples);
    assert_eq!(body[0], 0x5A);
    assert_eq!(body[1], 0xA5);
    assert_eq!(body[2], 0x57);
    assert_eq!(body[3], 27);
    assert_eq!(body[4], 2);
    assert_eq!(&body[5..8], &[200, 150, 100]);
    assert_eq!(&body[26..29], &[10, 20, 30]);
    let cs = body[2..31].iter().fold(0u8, |acc, &b| acc.wrapping_add(b));
    assert_eq!(body[31], cs);
}

#[test]
fn mock_gpa6_a4_full_write_and_crc_verification() {
    let mut transport = make_mock_transport();
    let payload: Vec<u8> = (0u8..40).collect();
    let expected_crc = crc32_ieee(&payload);
    let expected_len = payload.len() as u16;

    {
        let state = transport.state();
        let mut st = state.lock().unwrap();
        let received = std::sync::Arc::new(std::sync::Mutex::new(Vec::<u8>::new()));
        let recv_clone = std::sync::Arc::clone(&received);
        st.on_write = Some(Box::new(move |report: &[u8], queue: &mut VecDeque<Vec<u8>>| {
            let body = &report[1..33];
            assert_eq!(body[2], 0xA4);
            let sub = body[4];
            match sub {
                0 => {
                    // FULL_BEGIN: [0, ram_id, len_lo, len_hi, crc...]
                    let ram_id = body[5];
                    recv_clone.lock().unwrap().clear();
                    queue.push_back(make_gpa6_reply(0xA4, 0, 0, &[ram_id]));
                }
                1 => {
                    // FULL_CHUNK: [1, off_lo, off_hi, chunk_len, bytes...]
                    let off = u16::from_le_bytes([body[5], body[6]]) as usize;
                    let len = body[7] as usize;
                    let mut buf = recv_clone.lock().unwrap();
                    if buf.len() < off + len {
                        buf.resize(off + len, 0);
                    }
                    buf[off..off + len].copy_from_slice(&body[8..8 + len]);
                    queue.push_back(make_gpa6_reply(0xA4, 1, 0, &[5]));
                }
                2 => {
                    // COMMIT
                    let buf = recv_clone.lock().unwrap();
                    let crc = crc32_ieee(&buf);
                    let len_b = (buf.len() as u16).to_le_bytes();
                    let crc_b = crc.to_le_bytes();
                    let mut p = vec![5u8, 0u8]; // ram_id=5, slot=0
                    p.extend_from_slice(&len_b);
                    p.extend_from_slice(&crc_b);
                    queue.push_back(make_gpa6_reply(0xA4, 2, 0, &p));
                }
                _ => {}
            }
        }));
    }

    let mut client = Gpa6Client::new(&mut transport);
    let ack = client.write_ram_block_full(5, &payload).unwrap();
    assert_eq!(ack.status, 0);
    assert_eq!(ack.ram_id, 5);
    assert_eq!(ack.final_len, expected_len);
    assert_eq!(ack.final_crc32, expected_crc);
}

#[test]
fn mock_gpa6_commands_a0_a2_ac_ad_53_57_and_parsers() {
    let mut transport = make_mock_transport();
    {
        let state = transport.state();
        let mut st = state.lock().unwrap();
        let lcd_calls = std::sync::Arc::new(std::sync::atomic::AtomicU8::new(0));
        let lcd_clone = std::sync::Arc::clone(&lcd_calls);
        st.on_write = Some(Box::new(move |report: &[u8], queue: &mut VecDeque<Vec<u8>>| {
            let body = &report[1..33];
            match body[2] {
                0xA0 => {
                    let field_id = body[4];
                    queue.push_back(make_gpa6_reply(0xA0, 1, 0, &[0, field_id]));
                }
                0xA2 => {
                    let slot = body[4];
                    let mut p = vec![slot];
                    p.extend_from_slice(&100u16.to_le_bytes());
                    p.extend_from_slice(&200u16.to_le_bytes());
                    p.extend_from_slice(&300u16.to_le_bytes());
                    p.extend_from_slice(&400u16.to_le_bytes());
                    p.extend_from_slice(&500u16.to_le_bytes());
                    queue.push_back(make_gpa6_reply(0xA2, 1, 0, &p));
                }
                0xA7 | 0xAF | 0x53 | 0x20 => {
                    queue.push_back(make_gpa6_reply(body[2], 1, 0, &[]));
                }
                0xAC => {
                    let c = lcd_clone.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    let valid = u8::from(c >= 1);
                    queue.push_back(make_gpa6_reply(0xAC, 1, 0, &[1, valid, 1, 0]));
                }
                0xAD => {
                    queue.push_back(make_gpa6_reply(0xAD, 1, 0, &[body[4], body[5]]));
                }
                0x10 => {
                    queue.push_back(make_gpa6_reply(0x10, 1, 0, &[1, 0, 0, 0, 1]));
                }
                0x0F => {
                    let mut p = vec![7u8];
                    p.extend_from_slice(b"APEX6-ZZZ\0\0\0\0\0\0\0\0\0\0\0");
                    queue.push_back(make_gpa6_reply(0x0F, 1, 0, &p));
                }
                0x57 | 0x11 | 0x34 => {
                    // fire-and-forget: no ACK
                }
                _ => {}
            }
        }));
    }

    {
        let mut client = Gpa6Client::new(&mut transport);

        // 0xA0
        client
            .set_global_field(&GlobalField::UsbReturnRateHz(1000))
            .unwrap();
        assert!(
            client
                .set_global_field(&GlobalField::UsbReturnRateHz(333))
                .is_err()
        );
        assert!(
            client
                .set_global_field(&GlobalField::JsResolution(7))
                .is_err()
        );

        // 0xA2 / 0xA7 / 0xAF
        let st = client.switch_slot(2).unwrap();
        assert_eq!(st.active_slot, 2);
        assert_eq!(st.slot_crc16, [100, 200, 300, 400]);
        assert_eq!(st.global_crc16, 500);
        client.save_slot(2).unwrap();
        client.reset_config(ResetTarget::User2).unwrap();

        // 0xAC (retries once on valid=0) & 0xAD
        let lcd = client.get_lcd_settings().unwrap();
        assert_eq!(
            lcd,
            LcdSettings {
                schema_version: 1,
                valid: true,
                default_animation_enabled: true,
                status_bar_resident: false,
            }
        );
        client.set_lcd_default_animation(false).unwrap();

        // 0x53 & 0x57
        client
            .set_motor(
                MotorArea::Persist,
                MotorTarget::BothTrigger,
                2,
                &BIND_GRIP_PARAMS,
            )
            .unwrap();
        client
            .send_realtime_haptics(&[K6RealtimeSample::NEUTRAL; 8])
            .unwrap();

        // 0x10 / 0x11 / 0x20 / 0x34 / 0x0F
        assert_eq!(
            client.get_thirdparty_status().unwrap(),
            ThirdPartyStatus {
                active: true,
                allow_thirdparty: true
            }
        );
        client.set_input_report_mode(true).unwrap();
        client.send_cli_command("ENABLE_KEY_EVENT").unwrap();
        client.start_calibration().unwrap();
        client.finish_calibration().unwrap();
        assert_eq!(client.get_sku_info().unwrap(), (7, "APEX6-ZZZ".to_string()));
    }

    // Verify 0xEF private input report parser
    let mut ef = [0u8; 32];
    ef[0] = 0x5A;
    ef[1] = 0xA5;
    ef[2] = 0xEF;
    ef[3..5].copy_from_slice(&(-1234i16).to_le_bytes());
    ef[5..7].copy_from_slice(&(2345i16).to_le_bytes());
    ef[7..9].copy_from_slice(&(-500i16).to_le_bytes());
    ef[9..11].copy_from_slice(&(500i16).to_le_bytes());
    ef[11..15].copy_from_slice(&0xDEAD_BEEFu32.to_le_bytes());
    ef[31] = ef[2..31].iter().fold(0u8, |acc, &b| acc.wrapping_add(b));
    let parsed_ef = parse_private_input_report(&ef).unwrap();
    assert_eq!(parsed_ef.joystick_lx, -1234);
    assert_eq!(parsed_ef.joystick_ly, 2345);
    assert_eq!(parsed_ef.joystick_rx, -500);
    assert_eq!(parsed_ef.joystick_ry, 500);
    assert_eq!(parsed_ef.buttons_raw, 0xDEAD_BEEF);

    // Verify 0x21 firmware event parser
    let ev_report = make_gpa6_reply(0x21, 1, 0, b"KEY_DOWN GP_M1\0");
    assert_eq!(
        parse_firmware_event_report(&ev_report),
        Some(FirmwareEvent::KeyDown {
            key: Some("m1".to_string()),
            raw_name: "GP_M1".to_string(),
        })
    );
    assert_eq!(
        parse_firmware_event_text("SLOT_CHANGED 3"),
        FirmwareEvent::SlotChanged { new_slot_id: 3 }
    );
    assert_eq!(
        parse_firmware_event_text("CAL_BEGIN"),
        FirmwareEvent::CalBegin
    );
    assert_eq!(
        parse_firmware_event_text("MACRO_REC_START M2"),
        FirmwareEvent::MacroRecStart {
            source_key: "M2".to_string()
        }
    );
}
