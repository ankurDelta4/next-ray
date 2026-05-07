# Next-Ray

> X-ray vision for your Next.js API calls. A Tauri desktop app that acts as a reverse proxy, making all hidden network requests visible in a clean, human-readable UI.

---

## The Problem

In Next.js, developers cannot easily inspect API calls in the browser's Network tab because:

1. **Server-side calls are invisible** — Server Components, SSR, and Route Handlers fetch data on the server. The browser never sees the actual external API calls, only the page/route response.
2. **RSC payload is unreadable** — Even visible responses come in React Server Components wire format (gibberish), not clean JSON.
3. **Terminal logs are not enough** — `console.log` on the server works but is not visual, not filterable, and not developer-friendly.

---

## The Solution

Next-Ray sits as a **reverse proxy** between the browser and the Next.js dev server.

**User flow:**
1. Opens Next-Ray desktop app
2. Enters their Next.js server URL (e.g., `http://localhost:3000`)
3. Gets a proxy URL (e.g., `http://localhost:9000`)
4. Opens browser with the proxy URL instead
5. Sees all API calls in real-time with full request/response

**No:**
- No SSL certificate setup
- No system proxy changes
- No code changes in their project
- No npm package install

---

## How It Works

### Architecture

```
Browser → Next-Ray Proxy (localhost:9000) → Next.js Server (localhost:3000) → External API
```

Next-Ray intercepts every request passing through and captures:
- Which API endpoint was called
- Request method, headers, body
- Response status + full JSON (human readable)
- Response time

### What It Captures

| Request Type | Captured |
|---|---|
| Browser → Next.js API routes (`/api/...`) | ✅ |
| Browser → Next.js pages | ✅ |
| Next.js server internal fetch to external API | ❌ (requires env var) |

### Optional: Server-side Capture

For server-side internal fetch calls, Next-Ray provides a single env variable to copy:

```bash
HTTP_PROXY=http://localhost:9000
```

Paste it in `.env.local` once — server-side calls also route through Next-Ray.

---

## Features

### Core (MVP)
- Live request feed — all requests in real-time
- Full request details — URL, method, headers, body
- Full response — status, headers, formatted JSON
- Filter by method (GET, POST, PUT, DELETE)
- Search/filter by URL or status code
- Response time display

### Next.js Specific (USP)
- RSC payload decoder — convert wire format into readable JSON
- Label request source — `Server Component`, `Client Component`, `Route Handler`, `SSR`, `SSG`
- Group requests by route/page
- Cache status display — `HIT / MISS / SKIP`

### Developer Experience
- Copy request as cURL
- Replay request — resend directly from the tool
- Mock response — intercept and return fake data
- Timeline / waterfall view
- Export session as JSON / HAR file
- Error highlighting — 4xx/5xx in red

### Future
- Compare two responses side by side
- Highlight slow requests (configurable threshold)
- Save and replay full dev sessions

---

## Tech Stack (To Decide)

- **Desktop App:** Tauri
- **Frontend:** React / Vue / Svelte (TBD)
- **Proxy Server:** Rust (inside Tauri) or Node.js
- **UI:** TBD

---

## Name

**Next-Ray**
- *Next* — Next.js, the target framework
- *Ray* — X-ray, see through hidden API calls
- Hyphen style matches ecosystem tools (`next-auth`, `day-js`)

---

## MVP Scope

1. User enters Next.js server URL
2. App starts reverse proxy
3. User browses through proxy URL
4. All browser → server API calls are captured and displayed
5. Clean, human-readable request/response viewer
