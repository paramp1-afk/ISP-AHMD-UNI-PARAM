// Vercel serverless function: the "get Claude's answer now" button posts the agent's evidence here.
// It checks the visitor is signed in, adds the fixed instructions, asks Claude and returns the answer text.
// The API key lives only in a server environment variable. Never in the browser or the repository.
// Providers are tried in this order: Claude (ANTHROPIC_API_KEY), Groq (GROQ_API_KEY, GROQ_API_KEY_2), Gemini (GEMINI_API_KEY, GEMINI_API_KEY_2).
// A provider that is busy, too small for the case or refused is skipped and the next one is tried.
const agent = require("./_agent.json");

const SUPABASE_URL = process.env.SUPABASE_URL || "https://fxygmofitimyyotpsiac.supabase.co";
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_6c-zH_jZkairC_MM2UcvBA_QwfV6MXM"; // the publishable key is public by design
const API_URL = process.env.ANTHROPIC_API_URL || "https://api.anthropic.com/v1/messages";
const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
const GROQ_URL = process.env.GROQ_API_URL || "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.1-flash-lite";
const REQUIRE_SIGNIN = process.env.REQUIRE_SIGNIN !== "0";
const MAX_MESSAGE = 80000;
const LIMIT = { count: Number(process.env.RATE_LIMIT_PER_HOUR || 12), windowMs: 3600_000 };
const ORIGINS = new Set([
  "https://isp-ahmd-uni-param-flame.vercel.app",
  "https://ispclaude24-maker.github.io",
  ...(process.env.EXTRA_ORIGINS ? process.env.EXTRA_ORIGINS.split(",") : []),
]);

const hits = new Map(); // best effort: one warm instance remembers recent callers
function limited(key) {
  const now = Date.now(), list = (hits.get(key) || []).filter((t) => now - t < LIMIT.windowMs);
  if (list.length >= LIMIT.count) { hits.set(key, list); return true; }
  list.push(now); hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < LIMIT.windowMs)) hits.delete(k);
  return false;
}

async function whoIs(authHeader) {
  const token = /^Bearer (.+)$/.exec(authHeader || "")?.[1];
  if (!token) return null;
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` } });
    if (!r.ok) return null;
    const u = await r.json();
    return u?.id ? { id: u.id } : null;
  } catch { return null; }
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin;
  const allowed = origin && (ORIGINS.has(origin) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin));
  if (allowed) { res.setHeader("Access-Control-Allow-Origin", origin); res.setHeader("Vary", "Origin"); }
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "method", message: "Use POST." });
  if (origin && !allowed) return res.status(403).json({ error: "origin", message: "This site may not use the endpoint." });

  const key = process.env.ANTHROPIC_API_KEY;
  const groqKeys = [process.env.GROQ_API_KEY, process.env.GROQ_API_KEY_2].filter(Boolean);
  const geminiKeys = [process.env.GEMINI_API_KEY, process.env.GEMINI_API_KEY_2].filter(Boolean);
  if (!key && !groqKeys.length && !geminiKeys.length) return res.status(503).json({ error: "not_configured", message: "Instant answers are not switched on yet. Use the free paste steps." });

  let user = null;
  if (REQUIRE_SIGNIN) {
    user = await whoIs(req.headers.authorization);
    if (!user) return res.status(401).json({ error: "signin", message: "Sign in to get instant answers." });
  }
  const caller = user?.id || req.headers["x-forwarded-for"] || "anon";
  if (limited(caller)) return res.status(429).json({ error: "rate", message: "Too many requests this hour. Try again later, or use the free paste steps." });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
  const message = body?.message;
  if (typeof message !== "string" || !message.trim()) return res.status(400).json({ error: "bad_request", message: "No evidence was sent." });
  if (message.length > MAX_MESSAGE) return res.status(413).json({ error: "too_big", message: "That case is too large to send. Trim the evidence and try again." });
  // only the agent's own evidence format is accepted, so this is not a general-purpose proxy
  if (!message.includes("<evidence_items>") || !message.includes("<known_patterns>") || !message.includes("<figures>"))
    return res.status(400).json({ error: "bad_request", message: "That is not a LedgerLens case." });

  const schema = JSON.stringify(agent.schema, null, 1);
  const user_message = `${message}\n\n${agent.pasteInstructions.replace("{schema}", schema)}`;
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 55_000);
  try {
    const claude = async () => {
      const r = await fetch(API_URL, { method: "POST", signal: ctl.signal,
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: MODEL, max_tokens: 8000, system: agent.system, messages: [{ role: "user", content: user_message }] }) });
      const d = await r.json().catch(() => null);
      if (!r.ok) return { status: r.status };
      if (d.stop_reason === "refusal") return { status: 200, fail: "refused" };
      if (d.stop_reason === "max_tokens") return { status: 200, fail: "cut_off" };
      return { status: 200, text: (d.content || []).filter((x) => x.type === "text").map((x) => x.text).join(""), model: d.model || MODEL };
    };
    const groq = (gk) => async () => {
      const r = await fetch(GROQ_URL, { method: "POST", signal: ctl.signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${gk}` },
        body: JSON.stringify({ model: GROQ_MODEL, max_tokens: 8000, temperature: 0, response_format: { type: "json_object" },
          messages: [{ role: "system", content: agent.system }, { role: "user", content: user_message }] }) });
      const d = await r.json().catch(() => null);
      if (!r.ok) return { status: r.status };
      const c = d?.choices?.[0];
      if (c?.finish_reason === "length") return { status: 200, fail: "cut_off" };
      return { status: 200, text: c?.message?.content || "", model: d?.model || GROQ_MODEL };
    };
    const gemini = (gk) => async () => {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, { method: "POST", signal: ctl.signal,
        headers: { "content-type": "application/json", "x-goog-api-key": gk },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: agent.system }] }, contents: [{ role: "user", parts: [{ text: user_message }] }],
          generationConfig: { maxOutputTokens: 8000, temperature: 0, responseMimeType: "application/json" } }) });
      const d = await r.json().catch(() => null);
      if (!r.ok) return { status: r.status };
      const c = d?.candidates?.[0];
      if (c?.finishReason === "MAX_TOKENS") return { status: 200, fail: "cut_off" };
      return { status: 200, text: (c?.content?.parts || []).map((x) => x.text || "").join(""), model: GEMINI_MODEL };
    };
    const chain = [
      ...(key ? [["claude", claude]] : []),
      ...groqKeys.map((gk, i) => [`groq${i + 1}`, groq(gk)]),
      ...geminiKeys.map((gk, i) => [`gemini${i + 1}`, gemini(gk)]),
    ];
    let last = { status: 502 };
    for (const [name, ask] of chain) {
      try { last = await ask(); } catch (e) { if (e?.name === "AbortError") throw e; last = { status: 502 }; }
      if (last.text && last.text.trim()) return res.status(200).json({ text: last.text, model: last.model });
      console.error(`${name} failed`, last.status, last.fail || "");
    }
    const msg = last.fail === "cut_off" ? "The answer was cut off. Try again, or use the free paste steps."
      : last.fail === "refused" ? "The model declined to analyse this case."
      : last.status === 429 || last.status === 529 ? "The AI is busy right now. Try again in a minute, or use the free paste steps."
      : last.status === 413 ? "That case is too large for the free models. Use the free paste steps."
      : last.status === 401 || last.status === 403 ? "The server's AI key was refused. Use the free paste steps and tell the site owner."
      : "The AI could not answer this time. Try again, or use the free paste steps.";
    return res.status(502).json({ error: "upstream", message: msg });
  } catch (err) {
    const timedOut = err?.name === "AbortError";
    return res.status(timedOut ? 504 : 502).json({ error: timedOut ? "timeout" : "network", message: timedOut ? "The AI took too long. Try again, or use the free paste steps." : "Could not reach the AI. Try again, or use the free paste steps." });
  } finally { clearTimeout(timer); }
};
