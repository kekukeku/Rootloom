pub mod github;
pub mod google_drive;
pub mod local_folder;
pub mod onedrive;

use async_trait::async_trait;

use crate::error::AppResult;

#[derive(Debug, Clone)]
pub struct BatchFile {
    pub path: String,
    pub content: Vec<u8>,
}

#[derive(Debug, Clone)]
pub struct WriteBatchResult {
    pub commit_summary: String,
}

/// Unified BYOS storage adapter trait.
/// WebDAV and S3 adapters can be implemented cleanly against this same boundary.
#[async_trait]
pub trait StorageAdapter: Send + Sync {
    fn provider_name(&self) -> &'static str;
    async fn test_connection(&self) -> AppResult<String>;
    async fn read_file(&self, rel_path: &str) -> AppResult<Option<Vec<u8>>>;
    async fn write_batch(
        &self,
        files: Vec<BatchFile>,
        deletes: Vec<String>,
        commit_message: &str,
    ) -> AppResult<WriteBatchResult>;
}

pub fn validate_rel_path(rel_path: &str) -> bool {
    let trimmed = rel_path.trim();
    if trimmed.is_empty() || trimmed.starts_with('/') || trimmed.contains('\\') {
        return false;
    }
    trimmed.split('/').all(|seg| !seg.is_empty() && seg != "." && seg != "..")
}
