# 系统架构与 IPC 设计

溯脉（Rootloom）采用 **Tauri v2 单仓分层架构**：Rust 后端负责所有数据持久化、图分析算法、GEDCOM 编解码、端到端加密与多云同步；React 19 + TypeScript 负责现代典籍风工作台 UI 与状态流；D3.js 仅作为受控渲染引擎接管画布 SVG。

## 整体架构

```mermaid
flowchart TD
    subgraph Frontend["前端 (React 19 + TypeScript + Vite)"]
        UI["工作台 UI (TopToolbar / DetailDrawer / Modals)"]
        Store["Zustand 状态管理 (useGenealogyStore / useUiStore)"]
        Layout["纯 TS 布局引擎 (dagLayout / fanLayout / traditionalLayout)"]
        Renderer["D3 SVG 渲染器 (TreeRenderer / FanRenderer)"]
        IPCClient["强类型 IPC 客户端 (src/lib/ipc.ts)"]
    end

    subgraph Backend["后端 (Tauri v2 + Rust)"]
        Cmds["IPC Commands (src-tauri/src/commands/*)"]
        DB["SQLite WAL + FTS5 + Oplog (src-tauri/src/db/*)"]
        Analysis["分析引擎 (kinship BFS / validator)"]
        Gedcom["GEDCOM 7.0/5.5.1 编解码 (src-tauri/src/gedcom/*)"]
        Sync["多云同步引擎 + E2EE + Keyring (src-tauri/src/sync/*)"]
    end

    subgraph Storage["本地与云端存储"]
        SQLite["vault/rootloom.db"]
        Assets["vault/assets/<sha256>.<ext>"]
        Cloud["LocalFolder / GitHub / Google Drive / OneDrive"]
    end

    UI --> Store
    Store --> Layout
    Layout --> Renderer
    Store --> IPCClient
    IPCClient -- "Tauri invoke()" --> Cmds
    Cmds --> DB
    Cmds --> Analysis
    Cmds --> Gedcom
    Cmds --> Sync
    DB --> SQLite
    DB --> Assets
    Sync --> Cloud
```

## 项目目录结构

```text
Rootloom/
├── package.json                  # 前端依赖与脚本
├── tsconfig.json                 # strict + noImplicitAny
├── vite.config.ts                # Vite + Tailwind v4
├── vitest.config.ts              # 单元测试配置
├── .env.example                  # OAuth Client ID 自配置示例
├── docs/                         # 项目文档
│
├── src/
│   ├── main.tsx                  # 应用入口
│   ├── App.tsx                   # 三区画布优先主壳与全局弹窗挂载
│   ├── styles/globals.css        # 宣纸浅色 / 深石板暗色 Token 与打印样式
│   ├── types/                    # 与 Rust DTO 1:1 对应的强类型定义
│   │   ├── domain.ts             # Person, Family, FamilyChild, LifeEvent, FlexDate...
│   │   ├── graph.ts              # GenealogyGraph, LayoutNode, LayoutEdge...
│   │   ├── ipc.ts                # IPC 请求/响应 DTO
│   │   └── sync.ts               # 同步配置、冲突项、Device Flow DTO
│   ├── lib/                      # 无副作用工具与 IPC 封装
│   │   ├── ipc.ts                # 强类型 invoke() 封装
│   │   ├── dateFormat.ts         # 生卒区间与模糊日期展示
│   │   ├── fuzzyDateParser.ts    # 清代年号/民国纪年/农历/模糊日期解析
│   │   ├── generation.ts         # 字辈诗解析与世代匹配
│   │   ├── traditionalChinese.ts # 简繁体转换
│   │   ├── traditionalLayout.ts  # 欧式五世一表与苏式垂珠布局
│   │   ├── timeline.ts           # 家族时间轴聚合排序
│   │   ├── canvasExport.ts       # SVG 变量解析与 3× PNG 离屏渲染
│   │   └── syncHelpers.ts        # 冲突分组与 LWW 决策辅助
│   ├── store/
│   │   ├── useGenealogyStore.ts  # 图谱状态、CRUD、体检报告、同步状态
│   │   └── useUiStore.ts         # 主题、视图、树模式、筛选条件、弹窗状态
│   ├── canvas/
│   │   ├── layout/
│   │   │   ├── dagLayout.ts      # DAG 分层布局引擎（沙漏/宝塔/多配偶/防重叠）
│   │   │   └── fanLayout.ts      # 扇形祖先图 Ahnentafel 极坐标布局
│   │   └── renderers/
│   │       ├── TreeRenderer.ts   # D3 交互世系图渲染器 + d3.zoom()
│   │       └── FanRenderer.ts    # D3 扇形祖先图渲染器 + d3.zoom()
│   └── components/
│       ├── common/               # Modal, Toast, FlexDatePicker
│       ├── layout/               # TopToolbar, WorkspaceMenu, QuickSearchModal
│       ├── canvas/               # GenealogyCanvas, CanvasControls, Minimap
│       ├── drawer/               # DetailDrawer, PersonEditor, FamilyRelations, EventList
│       ├── views/                # FanChartView, TraditionalChartView, TimelineView
│       └── tools/                # KinshipModal, ValidatorModal, ImportExportModal, SyncCenterModal, ConflictModal
│
└── src-tauri/
    ├── Cargo.toml
    ├── tauri.conf.json
    ├── capabilities/default.json # core:default + dialog:default
    └── src/
        ├── main.rs               # 桌面入口
        ├── lib.rs                # Tauri Builder、状态注册、命令挂载与全量单元测试
        ├── error.rs              # 统一 AppError ({ code, message })
        ├── models/               # 强类型领域结构体与序列化定义
        ├── db/                   # SQLite 连接、Migrations v1/v2、Repository、Media、Seed、Snapshot
        ├── analysis/             # kinship.rs (BFS 亲属称谓) & validator.rs (9 项体检规则)
        ├── gedcom/               # parser.rs, serializer.rs, mod.rs (.ged / .gdz)
        ├── sync/                 # crypto, credentials, merge, oauth, engine, adapters/
        └── commands/             # graph, person, family, event, analysis, io, sync
```

## React ↔ D3 渲染边界设计

为避免 React 虚拟 DOM 与 D3 直接 DOM 操作产生冲突，并确保 **1,000+ 节点** 流畅交互：

1. **纯算法层**：`dagLayout.ts` 与 `fanLayout.ts` 为纯 TypeScript 函数，不依赖 DOM 或 React，便于单元测试与性能基准测试。
2. **薄桥接组件**：`GenealogyCanvas.tsx` 和 `FanChartView.tsx` 仅挂载 `<svg ref>`，在 `useEffect` 中将布局结果传入 `TreeRenderer` / `FanRenderer`。
3. **缩放与平移零重渲染**：`d3.zoom()` 直接更新 SVG `<g>` 的 `transform` 属性，不触发 React 状态刷新；迷你地图视口框通过 `requestAnimationFrame` 节流同步。
4. **单向事件回调**：D3 捕获点击、双击、折叠和四向快捷加人按钮事件后，通过回调函数通知 `useGenealogyStore`。

## Tauri IPC 命令目录

所有命令响应采用统一的 `camelCase` JSON 格式，错误统一序列化为 `{ code, message }`。

| 模块 | 命令名 | 用途 |
| --- | --- | --- |
| **graph** | `load_graph` | 一次加载完整活跃图谱快照（含 meta、persons、families、familyChildren、events、mediaAssets） |
| **graph** | `get_meta` / `update_meta` | 读取或更新族谱堂号、祖籍与字辈诗 |
| **graph** | `reset_with_sample` | 重置并重新载入「江南林氏 · 崇本堂」示例数据 |
| **graph** | `create_blank_genealogy` | 清空工作区并新建仅含始迁祖的空白族谱 |
| **person** | `create_person` / `update_person` | 创建或更新人物档案（同步维护 `persons_fts` 与 `_sync_oplog`） |
| **person** | `soft_delete_person` | 软删除人物（写入 `deleted_at` 墓碑并清理关联索引） |
| **person** | `search_persons` | 基于 FTS5（CJK 单字/双字分词）的毫秒级全文检索 |
| **family** | `create_family` / `update_family` | 创建或更新家庭单元（婚姻、伴侣、离异、丧偶） |
| **family** | `add_quick_relation` | 原子化快捷创建 `parents` / `spouse` / `child` / `sibling` |
| **family** | `link_child` / `unlink_child` | 建立或解除亲子关系（支持亲生/过继入嗣/出继/收养/继子女） |
| **event** | `create_event` / `update_event` / `delete_event` | 个人或家庭大事记 CRUD |
| **analysis** | `compute_kinship` | 最短路径 BFS 计算任意两人的双向中文亲属称谓与路径 |
| **analysis** | `validate_genealogy` | 扫描 9 类数据一致性与循环血缘问题 |
| **io** | `export_gedcom_to_path` / `import_gedcom_from_path` | GEDCOM 7.0 `.ged` 导出与 7.0/5.5.1 导入 |
| **io** | `export_gdz_to_path` / `import_gdz_from_path` | 含媒体压缩包 `.gdz` 导入导出 |
| **io** | `export_snapshot_zip` / `restore_snapshot_zip` | `.rootloom.zip` 完整性校验快照备份与恢复 |
| **io** | `write_binary_file` | 将前端导出的 SVG / 高清 PNG Base64 写入用户选择的路径 |
| **sync** | `get_sync_status` / `save_sync_config` | 读取/保存同步配置及待同步 Oplog 计数 |
| **sync** | `set_sync_secret` / `clear_sync_secret` | 写入/清除系统原生钥匙串凭证 |
| **sync** | `test_sync_connection` / `run_sync_now` | 测试远端连接、执行增量同步与冲突解决 |
| **sync** | `start_oauth_pkce` | 启动 Google Drive / OneDrive 本地 loopback PKCE 授权 |
| **sync** | `start_github_device_flow` / `poll_github_device_flow` | 发起并轮询 GitHub OAuth Device Flow 授权 |
