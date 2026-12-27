use std::collections::{HashMap, HashSet};

use chrono::Datelike;

use crate::db::generation_char_for;
use crate::models::{
    ChildRelationType, FlexDate, Gender, GenealogyGraph, Person, ValidationIssue,
    ValidationReport, ValidationSeverity,
};

fn date_tuple(d: &FlexDate) -> Option<(i32, u8, u8)> {
    d.year.map(|y| (y, d.month.unwrap_or(1), d.day.unwrap_or(1)))
}

fn format_date_brief(d: &FlexDate) -> String {
    if let Some(y) = d.year {
        if let (Some(m), Some(day)) = (d.month, d.day) {
            return format!("{}-{:02}-{:02}", y, m, day);
        }
        return format!("{}年", y);
    }
    d.raw_text.clone().unwrap_or_else(|| "未知日期".to_string())
}

pub fn validate_genealogy(graph: &GenealogyGraph) -> ValidationReport {
    let mut issues: Vec<ValidationIssue> = Vec::new();
    let current_year = chrono::Utc::now().year();
    let mut seq = 0usize;
    let mut push_issue = |severity: ValidationSeverity,
                          code: &str,
                          title: String,
                          message: String,
                          person_ids: Vec<String>,
                          family_id: Option<String>| {
        seq += 1;
        issues.push(ValidationIssue {
            id: format!("val-{}-{}", code, seq),
            severity,
            code: code.to_string(),
            title,
            message,
            person_ids,
            family_id,
        });
    };

    let persons: HashMap<&str, &Person> = graph
        .persons
        .iter()
        .filter(|p| p.deleted_at.is_none())
        .map(|p| (p.id.as_str(), p))
        .collect();

    // 1-3 & 7: Person-level checks
    for person in persons.values() {
        let name = person.full_name();
        let birth_year = person.birth_date.as_ref().and_then(|d| d.year);
        let death_year = person.death_date.as_ref().and_then(|d| d.year);

        if let (Some(ref bd), Some(ref dd)) = (&person.birth_date, &person.death_date) {
            if let (Some(bt), Some(dt)) = (date_tuple(bd), date_tuple(dd)) {
                if bt > dt {
                    push_issue(
                        ValidationSeverity::Error,
                        "BIRTH_AFTER_DEATH",
                        format!("{} 出生晚于卒年", name),
                        format!(
                            "记录显示出生日期（{}）晚于去世日期（{}），请核对史料。",
                            format_date_brief(bd),
                            format_date_brief(dd)
                        ),
                        vec![person.id.clone()],
                        None,
                    );
                }
            }
        }

        if person.is_living && person.death_date.is_some() {
            push_issue(
                ValidationSeverity::Warning,
                "LIVING_WITH_DEATH_DATE",
                format!("{} 标记为在世但填有卒年", name),
                "人物状态仍为「在世」，但已填写去世日期，请确认是否改为已故。".to_string(),
                vec![person.id.clone()],
                None,
            );
        }

        if let (Some(by), Some(dy)) = (birth_year, death_year) {
            let age = dy - by;
            if age > 125 {
                push_issue(
                    ValidationSeverity::Warning,
                    "UNREALISTIC_LIFESPAN",
                    format!("{} 享年异常（{} 岁）", name, age),
                    format!("出生年 {} 与卒年 {} 相差 {} 年，建议复核年份。", by, dy, age),
                    vec![person.id.clone()],
                    None,
                );
            }
        } else if person.is_living {
            if let Some(by) = birth_year {
                let age = current_year - by;
                if age > 120 {
                    push_issue(
                        ValidationSeverity::Warning,
                        "UNREALISTIC_LIFESPAN",
                        format!("{} 在世年龄异常（{} 岁）", name, age),
                        format!(
                            "出生于 {} 年且仍标记为在世，距今已 {} 年，建议补充卒年或核对生年。",
                            by, age
                        ),
                        vec![person.id.clone()],
                        None,
                    );
                }
            }
        }

        if !graph.meta.generation_poem.trim().is_empty() {
            if let (Some(gen_num), Some(ref gchar)) = (person.generation_num, &person.generation_char) {
                if !gchar.trim().is_empty() {
                    if let Some(expected) = generation_char_for(
                        &graph.meta.generation_poem,
                        graph.meta.generation_offset,
                        gen_num,
                    ) {
                        if gchar.trim() != expected {
                            push_issue(
                                ValidationSeverity::Warning,
                                "GENERATION_POEM_MISMATCH",
                                format!("{} 字辈与世代数不匹配", name),
                                format!(
                                    "第 {} 世按字辈诗应为「{}」，当前记录为「{}」。",
                                    gen_num, expected, gchar
                                ),
                                vec![person.id.clone()],
                                None,
                            );
                        }
                    }
                }
            }
        }
    }

    // Active families & children maps
    let mut children_by_family: HashMap<&str, Vec<_>> = HashMap::new();
    for fc in &graph.family_children {
        if fc.deleted_at.is_none() {
            children_by_family
                .entry(fc.family_id.as_str())
                .or_default()
                .push(fc);
        }
    }

    // Parent -> child adjacency for cycle detection
    let mut pc_adj: HashMap<&str, Vec<&str>> = HashMap::new();

    // 4, 5, 8, 9: Family & parent-child checks
    for fam in &graph.families {
        if fam.deleted_at.is_some() {
            continue;
        }
        let fam_children = children_by_family
            .get(fam.id.as_str())
            .map(Vec::as_slice)
            .unwrap_or(&[]);

        if fam.partner1_id.is_none() && fam.partner2_id.is_none() && fam_children.is_empty() {
            push_issue(
                ValidationSeverity::Info,
                "EMPTY_FAMILY_UNIT",
                "存在空的家庭单元".to_string(),
                format!("家庭单元 {} 既无配偶也无关联子女。", fam.id),
                Vec::new(),
                Some(fam.id.clone()),
            );
            continue;
        }

        let partners: Vec<&Person> = [&fam.partner1_id, &fam.partner2_id]
            .into_iter()
            .filter_map(|opt| opt.as_deref().and_then(|id| persons.get(id).copied()))
            .collect();

        for fc in fam_children {
            let Some(child) = persons.get(fc.child_id.as_str()).copied() else {
                continue;
            };
            let child_birth = child.birth_date.as_ref().and_then(|d| d.year);
            let is_bio = fc.relation_type == ChildRelationType::Biological;

            for parent in &partners {
                pc_adj.entry(parent.id.as_str()).or_default().push(child.id.as_str());

                let p_birth = parent.birth_date.as_ref().and_then(|d| d.year);
                let p_death = parent.death_date.as_ref().and_then(|d| d.year);

                if let (Some(pb), Some(cb)) = (p_birth, child_birth) {
                    if pb >= cb {
                        push_issue(
                            ValidationSeverity::Error,
                            "PARENT_YOUNGER_THAN_CHILD",
                            format!("{} 早于或同年生于父母 {}", child.full_name(), parent.full_name()),
                            format!(
                                "父母 {}（{} 年生）晚于或同年于子女 {}（{} 年生）。",
                                parent.full_name(),
                                pb,
                                child.full_name(),
                                cb
                            ),
                            vec![parent.id.clone(), child.id.clone()],
                            Some(fam.id.clone()),
                        );
                    } else if is_bio {
                        let age_at_birth = cb - pb;
                        if parent.gender == Gender::F && (age_at_birth < 13 || age_at_birth > 55) {
                            push_issue(
                                ValidationSeverity::Warning,
                                "MOTHER_OR_FATHER_AGE_ANOMALY",
                                format!("母亲 {} 生育年龄异常（{} 岁）", parent.full_name(), age_at_birth),
                                format!(
                                    "{} 生于 {} 年，生育 {}（{} 年）时年仅/已 {} 岁，请核实出生年份或亲缘类型。",
                                    parent.full_name(),
                                    pb,
                                    child.full_name(),
                                    cb,
                                    age_at_birth
                                ),
                                vec![parent.id.clone(), child.id.clone()],
                                Some(fam.id.clone()),
                            );
                        } else if parent.gender == Gender::M
                            && (age_at_birth < 13 || age_at_birth > 80)
                        {
                            push_issue(
                                ValidationSeverity::Warning,
                                "MOTHER_OR_FATHER_AGE_ANOMALY",
                                format!("父亲 {} 生育年龄异常（{} 岁）", parent.full_name(), age_at_birth),
                                format!(
                                    "{} 生于 {} 年，{}（{} 年）出生时为 {} 岁，请核实记录。",
                                    parent.full_name(),
                                    pb,
                                    child.full_name(),
                                    cb,
                                    age_at_birth
                                ),
                                vec![parent.id.clone(), child.id.clone()],
                                Some(fam.id.clone()),
                            );
                        }
                    }
                }

                if is_bio {
                    if let (Some(pd), Some(cb)) = (p_death, child_birth) {
                        let invalid_death = if parent.gender == Gender::F {
                            pd < cb
                        } else {
                            pd + 1 < cb
                        };
                        if invalid_death {
                            push_issue(
                                ValidationSeverity::Error,
                                "PARENT_YOUNGER_THAN_CHILD",
                                format!(
                                    "{} 去世早于亲生子女 {} 出生",
                                    parent.full_name(),
                                    child.full_name()
                                ),
                                format!(
                                    "{} 卒于 {} 年，早于亲生子女 {} 出生年（{} 年）。",
                                    parent.full_name(),
                                    pd,
                                    child.full_name(),
                                    cb
                                ),
                                vec![parent.id.clone(), child.id.clone()],
                                Some(fam.id.clone()),
                            );
                        }
                    }
                }

                if let (Some(pg), Some(cg)) = (parent.generation_num, child.generation_num) {
                    if cg != pg + 1 {
                        push_issue(
                            ValidationSeverity::Warning,
                            "GENERATION_GAP_ANOMALY",
                            format!("{} 与 {} 世代差异常", parent.full_name(), child.full_name()),
                            format!(
                                "父母 {} 为第 {} 世，子女 {} 为第 {} 世（预期相差 1 世）。",
                                parent.full_name(),
                                pg,
                                child.full_name(),
                                cg
                            ),
                            vec![parent.id.clone(), child.id.clone()],
                            Some(fam.id.clone()),
                        );
                    }
                }
            }
        }
    }

    // 6: DFS 3-color cycle detection across parent -> child edges
    let mut color: HashMap<&str, u8> = HashMap::new(); // 0=white, 1=gray, 2=black
    let mut stack: Vec<&str> = Vec::new();
    let mut reported_cycles: HashSet<String> = HashSet::new();

    fn dfs<'a>(
        node: &'a str,
        adj: &HashMap<&'a str, Vec<&'a str>>,
        color: &mut HashMap<&'a str, u8>,
        stack: &mut Vec<&'a str>,
        reported: &mut HashSet<String>,
        persons: &HashMap<&'a str, &'a Person>,
        cycles: &mut Vec<(Vec<String>, String)>,
    ) {
        color.insert(node, 1);
        stack.push(node);

        if let Some(children) = adj.get(node) {
            for &next in children {
                match color.get(next).copied().unwrap_or(0) {
                    0 => dfs(next, adj, color, stack, reported, persons, cycles),
                    1 => {
                        if let Some(pos) = stack.iter().position(|&id| id == next) {
                            let cycle_ids: Vec<&str> = stack[pos..].to_vec();
                            let mut sig = cycle_ids.clone();
                            sig.sort_unstable();
                            let sig_key = sig.join("|");
                            if reported.insert(sig_key) {
                                let names = cycle_ids
                                    .iter()
                                    .filter_map(|id| persons.get(id).map(|p| p.full_name()))
                                    .collect::<Vec<_>>()
                                    .join(" → ");
                                cycles.push((
                                    cycle_ids.into_iter().map(str::to_string).collect(),
                                    names,
                                ));
                            }
                        }
                    }
                    _ => {}
                }
            }
        }

        stack.pop();
        color.insert(node, 2);
    }

    let mut found_cycles: Vec<(Vec<String>, String)> = Vec::new();
    let mut sorted_ids: Vec<&str> = persons.keys().copied().collect();
    sorted_ids.sort_unstable();
    for id in sorted_ids {
        if color.get(id).copied().unwrap_or(0) == 0 {
            dfs(
                id,
                &pc_adj,
                &mut color,
                &mut stack,
                &mut reported_cycles,
                &persons,
                &mut found_cycles,
            );
        }
    }

    for (cycle_ids, names) in found_cycles {
        push_issue(
            ValidationSeverity::Error,
            "ANCESTRY_CYCLE",
            "检测到循环血缘关系".to_string(),
            format!("以下人物形成祖先-后代闭环：{}。", names),
            cycle_ids,
            None,
        );
    }

    let error_count = issues
        .iter()
        .filter(|i| i.severity == ValidationSeverity::Error)
        .count();
    let warning_count = issues
        .iter()
        .filter(|i| i.severity == ValidationSeverity::Warning)
        .count();
    let info_count = issues
        .iter()
        .filter(|i| i.severity == ValidationSeverity::Info)
        .count();

    ValidationReport {
        total_issues: issues.len(),
        error_count,
        warning_count,
        info_count,
        issues,
    }
}
