use std::collections::HashMap;

use serde_json::json;
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::models::{
    CalendarKind, ChildRelationType, DatePrecision, Family, FamilyChild, FlexDate, Gender,
    GenealogyMeta, LifeEvent, Person, UnionType,
};

#[derive(Debug, Clone)]
pub struct GedcomNode {
    pub level: usize,
    pub xref: Option<String>,
    pub tag: String,
    pub value: String,
    pub children: Vec<GedcomNode>,
}

impl GedcomNode {
    fn child(&self, tag: &str) -> Option<&GedcomNode> {
        self.children.iter().find(|c| c.tag == tag)
    }

    fn child_value(&self, tag: &str) -> Option<String> {
        self.child(tag)
            .map(|c| c.value.trim().to_string())
            .filter(|s| !s.is_empty())
    }

    fn children_by_tag(&self, tag: &str) -> Vec<&GedcomNode> {
        self.children.iter().filter(|c| c.tag == tag).collect()
    }
}

#[derive(Debug, Clone)]
pub struct ParsedMediaRef {
    pub xref: String,
    pub file: String,
    pub title: Option<String>,
    pub form: Option<String>,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ParsedPersonMediaLink {
    pub person_id: String,
    pub xref: String,
    pub role: Option<String>,
    pub order: Option<usize>,
}

#[derive(Debug, Clone)]
pub struct ParsedGedcom {
    pub meta: GenealogyMeta,
    pub persons: Vec<Person>,
    pub families: Vec<Family>,
    pub family_children: Vec<FamilyChild>,
    pub events: Vec<LifeEvent>,
    pub media_refs: Vec<ParsedMediaRef>,
    pub person_media_links: Vec<ParsedPersonMediaLink>,
    pub version: String,
}

fn unescape_value(s: &str) -> String {
    if let Some(rest) = s.strip_prefix("@@") {
        format!("@{}", rest)
    } else {
        s.to_string()
    }
}

fn parse_line(line: &str) -> Option<(usize, Option<String>, String, String)> {
    let trimmed = line.trim_start();
    if trimmed.is_empty() {
        return None;
    }
    let mut parts = trimmed.splitn(2, ' ');
    let level_str = parts.next()?;
    let level = level_str.parse::<usize>().ok()?;
    let rest = parts.next()?.trim_start();
    if rest.is_empty() {
        return None;
    }

    let (xref, after_xref) = if rest.starts_with('@') {
        if let Some(end) = rest[1..].find('@') {
            let x = rest[..=end + 1].to_string();
            let tail = rest[end + 2..].trim_start();
            (Some(x), tail)
        } else {
            (None, rest)
        }
    } else {
        (None, rest)
    };

    if after_xref.is_empty() {
        return None;
    }

    let mut tv = after_xref.splitn(2, ' ');
    let tag = tv.next()?.trim().to_uppercase();
    let value = tv.next().map(unescape_value).unwrap_or_default();
    Some((level, xref, tag, value))
}

fn parse_forest(input: &str) -> Vec<GedcomNode> {
    let content = input.strip_prefix('\u{feff}').unwrap_or(input);
    let mut roots: Vec<GedcomNode> = Vec::new();
    let mut stack: Vec<GedcomNode> = Vec::new();

    for raw_line in content.lines() {
        let Some((level, xref, tag, value)) = parse_line(raw_line) else {
            continue;
        };

        // Handle GEDCOM CONT / CONC continuation lines on current parent
        if (tag == "CONT" || tag == "CONC") && !stack.is_empty() && level == stack.len() {
            if let Some(parent) = stack.last_mut() {
                if tag == "CONT" {
                    parent.value.push('\n');
                }
                parent.value.push_str(&value);
                continue;
            }
        }

        let node = GedcomNode {
            level,
            xref,
            tag,
            value,
            children: Vec::new(),
        };

        while stack.len() > level {
            let popped = stack.pop().unwrap();
            if let Some(parent) = stack.last_mut() {
                parent.children.push(popped);
            } else {
                roots.push(popped);
            }
        }

        stack.push(node);
    }

    while let Some(popped) = stack.pop() {
        if let Some(parent) = stack.last_mut() {
            parent.children.push(popped);
        } else {
            roots.push(popped);
        }
    }

    roots
}

fn month_from_gedcom(s: &str) -> Option<u8> {
    match s.to_uppercase().as_str() {
        "JAN" => Some(1),
        "FEB" => Some(2),
        "MAR" => Some(3),
        "APR" => Some(4),
        "MAY" => Some(5),
        "JUN" => Some(6),
        "JUL" => Some(7),
        "AUG" => Some(8),
        "SEP" => Some(9),
        "OCT" => Some(10),
        "NOV" => Some(11),
        "DEC" => Some(12),
        _ => None,
    }
}

fn parse_simple_dmy(raw: &str) -> (Option<i32>, Option<u8>, Option<u8>) {
    let tokens: Vec<&str> = raw.split_whitespace().collect();
    match tokens.len() {
        1 => (tokens[0].parse::<i32>().ok(), None, None),
        2 => {
            if let Some(m) = month_from_gedcom(tokens[0]) {
                (tokens[1].parse::<i32>().ok(), Some(m), None)
            } else {
                (tokens[0].parse::<i32>().ok(), None, None)
            }
        }
        3 => {
            let day = tokens[0].parse::<u8>().ok();
            let month = month_from_gedcom(tokens[1]);
            let year = tokens[2].parse::<i32>().ok();
            (year, month, day)
        }
        _ => (None, None, None),
    }
}

fn parse_gedcom_date_node(parent: &GedcomNode) -> Option<FlexDate> {
    let date_node = parent.child("DATE")?;
    // Prefer lossless Rootloom JSON payload when present
    if let Some(raw_json) = date_node.child_value("_RL_DATE") {
        if let Ok(parsed) = serde_json::from_str::<FlexDate>(&raw_json) {
            return Some(parsed);
        }
    }

    let raw = date_node.value.trim();
    if raw.is_empty() {
        return None;
    }

    let (calendar, body) = if let Some(rest) = raw.strip_prefix("@#DLUNAR@") {
        (CalendarKind::Lunar, rest.trim())
    } else if let Some(rest) = raw.strip_prefix("@#DGREGORIAN@") {
        (CalendarKind::Gregorian, rest.trim())
    } else {
        (CalendarKind::Gregorian, raw)
    };

    let upper = body.to_uppercase();

    if let Some(rest) = upper.strip_prefix("BET ") {
        if let Some((a, b)) = rest.split_once(" AND ") {
            let (y1, m1, d1) = parse_simple_dmy(a.trim());
            let (y2, _, _) = parse_simple_dmy(b.trim());
            return Some(FlexDate {
                calendar,
                precision: DatePrecision::Between,
                year: y1,
                month: m1,
                day: d1,
                is_leap_month: Some(false),
                end_year: y2,
                raw_text: Some(raw.to_string()),
            });
        }
    }

    let (precision, stripped) = if let Some(r) = upper
        .strip_prefix("ABT ")
        .or_else(|| upper.strip_prefix("CAL "))
        .or_else(|| upper.strip_prefix("EST "))
    {
        (DatePrecision::Circa, r.trim())
    } else if let Some(r) = upper.strip_prefix("BEF ") {
        (DatePrecision::Before, r.trim())
    } else if let Some(r) = upper.strip_prefix("AFT ") {
        (DatePrecision::After, r.trim())
    } else {
        (DatePrecision::Exact, upper.as_str())
    };

    let (year, month, day) = parse_simple_dmy(stripped);
    let final_precision = if precision == DatePrecision::Exact {
        match (year, month, day) {
            (Some(_), Some(_), Some(_)) => DatePrecision::Exact,
            (Some(_), Some(_), None) => DatePrecision::Month,
            _ => DatePrecision::Year,
        }
    } else {
        precision
    };

    Some(FlexDate {
        calendar,
        precision: final_precision,
        year,
        month,
        day,
        is_leap_month: Some(false),
        end_year: None,
        raw_text: if year.is_none() || calendar == CalendarKind::Lunar {
            Some(raw.to_string())
        } else {
            None
        },
    })
}

fn parse_name(name_node: &GedcomNode) -> (String, String, Option<String>) {
    let raw = name_node.value.trim();
    let mut surname = String::new();
    let mut given: String;

    if let (Some(s1), Some(s2)) = (raw.find('/'), raw.rfind('/')) {
        if s2 > s1 {
            surname = raw[s1 + 1..s2].trim().to_string();
            let before = raw[..s1].trim();
            let after = raw[s2 + 1..].trim();
            given = format!("{}{}", before, after).trim().to_string();
        } else {
            given = raw.to_string();
        }
    } else {
        given = raw.to_string();
    }

    if let Some(s) = name_node.child_value("SURN") {
        surname = s;
    }
    if let Some(g) = name_node.child_value("GIVN") {
        given = g;
    }
    let middle = name_node
        .child_value("_RL_MIDDLE")
        .filter(|s| !s.is_empty());
    if let Some(ref m) = middle {
        if name_node.child_value("GIVN").is_none() {
            if given == *m {
                given = String::new();
            } else if let Some(rest) = given.strip_suffix(m.as_str()) {
                given = rest.trim().to_string();
            }
        }
    }
    (surname, given, middle)
}

fn parse_relation_type(raw: &str) -> ChildRelationType {
    match raw.trim().to_lowercase().as_str() {
        "adopted" => ChildRelationType::Adopted,
        "heir_in" | "foster" => ChildRelationType::HeirIn,
        "heir_out" => ChildRelationType::HeirOut,
        "step" => ChildRelationType::Step,
        _ => ChildRelationType::Biological,
    }
}

fn parse_union_type(raw: &str) -> UnionType {
    match raw.trim().to_lowercase().as_str() {
        "partnership" => UnionType::Partnership,
        "divorced" => UnionType::Divorced,
        "widowed" => UnionType::Widowed,
        _ => UnionType::Marriage,
    }
}

pub fn parse_gedcom(input: &str, device_id: &str, ts: i64) -> AppResult<ParsedGedcom> {
    let forest = parse_forest(input);
    if forest.is_empty() {
        return Err(AppError::Validation("GEDCOM 文件为空或格式无效".to_string()));
    }

    let mut version = "5.5.1".to_string();
    let mut meta = GenealogyMeta {
        family_name: "导入族谱".to_string(),
        hall_name: String::new(),
        ancestral_home: String::new(),
        generation_poem: String::new(),
        generation_offset: 1,
        notes: String::new(),
        updated_at: ts,
        device_id: device_id.to_string(),
    };

    let mut xref_to_person_id: HashMap<String, String> = HashMap::new();
    let mut xref_to_family_id: HashMap<String, String> = HashMap::new();
    let mut famc_pedi: HashMap<(String, String), ChildRelationType> = HashMap::new();

    let mut persons: Vec<Person> = Vec::new();
    let mut families: Vec<Family> = Vec::new();
    let mut family_children: Vec<FamilyChild> = Vec::new();
    let mut events: Vec<LifeEvent> = Vec::new();
    let mut media_refs: Vec<ParsedMediaRef> = Vec::new();
    let mut person_media_links: Vec<ParsedPersonMediaLink> = Vec::new();

    // First pass: HEAD, OBJE, and allocate INDI/FAM IDs
    for node in &forest {
        match node.tag.as_str() {
            "HEAD" => {
                if let Some(gedc) = node.child("GEDC") {
                    if let Some(v) = gedc.child_value("VERS") {
                        version = v;
                    }
                }
                if let Some(v) = node.child_value("_RL_FAMILY_NAME") {
                    meta.family_name = v;
                }
                if let Some(v) = node.child_value("_RL_HALL") {
                    meta.hall_name = v;
                }
                if let Some(v) = node.child_value("_RL_HOME") {
                    meta.ancestral_home = v;
                }
                if let Some(v) = node.child_value("_RL_POEM") {
                    meta.generation_poem = v;
                }
                if let Some(v) = node.child_value("_RL_OFFSET").and_then(|s| s.parse().ok()) {
                    meta.generation_offset = v;
                }
                if let Some(v) = node.child_value("_RL_NOTES") {
                    meta.notes = v;
                }
            }
            "OBJE" => {
                if let (Some(ref xref), Some(file_node)) = (&node.xref, node.child("FILE")) {
                    media_refs.push(ParsedMediaRef {
                        xref: xref.clone(),
                        file: file_node.value.trim().to_string(),
                        title: file_node
                            .child_value("TITL")
                            .or_else(|| node.child_value("TITL")),
                        form: file_node.child_value("FORM"),
                        sha256: node.child_value("_RL_SHA256"),
                    });
                }
            }
            "INDI" => {
                if let Some(ref xref) = node.xref {
                    let pid = node
                        .child_value("_RL_ID")
                        .unwrap_or_else(|| Uuid::now_v7().to_string());
                    xref_to_person_id.insert(xref.clone(), pid);
                }
            }
            "FAM" => {
                if let Some(ref xref) = node.xref {
                    let fid = node
                        .child_value("_RL_ID")
                        .unwrap_or_else(|| Uuid::now_v7().to_string());
                    xref_to_family_id.insert(xref.clone(), fid);
                }
            }
            _ => {}
        }
    }

    // Second pass: parse INDI records
    for node in &forest {
        if node.tag != "INDI" {
            continue;
        }
        let Some(ref xref) = node.xref else { continue };
        let person_id = xref_to_person_id[xref].clone();

        let (surname, given_name, middle_name) = node
            .child("NAME")
            .map(parse_name)
            .unwrap_or_else(|| (String::new(), "未具名".to_string(), None));

        for obje in node.children_by_tag("OBJE") {
            let link_xref = obje.value.trim().to_string();
            if !link_xref.starts_with('@') {
                continue;
            }
            person_media_links.push(ParsedPersonMediaLink {
                person_id: person_id.clone(),
                xref: link_xref,
                role: obje.child_value("_RL_MEDIA_ROLE"),
                order: obje
                    .child_value("_RL_MEDIA_ORDER")
                    .and_then(|s| s.parse::<usize>().ok()),
            });
        }

        let courtesy_name = node
            .child_value("_RL_COURTESY")
            .or_else(|| node.child("NAME").and_then(|n| n.child_value("NICK")))
            .or_else(|| node.child_value("NICK"));
        let art_name = node.child_value("_RL_ART");

        let gender = match node.child_value("SEX").as_deref() {
            Some("M") => Gender::M,
            Some("F") => Gender::F,
            Some("X") | Some("O") => Gender::O,
            _ => Gender::U,
        };

        let generation_num = node
            .child_value("_RL_GEN_NUM")
            .and_then(|s| s.parse::<i32>().ok());
        let generation_char = node.child_value("_RL_GEN_CHAR");
        let branch_name = node.child_value("_RL_BRANCH");

        let birth_node = node.child("BIRT");
        let birth_date = birth_node.and_then(parse_gedcom_date_node);
        let birth_place = birth_node.and_then(|n| n.child_value("PLAC"));

        let death_node = node.child("DEAT");
        let death_date = death_node.and_then(parse_gedcom_date_node);

        let burial_node = node.child("BURI");
        let burial_place = burial_node.and_then(|n| n.child_value("PLAC"));

        let is_living = match node.child_value("_RL_LIVING").as_deref() {
            Some("1") | Some("true") | Some("Y") => true,
            Some("0") | Some("false") | Some("N") => false,
            _ => death_node.is_none() && burial_node.is_none(),
        };

        let avatar_asset_hash = node.child_value("_RL_AVATAR_SHA256");
        let foreign_name1 = node.child_value("_RL_FOREIGN_NAME1");
        let foreign_name2 = node.child_value("_RL_FOREIGN_NAME2");
        let alias = node.child_value("_RL_ALIAS");
        let current_residence = node.child_value("_RL_RESIDENCE");
        let occupation = node.child_value("_RL_OCCUPATION");
        let organization = node.child_value("_RL_ORG");
        let job_title = node.child_value("_RL_JOB_TITLE");
        let highest_education = node.child_value("_RL_EDUCATION");
        let alma_mater = node.child_value("_RL_ALMA_MATER");
        let phone1 = node.child_value("_RL_PHONE1");
        let phone2 = node.child_value("_RL_PHONE2");
        let email1 = node.child_value("_RL_EMAIL1");
        let email2 = node.child_value("_RL_EMAIL2");
        let im_account1 = node.child_value("_RL_IM1");
        let im_account2 = node.child_value("_RL_IM2");
        let im_account3 = node.child_value("_RL_IM3");
        let social_url1 = node.child_value("_RL_SOCIAL_URL1");
        let social_url2 = node.child_value("_RL_SOCIAL_URL2");
        let blood_type = node.child_value("_RL_BLOOD_TYPE");
        let religion = node.child_value("_RL_RELIGION");
        let notes = node.child_value("_RL_PERSON_NOTES");
        let bio_markdown = node.child_value("NOTE").unwrap_or_default();
        let custom_fields = node
            .child_value("_RL_CUSTOM")
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_else(|| json!({}));

        for famc in node.children_by_tag("FAMC") {
            let fam_xref = famc.value.trim().to_string();
            if let Some(rel) = famc
                .child_value("_RL_REL")
                .or_else(|| famc.child_value("PEDI"))
            {
                famc_pedi.insert((fam_xref, xref.clone()), parse_relation_type(&rel));
            }
        }

        for ev_tag in [
            "EVEN", "OCCU", "EDUC", "RESI", "EMIG", "IMMI", "ADOP", "GRAD", "CENS",
        ] {
            for ev_node in node.children_by_tag(ev_tag) {
                let event_type = ev_node
                    .child_value("_RL_EVENT_TYPE")
                    .unwrap_or_else(|| ev_tag.to_lowercase());
                let title = ev_node
                    .child_value("TYPE")
                    .or_else(|| {
                        let v = ev_node.value.trim();
                        if !v.is_empty() && v != "Y" {
                            Some(v.to_string())
                        } else {
                            None
                        }
                    })
                    .unwrap_or_else(|| ev_tag.to_string());
                let event_date = parse_gedcom_date_node(ev_node);
                let place = ev_node.child_value("PLAC");
                let description = ev_node.child_value("NOTE").unwrap_or_default();
                let source_citation = ev_node.child_value("SOUR");
                events.push(LifeEvent {
                    id: Uuid::now_v7().to_string(),
                    person_id: Some(person_id.clone()),
                    family_id: None,
                    event_type,
                    title,
                    event_date,
                    place,
                    description,
                    source_citation,
                    updated_at: ts,
                    deleted_at: None,
                    device_id: device_id.to_string(),
                });
            }
        }

        persons.push(Person {
            id: person_id,
            surname,
            middle_name,
            given_name,
            courtesy_name,
            art_name,
            gender,
            generation_num,
            generation_char,
            branch_name,
            birth_date,
            death_date,
            is_living,
            birth_place,
            burial_place,
            avatar_asset_hash,
            life_photo_hashes: Vec::new(),
            foreign_name1,
            foreign_name2,
            alias,
            current_residence,
            occupation,
            organization,
            job_title,
            highest_education,
            alma_mater,
            phone1,
            phone2,
            email1,
            email2,
            im_account1,
            im_account2,
            im_account3,
            social_url1,
            social_url2,
            blood_type,
            religion,
            notes,
            bio_markdown,
            custom_fields,
            updated_at: ts,
            deleted_at: None,
            device_id: device_id.to_string(),
        });
    }

    // Third pass: parse FAM records
    for node in &forest {
        if node.tag != "FAM" {
            continue;
        }
        let Some(ref xref) = node.xref else { continue };
        let family_id = xref_to_family_id[xref].clone();

        let partner1_id = node
            .child_value("HUSB")
            .and_then(|x| xref_to_person_id.get(&x).cloned());
        let partner2_id = node
            .child_value("WIFE")
            .and_then(|x| xref_to_person_id.get(&x).cloned());

        let marr_node = node.child("MARR");
        let div_node = node.child("DIV");

        let start_date = marr_node.and_then(parse_gedcom_date_node);
        let end_date = div_node
            .and_then(parse_gedcom_date_node)
            .or_else(|| node.child("_RL_END").and_then(parse_gedcom_date_node));

        let union_type = if let Some(u) = node.child_value("_RL_UNION") {
            parse_union_type(&u)
        } else if div_node.is_some() {
            UnionType::Divorced
        } else {
            UnionType::Marriage
        };

        let notes = node.child_value("NOTE").unwrap_or_default();

        for (idx, chil_node) in node.children_by_tag("CHIL").into_iter().enumerate() {
            let child_xref = chil_node.value.trim().to_string();
            let Some(child_id) = xref_to_person_id.get(&child_xref).cloned() else {
                continue;
            };
            let rel_type = chil_node
                .child_value("_RL_REL")
                .map(|r| parse_relation_type(&r))
                .or_else(|| famc_pedi.get(&(xref.clone(), child_xref)).copied())
                .unwrap_or(ChildRelationType::Biological);
            let birth_order = chil_node
                .child_value("_RL_ORDER")
                .and_then(|s| s.parse::<i32>().ok())
                .unwrap_or((idx + 1) as i32);

            family_children.push(FamilyChild {
                family_id: family_id.clone(),
                child_id,
                relation_type: rel_type,
                birth_order,
                updated_at: ts,
                deleted_at: None,
                device_id: device_id.to_string(),
            });
        }

        for ev_node in node.children_by_tag("EVEN") {
            let event_type = ev_node
                .child_value("_RL_EVENT_TYPE")
                .unwrap_or_else(|| "family".to_string());
            let title = ev_node
                .child_value("TYPE")
                .unwrap_or_else(|| ev_node.value.trim().to_string());
            events.push(LifeEvent {
                id: Uuid::now_v7().to_string(),
                person_id: ev_node
                    .child_value("_RL_PERSON_XREF")
                    .and_then(|x| xref_to_person_id.get(&x).cloned()),
                family_id: Some(family_id.clone()),
                event_type,
                title,
                event_date: parse_gedcom_date_node(ev_node),
                place: ev_node.child_value("PLAC"),
                description: ev_node.child_value("NOTE").unwrap_or_default(),
                source_citation: ev_node.child_value("SOUR"),
                updated_at: ts,
                deleted_at: None,
                device_id: device_id.to_string(),
            });
        }

        families.push(Family {
            id: family_id,
            partner1_id,
            partner2_id,
            union_type,
            start_date,
            end_date,
            notes,
            updated_at: ts,
            deleted_at: None,
            device_id: device_id.to_string(),
        });
    }

    Ok(ParsedGedcom {
        meta,
        persons,
        families,
        family_children,
        events,
        media_refs,
        person_media_links,
        version,
    })
}
