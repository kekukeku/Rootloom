use std::collections::{HashMap, HashSet, VecDeque};

use crate::error::{AppError, AppResult};
use crate::models::{
    ChildRelationType, Gender, GenealogyGraph, KinshipResult, KinshipStep, Person,
};

#[derive(Debug, Clone)]
struct KinEdge {
    to: String,
    code: &'static str,
    label: &'static str,
    gen_delta: i32,
    is_non_biological: bool,
}

fn step_parent_code(gender: Gender) -> (&'static str, &'static str) {
    match gender {
        Gender::M => ("F", "父亲"),
        Gender::F => ("M", "母亲"),
        _ => ("P", "双亲"),
    }
}

fn step_child_code(gender: Gender) -> (&'static str, &'static str) {
    match gender {
        Gender::M => ("S", "儿子"),
        Gender::F => ("D", "女儿"),
        _ => ("C", "子女"),
    }
}

fn step_spouse_code(gender: Gender) -> (&'static str, &'static str) {
    match gender {
        Gender::M => ("H", "丈夫"),
        Gender::F => ("W", "妻子"),
        _ => ("Sp", "配偶"),
    }
}

fn compare_elder_first(
    a: &Person,
    a_order: i32,
    b: &Person,
    b_order: i32,
) -> Option<bool> {
    // Returns Some(true) if `a` is older than `b`
    if a_order != b_order {
        return Some(a_order < b_order);
    }
    match (
        a.birth_date.as_ref().and_then(|d| d.year),
        b.birth_date.as_ref().and_then(|d| d.year),
    ) {
        (Some(ay), Some(by)) if ay != by => Some(ay < by),
        _ => None,
    }
}

fn build_adjacency(graph: &GenealogyGraph) -> HashMap<String, Vec<KinEdge>> {
    let persons: HashMap<&str, &Person> = graph
        .persons
        .iter()
        .filter(|p| p.deleted_at.is_none())
        .map(|p| (p.id.as_str(), p))
        .collect();

    let mut adj: HashMap<String, Vec<KinEdge>> = HashMap::new();
    for id in persons.keys() {
        adj.insert((*id).to_string(), Vec::new());
    }

    let push_edge = |adj: &mut HashMap<String, Vec<KinEdge>>, from: &str, edge: KinEdge| {
        if let Some(list) = adj.get_mut(from) {
            list.push(edge);
        }
    };

    let active_families: HashMap<&str, _> = graph
        .families
        .iter()
        .filter(|f| f.deleted_at.is_none())
        .map(|f| (f.id.as_str(), f))
        .collect();

    // Spouse edges
    for fam in active_families.values() {
        if let (Some(ref p1_id), Some(ref p2_id)) = (&fam.partner1_id, &fam.partner2_id) {
            if p1_id == p2_id {
                continue;
            }
            if let (Some(p1), Some(p2)) =
                (persons.get(p1_id.as_str()), persons.get(p2_id.as_str()))
            {
                let (c12, l12) = step_spouse_code(p2.gender);
                let (c21, l21) = step_spouse_code(p1.gender);
                push_edge(
                    &mut adj,
                    p1_id,
                    KinEdge {
                        to: p2_id.clone(),
                        code: c12,
                        label: l12,
                        gen_delta: 0,
                        is_non_biological: false,
                    },
                );
                push_edge(
                    &mut adj,
                    p2_id,
                    KinEdge {
                        to: p1_id.clone(),
                        code: c21,
                        label: l21,
                        gen_delta: 0,
                        is_non_biological: false,
                    },
                );
            }
        }
    }

    // Group active children per family for sibling shortcut edges
    let mut fam_children: HashMap<&str, Vec<(&Person, i32, bool)>> = HashMap::new();

    for fc in &graph.family_children {
        if fc.deleted_at.is_some() {
            continue;
        }
        let Some(fam) = active_families.get(fc.family_id.as_str()) else {
            continue;
        };
        let Some(child) = persons.get(fc.child_id.as_str()) else {
            continue;
        };
        let non_bio = fc.relation_type != ChildRelationType::Biological;

        fam_children
            .entry(fc.family_id.as_str())
            .or_default()
            .push((child, fc.birth_order, non_bio));

        for partner_opt in [&fam.partner1_id, &fam.partner2_id] {
            if let Some(ref pid) = partner_opt {
                if let Some(parent) = persons.get(pid.as_str()) {
                    let (pc, pl) = step_parent_code(parent.gender);
                    let (cc, cl) = step_child_code(child.gender);
                    push_edge(
                        &mut adj,
                        &child.id,
                        KinEdge {
                            to: parent.id.clone(),
                            code: pc,
                            label: pl,
                            gen_delta: 1,
                            is_non_biological: non_bio,
                        },
                    );
                    push_edge(
                        &mut adj,
                        &parent.id,
                        KinEdge {
                            to: child.id.clone(),
                            code: cc,
                            label: cl,
                            gen_delta: -1,
                            is_non_biological: non_bio,
                        },
                    );
                }
            }
        }
    }

    // Sibling shortcut edges within the same family
    for children in fam_children.values() {
        for i in 0..children.len() {
            for j in (i + 1)..children.len() {
                let (a, a_ord, a_nb) = children[i];
                let (b, b_ord, b_nb) = children[j];
                if a.id == b.id {
                    continue;
                }
                let non_bio = a_nb || b_nb;
                let a_older = compare_elder_first(a, a_ord, b, b_ord);
                let (ab_code, ab_label) = match (b.gender, a_older) {
                    (Gender::M, Some(false)) => ("Bo", "兄长"),
                    (Gender::M, Some(true)) => ("By", "弟弟"),
                    (Gender::F, Some(false)) => ("Zo", "姐姐"),
                    (Gender::F, Some(true)) => ("Zy", "妹妹"),
                    (Gender::M, None) => ("By", "兄弟"),
                    (Gender::F, None) => ("Zy", "姐妹"),
                    _ => ("Sib", "同辈"),
                };
                let (ba_code, ba_label) = match (a.gender, a_older) {
                    (Gender::M, Some(true)) => ("Bo", "兄长"),
                    (Gender::M, Some(false)) => ("By", "弟弟"),
                    (Gender::F, Some(true)) => ("Zo", "姐姐"),
                    (Gender::F, Some(false)) => ("Zy", "妹妹"),
                    (Gender::M, None) => ("By", "兄弟"),
                    (Gender::F, None) => ("Zy", "姐妹"),
                    _ => ("Sib", "同辈"),
                };
                push_edge(
                    &mut adj,
                    &a.id,
                    KinEdge {
                        to: b.id.clone(),
                        code: ab_code,
                        label: ab_label,
                        gen_delta: 0,
                        is_non_biological: non_bio,
                    },
                );
                push_edge(
                    &mut adj,
                    &b.id,
                    KinEdge {
                        to: a.id.clone(),
                        code: ba_code,
                        label: ba_label,
                        gen_delta: 0,
                        is_non_biological: non_bio,
                    },
                );
            }
        }
    }

    // Prioritize biological edges before non-biological edges on equal-length BFS paths
    for edges in adj.values_mut() {
        edges.sort_by_key(|e| (e.is_non_biological, e.gen_delta == 0 && e.code == "Sib"));
    }

    adj
}

fn bfs_path(
    adj: &HashMap<String, Vec<KinEdge>>,
    start: &str,
    goal: &str,
) -> Option<Vec<(String, KinEdge)>> {
    let mut visited: HashSet<String> = HashSet::new();
    let mut parent: HashMap<String, (String, KinEdge)> = HashMap::new();
    let mut queue: VecDeque<String> = VecDeque::new();

    visited.insert(start.to_string());
    queue.push_back(start.to_string());

    while let Some(cur) = queue.pop_front() {
        if cur == goal {
            break;
        }
        if let Some(edges) = adj.get(&cur) {
            for edge in edges {
                if !visited.contains(&edge.to) {
                    visited.insert(edge.to.clone());
                    parent.insert(edge.to.clone(), (cur.clone(), edge.clone()));
                    queue.push_back(edge.to.clone());
                }
            }
        }
    }

    if !visited.contains(goal) {
        return None;
    }

    let mut path: Vec<(String, KinEdge)> = Vec::new();
    let mut node = goal.to_string();
    while node != start {
        let (prev, edge) = parent.remove(&node)?;
        path.push((prev.clone(), edge));
        node = prev;
    }
    path.reverse();
    Some(path)
}

fn normalize_code(code: &str) -> &str {
    match code {
        "P" => "F",
        "C" => "S",
        "Sp" => "H",
        other => other,
    }
}

fn lookup_exact(key: &str) -> Option<&'static str> {
    let title = match key {
        // 1-step
        "F" => "父亲",
        "M" => "母亲",
        "P" => "双亲",
        "S" => "儿子",
        "D" => "女儿",
        "C" => "子女",
        "H" => "丈夫",
        "W" => "妻子",
        "Sp" => "配偶",
        "Bo" => "兄长",
        "By" => "弟弟",
        "Zo" => "姐姐",
        "Zy" => "妹妹",
        "Sib" => "同辈",

        // 2-step direct & collateral
        "F,F" => "祖父",
        "F,M" => "祖母",
        "M,F" => "外祖父",
        "M,M" => "外祖母",
        "S,S" => "孙子",
        "S,D" => "孙女",
        "D,S" => "外孙",
        "D,D" => "外孙女",
        "F,Bo" => "伯父",
        "F,By" => "叔父",
        "F,Zo" | "F,Zy" => "姑母",
        "M,Bo" | "M,By" => "舅父",
        "M,Zo" | "M,Zy" => "姨母",
        "Bo,S" | "By,S" => "侄子",
        "Bo,D" | "By,D" => "侄女",
        "Zo,S" | "Zy,S" => "外甥",
        "Zo,D" | "Zy,D" => "外甥女",
        "S,W" => "儿媳",
        "D,H" => "女婿",
        "Bo,W" => "嫂子",
        "By,W" => "弟媳",
        "Zo,H" => "姐夫",
        "Zy,H" => "妹夫",
        "W,F" => "岳父",
        "W,M" => "岳母",
        "H,F" => "公公",
        "H,M" => "婆婆",
        "H,Bo" => "大伯子",
        "H,By" => "小叔子",
        "H,Zo" => "大姑子",
        "H,Zy" => "小姑子",
        "W,Bo" => "大舅子",
        "W,By" => "小舅子",
        "W,Zo" => "大姨子",
        "W,Zy" => "小姨子",
        "F,W" => "继母",
        "M,H" => "继父",

        // 3-step
        "F,F,F" => "曾祖父",
        "F,F,M" => "曾祖母",
        "F,M,F" | "M,F,F" | "M,M,F" => "外曾祖父",
        "F,M,M" | "M,F,M" | "M,M,M" => "外曾祖母",
        "S,S,S" => "曾孙",
        "S,S,D" => "曾孙女",
        "S,D,S" | "D,S,S" | "D,D,S" => "外曾孙",
        "S,D,D" | "D,S,D" | "D,D,D" => "外曾孙女",
        "F,Bo,S" | "F,By,S" => "堂兄弟",
        "F,Bo,D" | "F,By,D" => "堂姐妹",
        "F,Zo,S" | "F,Zy,S" => "姑表兄弟",
        "F,Zo,D" | "F,Zy,D" => "姑表姐妹",
        "M,Bo,S" | "M,By,S" => "舅表兄弟",
        "M,Bo,D" | "M,By,D" => "舅表姐妹",
        "M,Zo,S" | "M,Zy,S" => "姨表兄弟",
        "M,Zo,D" | "M,Zy,D" => "姨表姐妹",
        "F,Bo,W" => "伯母",
        "F,By,W" => "婶母",
        "F,Zo,H" | "F,Zy,H" => "姑父",
        "M,Bo,W" | "M,By,W" => "舅母",
        "M,Zo,H" | "M,Zy,H" => "姨父",
        "F,F,Bo" => "伯祖父",
        "F,F,By" => "叔祖父",
        "F,F,Zo" | "F,F,Zy" => "姑祖母",
        "F,M,Bo" | "F,M,By" | "M,F,Bo" | "M,F,By" | "M,M,Bo" | "M,M,By" => "舅祖父",
        "F,M,Zo" | "F,M,Zy" | "M,F,Zo" | "M,F,Zy" | "M,M,Zo" | "M,M,Zy" => "姨祖母",
        "Bo,S,S" | "By,S,S" => "侄孙",
        "Bo,S,D" | "By,S,D" => "侄孙女",
        "Bo,S,W" | "By,S,W" => "侄媳",
        "Bo,D,H" | "By,D,H" => "侄婿",
        "S,S,W" => "孙媳",
        "S,D,H" => "孙女婿",
        "F,F,W" => "继祖母",
        "F,Bo,H" | "F,By,H" => "姑父",
        "F,Zo,W" | "F,Zy,W" => "姑母",

        // 4-step
        "F,F,F,F" => "高祖父",
        "F,F,F,M" => "高祖母",
        "F,F,M,F" | "F,M,F,F" | "M,F,F,F" | "M,M,F,F" => "外高祖父",
        "F,F,M,M" | "F,M,F,M" | "M,F,F,M" | "M,M,F,M" => "外高祖母",
        "S,S,S,S" => "玄孙",
        "S,S,S,D" => "玄孙女",
        "F,F,Bo,S" | "F,F,By,S" => "堂伯/堂叔",
        "F,F,Bo,D" | "F,F,By,D" => "堂姑",
        "F,F,Zo,S" | "F,F,Zy,S" => "姑表叔/伯",
        "F,F,Zo,D" | "F,F,Zy,D" => "姑表姑",
        "F,M,Bo,S" | "F,M,By,S" | "F,M,Zo,S" | "F,M,Zy,S" => "表伯/表叔",
        "M,F,Bo,S" | "M,F,By,S" | "M,F,Zo,S" | "M,F,Zy,S" => "表舅",
        "F,Bo,S,S" | "F,By,S,S" => "堂侄",
        "F,Bo,S,D" | "F,By,S,D" => "堂侄女",
        "F,Zo,S,S" | "F,Zy,S,S" => "表侄",
        "F,Zo,S,D" | "F,Zy,S,D" => "表侄女",
        "F,Bo,S,W" | "F,By,S,W" => "堂嫂/堂弟媳",
        "F,Bo,D,H" | "F,By,D,H" => "堂姐夫/堂妹夫",
        "F,F,Bo,W" => "伯祖母",
        "F,F,By,W" => "叔祖母",
        "F,F,Zo,H" | "F,F,Zy,H" => "姑祖父",

        // 5-step notable
        "F,F,Bo,S,S" | "F,F,By,S,S" => "再从兄弟",
        "F,F,Bo,S,D" | "F,F,By,S,D" => "再从姐妹",

        _ => return None,
    };
    Some(title)
}

fn refine_age_title(base: &str, from: &Person, to: &Person) -> String {
    let from_yr = from.birth_date.as_ref().and_then(|d| d.year);
    let to_yr = to.birth_date.as_ref().and_then(|d| d.year);
    let to_older = match (from_yr, to_yr) {
        (Some(fy), Some(ty)) if fy != ty => Some(ty < fy),
        _ => None,
    };

    match (base, to_older) {
        ("堂兄弟", Some(true)) => "堂兄".to_string(),
        ("堂兄弟", Some(false)) => "堂弟".to_string(),
        ("堂姐妹", Some(true)) => "堂姐".to_string(),
        ("堂姐妹", Some(false)) => "堂妹".to_string(),
        ("姑表兄弟", Some(true)) => "姑表兄".to_string(),
        ("姑表兄弟", Some(false)) => "姑表弟".to_string(),
        ("姑表姐妹", Some(true)) => "姑表姐".to_string(),
        ("姑表姐妹", Some(false)) => "姑表妹".to_string(),
        ("舅表兄弟", Some(true)) => "表兄".to_string(),
        ("舅表兄弟", Some(false)) => "表弟".to_string(),
        ("舅表姐妹", Some(true)) => "表姐".to_string(),
        ("舅表姐妹", Some(false)) => "表妹".to_string(),
        ("姨表兄弟", Some(true)) => "表兄".to_string(),
        ("姨表兄弟", Some(false)) => "表弟".to_string(),
        ("姨表姐妹", Some(true)) => "表姐".to_string(),
        ("姨表姐妹", Some(false)) => "表妹".to_string(),
        ("堂伯/堂叔", Some(true)) => "堂伯".to_string(),
        ("堂伯/堂叔", Some(false)) => "堂叔".to_string(),
        ("姑表叔/伯", Some(true)) => "姑表伯".to_string(),
        ("姑表叔/伯", Some(false)) => "姑表叔".to_string(),
        _ => base.to_string(),
    }
}

fn resolve_title(
    steps: &[(String, KinEdge)],
    from: &Person,
    to: &Person,
) -> (String, bool) {
    if steps.is_empty() {
        return ("本人".to_string(), false);
    }

    let has_non_bio = steps.iter().any(|(_, e)| e.is_non_biological);
    let raw_codes: Vec<&str> = steps.iter().map(|(_, e)| e.code).collect();
    let exact_key = raw_codes.join(",");

    let resolved = if let Some(hit) = lookup_exact(&exact_key) {
        refine_age_title(hit, from, to)
    } else {
        let norm_key = raw_codes
            .iter()
            .map(|c| normalize_code(c))
            .collect::<Vec<_>>()
            .join(",");
        if let Some(hit) = lookup_exact(&norm_key) {
            refine_age_title(hit, from, to)
        } else if steps.len() >= 3 {
            // Compositional fallback by splitting prefix + tail
            let split = steps.len() - 2;
            let prefix_key = raw_codes[..split].join(",");
            let tail_key = raw_codes[split..].join(",");
            match (lookup_exact(&prefix_key), lookup_exact(&tail_key)) {
                (Some(p), Some(t)) => format!("{}的{}", p, t),
                _ => {
                    let labels: Vec<&str> = steps.iter().map(|(_, e)| e.label).collect();
                    if labels.len() <= 4 {
                        labels.join("的")
                    } else {
                        format!("宗亲（相隔 {} 步）", steps.len())
                    }
                }
            }
        } else {
            steps
                .iter()
                .map(|(_, e)| e.label)
                .collect::<Vec<_>>()
                .join("的")
        }
    };

    let final_title = if has_non_bio {
        format!("{}（嗣亲/收养）", resolved)
    } else {
        resolved
    };

    (final_title, has_non_bio)
}

pub fn compute_kinship(
    graph: &GenealogyGraph,
    from_id: &str,
    to_id: &str,
) -> AppResult<KinshipResult> {
    let persons: HashMap<&str, &Person> = graph
        .persons
        .iter()
        .filter(|p| p.deleted_at.is_none())
        .map(|p| (p.id.as_str(), p))
        .collect();

    let from_person = persons
        .get(from_id)
        .copied()
        .ok_or_else(|| AppError::NotFound(format!("未找到起点人物: {}", from_id)))?;
    let to_person = persons
        .get(to_id)
        .copied()
        .ok_or_else(|| AppError::NotFound(format!("未找到终点人物: {}", to_id)))?;

    let from_name = from_person.full_name();
    let to_name = to_person.full_name();

    if from_id == to_id {
        return Ok(KinshipResult {
            connected: true,
            from_person_id: from_id.to_string(),
            to_person_id: to_id.to_string(),
            from_name: from_name.clone(),
            to_name,
            title_from_to: "本人".to_string(),
            title_to_from: "本人".to_string(),
            generation_diff: 0,
            distance: 0,
            summary: format!("{} 即为本人", from_name),
            path: Vec::new(),
        });
    }

    let adj = build_adjacency(graph);
    let Some(forward_steps) = bfs_path(&adj, from_id, to_id) else {
        return Ok(KinshipResult {
            connected: false,
            from_person_id: from_id.to_string(),
            to_person_id: to_id.to_string(),
            from_name: from_name.clone(),
            to_name: to_name.clone(),
            title_from_to: "暂无直接亲属路径".to_string(),
            title_to_from: "暂无直接亲属路径".to_string(),
            generation_diff: 0,
            distance: 0,
            summary: format!("{} 与 {} 之间暂无连通的家庭关系路径", from_name, to_name),
            path: Vec::new(),
        });
    };

    let reverse_steps = bfs_path(&adj, to_id, from_id).unwrap_or_default();

    let (title_from_to, has_non_bio) = resolve_title(&forward_steps, from_person, to_person);
    let (title_to_from, _) = resolve_title(&reverse_steps, to_person, from_person);
    let generation_diff: i32 = forward_steps.iter().map(|(_, e)| e.gen_delta).sum();
    let distance = forward_steps.len();

    let path: Vec<KinshipStep> = forward_steps
        .iter()
        .map(|(from_pid, edge)| KinshipStep {
            from_person_id: from_pid.clone(),
            to_person_id: edge.to.clone(),
            to_person_name: persons
                .get(edge.to.as_str())
                .map(|p| p.full_name())
                .unwrap_or_default(),
            relation_code: edge.code.to_string(),
            relation_label: edge.label.to_string(),
            is_non_biological: edge.is_non_biological,
        })
        .collect();

    let gen_text = match generation_diff {
        0 => "同辈".to_string(),
        d if d > 0 => format!("长 {} 辈", d),
        d => format!("晚 {} 辈", -d),
    };
    let bio_note = if has_non_bio { "（途径过继/收养关系）" } else { "" };
    let summary = format!(
        "{} 称呼 {} 为「{}」，{} 称呼 {} 为「{}」，{}，相隔 {} 步{}",
        from_name, to_name, title_from_to, to_name, from_name, title_to_from, gen_text, distance, bio_note
    );

    Ok(KinshipResult {
        connected: true,
        from_person_id: from_id.to_string(),
        to_person_id: to_id.to_string(),
        from_name,
        to_name,
        title_from_to,
        title_to_from,
        generation_diff,
        distance,
        summary,
        path,
    })
}
