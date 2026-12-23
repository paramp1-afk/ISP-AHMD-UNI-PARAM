// Shared Supabase client. Every page imports this to show who is signed in.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

export const configured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let clientPromise = null;
export function getClient() {
  if (!configured) return Promise.resolve(null);
  clientPromise ??= import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm")
    .then(({ createClient }) => createClient(SUPABASE_URL, SUPABASE_ANON_KEY))
    .catch(() => null);
  return clientPromise;
}

// Fill the "who" slot in the bar: a sign-in link, or the signed-in email and a sign-out button.
export async function showWho() {
  const slot = document.querySelector("[data-who]");
  if (!slot) return;
  const client = await getClient();
  if (!client) return;
  const render = (session) => {
    slot.replaceChildren();
    if (!session) {
      const a = document.createElement("a");
      a.href = "login.html";
      a.textContent = "Sign in";
      slot.append(a);
      return;
    }
    const email = document.createElement("span");
    email.textContent = session.user.email + " ";
    const out = document.createElement("a");
    out.href = "#";
    out.textContent = "Sign out";
    out.addEventListener("click", async (e) => { e.preventDefault(); await client.auth.signOut(); });
    slot.append(email, out);
  };
  const { data } = await client.auth.getSession();
  render(data.session);
  client.auth.onAuthStateChange((_event, session) => render(session));
}

showWho();

// After sign-in, go back to the page the visitor first asked for (set by gate.js, valid for 10 minutes).
async function resumeNext() {
  let want = null;
  try { want = JSON.parse(localStorage.getItem("ll_next") || "null"); } catch { /* ignore */ }
  if (!want) return;
  if (Date.now() - want.t > 600_000 || !/^\/[^\/\\]/.test(want.p || "")) { localStorage.removeItem("ll_next"); return; }
  const client = await getClient();
  if (!client) return;
  const go = (session) => {
    if (!session) return;
    localStorage.removeItem("ll_next");
    if (want.p !== location.pathname + location.search) location.replace(want.p);
  };
  go((await client.auth.getSession()).data.session);
  client.auth.onAuthStateChange((_event, session) => go(session));
}
resumeNext();
