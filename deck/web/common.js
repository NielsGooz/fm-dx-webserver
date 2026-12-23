/** Small helpers that every page uses. */
export const $ = (selector, root = document) => root.querySelector(selector);

/** Makes an element. Text goes in as text, never as HTML. */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked" || k === "selected") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

/** Changes the page only when the text really changed. */
export const text = (el, value) => void (el.textContent !== String(value) && (el.textContent = value));

export const socketUrl = (name) => Object.assign(new URL(name, location.href), { protocol: location.protocol === "https:" ? "wss:" : "ws:", search: "", hash: "" });

export const saved = {
  get: (key, otherwise) => localStorage.getItem(key) ?? otherwise,
  set: (key, value) => localStorage.setItem(key, value),
};

/** The themes of the original, as the colour of the lamp. The names and ids are theirs, so a saved choice still works. */
export const LAMPS = {
  theme1: ["Mint", "#58dbab"],
  theme2: ["Cappuccino", "#cbcaa5"],
  theme3: ["Nature", "#a9ff70"],
  theme4: ["Ocean", "#68f7ee"],
  theme5: ["Terminal", "#f5b642"],
  theme6: ["Nightlife", "#fa528d"],
  theme7: ["Blurple", "#9b88ff"],
  theme8: ["Construction", "#fcba03"],
  theme9: ["Amoled", "#cccccc"],
};

/** Loads the map once, and only for who opens it. */
export async function leaflet() {
  if (!window.L) {
    document.head.append(h("link", { rel: "stylesheet", href: "deck/lib/leaflet/leaflet.css" }));
    await new Promise((done, fail) => document.head.append(h("script", { src: "deck/lib/leaflet/leaflet.js", onload: done, onerror: fail })));
  }
  return window.L;
}
export const streets = (L) => L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' });

/**
 * Light behind reeded glass: the look of every graph that has a frequency from left to right.
 * value(from, to) gives the height of one reed, from 0 to 1. Both count from 0 at the left to 1 at the right.
 */
export function reeds(c, w, hi, dpr, lamp, value) {
  const n = Math.max(1, Math.round(w / (7 * dpr)));
  const wide = w / n;
  // One light for all. It is drawn 1 high and stretched to the height of each reed.
  const light = c.createLinearGradient(0, 0, 0, 1);
  for (const [at, colour] of [[0, `${lamp}00`], [0.28, `${lamp}90`], [0.6, lamp], [1, `${lamp}b0`]]) light.addColorStop(at, colour);
  for (let i = 0; i < n; i++) {
    const v = Math.min(1, Math.max(0, value(i / n, (i + 1) / n)));
    c.fillStyle = light;
    c.globalAlpha = 0.35 + 0.65 * v;
    const high = Math.max(3 * dpr, v * hi);
    c.save();
    c.transform(1, 0, 0, high, i * wide, hi - high);
    c.fillRect(0, 0, wide - 1.4 * dpr, 1);
    c.restore();
  }
  // The ribs of the glass: each one is dark at its edges and catches some light on the left.
  for (let i = 0; i < n; i++) {
    const rib = c.createLinearGradient(i * wide, 0, (i + 1) * wide, 0);
    for (const [at, colour] of [[0, "#0007"], [0.2, "#0000"], [0.3, "#ffffff0c"], [0.45, "#0000"], [0.75, "#0000"], [1, "#0007"]]) rib.addColorStop(at, colour);
    c.globalAlpha = 1;
    c.fillStyle = rib;
    c.fillRect(i * wide, 0, wide + 0.5, hi);
  }
}

let timer;
/** One message at a time, read out by screen readers. */
export function say(message, bad = false) {
  let el = $("#notice");
  if (!el) document.body.append((el = h("p", { id: "notice", class: "notice", role: "status" })));
  el.textContent = message;
  el.dataset.bad = bad;
  el.dataset.on = true;
  clearTimeout(timer);
  timer = setTimeout(() => delete el.dataset.on, 6000);
}

/** Sends the password. Gives back null when it is right, and otherwise the reason. */
export async function signIn(password) {
  try {
    const r = await fetch("login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
    return r.ok ? null : ((await r.json()).message ?? "That did not work.");
  } catch {
    return "The server does not answer.";
  }
}

export async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    // The clipboard needs HTTPS. This old way also works without it.
    const el = h("textarea", { value, style: "position:fixed;opacity:0" });
    (document.querySelector("dialog[open]") ?? document.body).append(el);
    el.select();
    document.execCommand("copy");
    el.remove();
  }
  say(`Copied: ${value}`);
}

export const RED = "oklch(0.66 0.23 28)";
export const INK = "oklch(0.8 0.014 88)";

/** One bar made of lamps. From left to right, or from below to above. `tint` gives the colour of each, from 0 to 1 along the bar. */
export function ladder(c, x, y, w, hi, value, top, dpr, count, tint) {
  const up = hi > w;
  const step = (up ? hi : w) / count;
  for (let i = 0; i < count; i++) {
    const share = (i + 0.5) / count;
    const on = share <= value || (top > 0 && Math.floor(top * count - 1e-6) === i);
    c.fillStyle = tint(share);
    c.globalAlpha = on ? 1 : 0.13;
    if (up) c.fillRect(x, y + hi - (i + 1) * step, w, step - 2 * dpr);
    else c.fillRect(x + i * step, y, step - 2 * dpr, hi);
  }
  c.globalAlpha = 1;
}

/** An empty canvas in the size that it has on the screen, or nothing when it is not there. */
export function still(canvas) {
  const dpr = Math.min(devicePixelRatio, 2);
  const w = Math.round(canvas.clientWidth * dpr);
  const hi = Math.round(canvas.clientHeight * dpr);
  if (!w || !hi) return null;
  if (canvas.width !== w || canvas.height !== hi) [canvas.width, canvas.height] = [w, hi];
  const c = canvas.getContext("2d");
  c.clearRect(0, 0, w, hi);
  c.font = `${12 * dpr}px Archivo, sans-serif`;
  c.textBaseline = "alphabetic";
  return { c, w, hi, dpr };
}

/** Tells when someone starts and stops looking at an element: it is on the screen, and the page is in front. */
export function watch(el, changed) {
  let near = false;
  const tell = () => changed(near && !document.hidden);
  new IntersectionObserver((all) => {
    near = all.at(-1).isIntersecting;
    tell();
  }).observe(el);
  document.addEventListener("visibilitychange", tell);
}
