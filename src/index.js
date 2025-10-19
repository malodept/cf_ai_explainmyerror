// Cloudflare Worker + Durable Object with Workers AI (Llama 3.3).
// Endpoints:
//   GET  /           -> chat UI
//   POST /api/chat   -> { message, lang?, stack? } -> { reply, sessionId }
//   POST /api/clear  -> clears session history
//
// Memory: per-session chat stored in Durable Object (CHAT_SESSIONS).

/** @typedef {import('@cloudflare/workers-types').DurableObjectState} DurableObjectState */

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Route static UI
    if (request.method === "GET" && url.pathname === "/") {
      return new Response(uiHtml(env.APP_NAME), {
        headers: { "content-type": "text/html; charset=utf-8" }
      });
    }

    // API: chat
    if (request.method === "POST" && url.pathname === "/api/chat") {
      const { sessionId, body } = await getSessionAndBody(request);
      const stub = sessionStub(env, sessionId);
      const res = await stub.fetch("https://do/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body, model: env.MODEL })
      });
      const data = await res.json();
      return withSessionCookie(
        json(data),
        sessionId
      );
    }

    // API: clear memory
    if (request.method === "POST" && url.pathname === "/api/clear") {
      const { sessionId } = await getSessionAndBody(request);
      const stub = sessionStub(env, sessionId);
      await stub.fetch("https://do/clear", { method: "POST" });
      return withSessionCookie(json({ ok: true }), sessionId);
    }

    return new Response("Not found", { status: 404 });
  },

  // Durable Object class binding
  ChatSession
};

// ---------- Durable Object implementing memory + AI call ----------
export class ChatSession {
  /** @param {DurableObjectState} state */
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/chat") {
      const { body, model } = await request.json();
      const { message, lang, stack } = sanitizeBody(body);

      // Load history
      const history = (await this.state.storage.get("history")) || [];

      // Compose system prompt once
      const system = systemPrompt(lang);

      // Build LLM messages with short rolling window to control token use
      const messages = [
        { role: "system", content: system },
        ...history.slice(-10),
        {
          role: "user",
          content: composeUserContent(message, stack)
        }
      ];

      // Call Workers AI
      const { response } = await this.env.AI.run(model || "@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
        messages,
      });

      // Append to history
      const newHistory = [
        ...history,
        { role: "user", content: composeUserContent(message, stack) },
        { role: "assistant", content: response }
      ];
      await this.state.storage.put("history", newHistory);

      return json({ reply: response });
    }

    if (request.method === "POST" && url.pathname === "/clear") {
      await this.state.storage.delete("history");
      return json({ ok: true });
    }

    return new Response("DO route not found", { status: 404 });
  }
}

// ---------- Helpers ----------
function sessionStub(env, sessionId) {
  const id = env.CHAT_SESSIONS.idFromName(sessionId);
  return env.CHAT_SESSIONS.get(id);
}

async function getSessionAndBody(request) {
  const url = new URL(request.url);
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  let sessionId = cookies.sid || url.searchParams.get("sid");
  if (!sessionId) sessionId = crypto.randomUUID();
  let body = {};
  try {
    body = await request.json();
  } catch {}
  return { sessionId, body };
}

function withSessionCookie(resp, sessionId) {
  resp.headers.set(
    "Set-Cookie",
    `sid=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
  );
  return resp;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" }
  });
}

function parseCookies(header) {
  return Object.fromEntries(
    header.split(/;\s*/g).filter(Boolean).map(kv => {
      const idx = kv.indexOf("=");
      if (idx === -1) return [kv, ""];
      return [kv.slice(0, idx), decodeURIComponent(kv.slice(idx + 1))];
    })
  );
}

function sanitizeBody(b) {
  const message = (b?.message ?? "").toString().slice(0, 4000);
  const lang = (b?.lang ?? "en").toString().slice(0, 16);
  const stack = (b?.stack ?? "").toString().slice(0, 6000);
  return { message, lang, stack };
}

function composeUserContent(message, stack) {
  if (stack && stack.trim().length > 0) {
    return `Error:\n${message}\n\nStack or context:\n${stack}`;
  }
  return message;
}

function systemPrompt(lang) {
  // Compact, deterministic style with actionable steps.
  return (
`You are an AI debugging assistant that explains errors in concise steps.
Output language: ${lang}.
Rules:
- Identify the root cause first.
- Show a minimal reproducible snippet or command when useful.
- Propose 1–3 concrete fixes, each with exact code or shell lines.
- Add a quick checklist to verify the fix.
- If ambiguous, list likely causes with a short diagnostic tree.
Be precise, avoid fluff.`
  );
}

// ---------- Minimal UI page ----------
function uiHtml(appName) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${appName}</title>
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  :root { --bg:#0b0f14; --fg:#e6edf3; --muted:#9fb3c8; --card:#0f1620; --acc:#4fb3ff; }
  body { margin:0; background:var(--bg); color:var(--fg); font:14px/1.4 system-ui,Segoe UI,Roboto,Inter,sans-serif; }
  .wrap { max-width:820px; margin:0 auto; padding:24px 16px 56px; }
  h1 { font-size:18px; margin:8px 0 16px; color:var(--fg); }
  .card { background:var(--card); border:1px solid #1f2a38; border-radius:12px; padding:16px; }
  .row { display:flex; gap:8px; margin-top:8px; }
  textarea, input { width:100%; background:#0b121b; color:var(--fg); border:1px solid #1f2a38; border-radius:10px; padding:10px; }
  button { background:var(--acc); color:#001018; border:0; border-radius:10px; padding:10px 14px; font-weight:600; cursor:pointer; }
  button:disabled { opacity:.6; cursor:not-allowed; }
  .msg { white-space:pre-wrap; background:#0b121b; border:1px solid #1f2a38; border-radius:10px; padding:12px; margin:8px 0; }
  .muted { color:var(--muted); font-size:12px; }
  .actions { display:flex; gap:8px; align-items:center; justify-content:flex-end; margin-top:8px; }
</style>
</head>
<body>
  <div class="wrap">
    <h1>${appName}: explain code/data errors</h1>
    <div class="card">
      <label>Language (e.g., en, fr, es)</label>
      <input id="lang" value="en" />
      <label style="margin-top:8px;">Error message</label>
      <textarea id="message" rows="4" placeholder="Paste the error message..."></textarea>
      <label style="margin-top:8px;">Optional stack / context</label>
      <textarea id="stack" rows="6" placeholder="Paste stack trace, code snippet, or command..."></textarea>
      <div class="actions">
        <button id="clear">Clear Memory</button>
        <button id="send">Explain</button>
      </div>
    </div>
    <div id="out"></div>
    <p class="muted">Built on Cloudflare Workers AI (Llama 3.3) + Durable Objects. Memory persists per-session.</p>
  </div>
<script>
  const out = document.getElementById('out');
  const btn = document.getElementById('send');
  const clr = document.getElementById('clear');

  function add(role, text) {
    const el = document.createElement('div');
    el.className = 'msg';
    el.textContent = (role === 'user' ? 'You: ' : 'Assistant: ') + text;
    out.prepend(el);
  }

  btn.onclick = async () => {
    const message = document.getElementById('message').value.trim();
    const lang = document.getElementById('lang').value.trim() || 'en';
    const stack = document.getElementById('stack').value.trim();
    if (!message) return;
    add('user', message);
    btn.disabled = true;
    try {
      const r = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message, lang, stack })
      });
      const j = await r.json();
      add('assistant', j.reply || '(no reply)');
    } catch (e) {
      add('assistant', 'Error calling API: ' + e.message);
    } finally {
      btn.disabled = false;
    }
  };

  clr.onclick = async () => {
    clr.disabled = true;
    try {
      await fetch('/api/clear', { method: 'POST' });
      add('assistant', 'Memory cleared for this session.');
    } catch (e) {
      add('assistant', 'Error clearing memory: ' + e.message);
    } finally {
      clr.disabled = false;
    }
  };
</script>
</body>
</html>`;
}
