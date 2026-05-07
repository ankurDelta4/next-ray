# Next-Ray — Project Context

## What is Next-Ray?

A Tauri desktop app that acts as a **reverse proxy** for Next.js developers. It intercepts browser network requests and displays them in a clean, human-readable UI — solving the problem that Next.js hides server-side API calls and returns unreadable RSC (React Server Components) wire format in the browser's Network tab.

---

## The Problem It Solves

In Next.js, the browser's DevTools Network tab is not enough:
- Server Component API calls are **invisible** (they happen on the server)
- RSC responses look like `0:{"a":"$@1"}` `1:{"message":"Hello"}` — unreadable
- There's no easy way to see what data a server component fetched

Next-Ray sits between the browser and the Next.js app, captures everything, and shows it in a readable format.

---

## How It Works

```
Browser → Next-Ray Proxy (localhost:9000) → Next.js App (localhost:3000)
```

1. User enters their Next.js app URL in Next-Ray
2. Next-Ray starts a local reverse proxy (e.g. on port 9000)
3. User opens browser at `localhost:9000` instead of `localhost:3000`
4. Every request passes through Next-Ray — captured, decoded, displayed
5. RSC wire format is automatically parsed into readable JSON chunks

---

## Architecture

```
Next-ray/
├── src/                        # React + TypeScript frontend (Tauri webview)
│   ├── App.tsx                 # Main UI — toolbar, request list, detail panel
│   ├── types.ts                # Shared TypeScript types (RequestLog, ProxyStatus)
│   ├── main.tsx                # React entry point
│   └── index.css               # Tailwind v4 + IBM Plex fonts + animations
│
├── src-tauri/                  # Rust backend
│   ├── src/
│   │   ├── main.rs             # Tauri entry point
│   │   ├── lib.rs              # Tauri commands: start_proxy, stop_proxy
│   │   └── proxy.rs            # Reverse proxy server (axum + reqwest)
│   ├── capabilities/
│   │   └── default.json        # Tauri v2 permissions
│   ├── Cargo.toml              # Rust dependencies
│   └── tauri.conf.json         # Tauri app config (window size, bundle, icons)
│
├── PLAN.md                     # Original feature plan and architecture decisions
├── CONTEXT.md                  # This file
├── package.json
├── vite.config.ts
└── tsconfig.json
```

---

## Tech Stack

| Layer | Technology |
|---|---|
| Desktop shell | Tauri v2 |
| Frontend | React 18 + TypeScript + Vite |
| Styling | Tailwind CSS v4 + IBM Plex fonts |
| Proxy server | Rust — axum (HTTP server) + reqwest (HTTP client) |
| Async runtime | Tokio (via Tauri) |

---

## Proxy Behavior

- Listens on `127.0.0.1:{proxy_port}`
- Forwards all requests to the configured `target_url`
- If `api_url` is set: routes `/api/*` paths to `api_url`, everything else to `target_url`
- Strips `Accept-Encoding` header so responses are never gzip-compressed
- Rewrites `Origin` and `Referer` headers to match target (prevents CORS rejections)
- Injects permissive `Access-Control-Allow-*` headers on every response
- Emits a `request-captured` Tauri event for every intercepted request

---

## Frontend Features

- **Live request feed** — new requests slide in at the top in real time
- **Method badges** — color-coded pills (GET green, POST blue, DELETE red, etc.)
- **Status badges** — semantic colors (2xx green, 3xx amber, 4xx/5xx red)
- **Source badge** — shows `client` or `api` per request
- **Filter bar** — filter by path, method, or status code
- **Collapsible sections** — headers and body collapse/expand
- **JSON syntax highlighting** — keys in sky blue, strings in emerald, numbers in orange
- **RSC decoder** — detects `text/x-component` responses, extracts and displays data chunks cleanly with Decoded / Raw toggle
- **Copy buttons** — copy URL, body, or individual RSC chunks
- **Timestamp** — shows time of each request in the detail panel

---

## Setup: Two Server Scenario

Most Next.js + Express projects have two servers:

```
Next.js frontend   →  localhost:3000
Express API        →  localhost:8000
```

### Option A — Full capture (recommended)

Set in Next-Ray:
```
Target URL     →  http://localhost:3000
API Server URL →  http://localhost:8000
Proxy Port     →  9000
```

Add to Next.js `.env.local`:
```env
NEXT_PUBLIC_API_URL=http://localhost:9000
```

Update fetch calls in Next.js:
```js
fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/users`)
```

Browse at `http://localhost:9000`. Everything captured.

### Option B — Next.js traffic only

Set in Next-Ray:
```
Target URL     →  http://localhost:3000
API Server URL →  (leave empty)
Proxy Port     →  9000
```

Add `http://localhost:9000` to Express CORS origins:
```js
app.use(cors({ origin: ['http://localhost:3000', 'http://localhost:9000'] }))
```

Browse at `http://localhost:9000`. Only Next.js page/RSC requests are captured. Direct Express calls are NOT captured.

---

## Requirements to Run the Project

### System Requirements

| Tool | Version | Install |
|---|---|---|
| Node.js | v18+ | https://nodejs.org |
| Rust | stable (1.70+) | https://rustup.rs |
| Cargo | comes with Rust | — |
| macOS Xcode CLT | latest | `xcode-select --install` |

### First Time Setup

```bash
# 1. Install npm dependencies
npm install --legacy-peer-deps

# 2. Run in development mode (compiles Rust + starts Vite)
npm run tauri dev
# First build takes 3–5 minutes (Rust compilation)
```

### Subsequent Runs

```bash
npm run tauri dev
```

### Build for Production

```bash
npm run tauri build
# Output: src-tauri/target/release/bundle/
```

---

## Known Limitations

- Does not intercept HTTPS (only HTTP for now — no MITM SSL)
- Does not capture server-to-server calls (Next.js → Express) unless the browser routes through the proxy
- Direct browser calls to Express (absolute URLs like `http://localhost:8000`) bypass the proxy unless NEXT_PUBLIC_API_URL is set
- RSC decoder covers the common JSON chunk format — edge cases in complex RSC payloads may not fully parse

---

## Planned Features

- Dual-target routing (client + API server simultaneously captured)
- Request replay — resend any captured request
- Mock responses — intercept and return fake data
- Export as HAR file
- Slow request highlighting (configurable threshold)
- Request search and session save/restore
