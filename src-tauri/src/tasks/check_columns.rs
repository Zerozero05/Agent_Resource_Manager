//! In large manual checks only the per-Skill timestamps normally change.
//! Each result owns its encoded blocks. The weak reference permits reuse
//! without extending the catalog's lifetime beyond the last reader.
use super::{TaskResult, LARGE_TASK_RESULT_BYTES};
use serde::ser::{SerializeMap, Serializer};
use serde::Serialize;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::sync::{Arc, Mutex, Weak};

const TIMES: [&str; 2] = ["lastChecked", "lastLocalCheckedAt"];
const MIN_ROWS: usize = 512;

#[derive(Default)]
pub(super) struct CheckColumns(Mutex<Weak<Vec<u8>>>);

// Only an existing pair of clock strings may change. Even a missing field
// replaced with null, a reordered row or a new audit must use the full merge.
pub(super) fn times_only(before: &[Value], after: &[Value]) -> bool {
    before.len() >= MIN_ROWS
        && before.len() == after.len()
        && before.iter().zip(after).all(|(old, next)| {
            let (Some(old), Some(next)) = (old.as_object(), next.as_object()) else {
                return false;
            };
            old.len() == next.len()
                && TIMES.iter().all(|key| {
                    old.get(*key).is_some_and(Value::is_string)
                        && next.get(*key).is_some_and(Value::is_string)
                })
                && old.iter().all(|(key, value)| {
                    TIMES.contains(&key.as_str()) || next.get(key) == Some(value)
                })
        })
}

pub(super) fn copy_times(from: &[Value], to: &mut [Value]) {
    for (source, target) in from.iter().zip(to) {
        for key in TIMES {
            if let (Value::String(time), Value::String(slot)) = (&source[key], &mut target[key]) {
                slot.clone_from(time);
            }
        }
    }
}

struct Without<'a>(&'a Map<String, Value>, &'a [&'a str]);

impl Serialize for Without<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(None)?;
        for (key, value) in self.0 {
            if !self.1.contains(&key.as_str()) {
                map.serialize_entry(key, value)?;
            }
        }
        map.end()
    }
}

struct SkillRows<'a>(&'a [Value]);

impl Serialize for SkillRows<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_seq(
            self.0
                .iter()
                .map(|row| Without(row.as_object().expect("validated Skill row"), &TIMES)),
        )
    }
}

// Only workspace reads opt in. Hash the final, scene-annotated rows in order
// outside the manager lock. Neither side needs a second cached catalog.
pub(super) fn workspace_read(mut state: Value, known: &str) -> Value {
    let Some(rows) = state["skills"].as_array() else {
        return state;
    };
    if rows.len() < MIN_ROWS
        || !rows
            .iter()
            .all(|row| row["id"].is_string() && TIMES.iter().all(|key| row[*key].is_string()))
    {
        return state;
    }
    let mut hash = Sha256::new();
    {
        use std::io::{BufWriter, Write};
        let mut writer = BufWriter::new(&mut hash);
        if serde_json::to_writer(&mut writer, &SkillRows(rows)).is_err() || writer.flush().is_err()
        {
            return state;
        }
    }
    let digest = format!("{:x}", hash.finalize());
    if known == digest {
        let times = rows
            .iter()
            .map(|row| serde_json::json!([row["id"], row[TIMES[0]], row[TIMES[1]]]))
            .collect();
        let root = state.as_object_mut().expect("state with Skill rows");
        root.remove("skills");
        root.insert("skillTimes".into(), Value::Array(times));
    }
    state["skillRowsDigest"] = Value::String(digest);
    state
}

impl CheckColumns {
    pub(super) fn encode(&self, value: &Value) -> Option<TaskResult> {
        let root = value.as_object()?;
        let rows = root.get("skills")?.as_array()?;
        // Smaller catalogs keep their usual single payload and read path.
        if rows.len() < MIN_ROWS || !value["checkSummary"].is_object() {
            return None;
        }
        let clocks: Vec<_> = rows
            .iter()
            .map(|row| Some([row.get(TIMES[0])?, row.get(TIMES[1])?]))
            .collect::<Option<_>>()?;
        let mut fixed = Vec::new();
        let fixed_raw = TaskResult::write_check(&SkillRows(rows), &mut fixed).ok()?;
        if fixed_raw < LARGE_TASK_RESULT_BYTES as u64 {
            return None;
        }
        let mut bytes = Vec::new();
        TaskResult::write_check(&(Without(root, &["skills"]), clocks), &mut bytes).ok()?;
        // Compare even against the unchanged rows alone. Highly entropic or
        // unusually large time fields can still use the regular encoder.
        if (bytes.len() + fixed.len()) as u64 >= fixed_raw {
            return None;
        }
        bytes.shrink_to_fit();
        fixed.shrink_to_fit();
        let mut last = self.0.lock().ok()?;
        let shared = match last.upgrade() {
            Some(previous) if *previous == fixed => previous,
            _ => {
                let next = Arc::new(fixed);
                *last = Arc::downgrade(&next);
                next
            }
        };
        Some(TaskResult {
            bytes,
            compressed: true,
            check_changed: value["checkSummary"]["changed"] == true,
            shared_skills: Some(shared),
        })
    }
}

pub(super) fn read(fixed: &[u8], variable: &[u8]) -> Result<Value, String> {
    let mut rows: Vec<Value> = TaskResult::decode(fixed)?;
    let (mut root, clocks): (Value, Vec<[Value; 2]>) = TaskResult::decode(variable)?;
    if rows.len() != clocks.len() {
        return Err("无法读取任务结果：Skill 数量与检查时间不匹配".into());
    }
    for (row, times) in rows.iter_mut().zip(clocks) {
        let fields = row
            .as_object_mut()
            .ok_or("无法读取任务结果：Skill 格式无效")?;
        for (key, time) in TIMES.into_iter().zip(times) {
            fields.insert(key.into(), time);
        }
    }
    root.as_object_mut()
        .ok_or("无法读取任务结果：检查记录格式无效")?
        .insert("skills".into(), Value::Array(rows));
    Ok(root)
}
