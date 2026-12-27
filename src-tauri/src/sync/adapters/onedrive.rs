use async_trait::async_trait;
use reqwest::header::AUTHORIZATION;
use reqwest::{Client, StatusCode};

use crate::error::{AppError, AppResult};
use crate::sync::adapters::{validate_rel_path, BatchFile, StorageAdapter, WriteBatchResult};

pub struct OneDriveAdapter {
    client: Client,
    access_token: String,
}

impl OneDriveAdapter {
    pub fn new(access_token: String) -> AppResult<Self> {
        if access_token.trim().is_empty() {
            return Err(AppError::Validation(
                "未连接 Microsoft OneDrive，请先完成 OAuth 授权".to_string(),
            ));
        }
        let client = Client::builder()
            .build()
            .map_err(|e| AppError::Internal(format!("初始化 HTTP 客户端失败: {}", e)))?;
        Ok(Self {
            client,
            access_token: access_token.trim().to_string(),
        })
    }

    fn auth(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        req.header(AUTHORIZATION, format!("Bearer {}", self.access_token))
    }

    fn item_url(rel_path: &str) -> String {
        format!(
            "https://graph.microsoft.com/v1.0/me/drive/special/approot:/{}:/content",
            rel_path
        )
    }
}

#[async_trait]
impl StorageAdapter for OneDriveAdapter {
    fn provider_name(&self) -> &'static str {
        "onedrive"
    }

    async fn test_connection(&self) -> AppResult<String> {
        let resp = self
            .auth(
                self.client
                    .get("https://graph.microsoft.com/v1.0/me/drive/special/approot"),
            )
            .send()
            .await
            .map_err(|e| AppError::Io(format!("连接 OneDrive 失败: {}", e)))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(AppError::Validation(format!(
                "OneDrive 验证失败 (HTTP {}): {}",
                status, body
            )));
        }
        Ok("已连接 Microsoft OneDrive 专属应用目录 (AppFolder)".to_string())
    }

    async fn read_file(&self, rel_path: &str) -> AppResult<Option<Vec<u8>>> {
        if !validate_rel_path(rel_path) {
            return Err(AppError::Validation(format!("非法路径: {}", rel_path)));
        }
        let resp = self
            .auth(self.client.get(Self::item_url(rel_path)))
            .send()
            .await
            .map_err(|e| AppError::Io(e.to_string()))?;
        if resp.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !resp.status().is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(AppError::Io(format!("读取 OneDrive 文件失败: {}", body)));
        }
        let bytes = resp.bytes().await.map_err(|e| AppError::Io(e.to_string()))?;
        Ok(Some(bytes.to_vec()))
    }

    async fn write_batch(
        &self,
        files: Vec<BatchFile>,
        deletes: Vec<String>,
        commit_message: &str,
    ) -> AppResult<WriteBatchResult> {
        for f in &files {
            if !validate_rel_path(&f.path) {
                return Err(AppError::Validation(format!("非法路径: {}", f.path)));
            }
            let resp = self
                .auth(self.client.put(Self::item_url(&f.path)))
                .body(f.content.clone())
                .send()
                .await
                .map_err(|e| AppError::Io(e.to_string()))?;
            if !resp.status().is_success() {
                let body = resp.text().await.unwrap_or_default();
                return Err(AppError::Io(format!("上传 OneDrive 文件失败: {}", body)));
            }
        }

        for del in &deletes {
            let del_url = format!(
                "https://graph.microsoft.com/v1.0/me/drive/special/approot:/{}",
                del
            );
            let _ = self.auth(self.client.delete(del_url)).send().await;
        }

        Ok(WriteBatchResult {
            commit_summary: commit_message.to_string(),
        })
    }
}
