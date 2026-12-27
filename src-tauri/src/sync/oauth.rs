use std::process::Command;

use base64::Engine;
use rand::RngCore;
use reqwest::header::ACCEPT;
use reqwest::Client;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::time::{timeout, Duration};
use url::Url;

use crate::error::{AppError, AppResult};
use crate::sync::credentials;
use crate::sync::types::{GithubDeviceFlowStart, SyncProviderKind};

fn random_urlsafe(byte_len: usize) -> String {
    let mut bytes = vec![0u8; byte_len];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn open_system_browser(url: &str) -> AppResult<()> {
    #[cfg(target_os = "macos")]
    let status = Command::new("open").arg(url).status();
    #[cfg(target_os = "linux")]
    let status = Command::new("xdg-open").arg(url).status();
    #[cfg(target_os = "windows")]
    let status = Command::new("cmd").args(["/C", "start", "", url]).status();

    match status {
        Ok(s) if s.success() => Ok(()),
        _ => Err(AppError::Io("无法自动打开系统浏览器完成 OAuth 授权".to_string())),
    }
}

pub async fn run_oauth_pkce(provider: SyncProviderKind, client_id: &str) -> AppResult<String> {
    if client_id.trim().is_empty() {
        return Err(AppError::Validation(
            "请先填写该云服务的 OAuth Client ID（可参考 .env.example 指南）".to_string(),
        ));
    }

    let (auth_endpoint, token_endpoint, scope, token_key, refresh_key) = match provider {
        SyncProviderKind::GoogleDrive => (
            "https://accounts.google.com/o/oauth2/v2/auth",
            "https://oauth2.googleapis.com/token",
            "https://www.googleapis.com/auth/drive.file",
            "google_access_token",
            "google_refresh_token",
        ),
        SyncProviderKind::Onedrive => (
            "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
            "https://login.microsoftonline.com/common/oauth2/v2.0/token",
            "offline_access Files.ReadWrite.AppFolder",
            "onedrive_access_token",
            "onedrive_refresh_token",
        ),
        _ => {
            return Err(AppError::Validation(
                "仅 Google Drive 与 OneDrive 使用 OAuth PKCE 流程".to_string(),
            ));
        }
    };

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| AppError::Io(format!("启动本地回调监听失败: {}", e)))?;
    let port = listener
        .local_addr()
        .map_err(|e| AppError::Io(e.to_string()))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{}/callback", port);

    let verifier = random_urlsafe(48);
    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(hasher.finalize());
    let state = random_urlsafe(16);

    let mut auth_url =
        Url::parse(auth_endpoint).map_err(|e| AppError::Internal(e.to_string()))?;
    auth_url
        .query_pairs_mut()
        .append_pair("client_id", client_id.trim())
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", scope)
        .append_pair("state", &state)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("access_type", "offline");

    open_system_browser(auth_url.as_str())?;

    let (mut socket, _) = timeout(Duration::from_secs(180), listener.accept())
        .await
        .map_err(|_| AppError::Validation("OAuth 授权超时（180 秒）".to_string()))?
        .map_err(|e| AppError::Io(e.to_string()))?;

    let mut buf = [0u8; 4096];
    let n = socket
        .read(&mut buf)
        .await
        .map_err(|e| AppError::Io(e.to_string()))?;
    let req_line = String::from_utf8_lossy(&buf[..n]);
    let target = req_line
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .unwrap_or("/");
    let parsed = Url::parse(&format!("http://127.0.0.1:{}{}", port, target))
        .map_err(|e| AppError::Validation(e.to_string()))?;

    let mut code: Option<String> = None;
    let mut returned_state: Option<String> = None;
    for (k, v) in parsed.query_pairs() {
        if k == "code" {
            code = Some(v.to_string());
        } else if k == "state" {
            returned_state = Some(v.to_string());
        }
    }

    let html = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<html><body style='font-family:sans-serif;text-align:center;padding:48px;background:#FAF8F5;color:#1F2328'><h2>溯脉 · Rootloom 授权已完成</h2><p>您可以关闭此页面并返回桌面应用。</p></body></html>";
    let _ = socket.write_all(html.as_bytes()).await;

    if returned_state.as_deref() != Some(state.as_str()) {
        return Err(AppError::Validation("OAuth state 校验失败".to_string()));
    }
    let code = code.ok_or_else(|| AppError::Validation("授权回调缺少 code 参数".to_string()))?;

    let client = Client::new();
    let token_resp = client
        .post(token_endpoint)
        .form(&[
            ("client_id", client_id.trim()),
            ("code", code.as_str()),
            ("code_verifier", verifier.as_str()),
            ("redirect_uri", redirect_uri.as_str()),
            ("grant_type", "authorization_code"),
        ])
        .send()
        .await
        .map_err(|e| AppError::Io(format!("交换 OAuth Token 失败: {}", e)))?;

    if !token_resp.status().is_success() {
        let body = token_resp.text().await.unwrap_or_default();
        return Err(AppError::Validation(format!("Token 交换失败: {}", body)));
    }
    let val: Value = token_resp
        .json()
        .await
        .map_err(|e| AppError::Serialization(e.to_string()))?;
    let access_token = val["access_token"]
        .as_str()
        .ok_or_else(|| AppError::Serialization("响应中缺少 access_token".to_string()))?;
    credentials::set_secret(token_key, access_token)?;
    if let Some(refresh) = val["refresh_token"].as_str() {
        credentials::set_secret(refresh_key, refresh)?;
    }

    Ok("OAuth 授权成功，令牌已安全存入系统钥匙串".to_string())
}

pub async fn start_github_device_flow(client_id: &str) -> AppResult<GithubDeviceFlowStart> {
    if client_id.trim().is_empty() {
        return Err(AppError::Validation(
            "请先填写 GitHub OAuth App Client ID（或直接使用 Personal Access Token）".to_string(),
        ));
    }
    let client = Client::new();
    let resp = client
        .post("https://github.com/login/device/code")
        .header(ACCEPT, "application/json")
        .form(&[("client_id", client_id.trim()), ("scope", "repo")])
        .send()
        .await
        .map_err(|e| AppError::Io(e.to_string()))?;
    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::Validation(format!("发起 GitHub Device Flow 失败: {}", body)));
    }
    let val: Value = resp
        .json()
        .await
        .map_err(|e| AppError::Serialization(e.to_string()))?;
    let start = GithubDeviceFlowStart {
        device_code: val["device_code"].as_str().unwrap_or_default().to_string(),
        user_code: val["user_code"].as_str().unwrap_or_default().to_string(),
        verification_uri: val["verification_uri"]
            .as_str()
            .unwrap_or("https://github.com/login/device")
            .to_string(),
        interval_secs: val["interval"].as_u64().unwrap_or(5),
        expires_in: val["expires_in"].as_u64().unwrap_or(900),
    };
    let _ = open_system_browser(&start.verification_uri);
    Ok(start)
}

pub async fn poll_github_device_flow(client_id: &str, device_code: &str) -> AppResult<String> {
    let client = Client::new();
    let resp = client
        .post("https://github.com/login/oauth/access_token")
        .header(ACCEPT, "application/json")
        .form(&[
            ("client_id", client_id.trim()),
            ("device_code", device_code.trim()),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ])
        .send()
        .await
        .map_err(|e| AppError::Io(e.to_string()))?;
    let val: Value = resp
        .json()
        .await
        .map_err(|e| AppError::Serialization(e.to_string()))?;
    if let Some(token) = val["access_token"].as_str() {
        credentials::set_secret("github_token", token)?;
        return Ok("authorized".to_string());
    }
    if let Some(err) = val["error"].as_str() {
        return Ok(err.to_string());
    }
    Ok("authorization_pending".to_string())
}
