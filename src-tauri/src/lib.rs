pub mod analysis;
pub mod commands;
pub mod db;
pub mod error;
pub mod gedcom;
pub mod models;
pub mod sync;

use tauri::Manager;

use db::Database;

pub struct AppState {
    pub db: Database,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| Box::new(e) as Box<dyn std::error::Error>)?;
            let vault_dir = app_data_dir.join("vault");
            let db = Database::open(vault_dir)
                .map_err(|e| Box::new(e) as Box<dyn std::error::Error>)?;
            db.seed_if_empty()
                .map_err(|e| Box::new(e) as Box<dyn std::error::Error>)?;
            app.manage(AppState { db });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::graph::load_graph,
            commands::graph::get_meta,
            commands::graph::update_meta,
            commands::graph::reset_with_sample,
            commands::graph::create_blank_genealogy,
            commands::person::create_person,
            commands::person::update_person,
            commands::person::soft_delete_person,
            commands::person::search_persons,
            commands::family::create_family,
            commands::family::update_family,
            commands::family::add_quick_relation,
            commands::family::link_child,
            commands::family::unlink_child,
            commands::event::create_event,
            commands::event::update_event,
            commands::event::delete_event,
            commands::analysis::compute_kinship,
            commands::analysis::validate_genealogy,
            commands::io::export_gedcom_to_path,
            commands::io::import_gedcom_from_path,
            commands::io::export_gdz_to_path,
            commands::io::import_gdz_from_path,
            commands::io::export_snapshot_zip,
            commands::io::restore_snapshot_zip,
            commands::io::write_binary_file,
            commands::sync::get_sync_status,
            commands::sync::save_sync_config,
            commands::sync::set_sync_secret,
            commands::sync::clear_sync_secret,
            commands::sync::test_sync_connection,
            commands::sync::run_sync_now,
            commands::sync::start_oauth_pkce,
            commands::sync::start_github_device_flow,
            commands::sync::poll_github_device_flow,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Rootloom Tauri application");
}

#[cfg(test)]
mod tests {
    use tempfile::TempDir;

    use crate::analysis::{kinship, validator};
    use crate::db::{generation_char_for, Database};
    use crate::models::{
        ChildRelationType, CreateBlankGenealogyInput, CreateEventInput, CreateFamilyInput,
        CreatePersonInput, FlexDate, Gender, LinkChildInput, QuickRelationInput,
        QuickRelationKind, UnionType, UpdateMetaInput, UpdatePersonInput,
    };

    fn test_db() -> (TempDir, Database) {
        let dir = TempDir::new().expect("create temp dir");
        let db = Database::open_in_memory(dir.path().to_path_buf()).expect("open test db");
        (dir, db)
    }

    #[test]
    fn test_wal_and_migration_idempotency() {
        let dir = TempDir::new().expect("create temp dir");
        let db = Database::open(dir.path().to_path_buf()).expect("open file db");
        let mode: String = {
            let conn = db.conn.lock().unwrap();
            conn.query_row("PRAGMA journal_mode;", [], |r| r.get(0))
                .unwrap()
        };
        assert_eq!(mode.to_lowercase(), "wal");
        drop(db);

        let db2 = Database::open(dir.path().to_path_buf()).expect("reopen file db");
        assert!(!db2.device_id().is_empty());
    }

    #[test]
    fn test_generation_char_extraction() {
        let poem = "德泽延绵世，忠孝传家远";
        assert_eq!(generation_char_for(poem, 1, 1).as_deref(), Some("德"));
        assert_eq!(generation_char_for(poem, 1, 4).as_deref(), Some("绵"));
        assert_eq!(generation_char_for(poem, 1, 6).as_deref(), Some("忠"));
        assert_eq!(generation_char_for(poem, 1, 10).as_deref(), Some("远"));
        assert_eq!(generation_char_for(poem, 1, 0), None);
        assert_eq!(generation_char_for(poem, 1, 11), None);
    }

    #[test]
    fn test_seed_referential_integrity() {
        let (_dir, db) = test_db();
        assert!(db.seed_if_empty().unwrap());
        assert!(!db.seed_if_empty().unwrap());

        let graph = db.load_graph().unwrap();
        assert_eq!(graph.meta.family_name, "江南林氏");
        assert_eq!(graph.meta.hall_name, "崇本堂");
        assert_eq!(graph.persons.len(), 21);
        assert_eq!(graph.families.len(), 9);
        assert!(graph.suggested_focal_id.is_some());

        let person_ids: std::collections::HashSet<&str> =
            graph.persons.iter().map(|p| p.id.as_str()).collect();
        let family_ids: std::collections::HashSet<&str> =
            graph.families.iter().map(|f| f.id.as_str()).collect();

        for f in &graph.families {
            if let Some(ref p1) = f.partner1_id {
                assert!(person_ids.contains(p1.as_str()));
            }
            if let Some(ref p2) = f.partner2_id {
                assert!(person_ids.contains(p2.as_str()));
            }
        }
        for fc in &graph.family_children {
            assert!(family_ids.contains(fc.family_id.as_str()));
            assert!(person_ids.contains(fc.child_id.as_str()));
        }

        assert!(graph
            .family_children
            .iter()
            .any(|fc| fc.relation_type == ChildRelationType::HeirIn));
    }

    #[test]
    fn test_person_crud_oplog_and_soft_delete() {
        let (_dir, db) = test_db();
        db.update_meta(UpdateMetaInput {
            family_name: Some("陈氏".to_string()),
            hall_name: Some("德星堂".to_string()),
            generation_poem: Some("文行忠信，德润家声".to_string()),
            generation_offset: Some(1),
            ..Default::default()
        })
        .unwrap();

        let p = db
            .create_person(CreatePersonInput {
                surname: "陈".to_string(),
                given_name: "文渊".to_string(),
                courtesy_name: Some("子深".to_string()),
                gender: Gender::M,
                generation_num: Some(1),
                birth_date: Some(FlexDate::lunar(1900, Some(5), Some(1), "光绪二十六年五月")),
                birth_place: Some("浙江绍兴".to_string()),
                bio_markdown: "精通经史与金石学。".to_string(),
                is_living: false,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(p.generation_char.as_deref(), Some("文"));

        let updated = db
            .update_person(UpdatePersonInput {
                id: p.id.clone(),
                courtesy_name: Some(Some("墨川".to_string())),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(updated.courtesy_name.as_deref(), Some("墨川"));
        assert!(updated.updated_at > p.updated_at);

        assert_eq!(db.search_persons("渊", 10).unwrap().len(), 1);
        assert_eq!(db.search_persons("文渊", 10).unwrap().len(), 1);
        assert_eq!(db.search_persons("墨川", 10).unwrap().len(), 1);
        assert_eq!(db.search_persons("绍兴", 10).unwrap().len(), 1);
        assert_eq!(db.search_persons("金石", 10).unwrap().len(), 1);

        let before_delete = db.oplog_count().unwrap();
        assert!(before_delete >= 3);

        db.soft_delete_person(&p.id).unwrap();
        assert_eq!(db.load_graph().unwrap().persons.len(), 0);
        assert_eq!(db.search_persons("文渊", 10).unwrap().len(), 0);
        assert_eq!(db.oplog_count().unwrap(), before_delete + 1);
    }

    #[test]
    fn test_quick_relations_all_directions() {
        let (_dir, db) = test_db();
        db.update_meta(UpdateMetaInput {
            generation_poem: Some("甲乙丙丁戊".to_string()),
            generation_offset: Some(1),
            ..Default::default()
        })
        .unwrap();

        let anchor = db
            .create_person(CreatePersonInput {
                surname: "周".to_string(),
                given_name: "乙明".to_string(),
                gender: Gender::M,
                generation_num: Some(2),
                is_living: true,
                ..Default::default()
            })
            .unwrap();

        let r_p1 = db
            .add_quick_relation(QuickRelationInput {
                anchor_person_id: anchor.id.clone(),
                kind: QuickRelationKind::Parents,
                target_family_id: None,
                child_relation_type: None,
                union_type: None,
                person: None,
            })
            .unwrap();
        assert_eq!(r_p1.created_person.generation_num, Some(1));
        assert_eq!(r_p1.created_person.generation_char.as_deref(), Some("甲"));

        let r_p2 = db
            .add_quick_relation(QuickRelationInput {
                anchor_person_id: anchor.id.clone(),
                kind: QuickRelationKind::Parents,
                target_family_id: None,
                child_relation_type: None,
                union_type: None,
                person: None,
            })
            .unwrap();
        assert_eq!(r_p2.family.id, r_p1.family.id);
        assert!(r_p2.family.partner1_id.is_some() && r_p2.family.partner2_id.is_some());

        let r_s1 = db
            .add_quick_relation(QuickRelationInput {
                anchor_person_id: anchor.id.clone(),
                kind: QuickRelationKind::Spouse,
                target_family_id: None,
                child_relation_type: None,
                union_type: Some(UnionType::Divorced),
                person: None,
            })
            .unwrap();
        let r_s2 = db
            .add_quick_relation(QuickRelationInput {
                anchor_person_id: anchor.id.clone(),
                kind: QuickRelationKind::Spouse,
                target_family_id: None,
                child_relation_type: None,
                union_type: Some(UnionType::Marriage),
                person: None,
            })
            .unwrap();
        assert_ne!(r_s1.family.id, r_s2.family.id);

        let r_c = db
            .add_quick_relation(QuickRelationInput {
                anchor_person_id: anchor.id.clone(),
                kind: QuickRelationKind::Child,
                target_family_id: Some(r_s2.family.id.clone()),
                child_relation_type: Some(ChildRelationType::Biological),
                union_type: None,
                person: None,
            })
            .unwrap();
        assert_eq!(r_c.created_person.generation_num, Some(3));
        assert_eq!(r_c.created_person.generation_char.as_deref(), Some("丙"));
        assert_eq!(r_c.family.id, r_s2.family.id);

        let r_sib = db
            .add_quick_relation(QuickRelationInput {
                anchor_person_id: anchor.id.clone(),
                kind: QuickRelationKind::Sibling,
                target_family_id: None,
                child_relation_type: None,
                union_type: None,
                person: None,
            })
            .unwrap();
        assert_eq!(r_sib.family.id, r_p1.family.id);
        assert_eq!(r_sib.family_child.unwrap().birth_order, 2);
    }

    #[test]
    fn test_multi_family_link_and_events() {
        let (_dir, db) = test_db();
        let p1 = db
            .create_person(CreatePersonInput {
                surname: "林".to_string(),
                given_name: "甲".to_string(),
                gender: Gender::M,
                is_living: false,
                ..Default::default()
            })
            .unwrap();
        let child = db
            .create_person(CreatePersonInput {
                surname: "林".to_string(),
                given_name: "丙".to_string(),
                gender: Gender::M,
                is_living: true,
                ..Default::default()
            })
            .unwrap();
        let fam = db
            .create_family(CreateFamilyInput {
                partner1_id: Some(p1.id.clone()),
                partner2_id: None,
                union_type: UnionType::Marriage,
                start_date: None,
                end_date: None,
                notes: "测试过继".to_string(),
            })
            .unwrap();
        let fc = db
            .link_child(LinkChildInput {
                family_id: fam.id.clone(),
                child_id: child.id.clone(),
                relation_type: ChildRelationType::HeirIn,
                birth_order: None,
            })
            .unwrap();
        assert_eq!(fc.relation_type, ChildRelationType::HeirIn);

        let ev = db
            .create_event(CreateEventInput {
                person_id: Some(child.id.clone()),
                family_id: Some(fam.id.clone()),
                event_type: "adoption".to_string(),
                title: "立嗣".to_string(),
                event_date: Some(FlexDate::year_only(1990)),
                place: Some("苏州".to_string()),
                description: "测试事件".to_string(),
                source_citation: Some("族谱卷二".to_string()),
            })
            .unwrap();
        assert_eq!(db.load_graph().unwrap().events.len(), 1);
        db.delete_event(&ev.id).unwrap();
        assert_eq!(db.load_graph().unwrap().events.len(), 0);

        db.unlink_child(&fam.id, &child.id).unwrap();
        assert_eq!(db.load_graph().unwrap().family_children.len(), 0);
    }

    #[test]
    fn test_media_content_addressed_dedup() {
        let (_dir, db) = test_db();
        let data = b"fake-image-bytes-for-rootloom";
        let a1 = db
            .store_media_bytes("portrait.png", "image/png", data, Some("旧照".to_string()), vec![], vec![])
            .unwrap();
        let a2 = db
            .store_media_bytes("copy.png", "image/png", data, None, vec![], vec![])
            .unwrap();
        assert_eq!(a1.sha256, a2.sha256);
        assert_eq!(db.load_graph().unwrap().media_assets.len(), 1);

        let read_back = db.read_media_bytes(&a1.sha256).unwrap();
        assert_eq!(read_back, data);
    }

    #[test]
    fn test_create_blank_genealogy() {
        let (_dir, db) = test_db();
        db.seed_if_empty().unwrap();
        let founder_id = db
            .create_blank_genealogy(CreateBlankGenealogyInput {
                family_name: "苏州顾氏".to_string(),
                hall_name: "瑞庆堂".to_string(),
                ancestral_home: "江苏苏州".to_string(),
                generation_poem: "仁义礼智信".to_string(),
                generation_offset: 1,
                founder_surname: "顾".to_string(),
                founder_given_name: "仁安".to_string(),
            })
            .unwrap();

        let graph = db.load_graph().unwrap();
        assert_eq!(graph.meta.family_name, "苏州顾氏");
        assert_eq!(graph.persons.len(), 1);
        assert_eq!(graph.persons[0].id, founder_id);
        assert_eq!(graph.persons[0].generation_char.as_deref(), Some("仁"));
    }

    #[test]
    fn test_kinship_calculator_on_sample_family() {
        let (_dir, db) = test_db();
        db.seed_if_empty().unwrap();
        let graph = db.load_graph().unwrap();
        let find = |full: &str| -> String {
            graph
                .persons
                .iter()
                .find(|p| p.full_name() == full)
                .unwrap_or_else(|| panic!("missing person {}", full))
                .id
                .clone()
        };

        let mianan = find("林绵安");
        let dehuai = find("林德怀");
        let yansong = find("林延松");
        let mianchuan = find("林绵川");
        let zhiyuan = find("陈志远");
        let zhiqiu = find("叶知秋");

        let r1 = kinship::compute_kinship(&graph, &mianan, &dehuai).unwrap();
        assert!(r1.connected);
        assert_eq!(r1.title_from_to, "曾祖父");
        assert_eq!(r1.title_to_from, "曾孙");
        assert_eq!(r1.generation_diff, 3);

        let r2 = kinship::compute_kinship(&graph, &mianan, &yansong).unwrap();
        assert!(r2.connected);
        assert_eq!(r2.title_from_to, "叔父");

        let r3 = kinship::compute_kinship(&graph, &mianan, &mianchuan).unwrap();
        assert!(r3.connected);
        assert_eq!(r3.title_from_to, "堂弟");
        assert_eq!(r3.title_to_from, "堂兄");

        let r4 = kinship::compute_kinship(&graph, &mianan, &zhiyuan).unwrap();
        assert!(r4.connected);
        assert!(r4.title_from_to.contains("表"));

        let r5 = kinship::compute_kinship(&graph, &mianan, &zhiqiu).unwrap();
        assert_eq!(r5.title_from_to, "妻子");
        assert_eq!(r5.title_to_from, "丈夫");

        let r_self = kinship::compute_kinship(&graph, &mianan, &mianan).unwrap();
        assert_eq!(r_self.title_from_to, "本人");
        assert_eq!(r_self.distance, 0);
    }

    #[test]
    fn test_kinship_disconnected_and_validator_rules() {
        let (_dir, db) = test_db();
        db.seed_if_empty().unwrap();
        let sample_graph = db.load_graph().unwrap();
        let sample_report = validator::validate_genealogy(&sample_graph);
        assert_eq!(
            sample_report.error_count, 0,
            "Sample genealogy should have zero errors, got {:?}",
            sample_report.issues
        );

        // Add disconnected person with conflicting dates & generation mismatch
        let bad = db
            .create_person(CreatePersonInput {
                surname: "测".to_string(),
                given_name: "异常".to_string(),
                gender: Gender::F,
                generation_num: Some(1),
                generation_char: Some("错".to_string()),
                birth_date: Some(FlexDate::year_only(1990)),
                death_date: Some(FlexDate::year_only(1980)),
                is_living: true,
                ..Default::default()
            })
            .unwrap();

        let infant = db
            .create_person(CreatePersonInput {
                surname: "测".to_string(),
                given_name: "幼子".to_string(),
                gender: Gender::M,
                generation_num: Some(4),
                birth_date: Some(FlexDate::year_only(1998)),
                is_living: true,
                ..Default::default()
            })
            .unwrap();

        let fam = db
            .create_family(CreateFamilyInput {
                partner1_id: Some(bad.id.clone()),
                partner2_id: None,
                union_type: UnionType::Marriage,
                start_date: None,
                end_date: None,
                notes: String::new(),
            })
            .unwrap();
        db.link_child(LinkChildInput {
            family_id: fam.id,
            child_id: infant.id.clone(),
            relation_type: ChildRelationType::Biological,
            birth_order: Some(1),
        })
        .unwrap();

        // Create cycle: infant -> bad
        let fam2 = db
            .create_family(CreateFamilyInput {
                partner1_id: Some(infant.id.clone()),
                partner2_id: None,
                union_type: UnionType::Marriage,
                start_date: None,
                end_date: None,
                notes: String::new(),
            })
            .unwrap();
        db.link_child(LinkChildInput {
            family_id: fam2.id,
            child_id: bad.id.clone(),
            relation_type: ChildRelationType::Biological,
            birth_order: Some(1),
        })
        .unwrap();

        let g2 = db.load_graph().unwrap();
        let mianan = g2
            .persons
            .iter()
            .find(|p| p.full_name() == "林绵安")
            .unwrap()
            .id
            .clone();
        let disc = kinship::compute_kinship(&g2, &mianan, &bad.id).unwrap();
        assert!(!disc.connected);

        let report = validator::validate_genealogy(&g2);
        let codes: std::collections::HashSet<&str> =
            report.issues.iter().map(|i| i.code.as_str()).collect();
        assert!(codes.contains("BIRTH_AFTER_DEATH"));
        assert!(codes.contains("LIVING_WITH_DEATH_DATE"));
        assert!(codes.contains("GENERATION_POEM_MISMATCH"));
        assert!(codes.contains("MOTHER_OR_FATHER_AGE_ANOMALY"));
        assert!(codes.contains("GENERATION_GAP_ANOMALY"));
        assert!(codes.contains("ANCESTRY_CYCLE"));
    }

    #[test]
    fn test_gedcom_70_lossless_roundtrip() {
        let (_dir1, db1) = test_db();
        db1.seed_if_empty().unwrap();
        let original = db1.load_graph().unwrap();

        let ged = crate::gedcom::serializer::export_gedcom(&original);
        assert!(ged.contains("2 VERS 7.0"));
        assert!(ged.trim_end().ends_with("0 TRLR"));

        let (_dir2, db2) = test_db();
        let summary = crate::gedcom::import_gedcom_into_db(&db2, &ged, true).unwrap();
        assert_eq!(summary.persons_imported, original.persons.len());
        assert_eq!(summary.families_imported, original.families.len());

        let restored = db2.load_graph().unwrap();
        assert_eq!(restored.meta.family_name, original.meta.family_name);
        assert_eq!(restored.meta.hall_name, original.meta.hall_name);
        assert_eq!(restored.meta.generation_poem, original.meta.generation_poem);
        assert_eq!(restored.persons.len(), original.persons.len());
        assert_eq!(restored.families.len(), original.families.len());
        assert_eq!(restored.family_children.len(), original.family_children.len());
        assert_eq!(restored.events.len(), original.events.len());

        let dehuai = restored
            .persons
            .iter()
            .find(|p| p.full_name() == "林德怀")
            .unwrap();
        assert_eq!(dehuai.courtesy_name.as_deref(), Some("慕溪"));
        assert_eq!(dehuai.art_name.as_deref(), Some("吴门散人"));
        assert_eq!(dehuai.generation_char.as_deref(), Some("德"));
        assert_eq!(
            dehuai.birth_date.as_ref().unwrap().calendar,
            crate::models::CalendarKind::Lunar
        );
        assert!(restored
            .family_children
            .iter()
            .any(|fc| fc.relation_type == ChildRelationType::HeirIn));
    }

    #[test]
    fn test_gedcom_551_compatibility_parse() {
        let sample_551 = "\
0 HEAD
1 GEDC
2 VERS 5.5.1
0 @I1@ INDI
1 NAME 怀远 /林/
1 SEX M
1 BIRT
2 DATE ABT 1905
2 PLAC 江苏苏州
1 DEAT
2 DATE BET 1970 AND 1972
1 BURI
2 PLAC 灵岩山
1 NOTE 第一行传记
2 CONC 续接内容
2 CONT 第二行传记
0 @I2@ INDI
1 NAME 婉清 /陆/
1 SEX F
0 @I3@ INDI
1 NAME 延松 /林/
1 SEX M
1 FAMC @F1@
2 PEDI adopted
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 DIV
2 DATE 1940
1 CHIL @I3@
0 TRLR
";
        let (_dir, db) = test_db();
        let summary = crate::gedcom::import_gedcom_into_db(&db, sample_551, true).unwrap();
        assert_eq!(summary.format, "GEDCOM 5.5.1");
        assert_eq!(summary.persons_imported, 3);
        let g = db.load_graph().unwrap();
        let p1 = g.persons.iter().find(|p| p.full_name() == "林怀远").unwrap();
        assert_eq!(
            p1.birth_date.as_ref().unwrap().precision,
            crate::models::DatePrecision::Circa
        );
        assert_eq!(p1.birth_date.as_ref().unwrap().year, Some(1905));
        assert_eq!(
            p1.death_date.as_ref().unwrap().precision,
            crate::models::DatePrecision::Between
        );
        assert_eq!(p1.death_date.as_ref().unwrap().end_year, Some(1972));
        assert_eq!(p1.burial_place.as_deref(), Some("灵岩山"));
        assert!(p1.bio_markdown.contains("第一行传记续接内容\n第二行传记"));

        assert_eq!(g.families[0].union_type, UnionType::Divorced);
        assert_eq!(g.family_children[0].relation_type, ChildRelationType::Adopted);
    }

    #[test]
    fn test_gdz_roundtrip_with_media() {
        let (dir1, db1) = test_db();
        db1.seed_if_empty().unwrap();
        let payload = b"rootloom-gdz-test-png-payload";
        let asset = db1
            .store_media_bytes("old_photo.png", "image/png", payload, Some("合影".to_string()), vec![], vec![])
            .unwrap();

        let gdz_path = dir1.path().join("family.gdz");
        let exp = crate::gedcom::export_gdz_to_path(&db1, &gdz_path).unwrap();
        assert_eq!(exp.media_imported, 1);

        let (_dir2, db2) = test_db();
        let imp = crate::gedcom::import_gdz_from_path(&db2, &gdz_path, true).unwrap();
        assert_eq!(imp.persons_imported, 21);
        assert_eq!(imp.media_imported, 1);

        let read_back = db2.read_media_bytes(&asset.sha256).unwrap();
        assert_eq!(read_back, payload);
    }

    #[test]
    fn test_snapshot_zip_backup_restore_and_checksum_guard() {
        let (dir1, db1) = test_db();
        db1.seed_if_empty().unwrap();
        let payload = b"snapshot-media-bytes";
        let asset = db1
            .store_media_bytes("seal.png", "image/png", payload, Some("堂印".to_string()), vec![], vec![])
            .unwrap();

        let zip_path = dir1.path().join("backup.rootloom.zip");
        let exp = db1.export_snapshot_zip(&zip_path).unwrap();
        assert_eq!(exp.person_count, 21);
        assert_eq!(exp.media_count, 1);
        assert!(exp.size_bytes > 0);

        let (_dir2, db2) = test_db();
        let imp = db2.restore_snapshot_zip(&zip_path).unwrap();
        assert_eq!(imp.person_count, 21);
        let hits = db2.search_persons("德怀", 10).unwrap();
        assert!(hits.iter().any(|r| r.person.full_name() == "林德怀"));
        assert_eq!(db2.read_media_bytes(&asset.sha256).unwrap(), payload);

        // Tamper with data/meta.json inside a copied zip and verify checksum rejection
        let tampered_path = dir1.path().join("tampered.rootloom.zip");
        {
            let src_file = std::fs::File::open(&zip_path).unwrap();
            let mut src_zip = zip::ZipArchive::new(src_file).unwrap();
            let dst_file = std::fs::File::create(&tampered_path).unwrap();
            let mut dst_zip = zip::ZipWriter::new(dst_file);
            for i in 0..src_zip.len() {
                let mut entry = src_zip.by_index(i).unwrap();
                let name = entry.name().to_string();
                let mut buf = Vec::new();
                std::io::Read::read_to_end(&mut entry, &mut buf).unwrap();
                if name == "data/meta.json" {
                    buf.push(b' ');
                }
                dst_zip
                    .start_file(name, zip::write::SimpleFileOptions::default())
                    .unwrap();
                std::io::Write::write_all(&mut dst_zip, &buf).unwrap();
            }
            dst_zip.finish().unwrap();
        }
        assert!(db2.restore_snapshot_zip(&tampered_path).is_err());
    }

    #[test]
    fn test_e2ee_argon2_aes_gcm_roundtrip_and_tamper() {
        use crate::sync::crypto::{
            decrypt_bytes, derive_key_argon2id, encrypt_bytes, generate_salt_b64, E2EE_MAGIC,
        };

        let salt = generate_salt_b64();
        let key = derive_key_argon2id("rootloom-strong-pass", &salt).unwrap();
        let wrong_key = derive_key_argon2id("wrong-pass", &salt).unwrap();

        let plaintext = b"{\"surname\":\"\xe6\x9e\x97\",\"givenName\":\"\xe5\xbe\xb7\xe6\x80\x80\"}";
        let ciphertext = encrypt_bytes(&key, plaintext).unwrap();
        assert_eq!(&ciphertext[..E2EE_MAGIC.len()], E2EE_MAGIC);
        assert_ne!(&ciphertext[..], plaintext);

        let recovered = decrypt_bytes(&key, &ciphertext).unwrap();
        assert_eq!(recovered, plaintext);

        assert!(decrypt_bytes(&wrong_key, &ciphertext).is_err());

        let mut tampered = ciphertext.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0x01;
        assert!(decrypt_bytes(&key, &tampered).is_err());
    }

    #[test]
    fn test_three_way_field_merge_and_conflict_detection() {
        use crate::sync::merge::merge_json_entity;
        use crate::sync::types::ConflictResolution;
        use serde_json::json;

        let base = json!({
            "id": "p1", "surname": "林", "givenName": "德怀",
            "courtesyName": "慕溪", "birthPlace": "苏州",
            "updatedAt": 100, "deviceId": "devA"
        });
        // Local changes courtesyName; remote changes birthPlace -> clean merge!
        let local = json!({
            "id": "p1", "surname": "林", "givenName": "德怀",
            "courtesyName": "润甫", "birthPlace": "苏州",
            "updatedAt": 200, "deviceId": "devA"
        });
        let remote = json!({
            "id": "p1", "surname": "林", "givenName": "德怀",
            "courtesyName": "慕溪", "birthPlace": "吴县",
            "updatedAt": 220, "deviceId": "devB"
        });

        let ok_res = merge_json_entity("person", "p1", "林德怀", Some(&base), &local, &remote, &[]);
        assert!(ok_res.conflicts.is_empty());
        assert_eq!(ok_res.merged["courtesyName"], "润甫");
        assert_eq!(ok_res.merged["birthPlace"], "吴县");
        assert_eq!(ok_res.merged["updatedAt"], 220);

        // Now both edit courtesyName differently -> conflict emitted!
        let remote_conflict = json!({
            "id": "p1", "surname": "林", "givenName": "德怀",
            "courtesyName": "溪翁", "birthPlace": "吴县",
            "updatedAt": 250, "deviceId": "devB"
        });
        let conflict_res =
            merge_json_entity("person", "p1", "林德怀", Some(&base), &local, &remote_conflict, &[]);
        assert_eq!(conflict_res.conflicts.len(), 1);
        assert_eq!(conflict_res.conflicts[0].field_name, "courtesyName");
        assert_eq!(conflict_res.conflicts[0].recommended, "remote");

        // Supply explicit user resolution choosing "local"
        let resolved = merge_json_entity(
            "person",
            "p1",
            "林德怀",
            Some(&base),
            &local,
            &remote_conflict,
            &[ConflictResolution {
                entity_type: "person".to_string(),
                entity_id: "p1".to_string(),
                field_name: "courtesyName".to_string(),
                choice: "local".to_string(),
            }],
        );
        assert!(resolved.conflicts.is_empty());
        assert_eq!(resolved.merged["courtesyName"], "润甫");
        assert_eq!(resolved.merged["birthPlace"], "吴县");
    }

    #[tokio::test]
    async fn test_local_folder_incremental_sync_two_devices_e2ee() {
        use crate::sync::adapters::local_folder::LocalFolderAdapter;
        use crate::sync::engine::run_sync_with_adapter;
        use crate::sync::types::ConflictResolution;

        let shared_dir = TempDir::new().unwrap();
        let adapter = LocalFolderAdapter::new(shared_dir.path().to_path_buf());
        let pass = "archival-secret-key-2026";

        // Device A seeds sample family + media asset and syncs UP with E2EE
        let (_da_dir, db_a) = test_db();
        db_a.seed_if_empty().unwrap();
        let photo = b"ancestral-hall-photo-bytes";
        let asset = db_a
            .store_media_bytes("hall.png", "image/png", photo, Some("崇本堂".to_string()), vec![], vec![])
            .unwrap();

        let r1 = run_sync_with_adapter(&db_a, &adapter, true, Some(pass), &[])
            .await
            .unwrap();
        assert_eq!(r1.status, "synced");
        assert!(shared_dir.path().join("manifest.json").exists());
        // Never upload raw SQLite database binary
        assert!(!shared_dir.path().join("rootloom.db").exists());
        // Verify on-disk entity payload is encrypted (starts with RLENC1)
        let first_person_id = db_a.load_graph().unwrap().persons[0].id.clone();
        let raw_person_file =
            std::fs::read(shared_dir.path().join(format!("data/persons/{}.json", first_person_id)))
                .unwrap();
        assert_eq!(&raw_person_file[..6], b"RLENC1");

        // Device B starts empty, syncs DOWN using passphrase -> full family + media recovered
        let (_db_dir, db_b) = test_db();
        let r2 = run_sync_with_adapter(&db_b, &adapter, true, Some(pass), &[])
            .await
            .unwrap();
        assert_eq!(r2.status, "synced");
        assert_eq!(db_b.load_graph().unwrap().persons.len(), 21);
        assert_eq!(db_b.read_media_bytes(&asset.sha256).unwrap(), photo);

        // Wrong passphrase must fail cleanly
        let (_dc_dir, db_c) = test_db();
        assert!(run_sync_with_adapter(&db_c, &adapter, true, Some("wrong"), &[])
            .await
            .is_err());

        // Disjoint concurrent edits: A updates art_name, B updates birth_place
        let target_id = db_a
            .load_graph()
            .unwrap()
            .persons
            .iter()
            .find(|p| p.full_name() == "林德怀")
            .unwrap()
            .id
            .clone();
        db_a.update_person(UpdatePersonInput {
            id: target_id.clone(),
            art_name: Some(Some("松涛居士".to_string())),
            ..Default::default()
        })
        .unwrap();
        db_b.update_person(UpdatePersonInput {
            id: target_id.clone(),
            birth_place: Some(Some("苏州木渎镇".to_string())),
            ..Default::default()
        })
        .unwrap();

        run_sync_with_adapter(&db_a, &adapter, true, Some(pass), &[])
            .await
            .unwrap();
        let rb_merge = run_sync_with_adapter(&db_b, &adapter, true, Some(pass), &[])
            .await
            .unwrap();
        assert_eq!(rb_merge.status, "synced");
        assert!(rb_merge.conflicts.is_empty());

        // Same-field concurrent conflict: A and B both edit courtesy_name
        db_a.update_person(UpdatePersonInput {
            id: target_id.clone(),
            courtesy_name: Some(Some("慕溪A".to_string())),
            ..Default::default()
        })
        .unwrap();
        db_b.update_person(UpdatePersonInput {
            id: target_id.clone(),
            courtesy_name: Some(Some("慕溪B".to_string())),
            ..Default::default()
        })
        .unwrap();

        run_sync_with_adapter(&db_a, &adapter, true, Some(pass), &[])
            .await
            .unwrap();
        let conflict_run = run_sync_with_adapter(&db_b, &adapter, true, Some(pass), &[])
            .await
            .unwrap();
        assert_eq!(conflict_run.status, "conflict");
        assert_eq!(conflict_run.conflicts.len(), 1);
        assert_eq!(conflict_run.conflicts[0].field_name, "courtesyName");

        // User chooses remote ("慕溪A") -> converges cleanly
        let resolved_run = run_sync_with_adapter(
            &db_b,
            &adapter,
            true,
            Some(pass),
            &[ConflictResolution {
                entity_type: "person".to_string(),
                entity_id: target_id.clone(),
                field_name: "courtesyName".to_string(),
                choice: "remote".to_string(),
            }],
        )
        .await
        .unwrap();
        assert_eq!(resolved_run.status, "synced");
        let final_p = db_b
            .load_graph()
            .unwrap()
            .persons
            .into_iter()
            .find(|p| p.id == target_id)
            .unwrap();
        assert_eq!(final_p.courtesy_name.as_deref(), Some("慕溪A"));
        assert_eq!(final_p.art_name.as_deref(), Some("松涛居士"));
        assert_eq!(final_p.birth_place.as_deref(), Some("苏州木渎镇"));
    }
}
