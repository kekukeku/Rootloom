use async_trait::async_trait;
use reqwest::header::AUTHORIZATION;
use reqwest::Client;
use serde_json::{json, Value};

use crate::error::{AppError, AppResult};
use crate::sync::adapters::{validate_rel_path, BatchFile, StorageAdapter, WriteBatchResult};

const ROOT_FOLDER_NAME: &str = "RootloomVault";

pub struct GoogleDriveAdapter {
    client: Client,
    access_token: String,
}

impl GoogleDriveAdapter {
    pub fn new(access_token: String) -> AppResult<Self> {
        if access_token.trim().is_empty() {
            return Err(AppError::Validation(
                "未连接 Google Drive，请先完成 OAuth 授权".to_string(),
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

    async fn find_child_id(
        &self,
        parent_id: &str,
        name: &str,
        folder_only: bool,
    ) -> AppResult<Option<String>> {
        let escaped = name.replace('\'', "\\'");
        let mime_clause = if folder_only {
            " and mimeType = 'application/vnd.google-apps.folder'"
        } else {
            ""
        };
        let q = format!(
            "'{}' in parents and name = '{}' and trashed = false{}",
            parent_id, escaped, mime_clause
        );
        let resp = self
            .auth(self.client.get("https://www.googleapis.com/drive/v3/files"))
            .query(&[("q", q.as_str()), ("fields", "files(id,name)")])
            .send()
            .await
            .map_err(|e| AppError::Io(format!("查询 Google Drive 失败: {}", e)))?;
        if !resp.status().is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(AppError::Io(format!("Google Drive 查询错误: {}", body)));
        }
        let val: Value = resp
            .json()
            .await
            .map_err(|e| AppError::Serialization(e.to_string()))?;
        Ok(val["files"]
            .as_array()
            .and_then(|arr| arr.first())
            .and_then(|f| f["id"].as_str())
            .map(str::to_string))
    }

    async fn ensure_folder(&self, parent_id: &str, name: &str) -> AppResult<String> {
        if let Some(id) = self.find_child_id(parent_id, name, true).await? {
            return Ok(id);
        }
        let resp = self
            .auth(self.client.post("https://www.googleapis.com/drive/v3/files"))
            .json(&json!({
                "name": name,
                "mimeType": "application/vnd.google-apps.folder",
                "parents": [parent_id]
            }))
            .send()
            .await
            .map_err(|e| AppError::Io(e.to_string()))?;
        if !resp.status().is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(AppError::Io(format!("创建 Google Drive 目录失败: {}", body)));
        }
        let val: Value = resp
            .json()
            .await
            .map_err(|e| AppError::Serialization(e.to_string()))?;
        val["id"]
            .as_str()
            .map(str::to_string)
            .ok_or_else(|| AppError::Serialization("缺少 Drive folder id".to_string()))
    }

    async fn resolve_parent(&self, rel_path: &str, create: bool) -> AppResult<Option<(String, String)>> {
        let root_id = if create {
            self.ensure_folder("root", ROOT_FOLDER_NAME).await?
        } else {
            match self.find_child_id("root", ROOT_FOLDER_NAME, true).await? {
                Some(id) => id,
                None => return Ok(None),
            }
        };

        let parts: Vec<&str> = rel_path.split('/').collect();
        let file_name = (*parts.last().ok_or_else(|| AppError::Validation("空路径".to_string()))?).to_string();
        let mut parent = root_id;
        for dir in &parts[..parts.len().saturating_sub(1)] {
            if create {
                parent = self.ensure_folder(&parent, dir).await?;
            } else {
                match self.find_child_id(&parent, dir, true).await? {
                    Some(id) => parent = id,
                    None => return Ok(None),
                }
            }
        }
        Ok(Some((parent, file_name)))
    }
}

#[async_trait]
impl StorageAdapter for GoogleDriveAdapter {
    fn provider_name(&self) -> &'static str {
        "google_drive"
    }

    async fn test_connection(&self) -> AppResult<String> {
        let root_id = self.ensure_folder("root", ROOT_FOLDER_NAME).await?;
        Ok(format!("已连接 Google Drive 应用目录 RootloomVault ({})", &root_id[..root_id.len().min(8)]))
    }

    async fn read_file(&self, rel_path: &str) -> AppResult<Option<Vec<u8>>> {
        if !validate_rel_path(rel_path) {
            return Err(AppError::Validation(format!("非法路径: {}", rel_path)));
        }
        let Some((parent_id, name)) = self.resolve_parent(rel_path, false).await? else {
            return Ok(None);
        };
        let Some(file_id) = self.find_child_id(&parent_id, &name, false).await? else {
            return Ok(None);
        };
        let resp = self
            .auth(
                self.client
                    .get(format!("https://www.googleapis.com/drive/v3/files/{}?alt=media", file_id)),
            )
            .send()
            .await
            .map_err(|e| AppError::Io(e.to_string()))?;
        if !resp.status().is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(AppError::Io(format!("读取 Google Drive 文件失败: {}", body)));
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
            let Some((parent_id, name)) = self.resolve_parent(&f.path, true).await? else {
                continue;
            };
            if let Some(existing_id) = self.find_child_id(&parent_id, &name, false).await? {
                let resp = self
                    .auth(self.client.patch(format!(
                        "https://www.googleapis.com/upload/drive/v3/files/{}?uploadType=media",
                        existing_id
                    )))
                    .body(f.content.clone())
                    .send()
                    .await
                    .map_err(|e| AppError::Io(e.to_string()))?;
                if !resp.status().is_success() {
                    let body = resp.text().await.unwrap_or_default();
                    return Err(AppError::Io(format!("更新 Google Drive 文件失败: {}", body)));
                }
            } else {
                let meta_resp = self
                    .auth(self.client.post("https://www.googleapis.com/drive/v3/files"))
                    .json(&json!({ "name": name, "parents": [parent_id] }))
                    .send()
                    .await
                    .map_err(|e| AppError::Io(e.to_string()))?;
                if !meta_resp.status().is_success() {
                    let body = meta_resp.text().await.unwrap_or_default();
                    return Err(AppError::Io(format!("创建 Drive 文件元数据失败: {}", body)));
                }
                let meta: Value = meta_resp
                    .json()
                    .await
                    .map_err(|e| AppError::Serialization(e.to_string()))?;
                let file_id = meta["id"]
                    .as_str()
                    .ok_or_else(|| AppError::Serialization("缺少 file id".to_string()))?;
                let up_resp = self
                    .auth(self.client.patch(format!(
                        "https://www.googleapis.com/upload/drive/v3/files/{}?uploadType=media",
                        file_id
                    )))
                    .body(f.content.clone())
                    .send()
                    .await
                    .map_err(|e| AppError::Io(e.to_string()))?;
                if !up_resp.status().is_success() {
                    let body = up_resp.text().await.unwrap_or_default();
                    return Err(AppError::Io(format!("上传 Drive 文件内容失败: {}", body)));
                }
            }
        }

        for del in &deletes {
            if let Some((parent_id, name)) = self.resolve_parent(del, false).await? {
                if let Some(id) = self.find_child_id(&parent_id, &name, false).await? {
                    let _ = self
                        .auth(self.client.delete(format!(
                            "https://www.googleapis.com/drive/v3/files/{}",
                            id
                        )))
                        .send()
                        .await;
                }
            }
        }

        Ok(WriteBatchResult {
            commit_summary: commit_message.to_string(),
        })
    }
}
