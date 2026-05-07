use axum::{
    body::Body,
    extract::{Request, State},
    http::{Response, StatusCode},
    Router,
};
use http_body_util::BodyExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

static COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RequestLog {
    pub id: u64,
    pub timestamp: u64,
    pub method: String,
    pub path: String,
    pub full_url: String,
    pub source: String, // "client" or "api"
    pub request_headers: Vec<(String, String)>,
    pub request_body: Option<String>,
    pub status: u16,
    pub response_headers: Vec<(String, String)>,
    pub response_body: Option<String>,
    pub duration_ms: u64,
}

#[derive(Clone)]
struct ProxyInner {
    client_url: Arc<String>,
    api_url: Arc<Option<String>>,
    app: AppHandle,
    client: Client,
}

pub struct ProxyHandle {
    tx: oneshot::Sender<()>,
}

impl ProxyHandle {
    pub fn shutdown(self) {
        let _ = self.tx.send(());
    }
}

pub async fn start(
    app: AppHandle,
    client_url: String,
    api_url: Option<String>,
    port: u16,
) -> Result<ProxyHandle, String> {
    let inner = ProxyInner {
        client_url: Arc::new(client_url.trim_end_matches('/').to_string()),
        api_url: Arc::new(api_url.map(|u| u.trim_end_matches('/').to_string())),
        app,
        client: Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| e.to_string())?,
    };

    let router = Router::new().fallback(handler).with_state(inner);

    let listener = tokio::net::TcpListener::bind(format!("127.0.0.1:{port}"))
        .await
        .map_err(|e| format!("Failed to bind port {port}: {e}"))?;

    let (tx, rx) = oneshot::channel::<()>();

    tauri::async_runtime::spawn(async move {
        axum::serve(listener, router)
            .with_graceful_shutdown(async {
                let _ = rx.await;
            })
            .await
            .ok();
    });

    Ok(ProxyHandle { tx })
}

async fn handler(
    State(state): State<ProxyInner>,
    req: Request,
) -> Result<Response<Body>, StatusCode> {
    let start = std::time::Instant::now();
    let id = COUNTER.fetch_add(1, Ordering::Relaxed);

    let method = req.method().clone();
    let path = req
        .uri()
        .path_and_query()
        .map(|pq| pq.as_str().to_string())
        .unwrap_or_else(|| "/".to_string());

    // Route: API paths → api_url, everything else → client_url
    let is_api = path.starts_with("/api/") || path == "/api";
    let (target, source) = match (is_api, state.api_url.as_ref()) {
        (true, Some(api)) => (api.clone(), "api"),
        _ => (state.client_url.as_str().to_string(), "client"),
    };

    let full_url = format!("{}{}", target, path);
    let target_origin = state.client_url.as_str().to_string();

    let request_headers: Vec<(String, String)> = req
        .headers()
        .iter()
        .filter(|(k, _)| !matches!(k.as_str(), "host" | "accept-encoding"))
        .map(|(k, v)| {
            let val = v.to_str().unwrap_or("").to_string();
            match k.as_str() {
                "origin"  => (k.to_string(), target_origin.clone()),
                "referer" => (k.to_string(), target_origin.clone()),
                _         => (k.to_string(), val),
            }
        })
        .collect();

    let body_bytes = req
        .into_body()
        .collect()
        .await
        .map_err(|_| StatusCode::BAD_REQUEST)?
        .to_bytes();

    let request_body = (!body_bytes.is_empty())
        .then(|| String::from_utf8_lossy(&body_bytes).into_owned());

    let mut fwd = state.client.request(
        reqwest::Method::from_bytes(method.as_str().as_bytes())
            .map_err(|_| StatusCode::BAD_REQUEST)?,
        &full_url,
    );

    for (k, v) in &request_headers {
        fwd = fwd.header(k, v);
    }

    if !body_bytes.is_empty() {
        fwd = fwd.body(body_bytes.to_vec());
    }

    let resp = fwd.send().await.map_err(|_| StatusCode::BAD_GATEWAY)?;

    let status = resp.status().as_u16();
    let response_headers: Vec<(String, String)> = resp
        .headers()
        .iter()
        .filter(|(k, _)| !matches!(k.as_str(), "transfer-encoding"))
        .map(|(k, v)| (k.to_string(), v.to_str().unwrap_or("").to_string()))
        .collect();

    let resp_bytes = resp.bytes().await.map_err(|_| StatusCode::BAD_GATEWAY)?;
    let response_body = (!resp_bytes.is_empty())
        .then(|| String::from_utf8_lossy(&resp_bytes).into_owned());

    let log = RequestLog {
        id,
        timestamp: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64,
        method: method.to_string(),
        path,
        full_url,
        source: source.to_string(),
        request_headers,
        request_body,
        status,
        response_headers: response_headers.clone(),
        response_body,
        duration_ms: start.elapsed().as_millis() as u64,
    };

    let _ = state.app.emit("request-captured", &log);

    let mut builder = Response::builder().status(status);
    for (k, v) in &response_headers {
        if k.to_lowercase().starts_with("access-control-") {
            continue;
        }
        builder = builder.header(k, v);
    }

    builder = builder
        .header("access-control-allow-origin", "*")
        .header("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        .header("access-control-allow-headers", "*")
        .header("access-control-allow-credentials", "true");

    builder
        .body(Body::from(resp_bytes))
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}
