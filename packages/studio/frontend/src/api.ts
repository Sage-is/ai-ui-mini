// Talks to the opencode sidecar the Tauri shell spawned. Uses the documented
// V2 HTTP API directly (fetch + SSE) to avoid SDK typing churn.
import { invoke } from "@tauri-apps/api/core"

export type ServerInfo = { url: string; username: string; password: string; studio: string; fork: string; bin: string; product: string }

let info: ServerInfo | null = null

export async function server(): Promise<ServerInfo> {
  if (!info) info = await invoke<ServerInfo>("studio_server")
  return info
}

function basic(s: ServerInfo) {
  return "Basic " + btoa(`${s.username}:${s.password}`)
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const s = await server()
  const r = await fetch(s.url + path, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: basic(s),
      "x-opencode-directory": s.studio,
      ...(init?.headers || {}),
    },
  })
  if (!r.ok) throw new Error(`${path} → ${r.status}`)
  if (r.status === 204) return undefined as T
  const j = await r.json()
  // V2 API wraps payloads as { location, data }; unwrap to the data.
  return (j && typeof j === "object" && "data" in j && "location" in j ? j.data : j) as T
}

export async function health(): Promise<boolean> {
  try {
    await api("/api/info")
    return true
  } catch {
    return false
  }
}

export async function waitReady(tries = 60): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if (await health()) return true
    await new Promise((r) => setTimeout(r, 500))
  }
  return false
}

export async function createSession(agent = "downes") {
  return api<{ id: string }>("/api/session", {
    method: "POST",
    body: JSON.stringify({ agent }),
  })
}

export async function sendPrompt(sessionID: string, prompt: string) {
  return api(`/api/session/${sessionID}/prompt`, {
    method: "POST",
    body: JSON.stringify({ text: prompt }),
  })
}

// ---- PTY: run the real opencode TUI in a terminal, stream to the webview ----

// Create a PTY that runs the BRANDED fork TUI (from source) in the studio.
// Running `opencode` off PATH would launch the stock, unbranded binary; the
// fork's index.ts carries the sage.is wordmark and downes agent. The studio
// path as the positional project makes the TUI operate there.
export async function createPty(resume = false): Promise<{ id: string; cmd: string }> {
  const s = await server()
  // Prefer the compiled binary (idles near 0% CPU); fall back to source.
  // `resume` continues the prior session when relaunching after a quit.
  // --server: the v2 TUI is always a client. Left alone it starts a shared
  // background server that outlives the window, and --standalone starts one on
  // a random port the sandbox refuses. Attach it to the engine we already run,
  // on the one loopback port launcher/downes.sb allows.
  const cont = ["--server", s.url, ...(resume ? ["--continue"] : [])]
  const spawn = s.bin
    ? { command: s.bin, args: [...cont, s.studio] }
    : { command: "bun", args: ["run", "--cwd", s.fork, "src/index.ts", ...cont, s.studio] }
  // Returned so a pane that keeps dying can name what it tried to run. A
  // respawn loop that cannot say the command is a loop nobody can debug.
  const cmd = [spawn.command, ...spawn.args].join(" ")
  const r = await api<{ id: string }>(
    `/api/pty?location[directory]=${encodeURIComponent(s.studio)}`,
    {
      method: "POST",
      body: JSON.stringify({
        ...spawn,
        cwd: s.studio,
        // PWD as well as cwd. The two are separate: setting a child's working
        // directory does not update PWD, and Node and Bun read PWD. A stale
        // one -- inherited from whatever shell launched the app -- is what made
        // the pane stat a path outside the studio and die on the sandbox.
        // opentui reads COLORTERM for truecolor; TERM is set by the pty core.
        env: { COLORTERM: "truecolor", PWD: s.studio, OPENCODE_PASSWORD: s.password },
      }),
    },
  )
  return { ...r, cmd }
}

// Single-use, ~60s ticket that lets the WebSocket upgrade skip Basic auth.
export async function connectToken(ptyID: string): Promise<string> {
  const s = await server()
  const r = await api<{ ticket: string }>(
    `/api/pty/${ptyID}/connect-token?location[directory]=${encodeURIComponent(s.studio)}`,
    { method: "POST", headers: { "x-opencode-ticket": "1" } },
  )
  return r.ticket
}

export async function ptyConnectUrl(ptyID: string, ticket: string, cursor = 0): Promise<string> {
  const s = await server()
  const ws = s.url.replace(/^http/, "ws")
  const dir = encodeURIComponent(s.studio)
  return `${ws}/api/pty/${ptyID}/connect?location[directory]=${dir}&cursor=${cursor}&ticket=${ticket}`
}

// Is the pty process still running? (false when the TUI has quit/crashed.)
export async function ptyAlive(ptyID: string): Promise<boolean> {
  const s = await server()
  try {
    const info = await api<any>(
      `/api/pty/${ptyID}?location[directory]=${encodeURIComponent(s.studio)}`,
    )
    return info?.status === "running"
  } catch {
    return false // 404 → pty gone
  }
}

// Out-of-band resize (not sent over the socket).
export async function resizePty(ptyID: string, cols: number, rows: number) {
  const s = await server()
  return api(`/api/pty/${ptyID}?location[directory]=${encodeURIComponent(s.studio)}`, {
    method: "PUT",
    body: JSON.stringify({ size: { cols, rows } }),
  })
}
