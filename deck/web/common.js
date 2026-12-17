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
