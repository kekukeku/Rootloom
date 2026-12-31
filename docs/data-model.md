# 领域数据模型与存储设计

溯脉（Rootloom）严禁将族谱简化为单一的 `parent_id` 树结构，而是严格采用与 **GEDCOM 7.0** 一致的 **INDI（人物）+ FAM（家庭单元）** 双实体关系模型，以原生支持双亲、再婚多配偶、过继入嗣与复杂宗法关系。

## 实体关系图（ER）

```mermaid
erDiagram
    persons ||--o{ families : "partner1_id / partner2_id"
    families ||--o{ family_children : "family_id"
    persons ||--o{ family_children : "child_id"
    persons ||--o{ events : "person_id (可选)"
    families ||--o{ events : "family_id (可选)"

    persons {
        TEXT id PK "UUIDv7"
        TEXT surname "姓"
        TEXT middle_name "中间名"
        TEXT given_name "名"
        TEXT courtesy_name "字"
        TEXT art_name "号"
        TEXT gender "M / F / O / U"
        INTEGER generation_num "世代数"
        TEXT generation_char "字辈"
        TEXT branch_name "房支/派系"
        TEXT birth_date "FlexDate JSON"
        TEXT death_date "FlexDate JSON"
        INTEGER is_living "是否在世 (0/1)"
        TEXT birth_place "出生地"
        TEXT burial_place "葬地"
        TEXT avatar_asset_hash "SHA-256"
        TEXT life_photo_hashes "生活照 SHA-256 JSON 数组（最多 5 张）"
        TEXT foreign_name1 "外文名1"
        TEXT foreign_name2 "外文名2"
        TEXT alias "别名"
        TEXT current_residence "现居地"
        TEXT occupation "职业"
        TEXT organization "单位"
        TEXT job_title "职称"
        TEXT highest_education "最高学历"
        TEXT alma_mater "毕业院校"
        TEXT phone1 "电话1"
        TEXT phone2 "电话2"
        TEXT email1 "电子信箱1"
        TEXT email2 "电子信箱2"
        TEXT im_account1 "即时通讯账号1"
        TEXT im_account2 "即时通讯账号2"
        TEXT im_account3 "即时通讯账号3"
        TEXT social_url1 "社群网页1"
        TEXT social_url2 "社群网页2"
        TEXT blood_type "血型"
        TEXT religion "宗教信仰"
        TEXT notes "备注"
        TEXT bio_markdown "传记 Markdown"
        TEXT custom_fields "扩展 JSON"
        INTEGER updated_at "微秒单调 UTC"
        INTEGER deleted_at "软删除墓碑"
        TEXT device_id "设备 UUIDv7"
    }

    families {
        TEXT id PK "UUIDv7"
        TEXT partner1_id FK "配偶一"
        TEXT partner2_id FK "配偶二"
        TEXT union_type "marriage / partnership / divorced / widowed"
        TEXT start_date "FlexDate JSON"
        TEXT end_date "FlexDate JSON"
        TEXT notes "备注"
        INTEGER updated_at "微秒单调 UTC"
        INTEGER deleted_at "软删除墓碑"
        TEXT device_id "设备 UUIDv7"
    }

    family_children {
        TEXT family_id PK,FK "所属家庭"
        TEXT child_id PK,FK "子女人物"
        TEXT relation_type "biological / adopted / heir_in / heir_out / step"
        INTEGER birth_order "排行"
        INTEGER updated_at "微秒单调 UTC"
        INTEGER deleted_at "软删除墓碑"
        TEXT device_id "设备 UUIDv7"
    }

    events {
        TEXT id PK "UUIDv7"
        TEXT person_id FK "关联人物 (可空)"
        TEXT family_id FK "关联家庭 (可空)"
        TEXT event_type "类型"
        TEXT title "标题"
        TEXT event_date "FlexDate JSON"
        TEXT place "地点"
        TEXT description "经过描述"
        TEXT source_citation "史料出处"
        INTEGER updated_at "微秒单调 UTC"
        INTEGER deleted_at "软删除墓碑"
        TEXT device_id "设备 UUIDv7"
    }

    media_assets {
        TEXT sha256 PK "内容哈希"
        TEXT filename "原始文件名"
        TEXT mime_type "MIME 类型"
        INTEGER size_bytes "字节数"
        TEXT caption "说明"
        TEXT linked_person_ids "JSON 数组"
        TEXT linked_event_ids "JSON 数组"
        INTEGER updated_at "微秒单调 UTC"
        TEXT device_id "设备 UUIDv7"
    }

    genealogy_meta {
        INTEGER id PK "恒为 1"
        TEXT family_name "家族名称"
        TEXT hall_name "堂号"
        TEXT ancestral_home "祖籍地望"
        TEXT generation_poem "字辈诗"
        INTEGER generation_offset "起始世代号"
        TEXT notes "序言备注"
        INTEGER updated_at "微秒单调 UTC"
        TEXT device_id "设备 UUIDv7"
    }
```

## 辅助与同步系统表

| 表名 | 所属 Migration | 用途 |
| --- | --- | --- |
| `schema_migrations` | 内置 | 记录已应用的 Schema 版本（当前为 v4） |
| `vault_state` | v1 | 存储 `device_id`、`suggested_focal_id`、`sync_config_json` 等本地元数据 |
| `_sync_oplog` | v1 | 每次 CRUD 在同一 SQLite 事务内写入变更操作日志（`entity_type`, `entity_id`, `operation`, `changed_fields`, `timestamp_us`, `device_id`, `synced`） |
| `persons_fts` | v1 | SQLite FTS5 虚拟表（`person_id UNINDEXED`, `search_text`） |
| `sync_base_state` | v2 | 保存最近一次同步的规范实体 JSON，用于三方字段级合并与冲突检测 |

Migration v4 为 `persons` 新增 `middle_name`（中间名，可空）与 `life_photo_hashes`（生活照内容哈希 JSON 数组，默认 `'[]'`）。

## SQLite 连接配置

本地 Vault 默认位于系统应用数据目录下的 `vault/` 子目录，包含 `rootloom.db` 与 `assets/`：

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;
```

## `FlexDate` 模糊与公农历日期结构

`birth_date`、`death_date`、`start_date`、`end_date`、`event_date` 均以 JSON 形式保存：

```json
{
  "calendar": "lunar",
  "precision": "exact",
  "year": 1898,
  "month": 11,
  "day": 14,
  "isLeapMonth": false,
  "endYear": null,
  "rawText": "光绪二十四年冬月十四"
}
```

- `calendar`：`"gregorian"`（公历）或 `"lunar"`（农历）。
- `precision`：`"exact"` | `"year"` | `"month"` | `"circa"`（约）| `"before"`（早于）| `"after"`（晚于）| `"between"`（区间，配合 `endYear`）。
- `isLeapMonth`：农历闰月标识。
- `rawText`：保留传统纪年或原始史料文本（如“民国十四年春”）。

## 亲缘关系枚举

- **家庭单元状态（`UnionType`）**：`marriage`（婚姻）、`partnership`（伴侣）、`divorced`（离异）、`widowed`（丧偶）。
- **亲子关联类型（`ChildRelationType`）**：`biological`（亲生）、`adopted`（收养）、`heir_in`（过继入嗣）、`heir_out`（出继）、`step`（继子女）。

> **再婚与过继示例**：在内置示例「江南林氏 · 崇本堂」中，`林泽民` 分别与元配 `陆婉清`、继配 `顾玉兰` 构成两个独立 `Family`；次子 `林延松` 同时以 `biological` 关联原生家庭、以 `heir_in` 关联二房 `林泽康` 家庭。

## FTS5 中文全文检索方案

SQLite FTS5 默认的 `unicode61` 分词器不会切分连续汉字（直接搜索“渊”可能无法命中“陈文渊”）。溯脉在写入事务中调用 `tokenize_for_fts()`，为姓名（含中间名）、字号、外文名、别名、字辈、房支、出生地、现居地、葬地、职业与单位、联络方式、日期文本、备注与传记生成 **原始词 + CJK 单字 + CJK 双字** 的空格分隔索引写入 `persons_fts`；查询时自动构造双字/单字短语匹配，并在特殊场景下提供 `LIKE` 回退，确保毫秒级精准命中。软删除人物时会同步从 `persons_fts` 中移除。

## 媒体附件内容寻址存储

上传或导入的所有媒体文件均计算其 **SHA-256** 哈希，按 `assets/<sha256>.<ext>` 写入本地工作区（相同内容自动去重）。`media_assets` 表记录文件名、MIME、大小、说明及关联的人物/事件 ID 列表；同一头像被多个人物引用时，`linked_person_ids` 取并集，移除某个人物的头像不会删除共享媒体资源。

人物头像在前端选择时先经后端校验：文件大小不超过 **2 MB**，并依据魔数仅允许 **PNG / JPEG / WebP / GIF**（拒绝 SVG 及其他格式）。头像上传与人物档案更新在同一 SQLite 事务中原子完成。

每个人物还可保存最多 **5 张生活照**，单张上限 **5 MB**，同样仅允许 PNG / JPEG / WebP / GIF 并拒绝 SVG。生活照哈希保存在 `persons.life_photo_hashes`（去重且保留顺序），添加/移除与人物档案更新在同一 SQLite 事务内原子完成；前端预览通过 `preview_image_file` 校验后生成 Data URL，并对头像（16 MB）与生活照（32 MB）分别使用按字节上限的 LRU 缓存。
