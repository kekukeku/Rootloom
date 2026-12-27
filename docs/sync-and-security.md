# 多云同步协议与安全加密

溯脉（Rootloom）**严禁直接覆盖上传原始 SQLite 二进制文件**。所有云端后端均共享同一套确定性 JSON + 内容寻址附件增量同步协议，并通过 `StorageAdapter` Trait 统一抽象。

## 同步目录结构

```text
<RemoteRoot>/
├── manifest.json                         # 同步清单（schemaVersion, encrypted, kdfSaltB64, 各实体 SHA-256 与时间戳）
├── data/
│   ├── meta.json                         # 族谱元信息与字辈诗
│   ├── persons/<uuid>.json               # 单个人物实体（含软删除 deletedAt 墓碑）
│   ├── families/<uuid>.json              # 单个家庭单元
│   ├── family_children/<fam>__<child>.json
│   ├── events/<uuid>.json                # 单条大事记
│   └── media/<sha256>.json               # 媒体元数据
└── assets/
    └── <sha256>.<ext>                    # 内容寻址媒体二进制文件（E2EE 开启时整体加密）
```

优势：
- **GitHub 私库可读 Diff**：每次同步生成单一语义化原子 Commit（如 `sync(rootloom): ↑3 ↓1 实体, ↑1 ↓0 媒体`），天然具备完整历史回溯与防损能力。
- **云盘增量传输**：Google Drive / OneDrive 仅需比对 `manifest.json` 中的哈希即可跳过未变更实体。
- **多端并发安全**：不会因多设备离线同时修改导致整个 `.db` 文件损坏。

## 三方字段级合并与冲突处理

```mermaid
flowchart TD
    A["拉取远端 manifest.json"] --> B{"本地/远端 SHA-256 对比"}
    B -- "哈希一致" --> C["跳过传输"]
    B -- "仅本地存在" --> D["加密(可选)并加入上传队列"]
    B -- "仅远端存在" --> E["下载、解密(可选)并合入本地"]
    B -- "双方均存在且不同" --> F["结合 sync_base_state 执行三方字段级合并"]
    F --> G{"同一字段双端并发改写?"}
    G -- "否（无冲突）" --> H["自动合并 + 传播 Tombstone"]
    G -- "是（存在冲突）" --> I["暂停写入，弹出 ConflictModal 由用户逐字段选择"]
    I -- "用户提交决策" --> H
    H --> J["事务写入 SQLite & 重建 FTS5"]
    D --> K["write_batch 原子提交 + 更新 manifest.json"]
    J --> K
    K --> L["更新 sync_base_state & 标记 _sync_oplog synced=1"]
```

- **首次同步边界保护**：新设备空库（`meta.updated_at == 0` 且 `sync_base_state` 为空）首次同步时直接采纳远端 `data/meta.json`，不会与内存默认标题产生伪冲突。
- **Tombstone 软删除**：删除操作通过 `deletedAt` 微秒时间戳同步传播；若一端编辑了字段而另一端同时软删除，将触发 `deletedAt` 字段冲突交由用户裁决。
- **LWW 推荐**：冲突弹窗提供每个字段的共同基线、本地值、云端值及时间戳，并标出基于最新时间（Last-Write-Wins）的推荐项，支持一键按 LWW 解决或逐项手动选择。

## 端到端加密（E2EE）

开启 **E2EE** 开关后，所有上传至云端的实体 JSON 与 `assets/*` 二进制文件在离开本机前均完成本地加密：

- **密钥派生（KDF）**：**Argon2id**（`Version::V0x13`，`m = 19456 KiB`，`t = 2`，`p = 1`，输出 32 字节密钥），16 字节随机盐值随 `manifest.json` 的 `kdfSaltB64` 字段保存。
- **认证加密算法**：**AES-256-GCM**，随机 12 字节 Nonce。
- **密文封装格式**：`RLENC1`（6 字节魔数） + `nonce`（12 字节） + `ciphertext + auth_tag`。
- **安全保证**：主密码错误或密文任一字节被篡改都会立即在本地被 GCM 校验拒绝；`manifest.json` 自身仅保留不透明 UUID、SHA-256 与时间戳元数据。

## 系统原生钥匙串凭证管理

`src-tauri/src/sync/credentials.rs` 基于 `keyring` crate（macOS Keychain / Windows Credential Manager / Linux Secret Service），以服务名 `com.rootloom.app` 安全托管以下凭证，严禁以明文写入任何配置文件：

- `github_token`
- `google_access_token` / `google_refresh_token`
- `onedrive_access_token` / `onedrive_refresh_token`
- `e2ee_passphrase`（可选保存）

## 各存储适配器配置指南

### 1. 本地目录同步（开箱即用）
无需任何额外凭证，直接在「多云同步配置中心」选择本地文件夹即可——例如 **iCloud Drive**、**Syncthing** 同步目录或外置移动硬盘。写入采用同目录临时文件 `.rl.tmp` + 原子重命名。

### 2. GitHub 私有仓库（PAT 开箱即用 / 可选 Device Flow）
1. 在 GitHub 创建一个 **Private** 仓库（如 `my-family-tree`）。
2. 生成具有 `repo` 权限的 Personal Access Token（Classic 或 Fine-grained）。
3. 在同步中心填写 `Owner`、`仓库名`、`分支`（默认 `main`），将 Token **存入钥匙串**，点击「测试连接」与「立即同步」。
4. 底层通过 Git Data API（`git/blobs` → `git/trees` → `git/commits` → `PATCH git/refs/heads/{branch}`）实现多文件批量原子提交，并兼容空仓库首次初始化。
5. 如需使用 OAuth Device Flow，请在 `.env.example` 指引下填入自建 GitHub OAuth App 的 Client ID。

### 3. Google Drive（OAuth 2.0 PKCE）
1. 前往 [Google Cloud Console](https://console.cloud.google.com/) 创建项目并启用 **Google Drive API**。
2. 在「OAuth 同意屏幕」添加自己的测试账号，在「凭证」中创建 **桌面应用（Desktop App）** OAuth 2.0 客户端 ID。
3. 将生成的 Client ID（`xxx.apps.googleusercontent.com`）填入同步中心，点击「启动 OAuth 2.0 PKCE 授权」。
4. 应用会在本地 `127.0.0.1` 随机端口启动 loopback 回调并唤起系统浏览器完成授权，数据存放于 `RootloomVault/` 应用目录下（`drive.file` 最小权限范围）。

### 4. Microsoft OneDrive（OAuth 2.0 PKCE）
1. 前往 Microsoft Entra / Azure 门户注册公共客户端应用（支持个人 Microsoft 账号）。
2. 添加重定向 URI：`http://127.0.0.1`（允许 loopback 端口），授予委托权限 `Files.ReadWrite.AppFolder` 与 `offline_access`。
3. 将 `Application (client) ID` 填入同步中心，点击「启动 Microsoft PKCE 授权」。数据存放于 OneDrive 专属 `AppFolder` 中。

## 扩展新存储后端（WebDAV / S3）

在 `src-tauri/src/sync/adapters/` 下实现统一的 `StorageAdapter` Trait 即可接入 WebDAV、S3/R2 或任意对象存储：

```rust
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
```
