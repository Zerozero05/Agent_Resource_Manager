use serde_json::{json, Value};
use std::{io::Write, path::PathBuf, time::Duration};
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows::core::HSTRING;

fn fixture(window: &tauri::WebviewWindow) -> Result<(PathBuf, String), String> {
    if std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true")
        || std::env::var("RUNNER_ENVIRONMENT").as_deref() != Ok("github-hosted")
        || std::env::var("GITHUB_REPOSITORY").as_deref() != Ok("Zerozero05/Agent_Resource_Manager")
        || window.label() != "main"
    {
        return Err("Hosted synthetic main window required".into());
    }
    let variant = std::env::var("ARM_RENDERER_PROBE_VARIANT").map_err(|error| error.to_string())?;
    if !["search-first", "check-first"].contains(&variant.as_str()) {
        return Err("Unknown diagnostic group".into());
    }
    let root = PathBuf::from(r"D:\arm-renderer-phases-279abf1").join(&variant);
    let args: Vec<_> = std::env::args_os().collect();
    let data_dir =
        super::resolve_data_dir(&args, None, Err("Explicit synthetic data required".into()))?;
    if data_dir != root.join("data") || !root.join("fixture-owner.json").is_file() {
        return Err("Wrong synthetic data directory".into());
    }
    Ok((root, variant))
}

fn sample_name(value: &Value) -> Result<&str, String> {
    let stage = value["stage"].as_str().ok_or("Missing sample stage")?;
    let is_boundary = stage.split_once('-').is_some_and(|(phase, event)| {
        ["baseline", "idle", "search", "document", "check"].contains(&phase)
            && ["natural", "collected", "profile"].contains(&event)
    });
    if is_boundary || stage == "failure" {
        Ok(stage)
    } else {
        Err("Unknown sample stage".into())
    }
}

fn heap_profile_summary(value: &Value) -> Result<Value, String> {
    fn collect<'a>(
        node: &'a Value,
        path: &mut Vec<&'a Value>,
        rows: &mut Vec<(u64, Vec<&'a Value>)>,
    ) {
        path.push(&node["callFrame"]);
        if let Some(bytes) = node["selfSize"].as_u64().filter(|size| *size > 0) {
            rows.push((bytes, path.iter().rev().take(7).copied().collect()));
        }
        if let Some(children) = node["children"].as_array() {
            for child in children {
                collect(child, path, rows);
            }
        }
        path.pop();
    }
    let head = value
        .pointer("/profile/head")
        .filter(|value| value.is_object())
        .ok_or("Missing heap sampling result")?;
    let mut rows = Vec::new();
    collect(head, &mut Vec::new(), &mut rows);
    let sampled_bytes: u64 = rows.iter().map(|row| row.0).sum();
    let sample_count = value
        .pointer("/profile/samples")
        .and_then(Value::as_array)
        .map(Vec::len);
    rows.sort_unstable_by_key(|row| std::cmp::Reverse(row.0));
    let stacks: Vec<_> = rows
        .into_iter()
        .take(12)
        .map(|(bytes, stack)| json!({ "bytes": bytes, "stack": stack }))
        .collect();
    Ok(json!({ "sampledBytes": sampled_bytes, "sampleCount": sample_count, "stacks": stacks }))
}

#[tauri::command]
pub(crate) async fn renderer_memory_probe(
    window: tauri::WebviewWindow,
    operation: String,
    data: Option<Value>,
) -> Result<Value, String> {
    let (root, variant) = fixture(&window)?;
    match operation.as_str() {
        "start" => return Ok(json!({ "variant": variant, "pid": std::process::id() })),
        "received" => {
            let stage = sample_name(data.as_ref().ok_or("Missing sample stage")?)?;
            return Ok(json!(root.join(format!("native-{stage}.ready")).is_file()));
        }
        "report" => {
            let value = data.ok_or("Missing measurement")?;
            let stage = sample_name(&value)?;
            let bytes = serde_json::to_vec(&value).map_err(|error| error.to_string())?;
            if bytes.len() > 64 * 1024 {
                return Err("Diagnostic report is too large".into());
            }
            let temporary = root.join(format!("probe-{stage}.part"));
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temporary)
                .map_err(|error| error.to_string())?;
            file.write_all(&bytes).map_err(|error| error.to_string())?;
            drop(file);
            std::fs::rename(temporary, root.join(format!("probe-{stage}.json")))
                .map_err(|error| error.to_string())?;
            return Ok(Value::Null);
        }
        _ => {}
    }
    let (method, parameters) = match operation.as_str() {
        "heap" => ("Runtime.getHeapUsage", "{}"),
        "dom" => ("Memory.getDOMCounters", "{}"),
        "collect" => ("HeapProfiler.collectGarbage", "{}"),
        "sample-start" => (
            "HeapProfiler.startSampling",
            r#"{ "samplingInterval": 8192 }"#,
        ),
        "sample-stop" => ("HeapProfiler.stopSampling", "{}"),
        _ => return Err("Unsupported diagnostic measurement".into()),
    };
    let (sender, receiver) = std::sync::mpsc::channel::<Result<String, String>>();
    window
        .with_webview(move |view| {
            let completed = sender.clone();
            let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                move |status, result| {
                    let _ =
                        completed.send(status.map(|_| result).map_err(|error| error.to_string()));
                    Ok(())
                },
            ));
            // WebView2's callback runs on the thread that owns the controller.
            let issued = unsafe {
                view.controller().CoreWebView2().and_then(|webview| {
                    webview.CallDevToolsProtocolMethod(
                        &HSTRING::from(method),
                        &HSTRING::from(parameters),
                        &handler,
                    )
                })
            };
            if let Err(error) = issued {
                let _ = sender.send(Err(error.to_string()));
            }
        })
        .map_err(|error| error.to_string())?;
    let raw =
        tauri::async_runtime::spawn_blocking(move || receiver.recv_timeout(Duration::from_secs(8)))
            .await
            .map_err(|error| error.to_string())?
            .map_err(|error| error.to_string())??;
    let response = serde_json::from_str(&raw).map_err(|error| error.to_string())?;
    if operation == "sample-stop" {
        heap_profile_summary(&response)
    } else {
        Ok(response)
    }
}
