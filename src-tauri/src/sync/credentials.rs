use keyring::Entry;

use crate::error::{AppError, AppResult};

const SERVICE_NAME: &str = "com.rootloom.app";

const ALLOWED_KEYS: &[&str] = &[
    "github_token",
    "google_access_token",
    "google_refresh_token",
    "onedrive_access_token",
    "onedrive_refresh_token",
    "e2ee_passphrase",
];

fn validate_key(key: &str) -> AppResult<()> {
    if ALLOWED_KEYS.contains(&key) {
        Ok(())
    } else {
        Err(AppError::Validation(format!("不支持的凭证键名: {}", key)))
    }
}

pub fn set_secret(key: &str, value: &str) -> AppResult<()> {
    validate_key(key)?;
    let entry = Entry::new(SERVICE_NAME, key)
        .map_err(|e| AppError::Internal(format!("无法访问系统钥匙串: {}", e)))?;
    entry
        .set_password(value)
        .map_err(|e| AppError::Internal(format!("写入系统钥匙串失败: {}", e)))?;
    Ok(())
}

pub fn get_secret(key: &str) -> Option<String> {
    if validate_key(key).is_err() {
        return None;
    }
    let entry = Entry::new(SERVICE_NAME, key).ok()?;
    entry.get_password().ok().filter(|s| !s.is_empty())
}

pub fn delete_secret(key: &str) -> AppResult<()> {
    validate_key(key)?;
    let entry = Entry::new(SERVICE_NAME, key)
        .map_err(|e| AppError::Internal(format!("无法访问系统钥匙串: {}", e)))?;
    match entry.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Internal(format!("删除钥匙串凭证失败: {}", e))),
    }
}

pub fn has_secret(key: &str) -> bool {
    get_secret(key).is_some()
}
