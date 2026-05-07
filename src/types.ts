export interface RequestLog {
  id: number;
  timestamp: number;
  method: string;
  path: string;
  full_url: string;
  source: "client" | "api";
  request_headers: [string, string][];
  request_body: string | null;
  status: number;
  response_headers: [string, string][];
  response_body: string | null;
  duration_ms: number;
}

export type ProxyStatus = "idle" | "running" | "error";
