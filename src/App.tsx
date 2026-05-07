import { useState, useEffect, useRef, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { RequestLog, ProxyStatus } from "./types";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const MONO = "'IBM Plex Mono', monospace";

const METHOD_STYLE: Record<string, { text: string; bg: string }> = {
  GET:     { text: "#4ade80", bg: "rgba(74,222,128,0.08)"  },
  POST:    { text: "#60a5fa", bg: "rgba(96,165,250,0.08)"  },
  PUT:     { text: "#fbbf24", bg: "rgba(251,191,36,0.08)"  },
  PATCH:   { text: "#fb923c", bg: "rgba(251,146,60,0.08)"  },
  DELETE:  { text: "#f87171", bg: "rgba(248,113,113,0.08)" },
  OPTIONS: { text: "#a78bfa", bg: "rgba(167,139,250,0.08)" },
  HEAD:    { text: "#94a3b8", bg: "rgba(148,163,184,0.08)" },
};

function methodStyle(m: string) {
  return METHOD_STYLE[m] ?? { text: "#94a3b8", bg: "rgba(148,163,184,0.08)" };
}

function statusStyle(s: number): { text: string; bg: string } {
  if (s < 300) return { text: "#4ade80", bg: "rgba(74,222,128,0.08)"  };
  if (s < 400) return { text: "#fbbf24", bg: "rgba(251,191,36,0.08)"  };
  if (s < 500) return { text: "#fb923c", bg: "rgba(251,146,60,0.08)"  };
  return              { text: "#f87171", bg: "rgba(248,113,113,0.08)" };
}

function formatTs(ts: number) {
  return new Date(ts).toLocaleTimeString("en-US", {
    hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
}

// ─── RSC Decoder ─────────────────────────────────────────────────────────────

interface RscChunk {
  id: string;
  type: "data" | "reference" | "meta" | "error";
  raw: string;
  parsed: unknown | null;
}

function parseRsc(body: string): RscChunk[] {
  const chunks: RscChunk[] = [];
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(":");
    if (colon === -1) continue;
    const id = trimmed.slice(0, colon);
    const rest = trimmed.slice(colon + 1);
    let type: RscChunk["type"] = "meta";
    let parsed: unknown = null;
    if (rest.startsWith("{") || rest.startsWith("[")) {
      type = "data";
      try { parsed = JSON.parse(rest); } catch {}
    } else if (rest.startsWith("D")) {
      type = "reference";
    } else if (rest.startsWith("E")) {
      type = "error";
      try { parsed = JSON.parse(rest.slice(1)); } catch {}
    } else {
      try { parsed = JSON.parse(rest); type = "data"; } catch {}
    }
    chunks.push({ id, type, raw: rest, parsed });
  }
  return chunks;
}

function isRsc(headers: [string, string][]): boolean {
  return headers.some(([k, v]) =>
    k.toLowerCase() === "content-type" && v.includes("text/x-component")
  );
}

function RscDecoder({ body, headers }: { body: string; headers: [string, string][] }) {
  const [tab, setTab] = useState<"decoded" | "raw">("decoded");
  if (!isRsc(headers)) return <BodyBlock body={body} />;

  const chunks = parseRsc(body);
  const dataChunks = chunks.filter(c => c.type === "data" && c.parsed !== null);

  return (
    <div>
      {/* RSC badge + tabs */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
        <span style={{
          fontFamily: MONO, fontSize: 9, fontWeight: 600, padding: "2px 7px", borderRadius: 4,
          background: "rgba(167,139,250,0.12)", color: "#a78bfa", letterSpacing: "0.05em",
        }}>RSC PAYLOAD</span>
        <span style={{ fontFamily: MONO, fontSize: 9, color: "#2a2a48" }}>
          {dataChunks.length} data chunk{dataChunks.length !== 1 ? "s" : ""} extracted
        </span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
          {(["decoded", "raw"] as const).map(t => (
            <button key={t} onClick={() => setTab(t)} style={{
              fontFamily: MONO, fontSize: 9, padding: "2px 8px", borderRadius: 4,
              cursor: "pointer", border: "none", textTransform: "capitalize",
              background: tab === t ? "rgba(96,165,250,0.12)" : "transparent",
              color: tab === t ? "#60a5fa" : "#3a3a58",
            }}>{t}</button>
          ))}
        </div>
      </div>

      {tab === "decoded" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {dataChunks.length === 0 ? (
            <span style={{ fontFamily: MONO, fontSize: 10, color: "#2a2a48" }}>No data chunks found</span>
          ) : (
            dataChunks.map((chunk, i) => (
              <div key={i} style={{ border: "1px solid #16162a", borderRadius: 6, overflow: "hidden" }}>
                <div style={{
                  display: "flex", alignItems: "center", gap: 8,
                  padding: "4px 10px", background: "#0f0f1e",
                }}>
                  <span style={{ fontFamily: MONO, fontSize: 9, color: "#3a3a58" }}>chunk</span>
                  <span style={{ fontFamily: MONO, fontSize: 9, color: "#a78bfa" }}>{chunk.id}</span>
                  <div style={{ marginLeft: "auto" }}>
                    <CopyBtn text={JSON.stringify(chunk.parsed, null, 2)} />
                  </div>
                </div>
                <div style={{ padding: "8px 10px", background: "#09091a" }}>
                  <pre style={{ fontFamily: MONO, fontSize: 11, lineHeight: 1.7, whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
                    <JsonHighlight raw={JSON.stringify(chunk.parsed, null, 2)} />
                  </pre>
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <BodyBlock body={body} />
      )}
    </div>
  );
}

// ─── JSON Syntax Highlighter ──────────────────────────────────────────────────

function JsonHighlight({ raw }: { raw: string }) {
  let src = raw;
  try { src = JSON.stringify(JSON.parse(raw), null, 2); } catch {}

  const regex = /("(?:\\.|[^"\\])*"(?:\s*:)?|true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  const parts: ReactNode[] = [];
  let last = 0, i = 0;

  for (const m of src.matchAll(regex)) {
    const tok = m[0];
    const idx = m.index!;
    if (idx > last)
      parts.push(<span key={i++} style={{ color: "#4a4a6a" }}>{src.slice(last, idx)}</span>);

    let color = "#fb923c"; // number
    if (tok.startsWith('"')) {
      color = tok.trimEnd().endsWith(":") ? "#7dd3fc" : "#6ee7b7";
    } else if (tok === "true" || tok === "false") {
      color = "#c084fc";
    } else if (tok === "null") {
      color = "#475569";
    }
    parts.push(<span key={i++} style={{ color }}>{tok}</span>);
    last = idx + tok.length;
  }

  if (last < src.length)
    parts.push(<span key={i++} style={{ color: "#4a4a6a" }}>{src.slice(last)}</span>);

  return <>{parts}</>;
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function MethodBadge({ method }: { method: string }) {
  const s = methodStyle(method);
  return (
    <span style={{
      fontFamily: MONO, fontSize: 10, fontWeight: 600,
      color: s.text, background: s.bg,
      padding: "2px 6px", borderRadius: 4,
      minWidth: 48, textAlign: "center", display: "inline-block", letterSpacing: "0.02em",
    }}>
      {method}
    </span>
  );
}

function StatusBadge({ status }: { status: number }) {
  const s = statusStyle(status);
  return (
    <span style={{
      fontFamily: MONO, fontSize: 10, fontWeight: 600,
      color: s.text, background: s.bg,
      padding: "2px 6px", borderRadius: 4,
      minWidth: 36, textAlign: "center", display: "inline-block",
    }}>
      {status}
    </span>
  );
}

function CopyBtn({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  function copy() {
    navigator.clipboard.writeText(text);
    setOk(true);
    setTimeout(() => setOk(false), 1400);
  }
  return (
    <button onClick={copy} style={{
      fontFamily: MONO, fontSize: 9, padding: "2px 7px", borderRadius: 4, cursor: "pointer",
      background: ok ? "rgba(74,222,128,0.1)" : "rgba(255,255,255,0.04)",
      color: ok ? "#4ade80" : "#525270",
      border: "none", transition: "all 0.15s",
    }}>
      {ok ? "Copied!" : "Copy"}
    </button>
  );
}

function Collapsible({ title, count, children, defaultOpen = true }: {
  title: string; count?: number; children: ReactNode; defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={{ border: "1px solid #16162a", borderRadius: 8, overflow: "hidden", marginBottom: 10 }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          width: "100%", display: "flex", alignItems: "center", gap: 8,
          padding: "7px 12px", background: "#0f0f1e", cursor: "pointer", border: "none",
          transition: "background 0.1s",
        }}
        onMouseEnter={e => (e.currentTarget.style.background = "#141428")}
        onMouseLeave={e => (e.currentTarget.style.background = "#0f0f1e")}
      >
        <svg
          width="6" height="10" viewBox="0 0 6 10" fill="none"
          style={{ transform: open ? "rotate(90deg)" : "rotate(0deg)", transition: "transform 0.15s", flexShrink: 0 }}
        >
          <path d="M1 1l4 4-4 4" stroke="#3a3a5e" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        <span style={{ fontFamily: MONO, fontSize: 9, fontWeight: 600, color: "#3a3a5e", letterSpacing: "0.1em", textTransform: "uppercase" }}>
          {title}
        </span>
        {count !== undefined && (
          <span style={{ marginLeft: "auto", fontFamily: MONO, fontSize: 9, color: "#2e2e50" }}>{count}</span>
        )}
      </button>
      {open && (
        <div style={{ padding: "10px 12px", background: "#09091a" }}>{children}</div>
      )}
    </div>
  );
}

function HeadersGrid({ headers }: { headers: [string, string][] }) {
  if (!headers.length)
    return <span style={{ fontFamily: MONO, fontSize: 10, color: "#2e2e50" }}>No headers</span>;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 14px" }}>
      {headers.map(([k, v], i) => (
        <>
          <span key={`k${i}`} style={{ fontFamily: MONO, fontSize: 10, color: "#7dd3fc", opacity: 0.7, whiteSpace: "nowrap" }}>{k}</span>
          <span key={`v${i}`} style={{ fontFamily: MONO, fontSize: 10, color: "#a0a0c0", wordBreak: "break-all" }}>{v}</span>
        </>
      ))}
    </div>
  );
}

function BodyBlock({ body }: { body: string }) {
  const [hovered, setHovered] = useState(false);
  let isJson = false;
  try { JSON.parse(body); isJson = true; } catch {}

  return (
    <div
      style={{ position: "relative" }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {hovered && (
        <div style={{ position: "absolute", top: 6, right: 6, zIndex: 10 }}>
          <CopyBtn text={body} />
        </div>
      )}
      <pre style={{
        fontFamily: MONO, fontSize: 11, lineHeight: 1.7,
        whiteSpace: "pre-wrap", wordBreak: "break-all",
        maxHeight: 320, overflowY: "auto", paddingRight: hovered ? 48 : 0,
        color: "#a0a0c0",
      }}>
        {isJson ? <JsonHighlight raw={body} /> : body}
      </pre>
    </div>
  );
}

function ScannerIdle({ running }: { running: boolean }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16 }} className="animate-fade-in">
      <div style={{ position: "relative", width: 56, height: 56 }}>
        {[52, 36, 22].map((size, i) => (
          <div key={i} style={{
            position: "absolute",
            inset: (56 - size) / 2,
            borderRadius: "50%",
            border: `1px solid ${running ? "#1e2050" : "#16162a"}`,
          }} />
        ))}
        <div style={{
          position: "absolute", inset: 0, borderRadius: "50%",
          border: `1px solid ${running ? "rgba(96,165,250,0.15)" : "transparent"}`,
          ...(running ? { animation: "ping-ring 2s ease-out infinite" } : {}),
        }} />
        <div style={{
          position: "absolute", inset: 0, borderRadius: "50%",
          border: `1px solid ${running ? "rgba(96,165,250,0.08)" : "transparent"}`,
          ...(running ? { animation: "ping-ring 2s ease-out infinite 0.9s" } : {}),
        }} />
        <div style={{
          position: "absolute", inset: 24,
          borderRadius: "50%",
          background: running ? "rgba(96,165,250,0.12)" : "#12121e",
        }} />
      </div>
      <div style={{ textAlign: "center" }}>
        <p style={{ fontFamily: MONO, fontSize: 11, color: "#2e2e50" }}>
          {running ? "Intercepting traffic…" : "Proxy is idle"}
        </p>
        {!running && (
          <p style={{ fontFamily: MONO, fontSize: 10, color: "#1e1e38", marginTop: 4 }}>
            Enter your server URL and start the proxy
          </p>
        )}
      </div>
    </div>
  );
}

function RequestRow({ req, selected, isNew, onClick }: {
  req: RequestLog; selected: boolean; isNew: boolean; onClick: () => void;
}) {
  const [hov, setHov] = useState(false);
  const bg = selected ? "#0e0e20" : hov ? "#0b0b1c" : "transparent";

  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      className={isNew ? "animate-slide-in" : ""}
      style={{
        display: "flex", alignItems: "center", gap: 8,
        padding: "7px 12px 7px 14px",
        borderBottom: "1px solid #0e0e1c",
        cursor: "pointer", background: bg, transition: "background 0.08s",
        position: "relative",
      }}
    >
      {/* Left accent */}
      <div style={{
        position: "absolute", left: 0, top: 0, bottom: 0, width: 2,
        background: selected ? "#3b82f6" : hov ? "#1e2050" : "transparent",
        transition: "background 0.1s", borderRadius: "0 1px 1px 0",
      }} />

      <MethodBadge method={req.method} />
      <StatusBadge status={req.status} />
      <span style={{
        fontFamily: MONO, fontSize: 9, padding: "1px 5px", borderRadius: 3, flexShrink: 0,
        background: req.source === "api" ? "rgba(167,139,250,0.08)" : "rgba(96,165,250,0.08)",
        color: req.source === "api" ? "#a78bfa" : "#60a5fa",
      }}>{req.source}</span>
      <span style={{
        fontFamily: MONO, fontSize: 11, color: selected ? "#d0d0e8" : "#7a7a9a",
        flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
        transition: "color 0.08s",
      }}>
        {req.path}
      </span>
      <span style={{ fontFamily: MONO, fontSize: 10, color: "#2a2a48", flexShrink: 0 }}>
        {req.duration_ms}ms
      </span>
    </div>
  );
}

// ─── App ──────────────────────────────────────────────────────────────────────

export default function App() {
  const [targetUrl, setTargetUrl]   = useState("http://localhost:3000");
  const [apiUrl, setApiUrl]         = useState("http://localhost:8000");
  const [proxyPort, setProxyPort]   = useState("9000");
  const [status, setStatus]         = useState<ProxyStatus>("idle");
  const [requests, setRequests]     = useState<RequestLog[]>([]);
  const [selected, setSelected]     = useState<RequestLog | null>(null);
  const [error, setError]           = useState<string | null>(null);
  const [activeTab, setActiveTab]   = useState<"response" | "request">("response");
  const [filter, setFilter]         = useState("");
  const [newIds, setNewIds]         = useState<Set<number>>(new Set());

  const running = status === "running";

  const filtered = filter.trim()
    ? requests.filter(r =>
        r.path.toLowerCase().includes(filter.toLowerCase()) ||
        r.method.toLowerCase().includes(filter.toLowerCase()) ||
        String(r.status).includes(filter)
      )
    : requests;

  useEffect(() => {
    const unsub = listen<RequestLog>("request-captured", ({ payload }) => {
      setRequests(prev => [payload, ...prev]);
      setNewIds(prev => new Set([...prev, payload.id]));
      setTimeout(() => setNewIds(prev => { const s = new Set(prev); s.delete(payload.id); return s; }), 400);
    });
    return () => { unsub.then(fn => fn()); };
  }, []);

  async function handleStart() {
    setError(null);
    try {
      await invoke("start_proxy", {
        targetUrl,
        apiUrl: apiUrl.trim() || null,
        port: parseInt(proxyPort),
      });
      setStatus("running");
    } catch (e) { setError(String(e)); setStatus("error"); }
  }

  async function handleStop() {
    try { await invoke("stop_proxy"); setStatus("idle"); }
    catch (e) { setError(String(e)); }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "#07070f", color: "#c8c8d8", fontFamily: "'IBM Plex Sans', sans-serif" }}>

      {/* ── Toolbar ── */}
      <div style={{
        display: "flex", alignItems: "center", gap: 10, padding: "0 16px",
        height: 56, flexShrink: 0,
        background: "#09091a", borderBottom: "1px solid #12122a",
      }}>
        {/* Brand */}
        <div style={{ display: "flex", alignItems: "center", gap: 7, marginRight: 4 }}>
          <span style={{ fontSize: 14 }}>⚡</span>
          <span style={{ color: "#e0e0f0", fontWeight: 600, fontSize: 13, letterSpacing: "-0.02em" }}>Next-Ray</span>
        </div>

        {/* Status indicator */}
        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <span
            className={running ? "animate-pulse-glow" : ""}
            style={{
              width: 6, height: 6, borderRadius: "50%", flexShrink: 0,
              background: running ? "#10b981" : "#1e1e38",
              boxShadow: running ? "0 0 8px #10b981" : "none",
              transition: "all 0.3s",
            }}
          />
          <span style={{ fontFamily: MONO, fontSize: 9, color: running ? "#10b981" : "#2a2a48", letterSpacing: "0.08em", textTransform: "uppercase" }}>
            {running ? "Running" : "Idle"}
          </span>
        </div>

        <div style={{ width: 1, height: 16, background: "#12122a", margin: "0 4px" }} />

        {/* Inputs */}
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontFamily: MONO, fontSize: 8, color: "#2a2a48", letterSpacing: "0.08em", textTransform: "uppercase" }}>Target URL</span>
          <input
            value={targetUrl} onChange={e => setTargetUrl(e.target.value)} disabled={running}
            placeholder="http://localhost:3000"
            style={{
              fontFamily: MONO, fontSize: 11, padding: "5px 10px", borderRadius: 5,
              background: "#0c0c1c", border: "1px solid #16162a", color: "#b0b0c8",
              width: 220, outline: "none", opacity: running ? 0.4 : 1, transition: "border-color 0.15s",
            }}
            onFocus={e => (e.target.style.borderColor = "rgba(59,130,246,0.5)")}
            onBlur={e  => (e.target.style.borderColor = "#16162a")}
          />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontFamily: MONO, fontSize: 8, color: "#2a2a48", letterSpacing: "0.08em", textTransform: "uppercase" }}>API Server URL</span>
          <input
            value={apiUrl} onChange={e => setApiUrl(e.target.value)} disabled={running}
            placeholder="http://localhost:8000"
            style={{
              fontFamily: MONO, fontSize: 11, padding: "5px 10px", borderRadius: 5,
              background: "#0c0c1c", border: "1px solid #16162a", color: "#b0b0c8",
              width: 200, outline: "none", opacity: running ? 0.4 : 1, transition: "border-color 0.15s",
            }}
            onFocus={e => (e.target.style.borderColor = "rgba(167,139,250,0.5)")}
            onBlur={e  => (e.target.style.borderColor = "#16162a")}
          />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontFamily: MONO, fontSize: 8, color: "#2a2a48", letterSpacing: "0.08em", textTransform: "uppercase" }}>Proxy Port</span>
          <input
            value={proxyPort} onChange={e => setProxyPort(e.target.value)} disabled={running}
            placeholder="9000"
            style={{
              fontFamily: MONO, fontSize: 11, padding: "5px 10px", borderRadius: 5,
              background: "#0c0c1c", border: "1px solid #16162a", color: "#b0b0c8",
              width: 72, outline: "none", opacity: running ? 0.4 : 1, transition: "border-color 0.15s",
            }}
            onFocus={e => (e.target.style.borderColor = "rgba(59,130,246,0.5)")}
            onBlur={e  => (e.target.style.borderColor = "#16162a")}
          />
        </div>

        {/* Start / Stop */}
        {!running ? (
          <button onClick={handleStart} style={{
            display: "flex", alignItems: "center", gap: 6,
            padding: "5px 14px", borderRadius: 5, cursor: "pointer", border: "none",
            background: "#1d4ed8", color: "#fff", fontSize: 11, fontWeight: 500,
            transition: "background 0.15s",
          }}
            onMouseEnter={e => (e.currentTarget.style.background = "#2563eb")}
            onMouseLeave={e => (e.currentTarget.style.background = "#1d4ed8")}
          >
            <span style={{ width: 5, height: 5, borderRadius: "50%", background: "rgba(255,255,255,0.5)" }} />
            Start
          </button>
        ) : (
          <button onClick={handleStop} style={{
            display: "flex", alignItems: "center", gap: 6,
            padding: "5px 14px", borderRadius: 5, cursor: "pointer",
            background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.2)",
            color: "#f87171", fontSize: 11, fontWeight: 500, transition: "all 0.15s",
          }}
            onMouseEnter={e => (e.currentTarget.style.background = "rgba(239,68,68,0.18)")}
            onMouseLeave={e => (e.currentTarget.style.background = "rgba(239,68,68,0.1)")}
          >
            <span style={{ width: 5, height: 5, borderRadius: 1, background: "#f87171" }} />
            Stop
          </button>
        )}

        {running && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "3px 10px", borderRadius: 5, background: "rgba(59,130,246,0.08)", border: "1px solid rgba(59,130,246,0.15)" }}>
            <span style={{ fontFamily: MONO, fontSize: 10, color: "#3a3a58" }}>Browse at</span>
            <a
              href={`http://localhost:${proxyPort}`}
              target="_blank"
              rel="noreferrer"
              style={{ fontFamily: MONO, fontSize: 10, color: "#60a5fa", textDecoration: "none", fontWeight: 600 }}
              onMouseEnter={e => (e.currentTarget.style.textDecoration = "underline")}
              onMouseLeave={e => (e.currentTarget.style.textDecoration = "none")}
            >
              localhost:{proxyPort}
            </a>
            <CopyBtn text={`http://localhost:${proxyPort}`} />
          </div>
        )}

        <div style={{ flex: 1 }} />

        {requests.length > 0 && (
          <button
            onClick={() => { setRequests([]); setSelected(null); }}
            style={{
              fontFamily: MONO, fontSize: 10, padding: "4px 10px", borderRadius: 4, cursor: "pointer",
              background: "transparent", border: "1px solid #16162a", color: "#2e2e50",
              transition: "all 0.15s",
            }}
            onMouseEnter={e => { e.currentTarget.style.color = "#6060a0"; e.currentTarget.style.borderColor = "#2a2a50"; }}
            onMouseLeave={e => { e.currentTarget.style.color = "#2e2e50"; e.currentTarget.style.borderColor = "#16162a"; }}
          >
            Clear
          </button>
        )}
      </div>

      {/* ── Error bar ── */}
      {error && (
        <div style={{
          display: "flex", alignItems: "center", gap: 8,
          padding: "6px 16px", background: "rgba(127,29,29,0.3)",
          borderBottom: "1px solid rgba(153,27,27,0.3)",
          fontFamily: MONO, fontSize: 10, color: "#f87171", flexShrink: 0,
        }}>
          <span>⚠</span>
          <span style={{ flex: 1 }}>{error}</span>
          <button onClick={() => setError(null)} style={{ background: "none", border: "none", color: "#7f1d1d", cursor: "pointer", fontSize: 12 }}>✕</button>
        </div>
      )}

      {/* ── Panels ── */}
      <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>

        {/* ── Left: Request list ── */}
        <div style={{ width: 400, display: "flex", flexDirection: "column", borderRight: "1px solid #10102a", flexShrink: 0 }}>

          {/* Panel header */}
          <div style={{
            display: "flex", alignItems: "center", gap: 8, padding: "6px 12px",
            borderBottom: "1px solid #10102a", background: "#08081a", flexShrink: 0,
          }}>
            <span style={{ fontFamily: MONO, fontSize: 9, fontWeight: 600, color: "#2a2a48", letterSpacing: "0.1em", textTransform: "uppercase" }}>Requests</span>
            {requests.length > 0 && (
              <span style={{
                fontFamily: MONO, fontSize: 9, color: "#2e2e50",
                background: "#12122a", padding: "1px 6px", borderRadius: 8,
              }}>{requests.length}</span>
            )}
            <div style={{ flex: 1 }} />
            <input
              value={filter} onChange={e => setFilter(e.target.value)}
              placeholder="Filter…"
              style={{
                fontFamily: MONO, fontSize: 10, padding: "3px 8px", borderRadius: 4,
                background: "#0c0c1c", border: "1px solid #14142a", color: "#8080a0",
                width: 100, outline: "none",
              }}
              onFocus={e => (e.target.style.borderColor = "rgba(59,130,246,0.3)")}
              onBlur={e  => (e.target.style.borderColor = "#14142a")}
            />
          </div>

          {/* Rows */}
          <div style={{ flex: 1, overflowY: "auto" }}>
            {filtered.length === 0 ? (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%" }}>
                <ScannerIdle running={running} />
              </div>
            ) : (
              filtered.map(req => (
                <RequestRow
                  key={req.id} req={req}
                  selected={selected?.id === req.id}
                  isNew={newIds.has(req.id)}
                  onClick={() => { setSelected(req); setActiveTab("response"); }}
                />
              ))
            )}
          </div>
        </div>

        {/* ── Right: Detail ── */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", background: "#07070e" }}>
          {!selected ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%" }}>
              <span style={{ fontFamily: MONO, fontSize: 10, color: "#1a1a30" }}>Select a request to inspect</span>
            </div>
          ) : (
            <>
              {/* Summary bar */}
              <div style={{
                display: "flex", alignItems: "center", gap: 8,
                padding: "8px 16px", borderBottom: "1px solid #10102a",
                background: "#08081a", flexShrink: 0,
              }}>
                <MethodBadge method={selected.method} />
                <StatusBadge status={selected.status} />
                <span style={{
                  fontFamily: MONO, fontSize: 11, color: "#6060a0",
                  flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                }}>{selected.full_url}</span>
                <span style={{ fontFamily: MONO, fontSize: 10, color: "#2a2a48", flexShrink: 0 }}>{selected.duration_ms}ms</span>
                <CopyBtn text={selected.full_url} />
              </div>

              {/* Tabs */}
              <div style={{
                display: "flex", alignItems: "stretch",
                borderBottom: "1px solid #10102a", background: "#08081a", flexShrink: 0,
              }}>
                {(["response", "request"] as const).map(tab => (
                  <button key={tab} onClick={() => setActiveTab(tab)} style={{
                    padding: "8px 16px", fontSize: 11, fontWeight: 500, cursor: "pointer",
                    background: "none", border: "none", textTransform: "capitalize",
                    color: activeTab === tab ? "#60a5fa" : "#2e2e50",
                    borderBottom: activeTab === tab ? "1px solid #3b82f6" : "1px solid transparent",
                    transition: "color 0.15s", marginBottom: -1,
                  }}>
                    {tab}
                  </button>
                ))}
                <div style={{ flex: 1 }} />
                <span style={{ fontFamily: MONO, fontSize: 10, color: "#1e1e38", alignSelf: "center", paddingRight: 14 }}>
                  {formatTs(selected.timestamp)}
                </span>
              </div>

              {/* Content */}
              <div style={{ flex: 1, overflowY: "auto", padding: 16 }}>
                {activeTab === "response" ? (
                  <>
                    <Collapsible title="Response Headers" count={selected.response_headers.length}>
                      <HeadersGrid headers={selected.response_headers} />
                    </Collapsible>
                    <Collapsible title="Response Body" defaultOpen={!!selected.response_body}>
                      {selected.response_body
                        ? <RscDecoder body={selected.response_body} headers={selected.response_headers} />
                        : <span style={{ fontFamily: MONO, fontSize: 10, color: "#2a2a48" }}>No body</span>
                      }
                    </Collapsible>
                  </>
                ) : (
                  <>
                    <Collapsible title="Request Headers" count={selected.request_headers.length}>
                      <HeadersGrid headers={selected.request_headers} />
                    </Collapsible>
                    <Collapsible title="Request Body" defaultOpen={!!selected.request_body}>
                      {selected.request_body
                        ? <BodyBlock body={selected.request_body} />
                        : <span style={{ fontFamily: MONO, fontSize: 10, color: "#2a2a48" }}>No body</span>
                      }
                    </Collapsible>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
