# 开发与测试指南

## 开发环境要求

- **Node.js**：≥ 20（项目使用 `pnpm` 管理依赖）
- **Rust & Cargo**：≥ 1.78（当前验证环境为 Rust 1.100.1）
- **系统依赖**：
  - **macOS**：Xcode Command Line Tools（`xcode-select --install`）
  - **Windows**：MSVC Build Tools + Microsoft Edge WebView2
  - **Linux**：`libwebkit2gtk-4.1-dev`、`libayatana-appindicator3-dev`、`libssl-dev` 等 Tauri v2 依赖

## 常用开发与验证命令

```bash
# 安装依赖
pnpm install

# 仅启动前端 Vite（不含 Rust IPC，仅用于界面调试）
pnpm dev

# 启动完整 Tauri 桌面应用
pnpm tauri dev

# TypeScript 严格类型检查
pnpm typecheck

# 运行前端单元测试（Vitest）
pnpm test

# 前端生产构建
pnpm build

# 运行 Rust 后端全量单元测试（包含异步多设备同步测试）
cargo test --manifest-path src-tauri/Cargo.toml

# Rust 静态检查（零警告要求）
cargo check --manifest-path src-tauri/Cargo.toml

# 构建桌面发行安装包
pnpm tauri build
```

> **提示**：关于 `pnpm` 与 `esbuild` 构建脚本——本项目已在 `package.json` 中声明配置，如遇新环境提示 `ERR_PNPM_IGNORED_BUILDS`，可运行 `pnpm approve-builds` 批准 `esbuild`。

## 环境变量说明

本地目录同步与 GitHub PAT 同步无需任何环境变量即可开箱即用。若需自配置 OAuth Client ID，请参考根目录的 [`.env.example`](../.env.example)：

- `ROOTLOOM_GOOGLE_CLIENT_ID`（Google Drive OAuth 2.0 Desktop）
- `ROOTLOOM_ONEDRIVE_CLIENT_ID`（Microsoft Entra AppFolder）
- `ROOTLOOM_GITHUB_CLIENT_ID`（可选，GitHub OAuth Device Flow）

## 自动化测试覆盖清单

### Rust 后端测试（`cargo test`，17 项全部通过）

| 测试用例 | 覆盖模块 |
| --- | --- |
| `test_wal_and_migration_idempotency` | SQLite WAL 模式与幂等迁移 |
| `test_generation_char_extraction` | 字辈诗标点过滤与索引计算 |
| `test_seed_referential_integrity` | 内置示例家族引用完整性与过继链路 |
| `test_person_crud_oplog_and_soft_delete` | CRUD、FTS5 中文检索、`_sync_oplog` 与软删除 |
| `test_quick_relations_all_directions` | 四向快捷加人、自动字辈与再婚多家庭 |
| `test_multi_family_link_and_events` | `heir_in` 关联、大事记 CRUD 与解绑 |
| `test_media_content_addressed_dedup` | SHA-256 媒体去重与回读 |
| `test_create_blank_genealogy` | 清空并创建空白族谱 |
| `test_kinship_calculator_on_sample_family` | 双向称谓（曾祖父/叔父/堂弟/姑表/夫妻/本人） |
| `test_kinship_disconnected_and_validator_rules` | 断连检测与生卒/在世/年龄/世代/字辈/循环血缘校验 |
| `test_gedcom_70_lossless_roundtrip` | 21 人示例家族 GEDCOM 7.0 导出→导入无损闭环 |
| `test_gedcom_551_compatibility_parse` | GEDCOM 5.5.1 `CONC`/`CONT`/`ABT`/`BET`/`DIV`/`PEDI` 兼容 |
| `test_gdz_roundtrip_with_media` | `.gdz` 含媒体 ZIP 往返 |
| `test_snapshot_zip_backup_restore_and_checksum_guard` | `.rootloom.zip` 备份恢复与 SHA-256 篡改拒收 |
| `test_e2ee_argon2_aes_gcm_roundtrip_and_tamper` | Argon2id + AES-256-GCM 加解密、错密与篡改拒收 |
| `test_three_way_field_merge_and_conflict_detection` | 三方无冲突合并、冲突检测与用户决策收敛 |
| `test_local_folder_incremental_sync_two_devices_e2ee` | 双设备加密增量同步、首同步空库保护、无 `.db` 上传与冲突解决 |

### 前端单元测试（`pnpm test`，6 文件 / 20 项全部通过）

| 测试文件 | 用例数 | 覆盖范围 |
| --- | --- | --- |
| `src/canvas/layout/dagLayout.test.ts` | 6 | 空图、再婚+过继防重叠、宝塔模式、分支折叠、环保护、**1,000+ 节点 <500ms 基准** |
| `src/canvas/layout/fanLayout.test.ts` | 2 | 父/母系 Ahnentafel 分配、角度无重叠、空位占位与 6 代全展 |
| `src/lib/traditionalLayout.test.ts` | 1 | 6 代谱系拆分为重叠衔接的欧式五世表 |
| `src/lib/fuzzyDateParser.test.ts` | 6 | 民国/清代年号、闰月、模糊词、区间、ISO 日期与近似农历转换 |
| `src/lib/canvasExport.test.ts` | 2 | SVG CSS 变量解析与中文 UTF-8 Base64 编码 |
| `src/lib/syncHelpers.test.ts` | 3 | 冲突按实体分组、LWW 推荐决策构建、微秒时间戳格式化 |

## 工程编码约定

1. **零 `any` 与严格类型**：所有前后端 IPC DTO 在 `src-tauri/src/models/`（及 `sync/types.rs`）与 `src/types/` 中 1:1 对齐，统一使用 `camelCase` JSON 键名。
2. **异步与锁安全**：Rust 端 `Database::conn: Mutex<Connection>` **严禁跨越 `.await` 持有锁**；异步同步适配器调用前必须先将数据提取为 owned 结构体。
3. **安全边界**：所有 ZIP 解压与同步路径操作均通过 `Component::Normal` / `validate_rel_path` 防止路径穿越；任何凭证均通过 `keyring` 存储，禁止写入配置或日志。
4. **纯函数优先**：可视化布局算法与解析器保持纯函数设计，不耦合 DOM 或 React 状态，便于直接通过 `vitest` 回归验证。
