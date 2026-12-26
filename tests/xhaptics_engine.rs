//! Integration tests for the native Linux X-Haptics engine:
//! - Embedded Flydigi DSP profile catalog loading
//! - Real-time AudioHapticsProcessor (silence vs percussive transient + 64-point WaveSnapshot)
//! - Forza Data Out / F1 UDP / JSON telemetry parsing and racing haptic synthesis
//! - XHapticsStore CRUD, persistence round-trip, and `/proc` scanner smoke test

use std::f32::consts::PI;

use flydigi_linux::xhaptics::{
    AudioHapticsProcessor, DspCatalog, HOP_SIZE, HapticFrame, RacingTelemetryConfig,
    RacingTelemetryPacket, SAMPLE_RATE, WAVE_POINTS, XHapticsGameConfig, XHapticsPartMode,
    XHapticsStore, parse_telemetry_packet, scan_running_games, synthesize_racing_haptics,
};

#[test]
fn embedded_dsp_catalog_loads_all_official_profiles() {
    let catalog = DspCatalog::load_embedded().expect("all embedded Flydigi DSP JSONs must parse");

    // Auto gain (3)
    for id in ["default", "responsive", "stable"] {
        assert!(
            catalog.get_auto_gain(id).is_some(),
            "missing auto_gain/{id}"
        );
        assert!(
            catalog.get_auto_gain(&format!("auto_gain/{id}")).is_some(),
            "prefixed lookup failed for auto_gain/{id}"
        );
    }

    // Fusion DSP (5)
    for id in [
        "native-first",
        "texture-balanced",
        "texture-high",
        "texture-max",
        "texture-soft",
    ] {
        assert!(
            catalog.get_fusion_dsp(id).is_some(),
            "missing fusion_dsp/{id}"
        );
    }

    // Grip DSP (7)
    for id in [
        "hpss-balanced",
        "hpss-full-texture",
        "hpss-rounded",
        "hpss-sensitive",
        "hpss-sharp",
        "v1-x-grip-textured-pulse-v2",
        "v2-x-grip-wide-dynamic-v1.07",
    ] {
        let prof = catalog
            .get_grip_dsp(id)
            .unwrap_or_else(|| panic!("missing grip_dsp/{id}"));
        assert!(
            !prof.effective_bands().is_empty(),
            "grip_dsp/{id} must expose effective mapper bands"
        );
    }

    // Trigger DSP (3)
    for id in ["hpss-punch", "hpss-sensitive", "hpss-vehicle"] {
        let prof = catalog
            .get_trigger_dsp(id)
            .unwrap_or_else(|| panic!("missing trigger_dsp/{id}"));
        assert!(!prof.effective_bands().is_empty());
    }

    // Voice VAD (3)
    for id in ["balanced", "relaxed", "strict"] {
        assert!(
            catalog.get_voice_vad(id).is_some(),
            "missing voice_vad/{id}"
        );
    }

    // Composer (1) & Game Profiles (2)
    assert!(catalog.get_composer("default").is_some());
    assert!(catalog.get_game_profile("default").is_some());
    assert!(catalog.get_game_profile("enhance").is_some());

    // Friendly part-mode & strength helpers on schema v3 game config.
    let mut cfg = catalog.get_game_profile("default").unwrap().clone();
    assert_eq!(cfg.grip_mode(), XHapticsPartMode::Full);
    cfg.set_grip_mode(XHapticsPartMode::Audio);
    assert_eq!(cfg.grip_mode(), XHapticsPartMode::Audio);
    cfg.set_grip_audio_strength_pct(180);
    assert_eq!(cfg.grip_audio_strength_pct(), 150);
    cfg.set_trigger_native_strength_pct(5);
    assert_eq!(cfg.trigger_native_strength_pct(), 10);
}

#[test]
fn audio_processor_silence_vs_percussive_transient() {
    let catalog = DspCatalog::load_embedded().unwrap();
    let mut cfg: XHapticsGameConfig = catalog.get_game_profile("enhance").unwrap().clone();
    cfg.enabled = true;
    // Disable Voice VAD for pure broadband transient verification.
    cfg.voice_vad.enabled = false;

    let mut proc = AudioHapticsProcessor::new(&catalog, cfg);

    // 1. Silence must produce neutral 128 centered frame and 64-point WaveSnapshot.
    let silence = vec![0.0f32; HOP_SIZE * 2];
    let (silent_frame, silent_wave) = proc.process_hop(&silence);
    assert_eq!(silent_frame, HapticFrame::neutral());
    assert!(silent_frame.is_neutral());
    assert_eq!(silent_wave.audio_in.len(), WAVE_POINTS);
    assert_eq!(silent_wave.trigger_left_out.len(), WAVE_POINTS);
    assert_eq!(silent_wave.trigger_right_out.len(), WAVE_POINTS);
    assert_eq!(silent_wave.grip_left_out.len(), WAVE_POINTS);
    assert_eq!(silent_wave.grip_right_out.len(), WAVE_POINTS);

    // 2. Percussive broadband transient burst (2 kHz + 4.5 kHz + 8 kHz) must produce
    // non-zero modulation on both trigger and grip channels.
    let mut burst = Vec::with_capacity(HOP_SIZE * 2);
    for i in 0..HOP_SIZE {
        let t = i as f32 / SAMPLE_RATE;
        let env = (-t * 120.0).exp();
        let s = (0.45 * (2.0 * PI * 2000.0 * t).sin()
            + 0.35 * (2.0 * PI * 4500.0 * t).sin()
            + 0.30 * (2.0 * PI * 8000.0 * t).sin())
            * env;
        burst.push(s);
        burst.push(s);
    }

    let mut max_trig_dev = 0u8;
    let mut max_grip_l_dev = 0u8;
    let mut max_grip_r_dev = 0u8;
    let mut last_wave = silent_wave;

    for _ in 0..3 {
        let (frame, wave) = proc.process_hop(&burst);
        last_wave = wave;
        for s in frame.samples {
            max_trig_dev = max_trig_dev.max(s[0].abs_diff(128));
            max_grip_l_dev = max_grip_l_dev.max(s[1].abs_diff(128));
            max_grip_r_dev = max_grip_r_dev.max(s[2].abs_diff(128));
        }
    }

    assert!(
        max_trig_dev > 5,
        "expected trigger modulation from percussive transient, got max dev {max_trig_dev}"
    );
    assert!(
        max_grip_l_dev > 5 && max_grip_r_dev > 5,
        "expected stereo grip modulation, got L={max_grip_l_dev} R={max_grip_r_dev}"
    );
    assert_eq!(last_wave.audio_in.len(), WAVE_POINTS);
    assert_eq!(last_wave.active_backend, "realtime-audio");
}

#[allow(clippy::too_many_arguments)]
fn build_forza_fh5_packet(
    is_race_on: bool,
    max_rpm: f32,
    rpm: f32,
    speed_mps: f32,
    slip: [f32; 4],
    accel: u8,
    brake: u8,
    gear: u8,
) -> Vec<u8> {
    let mut buf = vec![0u8; 324];
    buf[0..4].copy_from_slice(&(if is_race_on { 1i32 } else { 0i32 }).to_le_bytes());
    buf[8..12].copy_from_slice(&max_rpm.to_le_bytes());
    buf[16..20].copy_from_slice(&rpm.to_le_bytes());
    for (i, s) in slip.iter().enumerate() {
        let off = 84 + i * 4;
        buf[off..off + 4].copy_from_slice(&s.to_le_bytes());
    }
    // FH4/FH5 Dash starts at offset 244 (12-byte offset after 232-byte Sled).
    let dash = 244;
    buf[dash + 12..dash + 16].copy_from_slice(&speed_mps.to_le_bytes());
    buf[dash + 71] = accel;
    buf[dash + 72] = brake;
    buf[dash + 75] = gear;
    buf
}

#[test]
fn forza_packet_parsing_and_racing_haptics_synthesis() {
    let cfg = RacingTelemetryConfig::default();

    // 1. Hard braking with tire slip -> ABS + wheel lock pulses on trigger channel.
    let raw_abs = build_forza_fh5_packet(
        true,
        8500.0,
        5200.0,
        42.0,
        [1.35, 1.25, 0.4, 0.4],
        0,
        240,
        4,
    );
    let pkt_abs = parse_telemetry_packet(&raw_abs).expect("valid FH5 packet");
    assert_eq!(pkt_abs.source, "forza-fh");
    assert!(pkt_abs.is_race_on);
    assert!((pkt_abs.speed_mps - 42.0).abs() < 0.01);
    assert_eq!(pkt_abs.gear, 4);

    let (frame_abs, metrics_abs) = synthesize_racing_haptics(&pkt_abs, None, &cfg);
    assert!(metrics_abs.active_events.contains(&"abs".to_string()));
    assert!(metrics_abs.trigger_intensity > 0.3);
    let trig_dev = frame_abs
        .samples
        .iter()
        .map(|s| s[0].abs_diff(128))
        .max()
        .unwrap_or(0);
    assert!(
        trig_dev > 10,
        "ABS braking must modulate trigger channel (dev={trig_dev})"
    );

    // 2. Rev-limiter + upshift from gear 3 -> 4 -> modulates grip channels strongly.
    let prev = RacingTelemetryPacket {
        source: "forza-fh".to_string(),
        is_race_on: true,
        engine_max_rpm: 8500.0,
        current_rpm: 8100.0,
        speed_mps: 55.0,
        gear: 3,
        ..Default::default()
    };
    let raw_shift = build_forza_fh5_packet(
        true,
        8500.0,
        8300.0,
        58.0,
        [0.1, 0.1, 0.1, 0.1],
        255,
        0,
        4,
    );
    let pkt_shift = parse_telemetry_packet(&raw_shift).expect("valid FH5 shift packet");
    let (frame_shift, metrics_shift) = synthesize_racing_haptics(&pkt_shift, Some(&prev), &cfg);
    assert!(metrics_shift.active_events.contains(&"redline".to_string()));
    assert!(metrics_shift.active_events.contains(&"gear_shift".to_string()));
    assert!(metrics_shift.grip_left_intensity > 0.5);
    let grip_dev = frame_shift
        .samples
        .iter()
        .map(|s| s[1].abs_diff(128).max(s[2].abs_diff(128)))
        .max()
        .unwrap_or(0);
    assert!(
        grip_dev > 20,
        "redline + gear shift must modulate grip channels (dev={grip_dev})"
    );

    // 3. JSON test packet over UDP parses cleanly too.
    let json_raw = br#"{"type":"racing_test","isRaceOn":true,"engineMaxRpm":9000,"currentRpm":8700,"speedMps":50,"brake":0.9,"tireSlipRatio":[1.2,1.2,0.2,0.2],"gear":5}"#;
    let pkt_json = parse_telemetry_packet(json_raw).expect("valid JSON racing test packet");
    assert_eq!(pkt_json.source, "json-test");
    assert_eq!(pkt_json.gear, 5);
}

#[test]
fn store_crud_persistence_and_proc_scanner_smoke() {
    let catalog = DspCatalog::load_embedded().unwrap();
    let temp_dir = std::env::temp_dir().join(format!(
        "flydigi-xhaptics-test-{}",
        std::process::id()
    ));
    let store_path = temp_dir.join("xhaptics_state.json");
    let _ = std::fs::remove_dir_all(&temp_dir);

    let mut store =
        XHapticsStore::load_or_init_at(store_path.clone(), &catalog).expect("init store");
    assert!(
        store.list_games().len() >= 8,
        "expected pre-seeded Linux/Steam/Proton games"
    );

    // Add custom game, favorite it, rebind exe, set active scope.
    let added = store
        .add_custom_game(
            "My Custom Game",
            "custom_game.exe",
            Some("/games/custom_game.exe".to_string()),
            Some("realtime-audio".to_string()),
            &catalog,
        )
        .expect("add custom game");
    store.set_favorite(&added.id, true).expect("set favorite");
    store
        .rebind_exe(&added.id, "rebound_game.exe", Some("/opt/rebound_game.exe".to_string()))
        .expect("rebind exe");
    store
        .set_active_scope(added.id.clone())
        .expect("set active scope");

    // Reload from disk and verify round-trip persistence.
    let mut reloaded =
        XHapticsStore::load_or_init_at(store_path.clone(), &catalog).expect("reload store");
    assert_eq!(reloaded.active_scope(), added.id);
    let game = reloaded.get_game(&added.id).expect("persisted custom game");
    assert_eq!(game.name, "My Custom Game");
    assert_eq!(game.exe_name, "rebound_game.exe");
    assert!(game.favorite);

    // Delete custom game -> scope resets to "global".
    assert!(reloaded.delete_game(&added.id).expect("delete game"));
    assert_eq!(reloaded.active_scope(), "global");
    assert!(reloaded.get_game(&added.id).is_none());

    // Smoke test Linux `/proc` scanner against current process without panicking.
    let mut games = reloaded.list_games().to_vec();
    let _running = scan_running_games(&mut games);

    let _ = std::fs::remove_dir_all(&temp_dir);
}
