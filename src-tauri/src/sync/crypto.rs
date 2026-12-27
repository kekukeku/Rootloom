use aes_gcm::aead::{Aead, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::Engine;
use rand::RngCore;

use crate::error::{AppError, AppResult};

pub const E2EE_MAGIC: &[u8; 6] = b"RLENC1";
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;

pub fn generate_salt_b64() -> String {
    let mut salt = [0u8; SALT_LEN];
    OsRng.fill_bytes(&mut salt);
    base64::engine::general_purpose::STANDARD.encode(salt)
}

pub fn derive_key_argon2id(passphrase: &str, salt_b64: &str) -> AppResult<[u8; 32]> {
    if passphrase.is_empty() {
        return Err(AppError::Validation("主密码不能为空".to_string()));
    }
    let salt = base64::engine::general_purpose::STANDARD
        .decode(salt_b64.trim())
        .map_err(|e| AppError::Validation(format!("无效的 KDF 盐值: {}", e)))?;

    let params = Params::new(19456, 2, 1, Some(32))
        .map_err(|e| AppError::Internal(format!("Argon2 参数错误: {}", e)))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);

    let mut key = [0u8; 32];
    argon2
        .hash_password_into(passphrase.as_bytes(), &salt, &mut key)
        .map_err(|e| AppError::Internal(format!("密钥派生失败: {}", e)))?;
    Ok(key)
}

pub fn encrypt_bytes(key: &[u8; 32], plaintext: &[u8]) -> AppResult<Vec<u8>> {
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| AppError::Internal(format!("初始化 AES-GCM 失败: {}", e)))?;
    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(nonce, plaintext)
        .map_err(|e| AppError::Internal(format!("加密失败: {}", e)))?;

    let mut out = Vec::with_capacity(E2EE_MAGIC.len() + NONCE_LEN + ciphertext.len());
    out.extend_from_slice(E2EE_MAGIC);
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

pub fn decrypt_bytes(key: &[u8; 32], payload: &[u8]) -> AppResult<Vec<u8>> {
    if payload.len() < E2EE_MAGIC.len() + NONCE_LEN + 16 {
        return Err(AppError::Validation("密文长度无效或文件已损坏".to_string()));
    }
    if &payload[..E2EE_MAGIC.len()] != E2EE_MAGIC {
        return Err(AppError::Validation("文件未采用 RLENC1 加密格式".to_string()));
    }
    let nonce_start = E2EE_MAGIC.len();
    let ct_start = nonce_start + NONCE_LEN;
    let nonce = Nonce::from_slice(&payload[nonce_start..ct_start]);
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| AppError::Internal(format!("初始化 AES-GCM 失败: {}", e)))?;

    cipher
        .decrypt(nonce, &payload[ct_start..])
        .map_err(|_| AppError::Validation("解密失败：主密码错误或数据已被篡改".to_string()))
}
