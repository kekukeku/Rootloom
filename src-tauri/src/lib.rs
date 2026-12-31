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
            commands::person::preview_avatar_file,
            commands::person::preview_image_file,
            commands::person::get_media_data_url,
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

    const EXTRA_KEYS: [&str; 21] = [
        "foreignName1",
        "foreignName2",
        "alias",
        "currentResidence",
        "occupation",
        "organization",
        "jobTitle",
        "highestEducation",
        "almaMater",
        "phone1",
        "phone2",
        "email1",
        "email2",
        "imAccount1",
        "imAccount2",
        "imAccount3",
        "socialUrl1",
        "socialUrl2",
        "bloodType",
        "religion",
        "notes",
    ];

    const EXTRA_VALUES: [(&str, &str); 21] = [
        ("foreignName1", "Lin Dehuai"),
        ("foreignName2", "Dehuai Lin"),
        ("alias", "阿德"),
        ("currentResidence", "江苏苏州"),
        ("occupation", "中学教师"),
        ("organization", "苏州中学"),
        ("jobTitle", "高级教师"),
        ("highestEducation", "硕士"),
        ("almaMater", "苏州大学"),
        ("phone1", "+886-912-3456"),
        ("phone2", "0512-12345678"),
        ("email1", "a@b.com"),
        ("email2", "dehuai@example.com"),
        ("imAccount1", "wx_dehuai"),
        ("imAccount2", "qq_123456"),
        ("imAccount3", "tg_dehuai"),
        ("socialUrl1", "https://x.com/foo"),
        ("socialUrl2", "https://example.com/profile"),
        ("bloodType", "A"),
        ("religion", "佛教"),
        ("notes", "第一行备注\n第二行备注"),
    ];

    const EXTRA_GEDCOM_TAGS: [(&str, &str); 21] = [
        ("_RL_FOREIGN_NAME1", "外文名1"),
        ("_RL_FOREIGN_NAME2", "外文名2"),
        ("_RL_ALIAS", "别名"),
        ("_RL_RESIDENCE", "现居地"),
        ("_RL_OCCUPATION", "职业"),
        ("_RL_ORG", "单位"),
        ("_RL_JOB_TITLE", "职称"),
        ("_RL_EDUCATION", "最高学历"),
        ("_RL_ALMA_MATER", "毕业院校"),
        ("_RL_PHONE1", "电话1"),
        ("_RL_PHONE2", "电话2"),
        ("_RL_EMAIL1", "电子信箱1"),
        ("_RL_EMAIL2", "电子信箱2"),
        ("_RL_IM1", "即时通讯账号1"),
        ("_RL_IM2", "即时通讯账号2"),
        ("_RL_IM3", "即时通讯账号3"),
        ("_RL_SOCIAL_URL1", "社群网页1"),
        ("_RL_SOCIAL_URL2", "社群网页2"),
        ("_RL_BLOOD_TYPE", "血型"),
        ("_RL_RELIGION", "宗教信仰"),
        ("_RL_PERSON_NOTES", "备注"),
    ];

    fn create_input_with_extras(pairs: &[(&str, &str)]) -> CreatePersonInput {
        let mut map = serde_json::Map::new();
        map.insert("surname".to_string(), serde_json::json!("林"));
        map.insert("givenName".to_string(), serde_json::json!("德怀"));
        map.insert("gender".to_string(), serde_json::json!("M"));
        map.insert("isLiving".to_string(), serde_json::json!(false));
        for (k, v) in pairs {
            map.insert(k.to_string(), serde_json::json!(v));
        }
        serde_json::from_value(serde_json::Value::Object(map)).unwrap()
    }

    #[test]
    fn test_migration_v2_to_v4_upgrade_idempotent_and_columns() {
        let dir = TempDir::new().unwrap();
        let db_path = dir.path().join("v2.db");
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
             INSERT INTO schema_migrations (version, applied_at) VALUES (1, 0), (2, 0);
             CREATE TABLE persons (
                id TEXT PRIMARY KEY,
                surname TEXT NOT NULL DEFAULT '',
                given_name TEXT NOT NULL DEFAULT '',
                courtesy_name TEXT,
                art_name TEXT,
                gender TEXT NOT NULL DEFAULT 'U',
                generation_num INTEGER,
                generation_char TEXT,
                branch_name TEXT,
                birth_date TEXT,
                death_date TEXT,
                is_living INTEGER NOT NULL DEFAULT 1,
                birth_place TEXT,
                burial_place TEXT,
                avatar_asset_hash TEXT,
                bio_markdown TEXT NOT NULL DEFAULT '',
                custom_fields TEXT NOT NULL DEFAULT '{}',
                updated_at INTEGER NOT NULL,
                deleted_at INTEGER,
                device_id TEXT NOT NULL
             );",
        )
        .unwrap();
        crate::db::migrations::run_migrations(&conn).unwrap();
        let version: i64 = conn
            .query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 4);
        // Re-running migrations must be idempotent and not fail on duplicate columns
        crate::db::migrations::run_migrations(&conn).unwrap();
        let version2: i64 = conn
            .query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version2, 4);

        let mut stmt = conn.prepare("PRAGMA table_info(persons)").unwrap();
        let cols: std::collections::HashSet<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for col in [
            "foreign_name1",
            "foreign_name2",
            "alias",
            "current_residence",
            "occupation",
            "organization",
            "job_title",
            "highest_education",
            "alma_mater",
            "phone1",
            "phone2",
            "email1",
            "email2",
            "im_account1",
            "im_account2",
            "im_account3",
            "social_url1",
            "social_url2",
            "blood_type",
            "religion",
            "notes",
            "middle_name",
            "life_photo_hashes",
        ] {
            assert!(cols.contains(col), "missing migrated column {}", col);
        }
        conn.execute(
            "INSERT INTO persons (id, updated_at, device_id) VALUES ('p1', 1, 'dev')",
            [],
        )
        .unwrap();
        let notes: Option<String> = conn
            .query_row("SELECT notes FROM persons WHERE id = 'p1'", [], |r| r.get(0))
            .unwrap();
        assert!(notes.is_none());
        let life: String = conn
            .query_row(
                "SELECT life_photo_hashes FROM persons WHERE id = 'p1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(life, "[]");
    }

    #[test]
    fn test_migration_v3_to_v4_upgrade_idempotent_and_columns() {
        let dir = TempDir::new().unwrap();
        let db_path = dir.path().join("v3.db");
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
             INSERT INTO schema_migrations (version, applied_at) VALUES (1, 0), (2, 0), (3, 0);
             CREATE TABLE persons (
                id TEXT PRIMARY KEY,
                surname TEXT NOT NULL DEFAULT '',
                given_name TEXT NOT NULL DEFAULT '',
                updated_at INTEGER NOT NULL,
                device_id TEXT NOT NULL
             );
             INSERT INTO persons (id, surname, given_name, updated_at, device_id)
             VALUES ('p1', '林', '德怀', 1, 'dev');",
        )
        .unwrap();
        crate::db::migrations::run_migrations(&conn).unwrap();
        let version: i64 = conn
            .query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 4);

        let mut stmt = conn.prepare("PRAGMA table_info(persons)").unwrap();
        let cols: std::collections::HashSet<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert!(cols.contains("middle_name"));
        assert!(cols.contains("life_photo_hashes"));

        let (middle, life): (Option<String>, String) = conn
            .query_row(
                "SELECT middle_name, life_photo_hashes FROM persons WHERE id = 'p1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert!(middle.is_none());
        assert_eq!(life, "[]");

        crate::db::migrations::run_migrations(&conn).unwrap();
        let version2: i64 = conn
            .query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version2, 4);
    }

    fn write_test_png(dir: &TempDir, name: &str, tag: &str) -> std::path::PathBuf {
        let path = dir.path().join(name);
        let mut bytes = b"\x89PNG\r\n\x1a\nrootloom-photo-".to_vec();
        bytes.extend_from_slice(tag.as_bytes());
        std::fs::write(&path, bytes).unwrap();
        path
    }

    #[test]
    fn test_middle_name_crud_clear_full_name_and_fts_search() {
        use serde_json::json;
        let (_dir, db) = test_db();
        let p = db
            .create_person(create_input_with_extras(&[("middleName", "文")]))
            .unwrap();
        assert_eq!(p.middle_name.as_deref(), Some("文"));
        assert_eq!(p.full_name(), "林文德怀");

        let hits = db.search_persons("文", 10).unwrap();
        assert!(hits.iter().any(|r| r.person.id == p.id));
        let hits_full = db.search_persons("林文德怀", 10).unwrap();
        assert!(hits_full.iter().any(|r| r.person.id == p.id));

        let upd: UpdatePersonInput =
            serde_json::from_value(json!({"id": p.id, "middleName": "仲"})).unwrap();
        assert_eq!(upd.middle_name, Some(Some("仲".to_string())));
        let updated = db.update_person(upd).unwrap();
        assert_eq!(updated.middle_name.as_deref(), Some("仲"));
        assert_eq!(updated.full_name(), "林仲德怀");
        let hits2 = db.search_persons("仲", 10).unwrap();
        assert!(hits2.iter().any(|r| r.person.id == p.id));

        let cleared: UpdatePersonInput =
            serde_json::from_value(json!({"id": p.id, "middleName": null})).unwrap();
        assert_eq!(cleared.middle_name, Some(None));
        let cleared_p = db.update_person(cleared).unwrap();
        assert!(cleared_p.middle_name.is_none());
        assert_eq!(cleared_p.full_name(), "林德怀");
        let hits3 = db.search_persons("林仲德怀", 10).unwrap();
        assert!(!hits3.iter().any(|r| r.person.id == p.id));

        let conn = db.conn.lock().unwrap();
        let changed: String = conn
            .query_row(
                "SELECT changed_fields FROM _sync_oplog
                 WHERE entity_type = 'person' AND operation = 'update'
                 ORDER BY seq DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(changed.contains("middleName"));
    }

    #[test]
    fn test_life_photos_max_dedup_size_svg_atomic_and_removal() {
        use crate::db::media::{LIFE_PHOTO_MAX_BYTES, MAX_LIFE_PHOTOS};
        use serde_json::json;
        assert_eq!(LIFE_PHOTO_MAX_BYTES, 5 * 1024 * 1024);
        assert_eq!(MAX_LIFE_PHOTOS, 5);

        let (dir, db) = test_db();
        let p = db.create_person(create_input_with_extras(&[])).unwrap();
        let photo_paths: Vec<String> = (1..=6)
            .map(|i| {
                write_test_png(&dir, &format!("photo{}.png", i), &i.to_string())
                    .to_string_lossy()
                    .to_string()
            })
            .collect();

        // Duplicate path in one batch is deduplicated
        let upd: UpdatePersonInput = serde_json::from_value(json!({
            "id": p.id,
            "addedLifePhotoPaths": [photo_paths[0], photo_paths[1], photo_paths[0]]
        }))
        .unwrap();
        let updated = db.update_person(upd).unwrap();
        assert_eq!(updated.life_photo_hashes.len(), 2);
        let h1 = updated.life_photo_hashes[0].clone();
        let h2 = updated.life_photo_hashes[1].clone();
        assert_ne!(h1, h2);
        assert_eq!(h1.len(), 64);
        let graph = db.load_graph().unwrap();
        assert_eq!(graph.media_assets.len(), 2);
        for asset in &graph.media_assets {
            assert!(asset.linked_person_ids.contains(&p.id));
        }

        // Deduplicate provided hashes preserving order
        let upd: UpdatePersonInput = serde_json::from_value(json!({
            "id": p.id,
            "lifePhotoHashes": [h2, h1, h2]
        }))
        .unwrap();
        let deduped = db.update_person(upd).unwrap();
        assert_eq!(deduped.life_photo_hashes, vec![h2.clone(), h1.clone()]);

        // Grow to 5 photos
        let upd: UpdatePersonInput = serde_json::from_value(json!({
            "id": p.id,
            "addedLifePhotoPaths": [photo_paths[2], photo_paths[3], photo_paths[4]]
        }))
        .unwrap();
        let full = db.update_person(upd).unwrap();
        assert_eq!(full.life_photo_hashes.len(), 5);
        assert_eq!(db.load_graph().unwrap().media_assets.len(), 5);

        // Sixth photo rejects atomically (no occupation change, no media stored)
        let err = db
            .update_person(
                serde_json::from_value::<UpdatePersonInput>(json!({
                    "id": p.id,
                    "occupation": "不应写入",
                    "addedLifePhotoPaths": [photo_paths[5]]
                }))
                .unwrap(),
            )
            .unwrap_err();
        assert!(matches!(err, crate::error::AppError::Validation(ref m) if m == "每位人物最多可保存 5 张生活照"));
        let after = db.load_graph().unwrap();
        assert_eq!(after.media_assets.len(), 5);
        let after_p = after.persons.iter().find(|x| x.id == p.id).unwrap();
        assert_eq!(after_p.life_photo_hashes.len(), 5);
        assert!(after_p.occupation.is_none());

        // Six explicit hashes and invalid hashes both reject
        let six_hashes: Vec<String> = (0..6).map(|i| format!("{:064x}", i + 1)).collect();
        let err = db
            .update_person(
                serde_json::from_value::<UpdatePersonInput>(json!({
                    "id": p.id,
                    "occupation": "不应写入",
                    "lifePhotoHashes": six_hashes
                }))
                .unwrap(),
            )
            .unwrap_err();
        assert!(matches!(err, crate::error::AppError::Validation(_)));
        let err = db
            .update_person(
                serde_json::from_value::<UpdatePersonInput>(json!({
                    "id": p.id,
                    "lifePhotoHashes": ["zz"]
                }))
                .unwrap(),
            )
            .unwrap_err();
        assert!(matches!(err, crate::error::AppError::Validation(_)));

        // SVG rejection and >5 MB limit
        let svg_path = dir.path().join("bad.svg");
        std::fs::write(&svg_path, b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>").unwrap();
        let big_path = dir.path().join("big.png");
        std::fs::write(&big_path, vec![0u8; (LIFE_PHOTO_MAX_BYTES as usize) + 1]).unwrap();
        for bad in [&svg_path, &big_path] {
            let err = db
                .update_person(
                    serde_json::from_value::<UpdatePersonInput>(json!({
                        "id": p.id,
                        "occupation": "不应写入",
                        "addedLifePhotoPaths": [bad.to_string_lossy()]
                    }))
                    .unwrap(),
                )
                .unwrap_err();
            assert!(matches!(err, crate::error::AppError::Validation(_)));
        }
        assert!(crate::db::Database::preview_image_file(&big_path).is_err());
        let preview = crate::db::Database::preview_image_file(std::path::Path::new(&photo_paths[0]))
            .unwrap();
        assert!(preview.starts_with("data:image/png;base64,"));

        // Remove down to 2 then add [valid, svg] in one request -> atomic failure
        let upd: UpdatePersonInput = serde_json::from_value(json!({
            "id": p.id,
            "lifePhotoHashes": [h2, h1]
        }))
        .unwrap();
        assert_eq!(db.update_person(upd).unwrap().life_photo_hashes.len(), 2);
        let err = db
            .update_person(
                serde_json::from_value::<UpdatePersonInput>(json!({
                    "id": p.id,
                    "occupation": "不应写入",
                    "addedLifePhotoPaths": [photo_paths[5], svg_path.to_string_lossy()]
                }))
                .unwrap(),
            )
            .unwrap_err();
        assert!(matches!(err, crate::error::AppError::Validation(_)));
        let after_atomic = db.load_graph().unwrap();
        assert_eq!(after_atomic.media_assets.len(), 5);
        let after_p2 = after_atomic.persons.iter().find(|x| x.id == p.id).unwrap();
        assert_eq!(after_p2.life_photo_hashes.len(), 2);
        assert!(after_p2.occupation.is_none());

        // Removal clears list but keeps content-addressed assets
        let removed = db
            .update_person(
                serde_json::from_value::<UpdatePersonInput>(json!({
                    "id": p.id,
                    "lifePhotoHashes": []
                }))
                .unwrap(),
            )
            .unwrap();
        assert!(removed.life_photo_hashes.is_empty());
        assert_eq!(db.load_graph().unwrap().media_assets.len(), 5);
    }

    #[test]
    fn test_gedcom_and_gdz_middle_obje_roles_order_and_email_escape() {
        use serde_json::json;
        let (dir1, db1) = test_db();
        let p = db1
            .create_person(create_input_with_extras(&[
                ("middleName", "文"),
                ("email1", "user@example.com"),
            ]))
            .unwrap();
        let avatar = write_test_png(&dir1, "avatar.png", "avatar");
        let photo1 = write_test_png(&dir1, "life1.png", "life1");
        let photo2 = write_test_png(&dir1, "life2.png", "life2");
        let upd: UpdatePersonInput = serde_json::from_value(json!({
            "id": p.id,
            "avatarFilePath": avatar.to_string_lossy(),
            "addedLifePhotoPaths": [
                photo1.to_string_lossy(),
                photo2.to_string_lossy()
            ]
        }))
        .unwrap();
        let updated = db1.update_person(upd).unwrap();
        let avatar_hash = updated.avatar_asset_hash.clone().unwrap();
        let life_hashes = updated.life_photo_hashes.clone();
        assert_eq!(life_hashes.len(), 2);

        let graph = db1.load_graph().unwrap();
        let ged = crate::gedcom::serializer::export_gedcom(&graph);
        for tag in ["_RL_MIDDLE", "_RL_MEDIA_ROLE", "_RL_MEDIA_ORDER"] {
            assert!(
                ged.contains(&format!("2 TAG {} https://rootloom.app/gedcom/{}", tag, tag)),
                "missing SCHMA tag {}",
                tag
            );
        }
        assert!(ged.contains("1 _RL_EMAIL1 user@example.com"));
        assert!(!ged.contains("user@@example.com"));
        assert!(ged.contains("1 NAME 德怀 文 /林/"));
        assert!(ged.contains("2 _RL_MIDDLE 文"));
        assert!(ged.contains(&format!("1 FILE assets/{}.png", avatar_hash)));
        assert!(ged.contains("2 FORM image/png"));
        assert!(ged.contains("1 OBJE @O"));
        assert!(!ged.contains("1 OBJE @@"));
        assert!(ged.contains("2 _RL_MEDIA_ROLE avatar"));
        assert!(ged.contains("2 _RL_MEDIA_ROLE life_photo"));
        assert!(ged.contains("2 _RL_MEDIA_ORDER 0"));
        assert!(ged.contains("2 _RL_MEDIA_ORDER 1"));

        // Plain .ged roundtrip preserves middle name, avatar and life photo order
        let (_dir2, db2) = test_db();
        crate::gedcom::import_gedcom_into_db(&db2, &ged, true).unwrap();
        let restored = db2.load_graph().unwrap();
        let rp = &restored.persons[0];
        assert_eq!(rp.middle_name.as_deref(), Some("文"));
        assert_eq!(rp.given_name, "德怀");
        assert_eq!(rp.full_name(), "林文德怀");
        assert_eq!(rp.email1.as_deref(), Some("user@example.com"));
        assert_eq!(rp.avatar_asset_hash.as_deref(), Some(avatar_hash.as_str()));
        assert_eq!(rp.life_photo_hashes, life_hashes);

        // .gdz roundtrip preserves all fields and links assets to the person
        let gdz_path = dir1.path().join("phase2.gdz");
        let exp = crate::gedcom::export_gdz_to_path(&db1, &gdz_path).unwrap();
        assert_eq!(exp.media_imported, 3);
        let (_dir3, db3) = test_db();
        let imp = crate::gedcom::import_gdz_from_path(&db3, &gdz_path, true).unwrap();
        assert_eq!(imp.media_imported, 3);
        let restored3 = db3.load_graph().unwrap();
        let rp3 = &restored3.persons[0];
        assert_eq!(rp3.middle_name.as_deref(), Some("文"));
        assert_eq!(rp3.given_name, "德怀");
        assert_eq!(rp3.email1.as_deref(), Some("user@example.com"));
        assert_eq!(rp3.avatar_asset_hash.as_deref(), Some(avatar_hash.as_str()));
        assert_eq!(rp3.life_photo_hashes, life_hashes);
        assert_eq!(restored3.media_assets.len(), 3);
        for asset in &restored3.media_assets {
            assert!(asset.linked_person_ids.contains(&rp3.id));
        }
    }

    #[test]
    fn test_update_person_input_json_three_state_deserialization() {
        let missing: UpdatePersonInput = serde_json::from_value(serde_json::json!({
            "id": "p1"
        }))
        .unwrap();
        assert!(missing.foreign_name1.is_none());
        assert!(missing.birth_place.is_none());
        assert!(missing.notes.is_none());
        assert!(missing.courtesy_name.is_none());
        assert!(missing.avatar_asset_hash.is_none());

        let cleared: UpdatePersonInput = serde_json::from_value(serde_json::json!({
            "id": "p1",
            "foreignName1": null,
            "birthPlace": null,
            "alias": null,
            "bloodType": null,
            "notes": null,
            "courtesyName": null,
            "avatarAssetHash": null
        }))
        .unwrap();
        assert_eq!(cleared.foreign_name1, Some(None));
        assert_eq!(cleared.birth_place, Some(None));
        assert_eq!(cleared.alias, Some(None));
        assert_eq!(cleared.blood_type, Some(None));
        assert_eq!(cleared.notes, Some(None));
        assert_eq!(cleared.courtesy_name, Some(None));
        assert_eq!(cleared.avatar_asset_hash, Some(None));

        let filled: UpdatePersonInput = serde_json::from_value(serde_json::json!({
            "id": "p1",
            "foreignName1": "Lin",
            "birthPlace": "苏州",
            "notes": "备注内容",
            "phone2": "0512-1"
        }))
        .unwrap();
        assert_eq!(filled.foreign_name1, Some(Some("Lin".to_string())));
        assert_eq!(filled.birth_place, Some(Some("苏州".to_string())));
        assert_eq!(filled.notes, Some(Some("备注内容".to_string())));
        assert_eq!(filled.phone2, Some(Some("0512-1".to_string())));
        assert!(filled.email1.is_none());
    }

    #[test]
    fn test_person_all_21_fields_create_update_clear_and_sync_roundtrip() {
        let (_dir, db) = test_db();
        let created = db
            .create_person(create_input_with_extras(&EXTRA_VALUES))
            .unwrap();
        let created_json = serde_json::to_value(&created).unwrap();
        for (k, v) in EXTRA_VALUES {
            assert_eq!(created_json[k], serde_json::json!(v), "field {}", k);
        }

        // Update all 21 fields
        let updated_values: Vec<(&str, String)> = EXTRA_VALUES
            .iter()
            .map(|(k, v)| (*k, format!("更新-{}", v)))
            .collect();
        let mut upd_map = serde_json::Map::new();
        upd_map.insert("id".to_string(), serde_json::json!(created.id));
        for (k, v) in &updated_values {
            upd_map.insert((*k).to_string(), serde_json::json!(v));
        }
        let upd: UpdatePersonInput =
            serde_json::from_value(serde_json::Value::Object(upd_map)).unwrap();
        let updated = db.update_person(upd).unwrap();
        let updated_json = serde_json::to_value(&updated).unwrap();
        for (k, v) in &updated_values {
            assert_eq!(updated_json[*k], serde_json::json!(v), "field {}", k);
        }

        // Clear all 21 fields with explicit null
        let mut clear_map = serde_json::Map::new();
        clear_map.insert("id".to_string(), serde_json::json!(created.id));
        for k in EXTRA_KEYS {
            clear_map.insert(k.to_string(), serde_json::Value::Null);
        }
        let clear_input: UpdatePersonInput =
            serde_json::from_value(serde_json::Value::Object(clear_map)).unwrap();
        let cleared = db.update_person(clear_input).unwrap();
        let cleared_json = serde_json::to_value(&cleared).unwrap();
        for k in EXTRA_KEYS {
            assert_eq!(cleared_json[k], serde_json::Value::Null, "cleared {}", k);
        }

        // Restore values then round-trip through apply_merged_sync_state
        let mut upd_map2 = serde_json::Map::new();
        upd_map2.insert("id".to_string(), serde_json::json!(created.id));
        for (k, v) in &updated_values {
            upd_map2.insert((*k).to_string(), serde_json::json!(v));
        }
        let upd2: UpdatePersonInput =
            serde_json::from_value(serde_json::Value::Object(upd_map2)).unwrap();
        db.update_person(upd2).unwrap();

        let graph = db.load_graph().unwrap();
        let snapshot = crate::db::repository::FullSyncSnapshot {
            meta: graph.meta,
            persons: graph.persons,
            families: vec![],
            family_children: vec![],
            events: vec![],
            media_assets: vec![],
        };
        let (_dir2, db2) = test_db();
        db2.apply_merged_sync_state(&snapshot, &std::collections::BTreeMap::new())
            .unwrap();
        let restored = db2.load_graph().unwrap();
        assert_eq!(restored.persons.len(), 1);
        let restored_json = serde_json::to_value(&restored.persons[0]).unwrap();
        for (k, v) in &updated_values {
            assert_eq!(restored_json[*k], serde_json::json!(v), "sync {}", k);
        }
    }

    #[test]
    fn test_fts_and_like_search_special_characters() {
        let (_dir, db) = test_db();
        let p = db
            .create_person(create_input_with_extras(&EXTRA_VALUES))
            .unwrap();

        for query in [
            "a@b.com",
            "+886-912",
            "https://x.com/foo",
            "wx_dehuai",
            "苏州大学",
            "佛教",
        ] {
            let hits = db.search_persons(query, 10).unwrap();
            assert!(
                hits.iter().any(|r| r.person.id == p.id),
                "query {:?} did not match",
                query
            );
        }

        // Punctuation-only query exercises LIKE fallback over new fields
        let like_hits = db.search_persons("@", 10).unwrap();
        assert!(like_hits.iter().any(|r| r.person.id == p.id));
        // FTS query builder must never emit raw unsafe punctuation syntax
        let q = crate::db::build_fts_query("https://x.com/foo a@b.com +886-912 \"bad(");
        assert!(q.contains("\"https\"*"));
        assert!(q.contains("\"a\"*"));
        assert!(q.contains("\"886\"*"));
        assert!(!q.contains("://"));
    }

    #[test]
    fn test_gedcom_21_fields_multiline_notes_and_no_duplicate_events() {
        let (_dir1, db1) = test_db();
        let input = create_input_with_extras(&EXTRA_VALUES);
        let p = db1.create_person(input).unwrap();
        db1.create_event(CreateEventInput {
            person_id: Some(p.id.clone()),
            family_id: None,
            event_type: "career".to_string(),
            title: "任教".to_string(),
            event_date: Some(FlexDate::year_only(1950)),
            place: Some("苏州".to_string()),
            description: String::new(),
            source_citation: None,
        })
        .unwrap();
        let original = db1.load_graph().unwrap();
        let ged = crate::gedcom::serializer::export_gedcom(&original);

        for (tag, _) in EXTRA_GEDCOM_TAGS {
            assert!(
                ged.contains(&format!("2 TAG {} https://rootloom.app/gedcom/{}", tag, tag)),
                "missing SCHMA tag {}",
                tag
            );
            assert!(ged.contains(&format!(" {} ", tag)), "missing INDI tag {}", tag);
        }
        assert!(ged.contains("1 _RL_PERSON_NOTES 第一行备注\n2 CONT 第二行备注"));

        let (_dir2, db2) = test_db();
        let summary = crate::gedcom::import_gedcom_into_db(&db2, &ged, true).unwrap();
        assert_eq!(summary.persons_imported, 1);
        let restored = db2.load_graph().unwrap();
        assert_eq!(restored.events.len(), 1, "no duplicate LifeEvents");
        let rp = &restored.persons[0];
        let rj = serde_json::to_value(rp).unwrap();
        for (k, v) in EXTRA_VALUES {
            assert_eq!(rj[k], serde_json::json!(v), "gedcom field {}", k);
        }
        assert!(rp.notes.as_deref().unwrap().contains('\n'));
    }

    fn snapshot_data_hash(parts: &[&[u8]]) -> String {
        use sha2::{Digest, Sha256};
        let mut hasher = Sha256::new();
        for part in parts {
            hasher.update(part);
            hasher.update(b"\n--rl-sep--\n");
        }
        hex::encode(hasher.finalize())
    }

    #[test]
    fn test_pre_v4_snapshot_zip_restore_compatibility() {
        let (dir1, db1) = test_db();
        let p = db1
            .create_person(create_input_with_extras(&EXTRA_VALUES))
            .unwrap();
        let zip_path = dir1.path().join("v3.rootloom.zip");
        db1.export_snapshot_zip(&zip_path).unwrap();

        let file = std::fs::File::open(&zip_path).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).unwrap();
            let name = entry.name().to_string();
            let mut buf = Vec::new();
            std::io::Read::read_to_end(&mut entry, &mut buf).unwrap();
            entries.push((name, buf));
        }
        let persons_idx = entries
            .iter()
            .position(|(n, _)| n == "data/persons.json")
            .unwrap();
        let mut persons: Vec<serde_json::Value> =
            serde_json::from_slice(&entries[persons_idx].1).unwrap();
        for person in &mut persons {
            if let Some(obj) = person.as_object_mut() {
                for k in EXTRA_KEYS {
                    obj.remove(k);
                }
                obj.remove("middleName");
                obj.remove("lifePhotoHashes");
            }
        }
        let persons_v2 = serde_json::to_vec_pretty(&persons).unwrap();
        entries[persons_idx].1 = persons_v2.clone();

        let get = |name: &str| -> Vec<u8> {
            entries
                .iter()
                .find(|(n, _)| n == name)
                .map(|(_, b)| b.clone())
                .unwrap()
        };
        let meta = get("data/meta.json");
        let families = get("data/families.json");
        let fc = get("data/family_children.json");
        let events = get("data/events.json");
        let media = get("data/media_assets.json");
        let hash = snapshot_data_hash(&[
            &meta,
            &persons_v2,
            &families,
            &fc,
            &events,
            &media,
        ]);
        let manifest_idx = entries
            .iter()
            .position(|(n, _)| n == "snapshot_manifest.json")
            .unwrap();
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&entries[manifest_idx].1).unwrap();
        manifest["dataSha256"] = serde_json::json!(hash);
        entries[manifest_idx].1 = serde_json::to_vec_pretty(&manifest).unwrap();

        let v2_zip = dir1.path().join("v2.rootloom.zip");
        {
            let out = std::fs::File::create(&v2_zip).unwrap();
            let mut writer = zip::ZipWriter::new(out);
            let opts = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            for (name, buf) in entries {
                writer.start_file(name, opts).unwrap();
                std::io::Write::write_all(&mut writer, &buf).unwrap();
            }
            writer.finish().unwrap();
        }

        let (_dir2, db2) = test_db();
        let imp = db2.restore_snapshot_zip(&v2_zip).unwrap();
        assert_eq!(imp.person_count, 1);
        let graph = db2.load_graph().unwrap();
        let restored = &graph.persons[0];
        assert_eq!(restored.id, p.id);
        assert_eq!(restored.surname, "林");
        let rj = serde_json::to_value(restored).unwrap();
        for k in EXTRA_KEYS {
            assert_eq!(rj[k], serde_json::Value::Null, "pre-v3 {}", k);
        }
        assert_eq!(rj["middleName"], serde_json::Value::Null);
        assert_eq!(rj["lifePhotoHashes"], serde_json::json!([]));
        assert_eq!(restored.full_name(), "林德怀");
    }

    #[test]
    fn test_avatar_magic_bytes_validation_size_and_svg_rejection() {
        use crate::db::media::{validate_image_bytes, AVATAR_MAX_BYTES};
        assert_eq!(AVATAR_MAX_BYTES, 2 * 1024 * 1024);

        assert_eq!(
            validate_image_bytes(b"\x89PNG\r\n\x1a\nrest").unwrap(),
            ("image/png", "png")
        );
        assert_eq!(
            validate_image_bytes(&[0xFF, 0xD8, 0xFF, 0xE0]).unwrap(),
            ("image/jpeg", "jpg")
        );
        assert_eq!(
            validate_image_bytes(b"GIF89a....").unwrap(),
            ("image/gif", "gif")
        );
        assert_eq!(
            validate_image_bytes(b"RIFF1234WEBP....").unwrap(),
            ("image/webp", "webp")
        );
        assert!(validate_image_bytes(b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>").is_err());
        assert!(validate_image_bytes(b"not an image").is_err());

        let dir = TempDir::new().unwrap();
        let png_path = dir.path().join("avatar.png");
        let png_bytes = b"\x89PNG\r\n\x1a\npreview-bytes";
        std::fs::write(&png_path, png_bytes).unwrap();
        let preview = crate::db::Database::preview_avatar_file(&png_path).unwrap();
        assert!(preview.starts_with("data:image/png;base64,"));

        let svg_path = dir.path().join("avatar.svg");
        std::fs::write(&svg_path, b"<svg></svg>").unwrap();
        assert!(crate::db::Database::preview_avatar_file(&svg_path).is_err());

        let big_path = dir.path().join("big.png");
        std::fs::write(
            &big_path,
            vec![0u8; (AVATAR_MAX_BYTES as usize) + 1],
        )
        .unwrap();
        assert!(crate::db::Database::preview_avatar_file(&big_path).is_err());

        // Oversized avatar must also fail update_person before touching DB state
        let (_db_dir, db) = test_db();
        let person = db
            .create_person(create_input_with_extras(&[]))
            .unwrap();
        let err = db
            .update_person(UpdatePersonInput {
                id: person.id.clone(),
                occupation: Some(Some("不应写入".to_string())),
                avatar_file_path: Some(big_path.to_string_lossy().to_string()),
                ..Default::default()
            })
            .unwrap_err();
        assert!(matches!(err, crate::error::AppError::Validation(_)));
        let unchanged = db
            .load_graph()
            .unwrap()
            .persons
            .into_iter()
            .find(|p| p.id == person.id)
            .unwrap();
        assert!(unchanged.avatar_asset_hash.is_none());
        assert!(unchanged.occupation.is_none());
    }

    #[test]
    fn test_avatar_atomic_update_shared_links_and_missing_asset() {
        use crate::error::AppError;
        let (dir, db) = test_db();
        let p1 = db.create_person(create_input_with_extras(&[])).unwrap();
        let p2 = db.create_person(create_input_with_extras(&[])).unwrap();

        let avatar_path = dir.path().join("portrait.png");
        let avatar_bytes = b"\x89PNG\r\n\x1a\nrootloom-avatar-png";
        std::fs::write(&avatar_path, avatar_bytes).unwrap();
        let path_str = avatar_path.to_string_lossy().to_string();

        let updated1 = db
            .update_person(UpdatePersonInput {
                id: p1.id.clone(),
                occupation: Some(Some("教师".to_string())),
                avatar_file_path: Some(path_str.clone()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(updated1.occupation.as_deref(), Some("教师"));
        let hash = updated1.avatar_asset_hash.clone().unwrap();
        assert_eq!(hash.len(), 64);

        let graph1 = db.load_graph().unwrap();
        assert_eq!(graph1.media_assets.len(), 1);
        let first_asset = graph1.media_assets[0].clone();
        assert_eq!(first_asset.sha256, hash);
        assert!(first_asset.linked_person_ids.contains(&p1.id));
        let first_filename = first_asset.filename.clone();

        let preview = crate::db::Database::preview_avatar_file(&avatar_path).unwrap();
        assert_eq!(db.get_media_data_url(&hash).unwrap(), preview);

        // Attaching the same avatar to p2 preserves p1 link and existing filename
        let updated2 = db
            .update_person(UpdatePersonInput {
                id: p2.id.clone(),
                avatar_file_path: Some(path_str.clone()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(updated2.avatar_asset_hash.as_deref(), Some(hash.as_str()));
        let graph2 = db.load_graph().unwrap();
        assert_eq!(graph2.media_assets.len(), 1);
        let asset = &graph2.media_assets[0];
        assert_eq!(asset.filename, first_filename);
        assert!(asset.linked_person_ids.contains(&p1.id));
        assert!(asset.linked_person_ids.contains(&p2.id));

        // Removing p1's avatar keeps the shared asset and p2's avatar intact
        let removed = db
            .update_person(UpdatePersonInput {
                id: p1.id.clone(),
                avatar_asset_hash: Some(None),
                ..Default::default()
            })
            .unwrap();
        assert!(removed.avatar_asset_hash.is_none());
        let graph3 = db.load_graph().unwrap();
        let p2_after = graph3
            .persons
            .iter()
            .find(|p| p.id == p2.id)
            .unwrap();
        assert_eq!(p2_after.avatar_asset_hash.as_deref(), Some(hash.as_str()));
        assert_eq!(graph3.media_assets.len(), 1);
        assert!(graph3.media_assets[0].linked_person_ids.contains(&p1.id));
        assert!(db.get_media_data_url(&hash).is_ok());

        // Missing asset / invalid hash / non-image mime are graceful errors
        let missing = "0".repeat(64);
        assert!(matches!(
            db.get_media_data_url(&missing),
            Err(AppError::NotFound(_))
        ));
        assert!(matches!(
            db.get_media_data_url("not-a-hash"),
            Err(AppError::Validation(_))
        ));

        let disk_path = db.assets_dir().join(format!("{}.png", hash));
        std::fs::remove_file(&disk_path).unwrap();
        assert!(matches!(
            db.get_media_data_url(&hash),
            Err(AppError::NotFound(_))
        ));
    }

    #[test]
    fn test_sync_merge_pre_v3_base_conflicts_and_labels() {
        use crate::sync::merge::{field_label_cn, merge_json_entity};
        use serde_json::json;

        // Pre-v3 base lacks new keys; merge must treat missing base keys as Null
        let base = json!({
            "id": "p1", "surname": "林", "givenName": "德怀",
            "updatedAt": 100, "deviceId": "devA"
        });
        let local = json!({
            "id": "p1", "surname": "林", "givenName": "德怀",
            "occupation": "教师", "updatedAt": 200, "deviceId": "devA"
        });
        let remote = json!({
            "id": "p1", "surname": "林", "givenName": "德怀",
            "alias": "阿德", "updatedAt": 220, "deviceId": "devB"
        });
        let merged = merge_json_entity("person", "p1", "林德怀", Some(&base), &local, &remote, &[]);
        assert!(merged.conflicts.is_empty());
        assert_eq!(merged.merged["occupation"], "教师");
        assert_eq!(merged.merged["alias"], "阿德");
        assert_eq!(merged.merged["updatedAt"], 220);

        // Concurrent edits to a new field produce a conflict with Chinese label
        let local2 = json!({
            "id": "p1", "surname": "林", "givenName": "德怀",
            "occupation": "医师", "updatedAt": 300, "deviceId": "devA"
        });
        let remote2 = json!({
            "id": "p1", "surname": "林", "givenName": "德怀",
            "occupation": "教师", "updatedAt": 320, "deviceId": "devB"
        });
        let conflict = merge_json_entity("person", "p1", "林德怀", Some(&base), &local2, &remote2, &[]);
        assert_eq!(conflict.conflicts.len(), 1);
        assert_eq!(conflict.conflicts[0].field_name, "occupation");
        assert_eq!(conflict.conflicts[0].field_label, "职业");
        assert_eq!(conflict.conflicts[0].recommended, "remote");

        // Every Person field must have a real Simplified Chinese label
        let all_person_fields = [
            "id", "surname", "middleName", "givenName", "courtesyName", "artName", "gender",
            "generationNum", "generationChar", "branchName", "birthDate", "deathDate",
            "isLiving", "birthPlace", "burialPlace", "avatarAssetHash", "lifePhotoHashes",
            "foreignName1", "foreignName2", "alias", "currentResidence", "occupation",
            "organization", "jobTitle", "highestEducation", "almaMater", "phone1",
            "phone2", "email1", "email2", "imAccount1", "imAccount2", "imAccount3",
            "socialUrl1", "socialUrl2", "bloodType", "religion", "notes",
            "bioMarkdown", "customFields", "updatedAt", "deletedAt", "deviceId",
        ];
        for field in all_person_fields {
            assert_ne!(field_label_cn(field), "字段", "missing label for {}", field);
        }
        assert_eq!(field_label_cn("middleName"), "中间名");
        assert_eq!(field_label_cn("lifePhotoHashes"), "生活照");
    }
}
