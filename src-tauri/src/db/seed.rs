use rusqlite::{params, Connection};
use serde_json::json;
use uuid::Uuid;

use crate::db::repository::{
    insert_event_tx, insert_family_tx, insert_person_tx, upsert_family_child_tx,
};
use crate::db::{generation_char_for, Database};
use crate::error::AppResult;
use crate::models::{
    ChildRelationType, CreateBlankGenealogyInput, Family, FamilyChild, FlexDate, Gender,
    LifeEvent, Person, UnionType,
};

fn clear_all_tx(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "DELETE FROM persons_fts;
         DELETE FROM events;
         DELETE FROM family_children;
         DELETE FROM families;
         DELETE FROM persons;
         DELETE FROM media_assets;
         DELETE FROM genealogy_meta;
         DELETE FROM _sync_oplog;
         DELETE FROM vault_state WHERE key = 'suggested_focal_id';",
    )?;
    Ok(())
}

fn make_person(
    surname: &str,
    given_name: &str,
    courtesy_name: Option<&str>,
    art_name: Option<&str>,
    gender: Gender,
    generation_num: Option<i32>,
    generation_char: Option<&str>,
    branch_name: Option<&str>,
    birth_date: Option<FlexDate>,
    death_date: Option<FlexDate>,
    is_living: bool,
    birth_place: Option<&str>,
    burial_place: Option<&str>,
    bio_markdown: &str,
    ts: i64,
    device_id: &str,
) -> Person {
    Person {
        id: Uuid::now_v7().to_string(),
        surname: surname.to_string(),
        middle_name: None,
        given_name: given_name.to_string(),
        courtesy_name: courtesy_name.map(str::to_string),
        art_name: art_name.map(str::to_string),
        gender,
        generation_num,
        generation_char: generation_char.map(str::to_string),
        branch_name: branch_name.map(str::to_string),
        birth_date,
        death_date,
        is_living,
        birth_place: birth_place.map(str::to_string),
        burial_place: burial_place.map(str::to_string),
        avatar_asset_hash: None,
        life_photo_hashes: Vec::new(),
        foreign_name1: None,
        foreign_name2: None,
        alias: None,
        current_residence: None,
        occupation: None,
        organization: None,
        job_title: None,
        highest_education: None,
        alma_mater: None,
        phone1: None,
        phone2: None,
        email1: None,
        email2: None,
        im_account1: None,
        im_account2: None,
        im_account3: None,
        social_url1: None,
        social_url2: None,
        blood_type: None,
        religion: None,
        notes: None,
        bio_markdown: bio_markdown.to_string(),
        custom_fields: json!({}),
        updated_at: ts,
        deleted_at: None,
        device_id: device_id.to_string(),
    }
}

fn populate_sample_tx(conn: &Connection, ts: i64, device_id: &str) -> AppResult<String> {
    conn.execute(
        "INSERT INTO genealogy_meta (
            id, family_name, hall_name, ancestral_home, generation_poem,
            generation_offset, notes, updated_at, device_id
         ) VALUES (1, ?1, ?2, ?3, ?4, 1, ?5, ?6, ?7)",
        params![
            "江南林氏",
            "崇本堂",
            "江苏苏州吴县",
            "德泽延绵世，忠孝传家远",
            "示例族谱：虚构四世书香世家，覆盖再婚、过继入嗣、农历与模糊日期等典型中式修谱场景。",
            ts,
            device_id,
        ],
    )?;

    // Generation 1 (德)
    let p_dehuai = make_person(
        "林",
        "德怀",
        Some("慕溪"),
        Some("吴门散人"),
        Gender::M,
        Some(1),
        Some("德"),
        Some("崇本总支"),
        Some(FlexDate::lunar(1898, Some(11), Some(14), "光绪二十四年冬月十四")),
        Some(FlexDate::exact(1976, 4, 12)),
        false,
        Some("江苏苏州吴县"),
        Some("苏州灵岩山麓"),
        "清末民初私塾先生，精研金石篆刻与地方志。1936 年倡建「崇本堂」书楼，手订字辈诗十言。",
        ts,
        device_id,
    );
    let p_suqin = make_person(
        "沈",
        "素琴",
        None,
        None,
        Gender::F,
        Some(1),
        None,
        Some("崇本总支"),
        Some(FlexDate::circa(1901, Some("清光绪二十七年春"))),
        Some(FlexDate::year_only(1982)),
        false,
        Some("浙江湖州南浔"),
        Some("苏州灵岩山麓"),
        "湖州书香沈氏之女，擅刺绣与琴艺，抗战时期携子女辗转太湖东山，保全族中藏书百余册。",
        ts,
        device_id,
    );

    // Generation 2 (泽)
    let p_zemin = make_person(
        "林",
        "泽民",
        Some("润甫"),
        None,
        Gender::M,
        Some(2),
        Some("泽"),
        Some("长房"),
        Some(FlexDate::lunar(1925, Some(2), None, "民国十四年春")),
        Some(FlexDate::exact(2008, 11, 3)),
        false,
        Some("江苏苏州"),
        Some("苏州东山公墓"),
        "长房长子，曾任中学国文教席四十载。元配陆氏早逝，后继娶顾氏，抚育三子成人。",
        ts,
        device_id,
    );
    let p_wanqing = make_person(
        "陆",
        "婉清",
        None,
        None,
        Gender::F,
        Some(2),
        None,
        Some("长房"),
        Some(FlexDate::exact(1927, 6, 18)),
        Some(FlexDate::exact(1962, 9, 25)),
        false,
        Some("江苏无锡"),
        Some("苏州木渎"),
        "林泽民元配，温婉贤淑，育有延书、延松二子。",
        ts,
        device_id,
    );
    let p_yulan = make_person(
        "顾",
        "玉兰",
        None,
        None,
        Gender::F,
        Some(2),
        None,
        Some("长房"),
        Some(FlexDate::exact(1934, 3, 9)),
        Some(FlexDate::exact(2016, 1, 20)),
        false,
        Some("江苏常熟"),
        Some("苏州东山公墓"),
        "林泽民继配，1964 年续弦，视前室之子如己出，育有延清。",
        ts,
        device_id,
    );
    let p_zekang = make_person(
        "林",
        "泽康",
        Some("安之"),
        None,
        Gender::M,
        Some(2),
        Some("泽"),
        Some("二房"),
        Some(FlexDate::exact(1929, 8, 22)),
        Some(FlexDate::exact(2012, 5, 14)),
        false,
        Some("江苏苏州"),
        Some("上海滨海古园"),
        "二房支祖，中医内科医师，膝下无亲生子嗣，依族规过继长房三子延松入嗣承祧。",
        ts,
        device_id,
    );
    let p_huifang = make_person(
        "周",
        "慧芳",
        None,
        None,
        Gender::F,
        Some(2),
        None,
        Some("二房"),
        Some(FlexDate::exact(1932, 10, 5)),
        Some(FlexDate::year_only(2019)),
        false,
        Some("上海松江"),
        Some("上海滨海古园"),
        "林泽康之妻，晚年热心整理族中书信与家谱稿本。",
        ts,
        device_id,
    );
    let p_zelan = make_person(
        "林",
        "泽兰",
        Some("芷若"),
        None,
        Gender::F,
        Some(2),
        Some("泽"),
        Some("姑母支"),
        Some(FlexDate::exact(1933, 4, 15)),
        Some(FlexDate::exact(2021, 7, 8)),
        false,
        Some("江苏苏州"),
        Some("杭州南山公墓"),
        "林德怀幼女，杭城图书馆古籍修复师，适陈启明。",
        ts,
        device_id,
    );
    let p_qiming = make_person(
        "陈",
        "启明",
        Some("晓川"),
        None,
        Gender::M,
        Some(2),
        None,
        Some("姑母支"),
        Some(FlexDate::exact(1930, 12, 2)),
        Some(FlexDate::exact(2015, 2, 19)),
        false,
        Some("浙江杭州"),
        Some("杭州南山公墓"),
        "浙江大学水利系教授，与林泽兰伉俪情深。",
        ts,
        device_id,
    );

    // Generation 3 (延)
    let p_yanshu = make_person(
        "林",
        "延书",
        Some("敬文"),
        Some("砚池"),
        Gender::M,
        Some(3),
        Some("延"),
        Some("长房"),
        Some(FlexDate::exact(1952, 5, 11)),
        None,
        true,
        Some("江苏苏州"),
        None,
        "江南古建筑史学者，曾主持多项苏州园林与传统木构民居测绘项目。",
        ts,
        device_id,
    );
    let p_jingyi = make_person(
        "许",
        "静宜",
        None,
        None,
        Gender::F,
        Some(3),
        None,
        Some("长房"),
        Some(FlexDate::exact(1954, 8, 29)),
        None,
        true,
        Some("江苏南京"),
        None,
        "高校植物学教授，退休后与夫君林延书整理「崇本堂」历代文献。",
        ts,
        device_id,
    );
    let p_yansong = make_person(
        "林",
        "延松",
        Some("柏年"),
        None,
        Gender::M,
        Some(3),
        Some("延"),
        Some("二房"),
        Some(FlexDate::exact(1959, 1, 17)),
        None,
        true,
        Some("江苏苏州"),
        None,
        "原为长房泽民与陆氏所生次子，1965 年过继入嗣二房泽康名下，兼顾两房孝养。",
        ts,
        device_id,
    );
    let p_sunmin = make_person(
        "孙",
        "敏",
        None,
        None,
        Gender::F,
        Some(3),
        None,
        Some("二房"),
        Some(FlexDate::exact(1961, 11, 6)),
        None,
        true,
        Some("上海"),
        None,
        "眼科医师，常年热心宗亲联谊。",
        ts,
        device_id,
    );
    let p_yanqing = make_person(
        "林",
        "延清",
        Some("明远"),
        None,
        Gender::M,
        Some(3),
        Some("延"),
        Some("长房"),
        Some(FlexDate::exact(1965, 9, 3)),
        None,
        true,
        Some("江苏苏州"),
        None,
        "继配顾氏所出，出版编辑，主笔修订《崇本堂林氏简谱》。",
        ts,
        device_id,
    );
    let p_mingxia = make_person(
        "赵",
        "明霞",
        None,
        None,
        Gender::F,
        Some(3),
        None,
        Some("长房"),
        Some(FlexDate::exact(1967, 4, 21)),
        None,
        true,
        Some("江苏扬州"),
        None,
        "平面设计师，主持设计家族纪念册与藏书票。",
        ts,
        device_id,
    );
    let p_zhiyuan = make_person(
        "陈",
        "志远",
        None,
        None,
        Gender::M,
        Some(3),
        None,
        Some("姑母支"),
        Some(FlexDate::exact(1958, 7, 14)),
        None,
        true,
        Some("浙江杭州"),
        None,
        "林泽兰之子，建筑结构工程师。",
        ts,
        device_id,
    );

    // Generation 4 (绵)
    let p_mianan = make_person(
        "林",
        "绵安",
        Some("叙言"),
        None,
        Gender::M,
        Some(4),
        Some("绵"),
        Some("长房"),
        Some(FlexDate::exact(1982, 3, 28)),
        None,
        true,
        Some("江苏苏州"),
        None,
        "软件架构师与数字化族谱倡议者，致力于用本地优先工具保存家族记忆。",
        ts,
        device_id,
    );
    let p_zhiqiu = make_person(
        "叶",
        "知秋",
        None,
        None,
        Gender::F,
        Some(4),
        None,
        Some("长房"),
        Some(FlexDate::exact(1984, 9, 12)),
        None,
        true,
        Some("浙江绍兴"),
        None,
        "博物馆策展人，擅长影像口述史整理。",
        ts,
        device_id,
    );
    let p_mianning = make_person(
        "林",
        "绵宁",
        None,
        None,
        Gender::F,
        Some(4),
        Some("绵"),
        Some("长房"),
        Some(FlexDate::exact(1986, 6, 1)),
        None,
        true,
        Some("江苏苏州"),
        None,
        "林延书次女，插画师，为《崇本堂家风绘本》绘制插图。",
        ts,
        device_id,
    );
    let p_mianchuan = make_person(
        "林",
        "绵川",
        None,
        None,
        Gender::M,
        Some(4),
        Some("绵"),
        Some("二房"),
        Some(FlexDate::exact(1985, 12, 19)),
        None,
        true,
        Some("上海"),
        None,
        "二房长子，心内科医生，承继祖父林泽康悬壶济世之心。",
        ts,
        device_id,
    );
    let p_mianyu = make_person(
        "林",
        "绵语",
        None,
        None,
        Gender::F,
        Some(4),
        Some("绵"),
        Some("长房"),
        Some(FlexDate::exact(1989, 10, 8)),
        None,
        true,
        Some("江苏苏州"),
        None,
        "林延清独女，文学译者与书评人。",
        ts,
        device_id,
    );

    for p in [
        &p_dehuai,
        &p_suqin,
        &p_zemin,
        &p_wanqing,
        &p_yulan,
        &p_zekang,
        &p_huifang,
        &p_zelan,
        &p_qiming,
        &p_yanshu,
        &p_jingyi,
        &p_yansong,
        &p_sunmin,
        &p_yanqing,
        &p_mingxia,
        &p_zhiyuan,
        &p_mianan,
        &p_zhiqiu,
        &p_mianning,
        &p_mianchuan,
        &p_mianyu,
    ] {
        insert_person_tx(conn, p, false)?;
    }

    let make_fam = |p1: &Person, p2: &Person, u: UnionType, start: Option<FlexDate>, end: Option<FlexDate>, notes: &str| Family {
        id: Uuid::now_v7().to_string(),
        partner1_id: Some(p1.id.clone()),
        partner2_id: Some(p2.id.clone()),
        union_type: u,
        start_date: start,
        end_date: end,
        notes: notes.to_string(),
        updated_at: ts,
        deleted_at: None,
        device_id: device_id.to_string(),
    };

    let f_gen1 = make_fam(
        &p_dehuai,
        &p_suqin,
        UnionType::Marriage,
        Some(FlexDate::lunar(1921, Some(10), None, "民国十年冬")),
        Some(FlexDate::exact(1976, 4, 12)),
        "始祖伉俪，1936 年立崇本堂。",
    );
    let f_zemin_1 = make_fam(
        &p_zemin,
        &p_wanqing,
        UnionType::Widowed,
        Some(FlexDate::exact(1950, 5, 1)),
        Some(FlexDate::exact(1962, 9, 25)),
        "林泽民元配婚姻，陆氏早逝。",
    );
    let f_zemin_2 = make_fam(
        &p_zemin,
        &p_yulan,
        UnionType::Marriage,
        Some(FlexDate::exact(1964, 2, 16)),
        Some(FlexDate::exact(2008, 11, 3)),
        "林泽民继配婚姻，再婚示例。",
    );
    let f_zekang = make_fam(
        &p_zekang,
        &p_huifang,
        UnionType::Marriage,
        Some(FlexDate::exact(1956, 10, 1)),
        Some(FlexDate::exact(2012, 5, 14)),
        "二房伉俪，无亲出，过继延松为嗣。",
    );
    let f_zelan = make_fam(
        &p_qiming,
        &p_zelan,
        UnionType::Marriage,
        Some(FlexDate::exact(1956, 4, 20)),
        Some(FlexDate::exact(2015, 2, 19)),
        "姑母林泽兰与陈启明。",
    );
    let f_yanshu = make_fam(
        &p_yanshu,
        &p_jingyi,
        UnionType::Marriage,
        Some(FlexDate::exact(1980, 5, 1)),
        None,
        "",
    );
    let f_yansong = make_fam(
        &p_yansong,
        &p_sunmin,
        UnionType::Marriage,
        Some(FlexDate::exact(1984, 1, 15)),
        None,
        "",
    );
    let f_yanqing = make_fam(
        &p_yanqing,
        &p_mingxia,
        UnionType::Marriage,
        Some(FlexDate::exact(1988, 10, 2)),
        None,
        "",
    );
    let f_mianan = make_fam(
        &p_mianan,
        &p_zhiqiu,
        UnionType::Marriage,
        Some(FlexDate::exact(2011, 9, 18)),
        None,
        "",
    );

    for f in [
        &f_gen1, &f_zemin_1, &f_zemin_2, &f_zekang, &f_zelan, &f_yanshu, &f_yansong, &f_yanqing,
        &f_mianan,
    ] {
        insert_family_tx(conn, f, false)?;
    }

    let link = |fam: &Family, child: &Person, rel: ChildRelationType, order: i32| FamilyChild {
        family_id: fam.id.clone(),
        child_id: child.id.clone(),
        relation_type: rel,
        birth_order: order,
        updated_at: ts,
        deleted_at: None,
        device_id: device_id.to_string(),
    };

    for fc in [
        link(&f_gen1, &p_zemin, ChildRelationType::Biological, 1),
        link(&f_gen1, &p_zekang, ChildRelationType::Biological, 2),
        link(&f_gen1, &p_zelan, ChildRelationType::Biological, 3),
        // 长房元配子女
        link(&f_zemin_1, &p_yanshu, ChildRelationType::Biological, 1),
        link(&f_zemin_1, &p_yansong, ChildRelationType::Biological, 2),
        // 长房继配子女
        link(&f_zemin_2, &p_yanqing, ChildRelationType::Biological, 1),
        // 二房过继入嗣
        link(&f_zekang, &p_yansong, ChildRelationType::HeirIn, 1),
        // 姑母支
        link(&f_zelan, &p_zhiyuan, ChildRelationType::Biological, 1),
        // 第四代
        link(&f_yanshu, &p_mianan, ChildRelationType::Biological, 1),
        link(&f_yanshu, &p_mianning, ChildRelationType::Biological, 2),
        link(&f_yansong, &p_mianchuan, ChildRelationType::Biological, 1),
        link(&f_yanqing, &p_mianyu, ChildRelationType::Biological, 1),
    ] {
        upsert_family_child_tx(conn, &fc, false)?;
    }

    let make_event = |person_id: Option<&str>, family_id: Option<&str>, event_type: &str, title: &str, date: FlexDate, place: &str, desc: &str, src: &str| LifeEvent {
        id: Uuid::now_v7().to_string(),
        person_id: person_id.map(str::to_string),
        family_id: family_id.map(str::to_string),
        event_type: event_type.to_string(),
        title: title.to_string(),
        event_date: Some(date),
        place: Some(place.to_string()),
        description: desc.to_string(),
        source_citation: Some(src.to_string()),
        updated_at: ts,
        deleted_at: None,
        device_id: device_id.to_string(),
    };

    for ev in [
        make_event(
            Some(&p_dehuai.id),
            None,
            "genealogy",
            "倡建崇本堂并手订字辈诗",
            FlexDate::year_only(1936),
            "江苏苏州吴县",
            "汇集吴中旧稿，立堂号「崇本堂」，拟定十言字辈诗「德泽延绵世，忠孝传家远」。",
            "《崇本堂旧序》抄本",
        ),
        make_event(
            Some(&p_suqin.id),
            Some(&f_gen1.id),
            "migration",
            "战时迁居太湖东山",
            FlexDate::exact(1938, 10, 15),
            "江苏苏州东山",
            "携家眷与家族藏书百余册暂居东山老宅，避战乱而书香不绝。",
            "林泽民晚年口述录",
        ),
        make_event(
            Some(&p_yansong.id),
            Some(&f_zekang.id),
            "adoption",
            "长房次子延松过继入嗣二房",
            FlexDate::year_only(1965),
            "江苏苏州",
            "经族老见证立嗣书，延松入嗣叔父林泽康名下承继香火。",
            "《林氏立嗣字据》影印件",
        ),
        make_event(
            Some(&p_yanshu.id),
            None,
            "career",
            "主持苏州传统民居测绘",
            FlexDate::year_only(1988),
            "江苏苏州",
            "带队完成平江路历史街区二十余处古宅测绘与归档。",
            "苏州市建研院档案",
        ),
        make_event(
            Some(&p_yanqing.id),
            None,
            "genealogy",
            "编印《崇本堂林氏简谱》",
            FlexDate::exact(2005, 4, 5),
            "江苏苏州",
            "清明祭祖之际刊行新修简谱，收录三代口述史与照片。",
            "2005年油印本扉页",
        ),
        make_event(
            Some(&p_mianan.id),
            None,
            "genealogy",
            "启动家族谱系数字化建档",
            FlexDate::exact(2024, 4, 4),
            "江苏苏州",
            "将纸本族谱与旧照导入溯脉（Rootloom），建立本地优先数字档案库。",
            "家庭数字档案日志",
        ),
    ] {
        insert_event_tx(conn, &ev, false)?;
    }

    conn.execute(
        "INSERT OR REPLACE INTO vault_state (key, value) VALUES ('suggested_focal_id', ?1)",
        [&p_mianan.id],
    )?;

    Ok(p_mianan.id)
}

impl Database {
    pub fn seed_if_empty(&self) -> AppResult<bool> {
        let ts = self.next_timestamp_us();
        let conn = self.conn.lock().map_err(|_| {
            crate::error::AppError::Internal("数据库锁已损坏".to_string())
        })?;
        let count: i64 =
            conn.query_row("SELECT COUNT(*) FROM persons", [], |row| row.get(0))?;
        if count > 0 {
            return Ok(false);
        }
        let tx = conn.unchecked_transaction()?;
        populate_sample_tx(&tx, ts, &self.device_id)?;
        tx.commit()?;
        Ok(true)
    }

    pub fn reset_with_sample(&self) -> AppResult<String> {
        let ts = self.next_timestamp_us();
        let conn = self.conn.lock().map_err(|_| {
            crate::error::AppError::Internal("数据库锁已损坏".to_string())
        })?;
        let tx = conn.unchecked_transaction()?;
        clear_all_tx(&tx)?;
        let focal_id = populate_sample_tx(&tx, ts, &self.device_id)?;
        tx.commit()?;
        Ok(focal_id)
    }

    pub fn create_blank_genealogy(&self, input: CreateBlankGenealogyInput) -> AppResult<String> {
        let ts = self.next_timestamp_us();
        let conn = self.conn.lock().map_err(|_| {
            crate::error::AppError::Internal("数据库锁已损坏".to_string())
        })?;
        let tx = conn.unchecked_transaction()?;
        clear_all_tx(&tx)?;

        tx.execute(
            "INSERT INTO genealogy_meta (
                id, family_name, hall_name, ancestral_home, generation_poem,
                generation_offset, notes, updated_at, device_id
             ) VALUES (1, ?1, ?2, ?3, ?4, ?5, '', ?6, ?7)",
            params![
                input.family_name.trim(),
                input.hall_name.trim(),
                input.ancestral_home.trim(),
                input.generation_poem.trim(),
                input.generation_offset,
                ts,
                self.device_id,
            ],
        )?;

        let gen_char = generation_char_for(&input.generation_poem, input.generation_offset, 1);
        let founder = Person {
            id: Uuid::now_v7().to_string(),
            surname: input.founder_surname.trim().to_string(),
            middle_name: None,
            given_name: input.founder_given_name.trim().to_string(),
            courtesy_name: None,
            art_name: None,
            gender: Gender::U,
            generation_num: Some(1),
            generation_char: gen_char,
            branch_name: Some("本支".to_string()),
            birth_date: None,
            death_date: None,
            is_living: true,
            birth_place: if input.ancestral_home.trim().is_empty() {
                None
            } else {
                Some(input.ancestral_home.trim().to_string())
            },
            burial_place: None,
            avatar_asset_hash: None,
            life_photo_hashes: Vec::new(),
            foreign_name1: None,
            foreign_name2: None,
            alias: None,
            current_residence: None,
            occupation: None,
            organization: None,
            job_title: None,
            highest_education: None,
            alma_mater: None,
            phone1: None,
            phone2: None,
            email1: None,
            email2: None,
            im_account1: None,
            im_account2: None,
            im_account3: None,
            social_url1: None,
            social_url2: None,
            blood_type: None,
            religion: None,
            notes: None,
            bio_markdown: String::new(),
            custom_fields: json!({}),
            updated_at: ts,
            deleted_at: None,
            device_id: self.device_id.clone(),
        };
        insert_person_tx(&tx, &founder, true)?;

        tx.execute(
            "INSERT OR REPLACE INTO vault_state (key, value) VALUES ('suggested_focal_id', ?1)",
            [&founder.id],
        )?;
        tx.commit()?;
        Ok(founder.id)
    }
}
