// POST /api/send-email  { to, subject, body }
// Sends one plain-text email through Resend. Only signed-in LedgerLens users may call it
// (their Supabase access token is checked), so this cannot be used as an open mail relay.
//
// Environment variables (set in Vercel, never in the repo):
//   RESEND_API_KEY   required. Without it this answers 503 and the page falls back to "approved, not sent".
//   MAIL_FROM        required. A sender on a domain verified in Resend, e.g. "LedgerLens <reminders@yourdomain.com>".
//   SUPABASE_URL, SUPABASE_ANON_KEY   optional; default to the public values the site already ships.
const SUPABASE_URL = process.env.SUPABASE_URL || "https://fxygmofitimyyotpsiac.supabase.co";
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_6c-zH_jZkairC_MM2UcvBA_QwfV6MXM";
const DAILY_LIMIT = 100; // per signed-in user, per server instance (best effort)
const sentToday = new Map();

module.exports = async function handler(req, res) {
  const fail = (code, error) => res.status(code).json({ error });
  if (req.method !== "POST") return fail(405, "POST only");
  if (!process.env.RESEND_API_KEY || !process.env.MAIL_FROM) return fail(503, "email sending is not configured on the server");

  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return fail(401, "sign in first");
  const who = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON_KEY, authorization: `Bearer ${token}` } });
  if (!who.ok) return fail(401, "your sign-in has expired; sign in again");
  const user = await who.json();
  if (!user.email) return fail(401, "no email on this account");

  const key = `${user.id}:${new Date().toISOString().slice(0, 10)}`;
  if ((sentToday.get(key) || 0) >= DAILY_LIMIT) return fail(429, "daily sending limit reached");

  const { to, subject, body, run_id, supplier_gstin } = req.body || {};
  if (typeof to !== "string" || !/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(to)) return fail(400, "one valid recipient address is required");
  if (typeof subject !== "string" || !subject.trim() || subject.length > 200 || /[\r\n]/.test(subject)) return fail(400, "subject is missing or too long");
  if (typeof body !== "string" || !body.trim() || body.length > 6000) return fail(400, "message is missing or too long");

  const out = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: process.env.MAIL_FROM,
      to: [to],
      reply_to: user.email,
      subject,
      text: `${body}\n\n--\nSent through LedgerLens on behalf of ${user.email}.`,
    }),
  });
  // Keep a record in the user's own account (row-level security limits it to them). A logging failure never blocks the send.
  const log = async (status, extra) => {
    try {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/sent_emails`, { method: "POST", headers: { apikey: SUPABASE_ANON_KEY, authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ run_id: /^[0-9a-f-]{36}$/i.test(run_id || "") ? run_id : null, supplier_gstin: typeof supplier_gstin === "string" ? supplier_gstin.slice(0, 15) : null, to_email: to, subject, body, status, ...extra }) });
      return r.ok;
    } catch { return false; }
  };
  if (!out.ok) { await log("failed", { error: `provider answered ${out.status}` }); return fail(502, "the mail provider rejected the message"); }
  const sent = await out.json().catch(() => ({}));
  const logged = await log("sent", { provider_id: sent.id || null });
  sentToday.set(key, (sentToday.get(key) || 0) + 1);
  return res.status(200).json({ ok: true, logged });
}
