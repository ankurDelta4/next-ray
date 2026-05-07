use std::sync::Arc;
use tokio::sync::Mutex;

mod proxy;

struct ProxyState {
    handle: Arc<Mutex<Option<proxy::ProxyHandle>>>,
}

#[tauri::command]
async fn start_proxy(
    app: tauri::AppHandle,
    target_url: String,
    api_url: Option<String>,
    port: u16,
    state: tauri::State<'_, ProxyState>,
) -> Result<(), String> {
    let mut guard = state.handle.lock().await;
    if guard.is_some() {
        return Err("Proxy is already running".into());
    }
    let handle = proxy::start(app, target_url, api_url, port).await?;
    *guard = Some(handle);
    Ok(())
}

#[tauri::command]
async fn stop_proxy(state: tauri::State<'_, ProxyState>) -> Result<(), String> {
    let mut guard = state.handle.lock().await;
    if let Some(handle) = guard.take() {
        handle.shutdown();
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(ProxyState {
            handle: Arc::new(Mutex::new(None)),
        })
        .invoke_handler(tauri::generate_handler![start_proxy, stop_proxy])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
