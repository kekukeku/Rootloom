use async_trait::async_trait;
use base64::Engine;
use reqwest::header::{ACCEPT, AUTHORIZATION, USER_AGENT};
use reqwest::{Client, StatusCode};
use serde_json::{json, Value};

use crate::error::{AppError, AppResult};
use crate::sync::adapters::{validate_rel_path, BatchFile, StorageAdapter, WriteBatchResult};

pub struct GitHubAdapter {
    client: Client,
    owner: String,
    repo: String,
    branch: String,
    token: String,
}

impl GitHubAdapter {
    pub fn new(owner: String, repo: String, branch: String, token: String) -> AppResult<Self> {
        if owner.trim().is_empty() || repo.trim().is_empty() {
            return Err(AppError::Validation("请填写 GitHub 仓库 owner 与 repo".to_string()));
        }
        if token.trim().is_empty() {
            return Err(AppError::Validation("未找到 GitHub Token，请先在同步中心配置".to_string()));
        }
        let client = Client::builder()
            .build()
            .map_err(|e| AppError::Internal(format!("初始化 HTTP 客户端失败: {}", e)))?;
        Ok(Self {
            client,
            owner: owner.trim().to_string(),
            repo: repo.trim().to_string(),
            branch: if branch.trim().is_empty() {
                "main".to_string()
            } else {
                branch.trim().to_string()
            },
            token: token.trim().to_string(),
        })
    }

    fn api_url(&self, path: &str) -> String {
        format!(
            "https://api.github.com/repos/{}/{}{}",
            self.owner, self.repo, path
        )
    }

    fn auth_headers(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        req.header(AUTHORIZATION, format!("Bearer {}", self.token))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "Rootloom/0.1.0")
    }
}

#[async_trait]
impl StorageAdapter for GitHubAdapter {
    fn provider_name(&self) -> &'static str {
        "github"
    }

    async fn test_connection(&self) -> AppResult<String> {
        let resp = self
            .auth_headers(self.client.get(self.api_url("")))
            .send()
            .await
            .map_err(|e| AppError::Io(format!("连接 GitHub 失败: {}", e)))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(AppError::Validation(format!(
                "GitHub 验证失败 (HTTP {}): {}",
                status, body
            )));
        }
        let val: Value = resp
            .json()
            .await
            .map_err(|e| AppError::Serialization(e.to_string()))?;
        let full_name = val
            .get("full_name")
            .and_then(Value::as_str)
            .unwrap_or("repository");
        let is_priv = val.get("private").and_then(Value::as_bool).unwrap_or(false);
        Ok(format!(
            "已连接 GitHub 仓库 {}（{}，分支 {}）",
            full_name,
            if is_priv { "私有" } else { "公开" },
            self.branch
        ))
    }

    async fn read_file(&self, rel_path: &str) -> AppResult<Option<Vec<u8>>> {
        if !validate_rel_path(rel_path) {
            return Err(AppError::Validation(format!("非法路径: {}", rel_path)));
        }
        let url = format!("{}?ref={}", self.api_url(&format!("/contents/{}", rel_path)), self.branch);
        let resp = self
            .auth_headers(self.client.get(url))
            .send()
            .await
            .map_err(|e| AppError::Io(format!("读取 GitHub 文件失败: {}", e)))?;
        if resp.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !resp.status().is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(AppError::Io(format!("GitHub 读取失败: {}", body)));
        }
        let val: Value = resp
            .json()
            .await
            .map_err(|e| AppError::Serialization(e.to_string()))?;
        let content_b64 = val
            .get("content")
            .and_then(Value::as_str)
            .unwrap_or("")
            .replace('\n', "");
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(content_b64)
            .map_err(|e| AppError::Serialization(format!("解码 GitHub 文件失败: {}", e)))?;
        Ok(Some(decoded))
    }

    async fn write_batch(
        &self,
        files: Vec<BatchFile>,
        deletes: Vec<String>,
        commit_message: &str,
    ) -> AppResult<WriteBatchResult> {
        if files.is_empty() && deletes.is_empty() {
            return Ok(WriteBatchResult {
                commit_summary: "无变更需提交".to_string(),
            });
        }

        // 1. Resolve current branch HEAD
        let ref_url = self.api_url(&format!("/git/ref/heads/{}", self.branch));
        let ref_resp = self
            .auth_headers(self.client.get(&ref_url))
            .send()
            .await
            .map_err(|e| AppError::Io(e.to_string()))?;

        // Bootstrap empty repo if branch ref doesn't exist yet
        if ref_resp.status() == StatusCode::NOT_FOUND || ref_resp.status() == StatusCode::CONFLICT {
            for f in &files {
                let put_url = self.api_url(&format!("/contents/{}", f.path));
                let b64 = base64::engine::general_purpose::STANDARD.encode(&f.content);
                let resp = self
                    .auth_headers(self.client.put(put_url))
                    .json(&json!({
                        "message": commit_message,
                        "content": b64,
                        "branch": self.branch,
                    }))
                    .send()
                    .await
                    .map_err(|e| AppError::Io(e.to_string()))?;
                if !resp.status().is_success() {
                    let body = resp.text().await.unwrap_or_default();
                    return Err(AppError::Io(format!("初始化 GitHub 文件失败: {}", body)));
                }
            }
            return Ok(WriteBatchResult {
                commit_summary: commit_message.to_string(),
            });
        }

        if !ref_resp.status().is_success() {
            let body = ref_resp.text().await.unwrap_or_default();
            return Err(AppError::Io(format!("读取分支引用失败: {}", body)));
        }

        let ref_json: Value = ref_resp
            .json()
            .await
            .map_err(|e| AppError::Serialization(e.to_string()))?;
        let head_sha = ref_json["object"]["sha"]
            .as_str()
            .ok_or_else(|| AppError::Serialization("缺少 branch HEAD sha".to_string()))?
            .to_string();

        // 2. Get base tree SHA
        let commit_resp = self
            .auth_headers(self.client.get(self.api_url(&format!("/git/commits/{}", head_sha))))
            .send()
            .await
            .map_err(|e| AppError::Io(e.to_string()))?;
        let commit_json: Value = commit_resp
            .json()
            .await
            .map_err(|e| AppError::Serialization(e.to_string()))?;
        let base_tree_sha = commit_json["tree"]["sha"]
            .as_str()
            .ok_or_else(|| AppError::Serialization("缺少 base tree sha".to_string()))?
            .to_string();

        // 3. Upload blobs
        let mut tree_entries: Vec<Value> = Vec::with_capacity(files.len() + deletes.len());
        for f in &files {
            if !validate_rel_path(&f.path) {
                return Err(AppError::Validation(format!("非法路径: {}", f.path)));
            }
            let b64 = base64::engine::general_purpose::STANDARD.encode(&f.content);
            let blob_resp = self
                .auth_headers(self.client.post(self.api_url("/git/blobs")))
                .json(&json!({ "content": b64, "encoding": "base64" }))
                .send()
                .await
                .map_err(|e| AppError::Io(e.to_string()))?;
            if !blob_resp.status().is_success() {
                let body = blob_resp.text().await.unwrap_or_default();
                return Err(AppError::Io(format!("上传 Git Blob 失败: {}", body)));
            }
            let blob_json: Value = blob_resp
                .json()
                .await
                .map_err(|e| AppError::Serialization(e.to_string()))?;
            let blob_sha = blob_json["sha"]
                .as_str()
                .ok_or_else(|| AppError::Serialization("缺少 blob sha".to_string()))?;
            tree_entries.push(json!({
                "path": f.path,
                "mode": "100644",
                "type": "blob",
                "sha": blob_sha
            }));
        }

        for del in &deletes {
            tree_entries.push(json!({
                "path": del,
                "mode": "100644",
                "type": "blob",
                "sha": Value::Null
            }));
        }

        // 4. Create new tree
        let tree_resp = self
            .auth_headers(self.client.post(self.api_url("/git/trees")))
            .json(&json!({ "base_tree": base_tree_sha, "tree": tree_entries }))
            .send()
            .await
            .map_err(|e| AppError::Io(e.to_string()))?;
        if !tree_resp.status().is_success() {
            let body = tree_resp.text().await.unwrap_or_default();
            return Err(AppError::Io(format!("创建 Git Tree 失败: {}", body)));
        }
        let tree_json: Value = tree_resp
            .json()
            .await
            .map_err(|e| AppError::Serialization(e.to_string()))?;
        let new_tree_sha = tree_json["sha"]
            .as_str()
            .ok_or_else(|| AppError::Serialization("缺少 new tree sha".to_string()))?;

        // 5. Create atomic commit
        let new_commit_resp = self
            .auth_headers(self.client.post(self.api_url("/git/commits")))
            .json(&json!({
                "message": commit_message,
                "tree": new_tree_sha,
                "parents": [head_sha]
            }))
            .send()
            .await
            .map_err(|e| AppError::Io(e.to_string()))?;
        if !new_commit_resp.status().is_success() {
            let body = new_commit_resp.text().await.unwrap_or_default();
            return Err(AppError::Io(format!("创建 Git Commit 失败: {}", body)));
        }
        let new_commit_json: Value = new_commit_resp
            .json()
            .await
            .map_err(|e| AppError::Serialization(e.to_string()))?;
        let new_commit_sha = new_commit_json["sha"]
            .as_str()
            .ok_or_else(|| AppError::Serialization("缺少 commit sha".to_string()))?;

        // 6. Fast-forward branch ref
        let patch_resp = self
            .auth_headers(self.client.patch(ref_url))
            .json(&json!({ "sha": new_commit_sha }))
            .send()
            .await
            .map_err(|e| AppError::Io(e.to_string()))?;
        if !patch_resp.status().is_success() {
            let body = patch_resp.text().await.unwrap_or_default();
            return Err(AppError::Io(format!("更新分支引用失败: {}", body)));
        }

        let short_sha = &new_commit_sha[..new_commit_sha.len().min(7)];
        Ok(WriteBatchResult {
            commit_summary: format!("{} ({})", commit_message, short_sha),
        })
    }
}
