# 溯脉 · Rootloom

**溯脉（Rootloom）** 是一款本地优先（Local-First）、支持自带多云存储（BYOS）与中西兼顾专业体验的跨平台桌面端可视化族谱软件。

## 核心理念

1. **Local-First（本地优先）**：完全离线可用，基于 SQLite（`WAL` 模式 + `FTS5` 全文检索）实现毫秒级响应，媒体附件以 SHA-256 内容寻址存于本地 `assets/` 目录。
2. **BYOS（自带多云存储）**：内置统一的 `StorageAdapter` 同步抽象层，支持 **本地目录 / iCloud / Syncthing**、**GitHub 私有仓库**、**Google Drive**、**Microsoft OneDrive**，并预留 WebDAV / S3 扩展口。凭证托管于系统原生钥匙串，可选 **Argon2id + AES-256-GCM** 端到端加密。
3. **中西兼顾的专业族谱体验**：兼容国际 **GEDCOM 7.0**（及 5.5.1 读取）标准，深度支持中式字辈诗、公历/农历与模糊年号日期、再婚/过继入嗣、扇形祖先图、欧式五世横行表与苏式垂珠体打印级谱表。

## 技术栈

| 层级 | 技术选型 |
| --- | --- |
| 桌面框架 | Tauri v2（Rust 后端 + WebView 前端） |
| 前端框架 | React 19 + TypeScript（严格模式、零 `any`）+ Vite 6 + Tailwind CSS v4 |
| 状态与图标 | Zustand + Lucide Icons |
| 可视化引擎 | D3.js（React 管状态 + Ref 移交 SVG 画布给 D3）+ 纯 TS DAG / 扇形布局算法 |
| 本地存储 | `rusqlite`（SQLite WAL + FTS5 CJK 分词索引）+ SHA-256 内容寻址 `assets/` |
| 多云同步 | `StorageAdapter` Trait、`reqwest`（rustls）、`keyring`、`argon2` + `aes-gcm` |
| 数据互通 | GEDCOM 7.0 / 5.5.1 编解码、`.gdz` / `.rootloom.zip`（`zip` crate） |

## 快速开始

### 环境要求

- Node.js ≥ 20 与 pnpm
- Rust / Cargo（1.78+，当前构建已通过 Rust 1.100.1 验证）
- macOS Xcode Command Line Tools（Windows 需 WebView2，Linux 需 WebKitGTK）

### 常用命令

```bash
# 安装前端依赖
pnpm install

# 启动 Tauri 桌面开发环境
pnpm tauri dev

# 类型检查、前端单元测试与生产构建
pnpm typecheck
pnpm test
pnpm build

# Rust 后端单元测试与静态检查
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml

# 打包跨平台桌面发行版
pnpm tauri build
```

> 首次启动会自动载入内置的四世书香世家示例数据 **「江南林氏 · 崇本堂」**（21 人、9 个家庭单元、含再婚、过继入嗣、农历与模糊日期及家族大事记），可在顶栏下拉菜单中随时新建空白族谱或重新载入示例。

## 文档索引

| 文档 | 内容简介 |
| --- | --- |
| [系统架构与 IPC 设计](docs/architecture.md) | 前后端分层架构图、目录结构、React ↔ D3 渲染边界与完整 IPC 命令清单 |
| [领域数据模型与存储设计](docs/data-model.md) | INDI + FAM 双实体关系模型、ER 图、SQLite 表结构、`FlexDate` 与 FTS5 分词 |
| [多云同步协议与安全加密](docs/sync-and-security.md) | 规范目录协议、三方字段合并、E2EE 加密格式、钥匙串管理与四大云源配置指南 |
| [GEDCOM 互通与导出备份](docs/gedcom-and-export.md) | GEDCOM 7.0 / 5.5.1 扩展标签映射、高清 PNG/SVG/PDF 导出与 `.rootloom.zip` 快照 |
| [用户使用指南](docs/user-guide.md) | 交互世系图、扇形图、欧/苏式谱表、时间轴、农历模糊日期与智能体检操作说明 |
| [开发与测试指南](docs/development.md) | 环境搭建、测试清单（17 项 Rust + 20 项前端）、编码规范与扩展指引 |

## 许可证

请参阅 [LICENSE](LICENSE)。
