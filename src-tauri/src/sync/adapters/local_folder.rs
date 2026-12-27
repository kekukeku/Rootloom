use std::fs;
use std::path::PathBuf;

use async_trait::async_trait;

use crate::error::{AppError, AppResult};
use crate::sync::adapters::{validate_rel_path, BatchFile, StorageAdapter, WriteBatchResult};

pub struct LocalFolderAdapter {
    root: PathBuf,
}

impl LocalFolderAdapter {
    pub fn new(path: PathBuf) -> Self {
        Self { root: path }
    }

    fn resolve(&self, rel_path: &str) -> AppResult<PathBuf> {
        if !validate_rel_path(rel_path) {
            return Err(AppError::Validation(format!("非法的同步相对路径: {}", rel_path)));
        }
        Ok(self.root.join(rel_path))
    }
}

#[async_trait]
impl StorageAdapter for LocalFolderAdapter {
    fn provider_name(&self) -> &'static str {
        "local_folder"
    }

    async fn test_connection(&self) -> AppResult<String> {
        if self.root.as_os_str().is_empty() {
            return Err(AppError::Validation("请先选择本地同步目录".to_string()));
        }
        fs::create_dir_all(&self.root)?;
        let probe = self.root.join(".rootloom_probe");
        fs::write(&probe, b"ok")?;
        let _ = fs::remove_file(&probe);
        Ok(format!("本地目录可读写：{}", self.root.display()))
    }

    async fn read_file(&self, rel_path: &str) -> AppResult<Option<Vec<u8>>> {
        let full = self.resolve(rel_path)?;
        if !full.exists() {
            return Ok(None);
        }
        Ok(Some(fs::read(full)?))
    }

    async fn write_batch(
        &self,
        files: Vec<BatchFile>,
        deletes: Vec<String>,
        commit_message: &str,
    ) -> AppResult<WriteBatchResult> {
        fs::create_dir_all(&self.root)?;

        for file in &files {
            let full = self.resolve(&file.path)?;
            if let Some(parent) = full.parent() {
                fs::create_dir_all(parent)?;
            }
            // Atomic write via sibling temporary file + rename
            let tmp = full.with_extension("rl.tmp");
            fs::write(&tmp, &file.content)?;
            fs::rename(&tmp, &full)?;
        }

        for rel in &deletes {
            let full = self.resolve(rel)?;
            if full.exists() {
                fs::remove_file(full)?;
            }
        }

        Ok(WriteBatchResult {
            commit_summary: commit_message.to_string(),
        })
    }
}
