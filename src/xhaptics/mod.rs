//! Native Linux X-Haptics engine for Flydigi Apex 6 / Apex 6 Pro.
//!
//! Combines official Flydigi DSP profiles, PipeWire/PulseAudio/Synthetic audio capture,
//! UDP Racing Telemetry synthesis (Forza / F1 / JSON), Linux `/proc` game auto-detection,
//! and a thread-safe [`XHapticsRuntime`] that streams 8-sample `0x57` haptic frames to
//! the hardware manager and 64-point oscilloscope snapshots to UI subscribers.

pub mod audio;
pub mod dsp;
pub mod games;
pub mod telemetry;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};
use tokio::sync::{Mutex as AsyncMutex, broadcast, mpsc};
use tokio::task::JoinHandle;

use crate::error::{FlydigiError, Result};

pub use audio::{
    AudioBackendInfo, AudioSourceKind, CancellationFlag, detect_audio_backends,
    generate_synthetic_hop, spawn_audio_capture,
};
pub use dsp::{
    AudioHapticsProcessor, AutoGainProfile, ComposerProfile, DspCatalog, FusionDspProfile,
    GripDspProfile, HAPTIC_SUBSAMPLES, HOP_SIZE, HapticFrame, LocalizedText, MapperBand,
    SAMPLE_RATE, TriggerDspProfile, VoiceVadProfile, WAVE_POINTS, WaveSnapshot,
    XHapticsGameConfig, XHapticsPartMode,
};
pub use games::{RunningProcessInfo, XHapticsGame, XHapticsStore, XHapticsStoreState, scan_running_games};
pub use telemetry::{
    RacingEventGains, RacingEventSetting, RacingLiveMetrics, RacingPreset, RacingTelemetryConfig,
    RacingTelemetryPacket, RacingThresholds, parse_telemetry_packet, run_udp_telemetry_listener,
    synthesize_racing_haptics,
};

/// Lifecycle state of the X-Haptics runtime engine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum XHapticsState {
    Stopped,
    Running,
    Paused,
}

/// Snapshot of X-Haptics runtime state for companion UI and REST/WS APIs.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XHapticsStatus {
    pub state: XHapticsState,
    pub active_scope: String,
    pub active_game_name: Option<String>,
    pub active_backend: String,
    pub audio_source: AudioSourceKind,
    pub audio_backends: AudioBackendInfo,
    pub racing_metrics: RacingLiveMetrics,
    pub frames_emitted: u64,
}

type RealtimeModeHook = Arc<dyn Fn(bool) + Send + Sync>;

/// Thread-safe X-Haptics engine runtime controller.
pub struct XHapticsRuntime {
    catalog: Arc<DspCatalog>,
    store: Arc<RwLock<XHapticsStore>>,
    state: Arc<RwLock<XHapticsState>>,
    paused_flag: Arc<AtomicBool>,
    active_backend: Arc<RwLock<String>>,
    audio_source: Arc<RwLock<AudioSourceKind>>,
    racing_metrics: Arc<RwLock<RacingLiveMetrics>>,
    frames_emitted: Arc<AtomicU64>,
    wave_tx: broadcast::Sender<WaveSnapshot>,
    frame_tx: Arc<RwLock<Option<mpsc::Sender<HapticFrame>>>>,
    mode_hook: Arc<RwLock<Option<RealtimeModeHook>>>,
    stop_flag: Arc<RwLock<Option<CancellationFlag>>>,
    worker_handle: Arc<AsyncMutex<Option<JoinHandle<()>>>>,
}

impl XHapticsRuntime {
    /// Creates a runtime backed by the default Linux store (`~/.local/share/flydigi-linux/xhaptics_state.json`).
    pub fn new() -> Result<Self> {
        Self::with_store_path(XHapticsStore::default_path())
    }

    /// Creates a runtime backed by a custom store file path (ideal for tests).
    pub fn with_store_path(store_path: PathBuf) -> Result<Self> {
        let catalog = Arc::new(DspCatalog::load_embedded()?);
        let store = XHapticsStore::load_or_init_at(store_path, &catalog)?;
        let backends = detect_audio_backends();
        let (wave_tx, _) = broadcast::channel(64);

        Ok(Self {
            catalog,
            store: Arc::new(RwLock::new(store)),
            state: Arc::new(RwLock::new(XHapticsState::Stopped)),
            paused_flag: Arc::new(AtomicBool::new(false)),
            active_backend: Arc::new(RwLock::new("realtime-audio".to_string())),
            audio_source: Arc::new(RwLock::new(backends.recommended)),
            racing_metrics: Arc::new(RwLock::new(RacingLiveMetrics::default())),
            frames_emitted: Arc::new(AtomicU64::new(0)),
            wave_tx,
            frame_tx: Arc::new(RwLock::new(None)),
            mode_hook: Arc::new(RwLock::new(None)),
            stop_flag: Arc::new(RwLock::new(None)),
            worker_handle: Arc::new(AsyncMutex::new(None)),
        })
    }

    pub fn catalog(&self) -> Arc<DspCatalog> {
        Arc::clone(&self.catalog)
    }

    pub fn store(&self) -> Arc<RwLock<XHapticsStore>> {
        Arc::clone(&self.store)
    }

    /// Subscribes to live 64-point oscilloscope [`WaveSnapshot`] broadcasts.
    pub fn subscribe_waves(&self) -> broadcast::Receiver<WaveSnapshot> {
        self.wave_tx.subscribe()
    }

    /// Attaches a sink channel receiving 8-sample `0x57` [`HapticFrame`]s for live Apex 6 output.
    pub fn set_frame_sink(&self, sink: Option<mpsc::Sender<HapticFrame>>) {
        if let Ok(mut guard) = self.frame_tx.write() {
            *guard = sink;
        }
    }

    /// Registers a hook invoked with `true` on realtime mode entry (`0x53`) and `false` on stop.
    pub fn set_realtime_mode_hook<F>(&self, hook: F)
    where
        F: Fn(bool) + Send + Sync + 'static,
    {
        if let Ok(mut guard) = self.mode_hook.write() {
            *guard = Some(Arc::new(hook));
        }
    }

    /// Returns a snapshot of current runtime status and telemetry metrics.
    pub fn status(&self) -> XHapticsStatus {
        let state = self
            .state
            .read()
            .map(|g| *g)
            .unwrap_or(XHapticsState::Stopped);
        let (active_scope, active_game_name) = self
            .store
            .read()
            .map(|s| {
                let scope = s.active_scope().to_string();
                let name = if scope == "global" {
                    None
                } else {
                    s.get_game(&scope).map(|g| g.name.clone())
                };
                (scope, name)
            })
            .unwrap_or_else(|_| ("global".to_string(), None));
        let active_backend = self
            .active_backend
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "realtime-audio".to_string());
        let audio_source = self
            .audio_source
            .read()
            .map(|g| g.clone())
            .unwrap_or_default();
        let racing_metrics = self
            .racing_metrics
            .read()
            .map(|g| g.clone())
            .unwrap_or_default();

        XHapticsStatus {
            state,
            active_scope,
            active_game_name,
            active_backend,
            audio_source,
            audio_backends: detect_audio_backends(),
            racing_metrics,
            frames_emitted: self.frames_emitted.load(Ordering::Relaxed),
        }
    }

    /// Selects the active configuration scope (`"global"` or a `game_id`).
    pub fn set_scope(&self, scope: impl Into<String>) -> Result<()> {
        let scope = scope.into();
        let mut store = self
            .store
            .write()
            .map_err(|_| FlydigiError::Protocol("XHapticsStore lock poisoned".to_string()))?;
        store.set_active_scope(scope.clone())?;
        if scope != "global"
            && let Some(game) = store.get_game(&scope)
            && let Ok(mut b) = self.active_backend.write()
        {
            *b = game.selected_backend.clone();
        }
        Ok(())
    }

    /// Selects the active backend (`"realtime-audio"` or `"racing-telemetry"`).
    pub fn set_backend(&self, backend: impl Into<String>) -> Result<()> {
        let backend = backend.into();
        if backend != "realtime-audio" && backend != "racing-telemetry" {
            return Err(FlydigiError::Protocol(format!(
                "Unsupported X-Haptics backend '{backend}'"
            )));
        }
        if let Ok(mut guard) = self.active_backend.write() {
            *guard = backend;
        }
        Ok(())
    }

    /// Selects the audio capture source (`PipeWireMonitor`, `PulseMonitor`, or `SyntheticTest`).
    pub fn set_audio_source(&self, source: AudioSourceKind) {
        if let Ok(mut guard) = self.audio_source.write() {
            *guard = source;
        }
    }

    /// Updates global real-time audio DSP configuration and persists it.
    pub fn update_global_audio(&self, cfg: XHapticsGameConfig) -> Result<()> {
        let mut store = self
            .store
            .write()
            .map_err(|_| FlydigiError::Protocol("XHapticsStore lock poisoned".to_string()))?;
        store.set_global_audio(cfg)
    }

    /// Updates global racing telemetry configuration and persists it.
    pub fn update_global_racing(&self, cfg: RacingTelemetryConfig) -> Result<()> {
        let mut store = self
            .store
            .write()
            .map_err(|_| FlydigiError::Protocol("XHapticsStore lock poisoned".to_string()))?;
        store.set_global_racing(cfg)
    }

    /// Scans `/proc` for running games and updates their `running_pid`.
    pub fn scan_running_games(&self) -> Result<Vec<RunningProcessInfo>> {
        let mut store = self
            .store
            .write()
            .map_err(|_| FlydigiError::Protocol("XHapticsStore lock poisoned".to_string()))?;
        Ok(store.scan_running_games())
    }

    /// Starts the active X-Haptics backend (`realtime-audio` or `racing-telemetry`).
    pub async fn start(&self) -> Result<()> {
        // Stop any existing worker cleanly before spawning a new one.
        self.stop().await;

        let (audio_cfg, racing_cfg) = self.resolve_active_configs()?;
        let backend = self
            .active_backend
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "realtime-audio".to_string());
        let audio_source = self
            .audio_source
            .read()
            .map(|g| g.clone())
            .unwrap_or_default();

        // Notify hardware manager to enter 0x53 realtime haptic mode.
        self.invoke_mode_hook(true);

        let stop = CancellationFlag::new();
        if let Ok(mut guard) = self.stop_flag.write() {
            *guard = Some(stop.clone());
        }
        self.paused_flag.store(false, Ordering::Release);
        if let Ok(mut guard) = self.state.write() {
            *guard = XHapticsState::Running;
        }

        let catalog = Arc::clone(&self.catalog);
        let paused_flag = Arc::clone(&self.paused_flag);
        let frame_tx_holder = Arc::clone(&self.frame_tx);
        let frames_emitted = Arc::clone(&self.frames_emitted);
        let wave_tx = self.wave_tx.clone();
        let racing_metrics = Arc::clone(&self.racing_metrics);

        let handle = if backend == "racing-telemetry" {
            tokio::spawn(async move {
                let (local_tx, mut local_rx) = mpsc::channel::<HapticFrame>(32);
                let stop_fwd = stop.clone();
                let fwd_handle = tokio::spawn(async move {
                    while !stop_fwd.is_cancelled() {
                        let Some(frame) = local_rx.recv().await else {
                            break;
                        };
                        if paused_flag.load(Ordering::Acquire) {
                            continue;
                        }
                        frames_emitted.fetch_add(1, Ordering::Relaxed);
                        if let Ok(guard) = frame_tx_holder.read()
                            && let Some(sink) = guard.as_ref()
                        {
                            let _ = sink.try_send(frame);
                        }
                    }
                });

                let _ = run_udp_telemetry_listener(
                    racing_cfg,
                    local_tx,
                    wave_tx,
                    racing_metrics,
                    stop.clone(),
                )
                .await;
                let _ = fwd_handle.await;
            })
        } else {
            tokio::spawn(async move {
                let (pcm_tx, mut pcm_rx) = mpsc::channel::<Vec<f32>>(16);
                let cap_handle = spawn_audio_capture(audio_source, pcm_tx, stop.clone());
                let mut processor = AudioHapticsProcessor::new(&catalog, audio_cfg);

                while !stop.is_cancelled() {
                    let Some(hop) = pcm_rx.recv().await else {
                        break;
                    };
                    if paused_flag.load(Ordering::Acquire) {
                        continue;
                    }
                    let (frame, snapshot) = processor.process_hop(&hop);
                    frames_emitted.fetch_add(1, Ordering::Relaxed);

                    if let Ok(guard) = frame_tx_holder.read()
                        && let Some(sink) = guard.as_ref()
                    {
                        let _ = sink.try_send(frame);
                    }
                    let _ = wave_tx.send(snapshot);
                }

                stop.cancel();
                let _ = cap_handle.await;
            })
        };

        let mut worker = self.worker_handle.lock().await;
        *worker = Some(handle);
        Ok(())
    }

    /// Pauses haptic output (emits a neutral frame immediately to silence motors).
    pub fn pause(&self) {
        if let Ok(mut guard) = self.state.write()
            && *guard == XHapticsState::Running
        {
            *guard = XHapticsState::Paused;
            self.paused_flag.store(true, Ordering::Release);
            if let Ok(sink_guard) = self.frame_tx.read()
                && let Some(sink) = sink_guard.as_ref()
            {
                let _ = sink.try_send(HapticFrame::neutral());
            }
        }
    }

    /// Resumes haptic output from [`XHapticsState::Paused`].
    pub fn resume(&self) {
        if let Ok(mut guard) = self.state.write()
            && *guard == XHapticsState::Paused
        {
            *guard = XHapticsState::Running;
            self.paused_flag.store(false, Ordering::Release);
        }
    }

    /// Stops the active worker, sends a neutral frame, and restores persistent motor mode.
    pub async fn stop(&self) {
        if let Ok(mut guard) = self.stop_flag.write()
            && let Some(flag) = guard.take()
        {
            flag.cancel();
        }
        self.paused_flag.store(false, Ordering::Release);

        let handle = {
            let mut worker = self.worker_handle.lock().await;
            worker.take()
        };
        if let Some(h) = handle {
            let _ = h.await;
        }

        if let Ok(sink_guard) = self.frame_tx.read()
            && let Some(sink) = sink_guard.as_ref()
        {
            let _ = sink.try_send(HapticFrame::neutral());
        }

        let was_active = self
            .state
            .write()
            .map(|mut g| {
                let active = *g != XHapticsState::Stopped;
                *g = XHapticsState::Stopped;
                active
            })
            .unwrap_or(false);

        if was_active {
            self.invoke_mode_hook(false);
        }
    }

    fn resolve_active_configs(&self) -> Result<(XHapticsGameConfig, RacingTelemetryConfig)> {
        let store = self
            .store
            .read()
            .map_err(|_| FlydigiError::Protocol("XHapticsStore lock poisoned".to_string()))?;
        let scope = store.active_scope();
        if scope != "global"
            && let Some(game) = store.get_game(scope)
        {
            return Ok((game.realtime_audio.clone(), game.racing_telemetry.clone()));
        }
        Ok((store.global_audio().clone(), store.global_racing().clone()))
    }

    fn invoke_mode_hook(&self, enter_realtime: bool) {
        if let Ok(guard) = self.mode_hook.read()
            && let Some(hook) = guard.as_ref()
        {
            hook(enter_realtime);
        }
    }
}
