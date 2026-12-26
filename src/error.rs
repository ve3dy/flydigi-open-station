use thiserror::Error;

#[derive(Debug, Error)]
pub enum FlydigiError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("HTTP error: {0}")]
    Http(#[from] reqwest::Error),

    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Device not found: {0}")]
    DeviceNotFound(String),

    #[error("Timeout waiting for device response: {0}")]
    Timeout(String),

    #[error("Protocol error: {0}")]
    Protocol(String),

    #[error("Invalid firmware image: {0}")]
    InvalidImage(String),

    #[error("Safety check failed: {0}")]
    Safety(String),
}

pub type Result<T, E = FlydigiError> = std::result::Result<T, E>;
