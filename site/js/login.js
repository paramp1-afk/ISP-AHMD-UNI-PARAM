// Google-only authentication through Supabase Auth.
import { configured, getClient } from "./auth.js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const button = document.getElementById("google-signin");
const help = document.getElementById("help");
const say = (message, error = false) => {
  help.textContent = message;
  help.classList.toggle("err", error);
};


const UNREACHABLE = "Can’t reach the sign-in service (supabase.co). Check your internet, turn off any VPN or content filter, or try another network such as a phone hotspot, then reload this page.";
// "no" only when the request fails outright (DNS, blocked, offline). A slow answer is not treated as down.
async function probe() {
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/health`, { headers: { apikey: SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(8000) });
    return r.status < 500;
  } catch (err) { return err?.name === "TimeoutError"; }
}
async function reachable() {
  if (await probe()) return true;
  await new Promise((r) => setTimeout(r, 1200)); // one retry, so a single hiccup never blocks sign-in
  return probe();
}

const hash = new URLSearchParams(location.hash.slice(1));
const query = new URLSearchParams(location.search);
const authError = hash.get("error_description") || query.get("error_description") || query.get("error");
if (authError) say(authError.replace(/\+/g, " "), true);

if (query.get("needed") && !authError) say("Please sign in to open that page.");

if (!configured) {
  button.disabled = true;
  say("Sign-in is not configured. Please contact the LedgerLens administrator.", true);
}

button.addEventListener("click", async () => {
  if (!configured) return;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  say("Checking the sign-in service…");
  try {
    if (!(await reachable())) throw new Error(UNREACHABLE);
    say("Redirecting to Google…");
    const client = await getClient();
    if (!client) throw new Error(UNREACHABLE);
    const redirectTo = new URL("index.html", location.href).href;
    const { error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo, queryParams: { prompt: "select_account" } },
    });
    if (error) throw error;
  } catch (err) {
    say(err.message || "Google sign-in could not be started.", true);
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
});

if (configured) reachable().then((ok) => { if (!ok) say(UNREACHABLE, true); });
