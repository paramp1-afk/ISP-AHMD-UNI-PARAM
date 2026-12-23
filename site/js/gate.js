// Sign-in gate. Pages that use the product load this; the home page does not.
// Signed out: the page stays hidden and the visitor is sent to the sign-in page, then brought back here.
// Signed in: the page is shown. Signing out (in any tab) sends the visitor back to sign in.
import { configured, getClient } from "./auth.js";

const login = new URL("../club/login.html", import.meta.url);

function toLogin() {
  try { localStorage.setItem("ll_next", JSON.stringify({ p: location.pathname + location.search, t: Date.now() })); } catch { /* private mode: they just land on the home page after signing in */ }
  login.searchParams.set("needed", "1");
  location.replace(login);
}

(async () => {
  const client = configured ? await getClient() : null;
  if (!client) return toLogin(); // can't check, so stay closed
  const { data } = await client.auth.getSession();
  if (!data.session) return toLogin();
  document.documentElement.classList.remove("gated");
  client.auth.onAuthStateChange((_event, session) => { if (!session) toLogin(); });
})();
