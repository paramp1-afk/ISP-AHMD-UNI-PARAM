// The black site's behaviour: the hero drawing, scroll reveals, the figures counting up, the six explanations.
// Everything is visible without this script; it only adds motion.
const css = getComputedStyle(document.documentElement);
const FALLBACK = { "--brass": "#e0a24f", "--brass-hi": "#ffdf9e", "--brass-deep": "#94591f", "--alert": "#f0786b", "--ink-2": "#c9c3b8" };
const token = (n) => css.getPropertyValue(n).trim() || FALLBACK[n] || "sans-serif";
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

document.documentElement.classList.add("js");

// Safari runs this script without waiting for the stylesheet, and the drawings need its colours and sizes
const styles = document.querySelector('link[rel="stylesheet"][href$="club.css"]');
if (styles && !styles.sheet) await new Promise((go) => { for (const t of ["load", "error"]) styles.addEventListener(t, go, { once: true }); setTimeout(go, 4000); });

// one soft, still glow behind every page
const backdrop = document.createElement("div");
backdrop.className = "backdrop"; backdrop.setAttribute("aria-hidden", "true");
document.body.prepend(backdrop);

// phones: the links fold behind a menu button (without this script they stay visible as a scrolling row)
const menuBar = document.querySelector(".bar"), nav = menuBar?.querySelector(".links");
if (nav) {
  nav.id = "site-links";
  const toggle = document.createElement("button");
  toggle.type = "button"; toggle.className = "menu"; toggle.innerHTML = "<i></i><i></i>";
  toggle.setAttribute("aria-controls", nav.id);
  const setOpen = (open) => {
    menuBar.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  };
  setOpen(false);
  nav.before(toggle);
  toggle.addEventListener("click", () => setOpen(!menuBar.classList.contains("is-open")));
  nav.addEventListener("click", (e) => { if (e.target.closest("a")) setOpen(false); });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && menuBar.classList.contains("is-open")) { setOpen(false); toggle.focus(); } });
}

// the bar gets a backdrop once the page moves; a brass hairline shows how far down you are
const bar = document.querySelector(".bar");
const progress = document.getElementById("progress");
const onScroll = () => {
  bar && bar.classList.toggle("is-scrolled", scrollY > 24);
  if (progress) progress.style.transform = `scaleX(${Math.min(1, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight))})`;
};
addEventListener("scroll", onScroll, { passive: true }); onScroll();

// headings arrive word by word, each rising out of a mask
if (!reduced) document.querySelectorAll(".scene h2.display, .close h2").forEach((h) => {
  const words = h.textContent.trim().split(/\s+/); h.textContent = "";
  words.forEach((t, i) => { const w = document.createElement("span"), s = document.createElement("span"); w.className = "w"; s.textContent = t; s.style.setProperty("--wi", i); w.append(s); h.append(w, i < words.length - 1 ? " " : ""); });
});

// reveals: single blocks fade up, lists arrive one item after another
document.querySelectorAll("[data-stagger]").forEach((g) => [...g.children].forEach((c, i) => c.style.setProperty("--i", i)));
const seen = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add("is-in"); seen.unobserve(e.target); if (e.target.matches(".gap")) countUp(e.target); }
}, { threshold: 0.2 });
document.querySelectorAll("[data-reveal], [data-stagger], .gap").forEach((el) => (reduced ? (el.classList.add("is-in"), el.matches(".gap") && countUp(el, true)) : seen.observe(el)));

// the two figures: claimed and backed, from the sample run
function countUp(root, instant) {
  root.parentElement?.querySelectorAll("[data-pct]").forEach((el) => {
    const to = Number(el.dataset.pct);
    if (instant) { el.textContent = to; return; }
    const t0 = performance.now() + 500, step = (now) => { const k = Math.max(0, Math.min((now - t0) / 1400, 1)); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 4))); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
  root.querySelectorAll("[data-count]").forEach((el) => {
    const to = Number(el.dataset.count), fmt = (n) => "₹" + Math.round(n).toLocaleString("en-IN");
    if (instant) { el.textContent = fmt(to); return; }
    const t0 = performance.now(), dur = 1500;
    const step = (now) => { const k = Math.min((now - t0) / dur, 1), e = 1 - Math.pow(1 - k, 4); el.textContent = fmt(to * e); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}

// the six explanations: one open at a time
const buttons = [...document.querySelectorAll(".six button")];
buttons.forEach((b) => b.addEventListener("click", () => {
  const open = b.getAttribute("aria-expanded") === "true";
  buttons.forEach((x) => x.setAttribute("aria-expanded", "false"));
  b.setAttribute("aria-expanded", String(!open));
}));
buttons[0]?.setAttribute("aria-expanded", "true");

// the hero: six months of one sample borrower. Gold: what GSTR-2B backs. Red hatching: claimed, but backed by nobody.
const canvas = document.getElementById("stage");
if (canvas) {
  const ctx = canvas.getContext("2d");
  const claimed = [405, 418, 520, 640, 730, 855], backed = [398, 410, 425, 432, 438, 441];
  const max = Math.max(...claimed), n = claimed.length;
  const YAW = 0.46, SWING = 0.16, PITCH = 0.25, TURN = 32;   // one full turn every 32 seconds; the layout fits every angle
  let w = 0, h = 0, grow = reduced ? 1 : 0, mx = 0, mxTarget = 0, raf = 0, turn = 0, before = 0, visible = true, hatch = null;

  function draw() {
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    const gold = token("--brass"), goldHi = token("--brass-hi"), goldDeep = token("--brass-deep"), alert = token("--alert"), ink2 = token("--ink-2");
    const span = Math.min(w * 0.96, 760), gap = span / n, bw = gap * 0.56;
    const rise = (span / 2) * PITCH;                                  // the furthest the row can climb, seen end on
    const floor = h - rise - 8, maxH = Math.max(60, floor - rise - 52);
    const yaw = YAW + turn + mx * SWING, ca = Math.cos(yaw), sa = Math.sin(yaw);
    const P = (x, y, z) => [w / 2 + x * ca + z * sa, floor + (-x * sa + z * ca) * PITCH - y];
    const path = (pts) => { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.closePath(); };
    // the walls facing the viewer, each with how much light it catches (from the right), so shading glides as the row turns
    const walls = (px, y0, y1) => {
      const a = px - bw / 2, b = px + bw / 2, r = bw / 2;
      return [[0, 1, a, r, b, r], [1, 0, b, r, b, -r], [0, -1, b, -r, a, -r], [-1, 0, a, -r, a, r]]
        .filter(([nx, nz]) => -nx * sa + nz * ca > 0.001)
        .map(([nx, nz, x0, z0, x1, z1]) => ({ lit: 0.5 + 0.5 * (nx * ca + nz * sa), pts: [P(x0, y0, z0), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z0)] }));
    };
    const lid = (px, y) => { const a = px - bw / 2, b = px + bw / 2, r = bw / 2; return [P(a, y, r), P(b, y, r), P(b, y, -r), P(a, y, -r)]; };
    const labels = [];
    const order = [...Array(n).keys()]; if (sa > 0) order.reverse();   // back to front
    for (const i of order) {
      const ease = Math.max(0, Math.min(1, grow * 1.5 - i * 0.1)), e = 1 - Math.pow(1 - ease, 4);
      const hc = (claimed[i] / max) * maxH * e, hb = (backed[i] / max) * maxH * e, px = (i - (n - 1) / 2) * gap, last = i === n - 1;
      for (const { lit, pts } of walls(px, 0, hb)) {
        ctx.globalAlpha = 1; ctx.fillStyle = goldDeep; path(pts); ctx.fill();
        const g = ctx.createLinearGradient(0, pts[2][1], 0, pts[0][1]); g.addColorStop(0, gold); g.addColorStop(1, goldDeep);
        ctx.globalAlpha = lit; ctx.fillStyle = g; ctx.fill();
      }
      ctx.globalAlpha = 1; ctx.fillStyle = goldHi; path(lid(px, hb)); ctx.fill();
      if (hc > hb + 1) {
        ctx.strokeStyle = alert; ctx.lineWidth = 1; ctx.lineJoin = "round";
        for (const { lit, pts } of walls(px, hb, hc)) {
          path(pts);
          ctx.globalAlpha = 0.18; ctx.fillStyle = alert; ctx.fill();
          ctx.globalAlpha = lit * (last ? 0.75 : 0.5); ctx.fillStyle = hatch; ctx.fill();
          ctx.globalAlpha = last ? 1 : 0.7; ctx.stroke();
        }
        path(lid(px, hc)); ctx.globalAlpha = 0.34; ctx.fillStyle = alert; ctx.fill(); ctx.globalAlpha = last ? 1 : 0.7; ctx.stroke();
      }
      labels.push({ i, last, ease, head: P(px, hc, 0) });
    }
    // seen end on, the towers line up behind each other: the smaller figures fade out there and only the headline one stays
    const side = w < 300 ? 0 : Math.max(0, Math.min(1, (Math.abs(ca) - 0.55) / 0.2));   // too narrow for six figures: headline only
    ctx.textAlign = "center"; ctx.textBaseline = "bottom";
    for (const { i, last, ease, head } of labels) {
      const pct = Math.round((claimed[i] / backed[i] - 1) * 100);
      ctx.globalAlpha = Math.max(0, (ease - 0.8) / 0.2) * (last ? 1 : side);
      ctx.fillStyle = last ? alert : ink2;
      ctx.font = last ? `800 ${Math.round(Math.min(34, Math.max(26, w * 0.055)))}px ${token("--font-display")}` : `500 14px ${token("--font-body")}`;
      const half = ctx.measureText(`+${pct}%`).width / 2 + 2;            // never past the edge of the drawing
      ctx.fillText(`+${pct}%`, Math.max(half, Math.min(w - half, head[0])), head[1] - bw * PITCH * 0.7 - 8);
    }
    ctx.globalAlpha = 1;
  }
  const resize = () => {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const t = document.createElement("canvas"); t.width = t.height = 8;
    const x = t.getContext("2d"); x.strokeStyle = token("--alert"); x.lineWidth = 1.2;
    x.beginPath(); x.moveTo(-2, 10); x.lineTo(10, -2); x.moveTo(-2, 2); x.lineTo(2, -2); x.moveTo(6, 10); x.lineTo(10, 6); x.stroke();
    hatch = ctx.createPattern(t, "repeat");
    draw();
  };
  // turns slowly while on screen, rests when scrolled away
  const frame = (now) => {
    const dt = Math.min(50, now - (before || now)) / 1000; before = now;
    grow = Math.min(1, grow + dt * 0.66);
    turn = (turn + (dt * Math.PI * 2) / TURN) % (Math.PI * 2);
    mx += (mxTarget - mx) * 0.07;
    draw();
    raf = visible ? requestAnimationFrame(frame) : 0;
  };
  const wake = () => { if (!raf && visible) { before = 0; raf = requestAnimationFrame(frame); } };
  new ResizeObserver(resize).observe(canvas); resize();
  document.fonts?.ready.then(draw);
  if (!reduced) {
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }).observe(canvas);
    addEventListener("pointermove", (e) => { mxTarget = e.clientX / innerWidth - 0.5; }, { passive: true });
    wake();
  }
}

// the closing piece: gold dust that settles into a shape, parts around the pointer and flows into the next shape on a click.
// Three shapes: a rupee sign, the logo, a tick.
const dust = document.getElementById("dust");
if (dust) {
  const cv = dust.querySelector("canvas"), ctx = cv.getContext("2d"), N = innerWidth < 640 ? 1500 : 2600;
  const inks = [token("--brass-hi"), token("--brass"), token("--brass-deep")];
  const names = ["a rupee sign", "the LedgerLens logo", "a tick"];
  // each shape is painted small and off screen, then its painted pixels become places for particles (0 to 1, centred on 0)
  const S = 240;
  const inkOf = (r, g, b) => (g < 128 ? 2 : r < 128 ? 0 : b < 128 ? 1 : -1);   // white: any gold
  const sample = (paint) => {
    const c = document.createElement("canvas"); c.width = c.height = S;
    const g = c.getContext("2d", { willReadFrequently: true }); g.lineCap = g.lineJoin = "round"; g.strokeStyle = g.fillStyle = "#fff"; paint(g);
    const px = g.getImageData(0, 0, S, S).data, spots = [];
    for (let y = 0; y < S; y += 2) for (let x = 0; x < S; x += 2) { const k = (y * S + x) * 4; if (px[k + 3] > 128) spots.push([x / S - 0.5, y / S - 0.5, inkOf(px[k], px[k + 1], px[k + 2])]); }
    return Array.from({ length: N }, () => { const p = spots[Math.floor(Math.random() * spots.length)]; return [p[0] + (Math.random() - 0.5) / 110, p[1] + (Math.random() - 0.5) / 110, p[2]]; });
  };
  const shapes = [
    (g) => { g.lineWidth = 17; g.beginPath(); g.moveTo(66, 46); g.lineTo(176, 46); g.moveTo(66, 88); g.lineTo(176, 88); g.moveTo(66, 46); g.lineTo(98, 46); g.bezierCurveTo(160, 46, 160, 130, 98, 130); g.lineTo(70, 130); g.lineTo(148, 204); g.stroke(); },
    (g) => { // the logo: three gold panels, each cut clear of the one in front. Blue, yellow and cyan stand for the deep, mid and light gold
      const panel = (x, y, color) => {
        g.globalCompositeOperation = "destination-out"; g.beginPath(); g.roundRect(x - 6, y - 6, 134, 134, 40); g.fill();
        g.globalCompositeOperation = "source-over"; g.fillStyle = color; g.beginPath(); g.roundRect(x, y, 122, 122, 35); g.fill();
      };
      panel(100, 18, "#00f"); panel(59, 59, "#ff0"); panel(18, 100, "#0ff"); },
    (g) => { g.lineWidth = 10; g.beginPath(); g.arc(120, 120, 88, 0, 7); g.stroke(); g.lineWidth = 20; g.beginPath(); g.moveTo(78, 124); g.lineTo(108, 154); g.lineTo(164, 90); g.stroke(); },
  ].map(sample);
  const dots = Array.from({ length: N }, () => {
    const a = Math.random() * Math.PI * 2, r = 0.2 + Math.random() * 0.5;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r, vx: 0, vy: 0, z: Math.random() - 0.5, s: 0.7 + Math.random() * 1.3, ink: Math.random() < 0.3 ? 0 : Math.random() < 0.75 ? 1 : 2, k: 0.012 + Math.random() * 0.02, ph: Math.random() * 6.3 };
  });
  let w = 0, shape = 0, px = 9, py = 9, tilt = 0, tiltTo = 0, visible = false, raf = 0, since = 0, touched = false;
  const draw = (now) => {
    ctx.clearRect(0, 0, w, w);
    const to = shapes[shape], t = now / 1000, unit = w / 520;
    const groups = [[], [], []];
    tilt += (tiltTo - tilt) * 0.06;
    for (let i = 0; i < N; i++) {
      const d = dots[i], [gx, gy, own] = to[i];
      if (reduced) { d.x = gx; d.y = gy; }
      else {
        d.vx += (gx + Math.sin(t * 0.9 + d.ph) * 0.003 - d.x) * d.k; d.vy += (gy + Math.cos(t * 0.8 + d.ph) * 0.003 - d.y) * d.k;
        const dx = d.x - px, dy = d.y - py, q = dx * dx + dy * dy;
        if (q < 0.022) { const f = (1 - q / 0.022) * 0.0075 / (Math.sqrt(q) + 0.02); d.vx += dx * f; d.vy += dy * f; }
        d.vx *= 0.86; d.vy *= 0.86; d.x += d.vx; d.y += d.vy;
      }
      groups[own < 0 ? d.ink : own].push((0.5 + d.x + d.z * tilt * 0.16) * w, (0.5 + d.y) * w, d.s * unit * (1.1 + d.z * 0.5));
    }
    groups.forEach((g, i) => { ctx.fillStyle = inks[i]; ctx.beginPath(); for (let j = 0; j < g.length; j += 3) { ctx.moveTo(g[j] + g[j + 2], g[j + 1]); ctx.arc(g[j], g[j + 1], g[j + 2], 0, 6.3); } ctx.fill(); });
  };
  const next = () => { shape = (shape + 1) % shapes.length; dust.setAttribute("aria-label", `Gold particles in the shape of ${names[shape]}. Press to change the shape.`); };
  const frame = (now) => {
    since ||= now;
    if (!touched && now - since > 6500) { next(); since = now; }   // changes by itself until someone clicks
    draw(now); raf = visible ? requestAnimationFrame(frame) : 0;
  };
  const size = () => { const dpr = Math.min(devicePixelRatio || 1, 2); w = cv.clientWidth; cv.width = cv.height = Math.round(w * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); draw(performance.now()); };
  new ResizeObserver(size).observe(cv); size();
  dust.addEventListener("click", () => { touched = true; next(); if (reduced) draw(0); });
  if (!reduced) {
    dust.addEventListener("pointermove", (e) => { const r = cv.getBoundingClientRect(); px = (e.clientX - r.left) / r.width - 0.5; py = (e.clientY - r.top) / r.height - 0.5; tiltTo = px; });
    for (const t of ["pointerleave", "pointercancel"]) dust.addEventListener(t, () => { px = py = 9; tiltTo = 0; });
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; since = 0; if (visible && !raf) raf = requestAnimationFrame(frame); }).observe(dust);
  }
}
