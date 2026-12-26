//! Native Linux desktop audio loopback capture (PipeWire, PulseAudio) and synthetic test audio.
//!
//! Produces 48 kHz interleaved stereo `f32` chunks of 512 stereo frames (`1024` floats / `4096` bytes)
//! ready for [`crate::xhaptics::dsp::AudioHapticsProcessor`].

use std::f32::consts::PI;
use std::process::{Command as StdCommand, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::error::{FlydigiError, Result};
use crate::xhaptics::dsp::{HOP_SIZE, SAMPLE_RATE};

const CHANNELS: usize = 2;
const CHUNK_FLOATS: usize = HOP_SIZE * CHANNELS;
const CHUNK_BYTES: usize = CHUNK_FLOATS * std::mem::size_of::<f32>();

/// Cooperative cancellation flag shared across audio capture and telemetry tasks.
#[derive(Debug, Clone, Default)]
pub struct CancellationFlag(Arc<AtomicBool>);

impl CancellationFlag {
    pub fn new() -> Self {
        Self(Arc::new(AtomicBool::new(false)))
    }

    pub fn cancel(&self) {
        self.0.store(true, Ordering::Release);
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }
}

fn default_synth_freq() -> f32 {
    85.0
}

fn default_synth_bpm() -> f32 {
    120.0
}

/// Audio capture source for real-time X-Haptics.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum AudioSourceKind {
    /// Captures the default PipeWire sink monitor via `pw-record`.
    PipeWireMonitor,
    /// Captures the default PulseAudio/PipeWire-Pulse sink monitor via `parecord`.
    PulseMonitor,
    /// Generates realistic stereo percussive kick/snare/rumble test audio in-process.
    SyntheticTest {
        #[serde(default = "default_synth_freq")]
        freq_hz: f32,
        #[serde(default = "default_synth_bpm")]
        pulse_bpm: f32,
    },
}

impl Default for AudioSourceKind {
    fn default() -> Self {
        Self::PipeWireMonitor
    }
}

/// Availability report for Linux audio loopback tools on the current machine.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioBackendInfo {
    pub pw_record_available: bool,
    pub parecord_available: bool,
    pub pactl_available: bool,
    pub default_sink: Option<String>,
    pub recommended: AudioSourceKind,
}

fn command_in_path(bin: &str) -> bool {
    let Some(path_var) = std::env::var_os("PATH") else {
        return false;
    };
    std::env::split_paths(&path_var).any(|dir| {
        if dir.join(bin).is_file() {
            return true;
        }
        #[cfg(target_os = "windows")]
        {
            if !bin.to_ascii_lowercase().ends_with(".exe")
                && dir.join(format!("{bin}.exe")).is_file()
            {
                return true;
            }
        }
        false
    })
}

fn query_default_pulse_sink() -> Option<String> {
    let output = StdCommand::new("pactl")
        .arg("get-default-sink")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let sink = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if sink.is_empty() { None } else { Some(sink) }
}

/// Detects available Linux audio loopback backends (`pw-record`, `parecord`, `pactl`).
pub fn detect_audio_backends() -> AudioBackendInfo {
    let pw_record_available = command_in_path("pw-record");
    let parecord_available = command_in_path("parecord");
    let pactl_available = command_in_path("pactl");
    let default_sink = if pactl_available {
        query_default_pulse_sink()
    } else {
        None
    };

    let recommended = if pw_record_available {
        AudioSourceKind::PipeWireMonitor
    } else if parecord_available {
        AudioSourceKind::PulseMonitor
    } else {
        AudioSourceKind::SyntheticTest {
            freq_hz: default_synth_freq(),
            pulse_bpm: default_synth_bpm(),
        }
    };

    AudioBackendInfo {
        pw_record_available,
        parecord_available,
        pactl_available,
        default_sink,
        recommended,
    }
}

/// Generates one deterministic 512-frame (`1024`-float) stereo hop of percussive test audio.
///
/// Combines a pitch-swept kick drum, crisp snare/transient burst on alternating half-beats,
/// and subtle stereo rumble so users can audition both grip and trigger haptics even when
/// desktop audio is muted.
pub fn generate_synthetic_hop(sample_offset: u64, freq_hz: f32, pulse_bpm: f32) -> Vec<f32> {
    let bpm = pulse_bpm.clamp(30.0, 240.0);
    let base_freq = freq_hz.clamp(35.0, 400.0);
    let beat_sec = 60.0 / bpm;

    let mut out = Vec::with_capacity(CHUNK_FLOATS);
    for i in 0..HOP_SIZE {
        let idx = sample_offset + i as u64;
        let t = idx as f32 / SAMPLE_RATE;
        let beat_pos = t % beat_sec;
        let beat_num = (t / beat_sec).floor() as u64;

        // Kick: fast pitch sweep + exponential decay.
        let kick_env = (-beat_pos * 18.0).exp();
        let kick_freq = base_freq + 140.0 * (-beat_pos * 45.0).exp();
        let kick = (2.0 * PI * kick_freq * beat_pos).sin() * kick_env * 0.72;

        // Snare/percussive transient on off-beats or second half of beat.
        let half_pos = (t + 0.5 * beat_sec) % beat_sec;
        let snare_env = (-half_pos * 42.0).exp();
        // Deterministic pseudo-noise using LCG hash on sample index.
        let hash = idx
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        let noise = (((hash >> 33) as f32) / (u32::MAX as f32)) * 2.0 - 1.0;
        let snare_tone = (2.0 * PI * 2400.0 * half_pos).sin();
        let snare = (noise * 0.65 + snare_tone * 0.35) * snare_env * 0.55;

        // Subtle stereo panning on alternating beats + low rumble floor.
        let rumble = (2.0 * PI * (base_freq * 0.5) * t).sin() * 0.08;
        let pan_l = if beat_num % 2 == 0 { 1.0 } else { 0.7 };
        let pan_r = if beat_num % 2 == 0 { 0.7 } else { 1.0 };

        let l = (kick * pan_l + snare * 0.85 + rumble).clamp(-1.0, 1.0);
        let r = (kick * pan_r + snare * 1.0 + rumble).clamp(-1.0, 1.0);
        out.push(l);
        out.push(r);
    }
    out
}

/// Spawns an async audio capture task emitting 512-frame stereo `f32` hops onto `frame_tx`.
pub fn spawn_audio_capture(
    kind: AudioSourceKind,
    frame_tx: mpsc::Sender<Vec<f32>>,
    stop: CancellationFlag,
) -> JoinHandle<Result<()>> {
    tokio::spawn(async move {
        match kind {
            AudioSourceKind::PipeWireMonitor => run_pipewire_capture(frame_tx, stop).await,
            AudioSourceKind::PulseMonitor => run_pulse_capture(frame_tx, stop).await,
            AudioSourceKind::SyntheticTest { freq_hz, pulse_bpm } => {
                run_synthetic_capture(freq_hz, pulse_bpm, frame_tx, stop).await
            }
        }
    })
}

async fn run_pipewire_capture(
    frame_tx: mpsc::Sender<Vec<f32>>,
    stop: CancellationFlag,
) -> Result<()> {
    let mut child = Command::new("pw-record")
        .args([
            "--target",
            "@DEFAULT_AUDIO_SINK@.monitor",
            "--rate",
            "48000",
            "--channels",
            "2",
            "--format",
            "f32",
            "-",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| FlydigiError::Protocol(format!("Failed to spawn pw-record: {e}")))?;

    let Some(mut stdout) = child.stdout.take() else {
        let _ = child.kill().await;
        return Err(FlydigiError::Protocol(
            "pw-record stdout pipe unavailable".to_string(),
        ));
    };

    pump_f32_pcm_stream(&mut stdout, &frame_tx, &stop).await?;
    let _ = child.kill().await;
    let _ = child.wait().await;
    Ok(())
}

async fn run_pulse_capture(
    frame_tx: mpsc::Sender<Vec<f32>>,
    stop: CancellationFlag,
) -> Result<()> {
    let device = query_default_pulse_sink()
        .map(|s| format!("{s}.monitor"))
        .unwrap_or_else(|| "@DEFAULT_MONITOR@".to_string());

    let mut child = Command::new("parecord")
        .args([
            "--raw",
            "--rate=48000",
            "--channels=2",
            "--format=float32le",
            &format!("--device={device}"),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| FlydigiError::Protocol(format!("Failed to spawn parecord: {e}")))?;

    let Some(mut stdout) = child.stdout.take() else {
        let _ = child.kill().await;
        return Err(FlydigiError::Protocol(
            "parecord stdout pipe unavailable".to_string(),
        ));
    };

    pump_f32_pcm_stream(&mut stdout, &frame_tx, &stop).await?;
    let _ = child.kill().await;
    let _ = child.wait().await;
    Ok(())
}

async fn pump_f32_pcm_stream<R: tokio::io::AsyncRead + Unpin>(
    reader: &mut R,
    frame_tx: &mpsc::Sender<Vec<f32>>,
    stop: &CancellationFlag,
) -> Result<()> {
    let mut raw = vec![0u8; CHUNK_BYTES];
    while !stop.is_cancelled() {
        let read_res = tokio::time::timeout(
            Duration::from_millis(200),
            reader.read_exact(&mut raw),
        )
        .await;

        match read_res {
            Ok(Ok(_)) => {
                let mut floats = Vec::with_capacity(CHUNK_FLOATS);
                for bytes in raw.chunks_exact(4) {
                    let v = f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
                    floats.push(if v.is_finite() { v } else { 0.0 });
                }
                if frame_tx.send(floats).await.is_err() {
                    break;
                }
            }
            Ok(Err(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Ok(Err(e)) => return Err(FlydigiError::Io(e)),
            Err(_) => {
                // Timeout allows cooperative cancellation checks while stream is idle.
                continue;
            }
        }
    }
    Ok(())
}

async fn run_synthetic_capture(
    freq_hz: f32,
    pulse_bpm: f32,
    frame_tx: mpsc::Sender<Vec<f32>>,
    stop: CancellationFlag,
) -> Result<()> {
    let hop_duration = Duration::from_micros(((HOP_SIZE as f64 / SAMPLE_RATE as f64) * 1_000_000.0) as u64);
    let mut ticker = tokio::time::interval(hop_duration);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    let mut sample_offset: u64 = 0;
    while !stop.is_cancelled() {
        ticker.tick().await;
        if stop.is_cancelled() {
            break;
        }
        let hop = generate_synthetic_hop(sample_offset, freq_hz, pulse_bpm);
        sample_offset = sample_offset.wrapping_add(HOP_SIZE as u64);
        if frame_tx.send(hop).await.is_err() {
            break;
        }
    }
    Ok(())
}
