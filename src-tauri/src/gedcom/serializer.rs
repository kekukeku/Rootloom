use std::collections::HashMap;
use std::fmt::Write;

use crate::models::{CalendarKind, DatePrecision, FlexDate, Gender, GenealogyGraph};

fn escape_gedcom(value: &str) -> String {
    if value.starts_with('@') {
        format!("@{}", value)
    } else {
        value.to_string()
    }
}

fn write_line(out: &mut String, level: usize, tag: &str, value: &str) {
    let escaped = escape_gedcom(value);
    if escaped.is_empty() {
        let _ = writeln!(out, "{} {}", level, tag);
    } else {
        let _ = writeln!(out, "{} {} {}", level, tag, escaped);
    }
}

fn write_pointer_line(out: &mut String, level: usize, tag: &str, xref: &str) {
    let _ = writeln!(out, "{} {} {}", level, tag, xref);
}

fn write_multiline(out: &mut String, level: usize, tag: &str, text: &str) {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines = normalized.split('\n');
    let first = lines.next().unwrap_or("");
    write_line(out, level, tag, first);
    for cont in lines {
        write_line(out, level + 1, "CONT", cont);
    }
}

fn sanitize_single_line(value: &str) -> String {
    value
        .replace("\r\n", " ")
        .replace(['\r', '\n'], " ")
        .trim()
        .to_string()
}

fn month_abbr(m: u8) -> &'static str {
    match m {
        1 => "JAN",
        2 => "FEB",
        3 => "MAR",
        4 => "APR",
        5 => "MAY",
        6 => "JUN",
        7 => "JUL",
        8 => "AUG",
        9 => "SEP",
        10 => "OCT",
        11 => "NOV",
        12 => "DEC",
        _ => "JAN",
    }
}

pub fn format_gedcom_date(d: &FlexDate) -> String {
    let cal_prefix = if d.calendar == CalendarKind::Lunar {
        "@#DLUNAR@ "
    } else {
        ""
    };

    let core = match (d.year, d.month, d.day) {
        (Some(y), Some(m), Some(day)) => format!("{} {} {}", day, month_abbr(m), y),
        (Some(y), Some(m), None) => format!("{} {}", month_abbr(m), y),
        (Some(y), None, None) => format!("{}", y),
        _ => return d.raw_text.clone().unwrap_or_default(),
    };

    match d.precision {
        DatePrecision::Circa => format!("{}ABT {}", cal_prefix, core),
        DatePrecision::Before => format!("{}BEF {}", cal_prefix, core),
        DatePrecision::After => format!("{}AFT {}", cal_prefix, core),
        DatePrecision::Between => {
            if let Some(end_y) = d.end_year {
                format!("{}BET {} AND {}", cal_prefix, core, end_y)
            } else {
                format!("{}{}", cal_prefix, core)
            }
        }
        _ => format!("{}{}", cal_prefix, core),
    }
}

fn write_date_node(out: &mut String, level: usize, d: &FlexDate) {
    let formatted = format_gedcom_date(d);
    if !formatted.is_empty() {
        write_line(out, level, "DATE", &formatted);
        if d.calendar == CalendarKind::Lunar
            || d.raw_text.is_some()
            || d.is_leap_month == Some(true)
        {
            if let Ok(json_str) = serde_json::to_string(d) {
                write_line(out, level + 1, "_RL_DATE", &json_str);
            }
        }
    }
}

pub fn export_gedcom(graph: &GenealogyGraph) -> String {
    let mut out = String::with_capacity(4096);

    // HEAD (GEDCOM 7.0)
    write_line(&mut out, 0, "HEAD", "");
    write_line(&mut out, 1, "GEDC", "");
    write_line(&mut out, 2, "VERS", "7.0");
    write_line(&mut out, 1, "SOUR", "ROOTLOOM");
    write_line(&mut out, 2, "NAME", "溯脉 · Rootloom");
    write_line(&mut out, 2, "VERS", "0.1.0");
    write_line(&mut out, 1, "SCHMA", "");
    for tag in [
        "_RL_FAMILY_NAME",
        "_RL_HALL",
        "_RL_HOME",
        "_RL_POEM",
        "_RL_OFFSET",
        "_RL_NOTES",
        "_RL_ID",
        "_RL_COURTESY",
        "_RL_ART",
        "_RL_GEN_NUM",
        "_RL_GEN_CHAR",
        "_RL_BRANCH",
        "_RL_LIVING",
        "_RL_DATE",
        "_RL_REL",
        "_RL_ORDER",
        "_RL_UNION",
        "_RL_END",
        "_RL_SHA256",
        "_RL_EVENT_TYPE",
        "_RL_PERSON_XREF",
        "_RL_AVATAR_SHA256",
        "_RL_MIDDLE",
        "_RL_MEDIA_ROLE",
        "_RL_MEDIA_ORDER",
        "_RL_CUSTOM",
        "_RL_FOREIGN_NAME1",
        "_RL_FOREIGN_NAME2",
        "_RL_ALIAS",
        "_RL_RESIDENCE",
        "_RL_OCCUPATION",
        "_RL_ORG",
        "_RL_JOB_TITLE",
        "_RL_EDUCATION",
        "_RL_ALMA_MATER",
        "_RL_PHONE1",
        "_RL_PHONE2",
        "_RL_EMAIL1",
        "_RL_EMAIL2",
        "_RL_IM1",
        "_RL_IM2",
        "_RL_IM3",
        "_RL_SOCIAL_URL1",
        "_RL_SOCIAL_URL2",
        "_RL_BLOOD_TYPE",
        "_RL_RELIGION",
        "_RL_PERSON_NOTES",
    ] {
        write_line(
            &mut out,
            2,
            "TAG",
            &format!("{} https://rootloom.app/gedcom/{}", tag, tag),
        );
    }

    if !graph.meta.family_name.is_empty() {
        write_line(&mut out, 1, "_RL_FAMILY_NAME", &graph.meta.family_name);
    }
    if !graph.meta.hall_name.is_empty() {
        write_line(&mut out, 1, "_RL_HALL", &graph.meta.hall_name);
    }
    if !graph.meta.ancestral_home.is_empty() {
        write_line(&mut out, 1, "_RL_HOME", &graph.meta.ancestral_home);
    }
    if !graph.meta.generation_poem.is_empty() {
        write_line(&mut out, 1, "_RL_POEM", &graph.meta.generation_poem);
    }
    write_line(
        &mut out,
        1,
        "_RL_OFFSET",
        &graph.meta.generation_offset.to_string(),
    );
    if !graph.meta.notes.is_empty() {
        write_multiline(&mut out, 1, "_RL_NOTES", &graph.meta.notes);
    }

    // Deterministic xrefs
    let mut person_xref: HashMap<&str, String> = HashMap::new();
    for (idx, p) in graph.persons.iter().enumerate() {
        person_xref.insert(p.id.as_str(), format!("@I{}@", idx + 1));
    }

    let mut family_xref: HashMap<&str, String> = HashMap::new();
    for (idx, f) in graph.families.iter().enumerate() {
        family_xref.insert(f.id.as_str(), format!("@F{}@", idx + 1));
    }

    let mut media_xref: HashMap<&str, String> = HashMap::new();
    for (idx, m) in graph.media_assets.iter().enumerate() {
        media_xref.insert(m.sha256.as_str(), format!("@O{}@", idx + 1));
    }

    // Group events by person / family
    let mut person_events: HashMap<&str, Vec<_>> = HashMap::new();
    let mut family_events: HashMap<&str, Vec<_>> = HashMap::new();
    for ev in &graph.events {
        if ev.deleted_at.is_some() {
            continue;
        }
        if let Some(ref fid) = ev.family_id {
            family_events.entry(fid.as_str()).or_default().push(ev);
        } else if let Some(ref pid) = ev.person_id {
            person_events.entry(pid.as_str()).or_default().push(ev);
        }
    }

    // INDI records
    for p in &graph.persons {
        if p.deleted_at.is_some() {
            continue;
        }
        let xref = &person_xref[p.id.as_str()];
        let _ = writeln!(out, "0 {} INDI", xref);
        write_line(&mut out, 1, "_RL_ID", &p.id);
        let middle = p
            .middle_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let name_value = match middle {
            Some(m) => format!("{} {} /{}/", p.given_name, m, p.surname),
            None => format!("{} /{}/", p.given_name, p.surname),
        };
        write_line(
            &mut out,
            1,
            "NAME",
            &name_value,
        );
        if !p.given_name.is_empty() {
            write_line(&mut out, 2, "GIVN", &p.given_name);
        }
        if !p.surname.is_empty() {
            write_line(&mut out, 2, "SURN", &p.surname);
        }
        if let Some(m) = middle {
            write_line(&mut out, 2, "_RL_MIDDLE", m);
        }
        if let Some(ref c) = p.courtesy_name {
            write_line(&mut out, 2, "NICK", c);
            write_line(&mut out, 1, "_RL_COURTESY", c);
        }
        if let Some(ref a) = p.art_name {
            write_line(&mut out, 1, "_RL_ART", a);
        }
        let sex = match p.gender {
            Gender::M => "M",
            Gender::F => "F",
            Gender::O => "X",
            Gender::U => "U",
        };
        write_line(&mut out, 1, "SEX", sex);
        if let Some(g) = p.generation_num {
            write_line(&mut out, 1, "_RL_GEN_NUM", &g.to_string());
        }
        if let Some(ref gc) = p.generation_char {
            write_line(&mut out, 1, "_RL_GEN_CHAR", gc);
        }
        if let Some(ref br) = p.branch_name {
            write_line(&mut out, 1, "_RL_BRANCH", br);
        }
        write_line(&mut out, 1, "_RL_LIVING", if p.is_living { "1" } else { "0" });

        if p.birth_date.is_some() || p.birth_place.is_some() {
            write_line(&mut out, 1, "BIRT", "");
            if let Some(ref d) = p.birth_date {
                write_date_node(&mut out, 2, d);
            }
            if let Some(ref pl) = p.birth_place {
                write_line(&mut out, 2, "PLAC", pl);
            }
        }
        if p.death_date.is_some() || !p.is_living {
            write_line(&mut out, 1, "DEAT", if p.death_date.is_none() { "Y" } else { "" });
            if let Some(ref d) = p.death_date {
                write_date_node(&mut out, 2, d);
            }
        }
        if let Some(ref bu) = p.burial_place {
            write_line(&mut out, 1, "BURI", "");
            write_line(&mut out, 2, "PLAC", bu);
        }
        if let Some(ref hash) = p.avatar_asset_hash {
            write_line(&mut out, 1, "_RL_AVATAR_SHA256", hash);
            if let Some(xref) = media_xref.get(hash.as_str()) {
                write_pointer_line(&mut out, 1, "OBJE", xref);
                write_line(&mut out, 2, "_RL_MEDIA_ROLE", "avatar");
            }
        }
        for (idx, hash) in p.life_photo_hashes.iter().enumerate() {
            if let Some(xref) = media_xref.get(hash.as_str()) {
                write_pointer_line(&mut out, 1, "OBJE", xref);
                write_line(&mut out, 2, "_RL_MEDIA_ROLE", "life_photo");
                write_line(&mut out, 2, "_RL_MEDIA_ORDER", &idx.to_string());
            }
        }
        if let Some(ref v) = p.foreign_name1 {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_FOREIGN_NAME1", &cleaned);
            }
        }
        if let Some(ref v) = p.foreign_name2 {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_FOREIGN_NAME2", &cleaned);
            }
        }
        if let Some(ref v) = p.alias {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_ALIAS", &cleaned);
            }
        }
        if let Some(ref v) = p.current_residence {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_RESIDENCE", &cleaned);
            }
        }
        if let Some(ref v) = p.occupation {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_OCCUPATION", &cleaned);
            }
        }
        if let Some(ref v) = p.organization {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_ORG", &cleaned);
            }
        }
        if let Some(ref v) = p.job_title {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_JOB_TITLE", &cleaned);
            }
        }
        if let Some(ref v) = p.highest_education {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_EDUCATION", &cleaned);
            }
        }
        if let Some(ref v) = p.alma_mater {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_ALMA_MATER", &cleaned);
            }
        }
        if let Some(ref v) = p.phone1 {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_PHONE1", &cleaned);
            }
        }
        if let Some(ref v) = p.phone2 {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_PHONE2", &cleaned);
            }
        }
        if let Some(ref v) = p.email1 {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_EMAIL1", &cleaned);
            }
        }
        if let Some(ref v) = p.email2 {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_EMAIL2", &cleaned);
            }
        }
        if let Some(ref v) = p.im_account1 {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_IM1", &cleaned);
            }
        }
        if let Some(ref v) = p.im_account2 {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_IM2", &cleaned);
            }
        }
        if let Some(ref v) = p.im_account3 {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_IM3", &cleaned);
            }
        }
        if let Some(ref v) = p.social_url1 {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_SOCIAL_URL1", &cleaned);
            }
        }
        if let Some(ref v) = p.social_url2 {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_SOCIAL_URL2", &cleaned);
            }
        }
        if let Some(ref v) = p.blood_type {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_BLOOD_TYPE", &cleaned);
            }
        }
        if let Some(ref v) = p.religion {
            let cleaned = sanitize_single_line(v);
            if !cleaned.is_empty() {
                write_line(&mut out, 1, "_RL_RELIGION", &cleaned);
            }
        }
        if let Some(ref v) = p.notes {
            if !v.is_empty() {
                write_multiline(&mut out, 1, "_RL_PERSON_NOTES", v);
            }
        }
        if !p.bio_markdown.is_empty() {
            write_multiline(&mut out, 1, "NOTE", &p.bio_markdown);
        }
        if p.custom_fields != serde_json::json!({}) {
            if let Ok(cf) = serde_json::to_string(&p.custom_fields) {
                write_line(&mut out, 1, "_RL_CUSTOM", &cf);
            }
        }

        if let Some(evs) = person_events.get(p.id.as_str()) {
            for ev in evs {
                write_line(&mut out, 1, "EVEN", &ev.title);
                write_line(&mut out, 2, "TYPE", &ev.title);
                write_line(&mut out, 2, "_RL_EVENT_TYPE", &ev.event_type);
                if let Some(ref d) = ev.event_date {
                    write_date_node(&mut out, 2, d);
                }
                if let Some(ref pl) = ev.place {
                    write_line(&mut out, 2, "PLAC", pl);
                }
                if !ev.description.is_empty() {
                    write_multiline(&mut out, 2, "NOTE", &ev.description);
                }
                if let Some(ref src) = ev.source_citation {
                    write_line(&mut out, 2, "SOUR", src);
                }
            }
        }
    }

    // FAM records
    for f in &graph.families {
        if f.deleted_at.is_some() {
            continue;
        }
        let xref = &family_xref[f.id.as_str()];
        let _ = writeln!(out, "0 {} FAM", xref);
        write_line(&mut out, 1, "_RL_ID", &f.id);
        if let Some(ref p1) = f.partner1_id {
            if let Some(x) = person_xref.get(p1.as_str()) {
                write_pointer_line(&mut out, 1, "HUSB", x);
            }
        }
        if let Some(ref p2) = f.partner2_id {
            if let Some(x) = person_xref.get(p2.as_str()) {
                write_pointer_line(&mut out, 1, "WIFE", x);
            }
        }
        write_line(&mut out, 1, "_RL_UNION", f.union_type.as_str());
        if let Some(ref sd) = f.start_date {
            write_line(&mut out, 1, "MARR", "");
            write_date_node(&mut out, 2, sd);
        }
        if let Some(ref ed) = f.end_date {
            let tag = if f.union_type == crate::models::UnionType::Divorced {
                "DIV"
            } else {
                "_RL_END"
            };
            write_line(&mut out, 1, tag, "");
            write_date_node(&mut out, 2, ed);
        }
        if !f.notes.is_empty() {
            write_multiline(&mut out, 1, "NOTE", &f.notes);
        }

        let mut children: Vec<_> = graph
            .family_children
            .iter()
            .filter(|fc| fc.deleted_at.is_none() && fc.family_id == f.id)
            .collect();
        children.sort_by_key(|fc| fc.birth_order);
        for fc in children {
            if let Some(cx) = person_xref.get(fc.child_id.as_str()) {
                write_pointer_line(&mut out, 1, "CHIL", cx);
                write_line(&mut out, 2, "_RL_REL", fc.relation_type.as_str());
                write_line(&mut out, 2, "_RL_ORDER", &fc.birth_order.to_string());
            }
        }

        if let Some(evs) = family_events.get(f.id.as_str()) {
            for ev in evs {
                write_line(&mut out, 1, "EVEN", &ev.title);
                write_line(&mut out, 2, "TYPE", &ev.title);
                write_line(&mut out, 2, "_RL_EVENT_TYPE", &ev.event_type);
                if let Some(ref pid) = ev.person_id {
                    if let Some(px) = person_xref.get(pid.as_str()) {
                        write_pointer_line(&mut out, 2, "_RL_PERSON_XREF", px);
                    }
                }
                if let Some(ref d) = ev.event_date {
                    write_date_node(&mut out, 2, d);
                }
                if let Some(ref pl) = ev.place {
                    write_line(&mut out, 2, "PLAC", pl);
                }
                if !ev.description.is_empty() {
                    write_multiline(&mut out, 2, "NOTE", &ev.description);
                }
                if let Some(ref src) = ev.source_citation {
                    write_line(&mut out, 2, "SOUR", src);
                }
            }
        }
    }

    // OBJE records for media assets
    for (idx, m) in graph.media_assets.iter().enumerate() {
        let ext = std::path::Path::new(&m.filename)
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_lowercase())
            .unwrap_or_else(|| "bin".to_string());
        let _ = writeln!(out, "0 @O{}@ OBJE", idx + 1);
        write_line(&mut out, 1, "FILE", &format!("assets/{}.{}", m.sha256, ext));
        write_line(&mut out, 2, "FORM", &m.mime_type);
        if let Some(ref cap) = m.caption {
            write_line(&mut out, 2, "TITL", cap);
        }
        write_line(&mut out, 1, "_RL_SHA256", &m.sha256);
    }

    write_line(&mut out, 0, "TRLR", "");
    out
}
