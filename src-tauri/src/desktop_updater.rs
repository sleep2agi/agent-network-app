// #6737 (parent #6735 PR2/2): Route-pinned desktop updater commands.
// Allows the frontend to check/download against a specific trusted endpoint
// ("github" = anet.sh, "mirror" = ModelScope) for seamless failover while
// always reusing the pinned minisign pubkey from tauri.conf.json.
use serde::Serialize;
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
    time::Duration,
};
use tauri::Emitter;
use tauri_plugin_updater::{Update, UpdaterExt};

const GITHUB_MANIFEST_URL: &str = "https://anet.sh/desktop/update/latest.json";
const MIRROR_MANIFEST_URL: &str =
    "https://modelscope.cn/datasets/SmartFlowAI/agent-network-releases/resolve/master/desktop/latest/latest.json";

static STAGED_UPDATES: LazyLock<Mutex<HashMap<String, Update>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteUpdateMetadata {
    pub handle: String,
    pub current_version: String,
    pub version: String,
    pub body: Option<String>,
    pub raw_json: serde_json::Value,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum RouteCheckResult {
    UpToDate,
    Available {
        #[serde(flatten)]
        meta: RouteUpdateMetadata,
    },
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RouteDownloadEvent {
    handle: String,
    event: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    content_length: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    chunk_length: Option<usize>,
}

fn endpoint_for_route(route: &str) -> Result<tauri::Url, String> {
    let raw = match route {
        "github" => GITHUB_MANIFEST_URL,
        "mirror" => MIRROR_MANIFEST_URL,
        _ => return Err(format!("unsupported update route: {route}")),
    };
    tauri::Url::parse(raw).map_err(|e| format!("invalid updater endpoint: {e}"))
}

#[tauri::command]
pub async fn check_desktop_update_route(
    app: tauri::AppHandle,
    route: String,
    timeout_ms: Option<u64>,
) -> Result<RouteCheckResult, String> {
    let endpoint = endpoint_for_route(&route)?;
    let mut builder = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|e| e.to_string())?;
    if let Some(ms) = timeout_ms.filter(|ms| *ms > 0) {
        builder = builder.timeout(Duration::from_millis(ms));
    }
    let updater = builder.build().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Ok(RouteCheckResult::UpToDate);
    };
    let meta = RouteUpdateMetadata {
        handle: uuid::Uuid::new_v4().to_string(),
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        body: update.body.clone(),
        raw_json: update.raw_json.clone(),
    };
    let mut store = STAGED_UPDATES
        .lock()
        .map_err(|_| "updater state poisoned".to_owned())?;
    if store.len() >= 8 {
        store.clear();
    }
    store.insert(meta.handle.clone(), update);
    Ok(RouteCheckResult::Available { meta })
}

#[tauri::command]
pub async fn download_and_install_desktop_update_handle(
    app: tauri::AppHandle,
    handle: String,
) -> Result<(), String> {
    let update = STAGED_UPDATES
        .lock()
        .map_err(|_| "updater state poisoned".to_owned())?
        .remove(&handle)
        .ok_or_else(|| "staged update handle not found".to_owned())?;

    let app_for_chunk = app.clone();
    let handle_for_chunk = handle.clone();
    let mut started = false;

    let app_for_done = app.clone();
    let handle_for_done = handle;

    update
        .download_and_install(
            move |chunk_length, content_length| {
                if !started {
                    started = true;
                    let _ = app_for_chunk.emit(
                        "desktop-updater-progress",
                        RouteDownloadEvent {
                            handle: handle_for_chunk.clone(),
                            event: "Started",
                            content_length,
                            chunk_length: None,
                        },
                    );
                }
                let _ = app_for_chunk.emit(
                    "desktop-updater-progress",
                    RouteDownloadEvent {
                        handle: handle_for_chunk.clone(),
                        event: "Progress",
                        content_length: None,
                        chunk_length: Some(chunk_length),
                    },
                );
            },
            move || {
                let _ = app_for_done.emit(
                    "desktop-updater-progress",
                    RouteDownloadEvent {
                        handle: handle_for_done.clone(),
                        event: "Finished",
                        content_length: None,
                        chunk_length: None,
                    },
                );
            },
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn release_desktop_update_handle(handle: String) -> Result<(), String> {
    if let Ok(mut store) = STAGED_UPDATES.lock() {
        store.remove(&handle);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn route_endpoints_are_strictly_pinned() {
        assert_eq!(endpoint_for_route("github").unwrap().as_str(), GITHUB_MANIFEST_URL);
        assert_eq!(endpoint_for_route("mirror").unwrap().as_str(), MIRROR_MANIFEST_URL);
        assert!(endpoint_for_route("https://evil.example/latest.json").is_err());
        assert!(endpoint_for_route("").is_err());
    }
}
