# GEDCOM 互通与导出备份

溯脉（Rootloom）支持与国际主流家谱软件无损互通，并提供高清图像、打印级谱表 PDF 及带完整性校验的本地快照备份。

## GEDCOM 7.0 / 5.5.1 互通

### 支持格式
- **导出**：标准 **GEDCOM 7.0** 纯文本（`.ged`）与含媒体压缩包（`.gdz`，内含 `gedcom.ged` 与 `assets/<sha256>.<ext>`）。
- **导入**：同时支持 **GEDCOM 7.0** 与常见 **GEDCOM 5.5.1** 文件（兼容 `CONC`、`CONT`、行首 `@` 转义 `@@`、UTF-8 BOM、`ABT`/`CAL`/`EST`/`BEF`/`AFT`/`BET ... AND ...`、`BURI`、`DIV`、`PEDI adopted`、`EVEN`/`OCCU`/`EDUC`/`RESI`/`EMIG`/`IMMI`/`ADOP`/`GRAD`/`CENS`）。按 GEDCOM 7.0 规则仅转义/反转义行首 `@`，电子信箱等地址中的 `@` 保持原样。
- **导入模式**：可在「互通」弹窗中选择 **替换当前族谱** 或 **合并导入**。

### `_RL_*` 无损扩展标签（`SCHMA`）

导出 GEDCOM 7.0 时会在 `HEAD` 中声明 `1 SCHMA` 命名空间，既保证第三方软件可正常读取标准字段，又保证溯脉导入/导出往返 **100% 无损保留中式特色信息**：

| 扩展标签 | 所属记录 | 对应字段与含义 |
| --- | --- | --- |
| `_RL_FAMILY_NAME` | `HEAD` | 家族名称 |
| `_RL_HALL` | `HEAD` | 堂号 |
| `_RL_HOME` | `HEAD` | 祖籍地望 |
| `_RL_POEM` | `HEAD` | 辈分字派诗 |
| `_RL_OFFSET` | `HEAD` | 起始世代号 |
| `_RL_NOTES` | `HEAD` | 修谱说明/序言 |
| `_RL_ID` | `INDI` / `FAM` | 原始 UUIDv7 |
| `_RL_COURTESY` | `INDI` | 字（同时镜像至 `NAME.NICK`） |
| `_RL_MIDDLE` | `NAME` | 中间名（同时写入 `1 NAME <名> <中间名> /<姓>/`） |
| `_RL_ART` | `INDI` | 号 |
| `_RL_GEN_NUM` / `_RL_GEN_CHAR` | `INDI` | 世代数 / 字辈 |
| `_RL_BRANCH` | `INDI` | 房支 / 派系 |
| `_RL_LIVING` | `INDI` | 是否在世（`1`/`0`） |
| `_RL_DATE` | `DATE` | 农历、原始纪年表述或闰月 `FlexDate` JSON |
| `_RL_REL` | `CHIL` / `FAMC` | 亲子关系类型（`biological` / `adopted` / `heir_in` / `heir_out` / `step`） |
| `_RL_ORDER` | `CHIL` | 排行顺序 |
| `_RL_UNION` / `_RL_END` | `FAM` | 婚姻状态与结束日期 |
| `_RL_EVENT_TYPE` / `_RL_PERSON_XREF` | `EVEN` | 大事记类型与关联人物引用 |
| `_RL_SHA256` / `_RL_AVATAR_SHA256` | `OBJE` / `INDI` | 内容寻址媒体哈希 |
| `_RL_MEDIA_ROLE` / `_RL_MEDIA_ORDER` | `INDI.OBJE` | 媒体用途（`avatar` / `life_photo`）与生活照顺序 |
| `_RL_CUSTOM` | `INDI` | 人物自定义扩展字段 JSON |
| `_RL_FOREIGN_NAME1` / `_RL_FOREIGN_NAME2` | `INDI` | 外文名1 / 外文名2 |
| `_RL_ALIAS` | `INDI` | 别名 |
| `_RL_RESIDENCE` | `INDI` | 现居地 |
| `_RL_OCCUPATION` | `INDI` | 职业 |
| `_RL_ORG` | `INDI` | 单位 |
| `_RL_JOB_TITLE` | `INDI` | 职称 |
| `_RL_EDUCATION` | `INDI` | 最高学历 |
| `_RL_ALMA_MATER` | `INDI` | 毕业院校 |
| `_RL_PHONE1` / `_RL_PHONE2` | `INDI` | 电话1 / 电话2 |
| `_RL_EMAIL1` / `_RL_EMAIL2` | `INDI` | 电子信箱1 / 电子信箱2 |
| `_RL_IM1` / `_RL_IM2` / `_RL_IM3` | `INDI` | 即时通讯账号1 / 2 / 3 |
| `_RL_SOCIAL_URL1` / `_RL_SOCIAL_URL2` | `INDI` | 社群网页1 / 社群网页2 |
| `_RL_BLOOD_TYPE` | `INDI` | 血型 |
| `_RL_RELIGION` | `INDI` | 宗教信仰 |
| `_RL_PERSON_NOTES` | `INDI` | 备注（支持 `CONT` 多行） |

> 导入 `.gdz` 与 `.rootloom.zip` 时均执行路径安全校验，拒绝包含 `..` 或绝对路径的恶意压缩包条目。

### 标准 `OBJE` 媒体关联

人物头像与生活照通过标准 GEDCOM 7.0 记录关联：`0 @O...@ OBJE` 包含 `1 FILE assets/<sha256>.<ext>`、`2 FORM <mime>` 与可选 `2 TITL`；`INDI` 下以 `1 OBJE @O...@` 引用，并用 `2 _RL_MEDIA_ROLE avatar|life_photo` 与 `2 _RL_MEDIA_ORDER <idx>` 标注用途和顺序。`1 _RL_AVATAR_SHA256` 作为旧版回退保留。导入 `.gdz` 时按规范化相对路径匹配压缩包条目并用真实内容 SHA-256 存储媒体，同时回填 `media_assets.linked_person_ids`；导入纯 `.ged` 时若 `FILE` 匹配 `assets/<64位hex>.<ext>` 也会还原头像与生活照。生活照导入时按顺序去重、最多保留 5 张。

## 高清图像与 PDF 导出

在顶栏点击 **「互通」** 即可访问以下导出能力：

1. **无损矢量 SVG**：
   - 自动提取当前画布（交互世系图或扇形祖先图）的紧致 `viewBox`。
   - 剥离屏幕专属的快捷编辑浮层（`g.rl-overlay`）与点阵网格背景。
   - 自动将全部 `var(--*)` CSS 主题变量解析为当前浅色/深色主题的真实色值，确保导出文件在浏览器、Illustrator 或 Figma 中独立打开时视觉完全一致。
2. **高清 PNG（3× Retina）**：
   - 将解析后的独立 SVG 绘制到离屏 Canvas 并以 3× 分辨率导出（最大边长自动安全限制在 8192px 以内）。
3. **传统欧式 / 苏式谱表打印级 PDF**：
   - 一键切换至传统谱表视图并调用系统打印对话框（`A4 横向`，已内置 `@media print` 样式自动隐藏顶栏/抽屉并按五世一表分页）。
   - 在系统打印窗口选择「存储为 PDF」即可输出高清典籍风谱册。

## 本地完整快照备份（`.rootloom.zip`）

快照备份同样不直接打包 `.db` 二进制文件，而是采用可审计的 JSON + 校验清单格式：

```text
<家族名>.rootloom.zip
├── snapshot_manifest.json     # schemaVersion, exportedAt, familyName, dataSha256, 各项计数
├── data/
│   ├── meta.json
│   ├── persons.json
│   ├── families.json
│   ├── family_children.json
│   ├── events.json
│   └── media_assets.json
└── assets/
    └── <sha256>.<ext>
```

**恢复校验机制**：从 `.rootloom.zip` 恢复前会重新计算 6 个 `data/*.json` 文件的联合 **SHA-256** 哈希，若与 `snapshot_manifest.json` 不一致将立即拒绝恢复，防止损坏或被篡改的备份覆盖本地档案。恢复成功后在单事务内重建 `persons_fts` 全文索引。
