import { $, copy, h, LAMPS, saved, say, signIn, socketUrl, text } from "./common.js";
import { createGlass } from "./glass.js";
import { createMap } from "./map.js";
import { createMeters } from "./meters.js";
import { createMpx } from "./mpx.js";
import { createPresets } from "./presets.js";
import { createScan } from "./scan.js";
import { createPeek } from "./peek.js";
import { createSound } from "./sound.js";

const PTY = ["", "News", "Current affairs", "Information", "Sport", "Education", "Drama", "Culture", "Science", "Varied", "Pop music", "Rock music", "Easy listening", "Light classical", "Serious classical", "Other music", "Weather", "Finance", "Children's programmes", "Social affairs", "Religion", "Phone-in", "Travel", "Leisure", "Jazz music", "Country music", "National music", "Oldies music", "Folk music", "Documentary", "Alarm test", "Alarm"];
const PTY_USA = ["", "News", "Information", "Sports", "Talk", "Rock", "Classic rock", "Adult hits", "Soft rock", "Top 40", "Country", "Oldies", "Soft music", "Nostalgia", "Jazz", "Classical", "Rhythm and blues", "Soft rhythm and blues", "Language", "Religious music", "Religious talk", "Personality", "Public", "College", "Spanish talk", "Spanish music", "Hip hop", "", "", "Weather", "Emergency test", "Emergency"];
const UNITS = { dbf: ["dBf", 0], dbuv: ["dBµV", -11.25], dbm: ["dBm", -120] };
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

const asked = new URLSearchParams(location.search); // Links can choose a look, as with the original.
let info = { limit: null, presets: [], antennas: [], bandwidths: [] };
let data = null; // The last message of the tuner.

// ---------------------------------------------------------------- tuning

let socket;
let want = null; // In kHz: asked for, and not confirmed yet.
let before = null;
let sendAt = 0;
let sendTimer, giveUp;
const khz = () => want ?? Math.round((data?.freq ?? 87.5) * 1000);
const may = () => info.admin || (!info.adminLock && (!info.passwordLock || info.tune));

/** Every order to the tuner goes through here. The server bans whoever sends eight in 20 ms, so they go out at most 8 times a second. */
const orders = new Map();
const lately = {};
/** How a switch stands: what was asked in the last second, because the answer of the tuner is still on its way. Otherwise what the tuner says. */
const stands = (kind, now) => (Date.now() - (lately[kind]?.at ?? 0) < 1000 ? lately[kind].value : String(now));
function order(kind, line) {
  if (!may()) {
    say(info.adminLock ? "The owner locked the tuner for now." : "You need the password to use this tuner. Sign in under Settings.", true);
    return false;
  }
  if (socket?.readyState !== WebSocket.OPEN) {
    say("There is no connection with the server. Trying again.", true);
    return false;
  }
  lately[kind] = { value: line.slice(1), at: Date.now() };
  orders.set(kind, line); // A newer order of the same kind replaces the one that still waits.
  sendTimer ??= setTimeout(flush, Math.max(0, sendAt - Date.now()));
  return true;
}
function flush() {
  sendTimer = null;
  const [kind, line] = orders.entries().next().value ?? [];
  if (!kind) return;
  orders.delete(kind);
  if (socket?.readyState === WebSocket.OPEN) socket.send(line);
  sendAt = Date.now() + 125;
  if (orders.size) sendTimer = setTimeout(flush, 125);
}

function tune(to, direct = false) {
  to = Math.round(to);
  if (!data) return say("Still connecting. Try again in a moment."); // A step from a guess would move the tuner of everyone.
  if (!(to >= 100)) return;
  const [low, high] = info.limit ?? [0, Infinity];
  if (to < low * 1000 || to > high * 1000) return say(`This tuner goes from ${low} to ${high} MHz.`, true);
  const now = khz();
  if (!order("tune", `T${to}`)) return paintFrequency();
  if (direct && to !== now) before = now;
  want = to;
  clearTimeout(giveUp);
  giveUp = setTimeout(() => {
    if (want === null) return;
    want = null;
    paintFrequency();
    say("The tuner did not follow. Someone else may be tuning, or it has no connection.", true);
  }, 3000);
  paintFrequency();
}

/** The raster of each band, as the original has it: size of a step, and a frequency that is on it. */
const raster = (f) => (f < 1710 ? [9, 0] : f < 29600 ? [5, 0] : f >= 65900 && f < 74000 ? [30, 65900] : [100, 0]);
function step(n) {
  let f = khz();
  for (; n; n -= Math.sign(n)) {
    const [size, origin] = raster(n < 0 ? f - 1 : f);
    const past = (((f - origin) % size) + size) % size;
    f += n > 0 ? size - past : -(past || size);
  }
  tune(f);
}
const fine = (n) => tune(khz() + n * (khz() > 30000 ? 10 : 1));

/** Gives kHz. "985" is 98.5 and "1012" is 101.2, unless you type the point yourself. */
function parse(typed, manual) {
  const s = typed.trim().replace(",", ".").replace(/[^\d.]/g, "");
  if (manual || s.includes(".") || s.length < 3) return Math.round(Number(s) * 1000);
  const at = s.startsWith("10") ? 3 : 2;
  return Math.round(Number(`${s.slice(0, at)}.${s.slice(at)}`) * 1000);
}

// ---------------------------------------------------------------- live data

let wait = 500;
let quiet;
function connect() {
  socket = new WebSocket(socketUrl("text"));
  socket.onopen = () => {
    wait = 500;
    clearTimeout(quiet); // The timer of the lost connection would close this one too.
    quiet = setTimeout(lost, 5000);
  };
  socket.onmessage = (e) => {
    if (e.data === "KICK") return void setTimeout(() => (location.href = "403"), 500);
    data = JSON.parse(e.data);
    clearTimeout(quiet);
    delete document.body.dataset.lost;
    quiet = setTimeout(lost, 5000);
    if (Math.round(data.freq * 1000) === want) want = null;
    paint();
  };
  socket.onclose = () => {
    lost();
    setTimeout(connect, wait);
    wait = Math.min(wait * 2, 8000);
  };
}
function lost() {
  clearTimeout(quiet);
  // A connection can be dead without closing. After 20 seconds in total, start a new one.
  quiet = setTimeout(() => socket.close(), 15000);
  if (!document.body.dataset.lost) say(socket.readyState === WebSocket.OPEN ? "The tuner sends nothing. Waiting for it." : "The connection is lost. Trying again.", true);
  document.body.dataset.lost = true;
}

async function refresh() {
  try {
    const r = await fetch("deck-info", { cache: "no-store" });
    if (!r.ok) return;
    const fresh = await r.json();
    scan.tell();
    if (JSON.stringify(fresh) === JSON.stringify(info)) return;
    info = fresh;
    build();
  } catch {} // The socket tells about a lost connection.
}

// ---------------------------------------------------------------- what belongs to this receiver

const pick = (label, options, letter, id) => {
  const el = h("select", { id, onchange: () => order(id, `${letter}${el.value}`) }, options.map((o) => h("option", { value: o.value }, o.label)));
  return h("label", { class: "pick" }, h("span", {}, label), el);
};

function build() {
  document.title = info.name || "FM-DX Webserver";
  text($("#about-open"), info.name || "FM-DX");
  text($("#about-title"), info.name || "This receiver");
  $("#about-text").innerHTML = info.about; // Made by the server from the text of the owner, without their HTML.
  const facts = [["Tuner", info.deviceName], ["Contact", info.contact], ["Listening now", h("span", { id: "listeners" }, data?.users)], ["Tunes", info.limit && `${info.limit[0]} to ${info.limit[1]} MHz`], ["Clock there", h("span", { id: "clock" })]];
  $("#about-facts").replaceChildren(...facts.filter((f) => f[1]).flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]));

  const xdr = info.device === "xdr";
  const filters = xdr || info.device === "tef";
  const filter = (i) => Number(stands("filters", `${Number(data.eq)}${Number(data.ims)}`)[i]);
  const toggle = (id, label, title, press) => h("button", { class: "key", id, title, "aria-pressed": "false", onclick: () => data && press() }, label);
  $("#switches").replaceChildren(
    ...[
      toggle("mono", "Mono", "Less noise on a weak station", () => order("mono", `B${stands("mono", Number(data.stForced)) === "1" ? 0 : 1}`)),
      filters && toggle("eq", xdr ? "RF+" : "cEQ", xdr ? "5 dB more gain" : "Makes the bandwidth smaller when there is noise", () => order("filters", `G${filter(0) ? 0 : 1}${filter(1)}`)),
      filters && toggle("ims", xdr ? "IF+" : "iMS", xdr ? "6 dB more gain" : "Less distortion from reflections", () => order("filters", `G${filter(0)}${filter(1) ? 0 : 1}`)),
      info.bandwidths.length && pick("Bandwidth", info.bandwidths, "W", "bw"),
      info.antennas.length && pick("Antenna", info.antennas, "Z", "ant"),
      info.agc && pick("AGC", [{ value: 0, label: "Auto" }, { value: 1, label: "High" }, { value: 3, label: "Medium" }, { value: 2, label: "Low" }], "A", "agc"),
    ].filter(Boolean),
  );
  $("#presets").replaceChildren(...info.presets.map((f, i) => info.presets.indexOf(f) === i && h("button", { class: "key", title: `F${i + 1}`, onclick: () => tune(f * 1000, true) }, f.toFixed(digits(f)))).filter(Boolean));
  $("#chat-open").hidden = !info.chat;
  $("#map-open").hidden = !info.masts;
  mpx.from = info.mpx;
  if (info.scanned && info.scanned !== scan.found?.at) void scan.load();
  if (info.chat) chat();
  $("#units-field").hidden = info.device === "sdr";
  text($("#version"), `FM-DX Webserver ${info.version} by FMDX.org, with the Deck pages.`);
  const beside = location.pathname.endsWith("/experimental/"); // Then this device can have chosen these pages, and `off` forgets that.
  if (beside) Object.assign($("#old"), { href: "off", textContent: "Back to the original page" });
  $("#old").hidden = !beside && !info.plugins;
  $("#lock").hidden = !info.adminLock && !info.passwordLock;
  text($("#lock span"), info.adminLock ? "Only administrators can tune" : "Tuning needs a password");
  $("#lock").title = $("#lock span").textContent;
  document.body.dataset.may = may();
  document.body.style.setProperty("--photo", info.background && asked.get("disableBackground") !== "true" && saved.get("theme") !== "theme9" ? `url(${JSON.stringify(info.background)})` : "none");
  account();
  look();
  if (data) paint();
}

function account() {
  const box = $("#account");
  const key = [info.admin, info.tune, info.adminLock, info.passwordLock].join();
  if (box.dataset.key === key) return; // Someone may be typing a password.
  box.dataset.key = key;
  if (!info.tune) {
    const why = h("p", { role: "alert" });
    const pass = h("input", { type: "password", id: "password", autocomplete: "current-password", required: true });
    const send = async (e) => {
      e.preventDefault();
      const wrong = await signIn(pass.value);
      if (wrong) text(why, wrong);
      else location.reload(); // A socket knows its visitor from the moment it opened, so it has to open again.
    };
    return box.replaceChildren(h("form", { class: "sign", onsubmit: send }, h("label", { class: "field" }, "Password of this receiver", pass), h("button", { class: "key primary" }, "Sign in"), why));
  }
  const lock = (label, on, letter) => {
    const el = h("input", { type: "checkbox", role: "switch", checked: on, onchange: () => {
      socket.send(`w${letter}${el.checked ? 1 : 0}`);
      setTimeout(refresh, 300);
    } });
    return h("label", { class: "toggle" }, el, h("span", {}, label));
  };
  const leave = async () => {
    await fetch("logout");
    location.reload();
  };
  box.replaceChildren(
    h("p", {}, info.admin ? "You are signed in as administrator." : "You are signed in and can tune."),
    ...(info.admin ? [lock("Only administrators can tune", info.adminLock, "L")] : []),
    lock("Tuning needs the password", info.passwordLock, "T"),
    h("div", { class: "keys" }, info.admin && h("a", { class: "key", href: "setup" }, "Set up this receiver"), h("button", { class: "key", onclick: leave }, "Sign out")),
  );
}

// ---------------------------------------------------------------- painting

const shown = {};
/** Runs the painter only when the values behind it changed. */
function when(name, value, paint) {
  const key = JSON.stringify(value);
  if (shown[name] === key) return;
  shown[name] = key;
  paint();
}

/** Characters that came in with errors look fainter, as in the original. */
function letters(el, value, errors) {
  const e = (errors ?? "").split(",");
  el.replaceChildren(...[...value].map((c, i) => (Number(e[i]) > 0 ? h("i", { style: `opacity:${(0.72 - Math.min(10, e[i]) * 0.045).toFixed(2)}` }, c) : c)));
}

/** The band on the dial: the limits of the owner, or the band of this frequency. */
function band(mhz) {
  if (info.limit && mhz >= info.limit[0] && mhz <= info.limit[1]) return info.limit;
  return [[87.5, 108], [64, 87.5], [0.144, 0.52], [0.52, 1.71], [1.71, 30], [108, 137]].find(([a, b]) => mhz >= a && mhz <= b) ?? [Math.floor(mhz) - 5, Math.floor(mhz) + 5];
}
let scale = [87.5, 108];
const spell = (f) => (f / 1000).toFixed(digits(f / 1000));
const digits = (mhz) => (mhz < 30 ? 3 : Math.round(mhz * 1000) % 100 ? 2 : 1);

function paintDial() {
  const [a, b] = scale;
  const room = $("#dial").clientWidth / 58;
  const size = [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10].find((s) => (b - a) / s <= room) ?? 10;
  const at = (f) => `left:${(((f - a) / (b - a)) * 100).toFixed(3)}%`;
  const marks = [];
  for (let i = Math.ceil(a / size - 1e-9); i * size <= b + 1e-9; i++) {
    const f = i * size;
    const share = (f - a) / (b - a);
    if (share > 0.012 && share < 0.988) marks.push(h("span", { style: at(f), "data-at": share }, f.toFixed(size < 0.1 ? 2 : size < 1 ? 1 : 0)));
  }
  for (let i = Math.ceil((a / size) * 5 - 1e-9); (i * size) / 5 <= b + 1e-9; i++) marks.push(h("i", { style: at((i * size) / 5), class: i % 5 ? null : "long" }));
  const dots = (list, kind) => [...new Set(list)].filter((f) => f >= a && f <= b).map((f) => h("button", { class: kind, style: at(f), title: `${f.toFixed(digits(f))} MHz`, "aria-label": `Tune to ${f.toFixed(digits(f))}`, tabindex: -1, onclick: () => tune(f * 1000, true) }));
  marks.push(...dots((data?.af ?? []).map((f) => f / 1000), "af"), ...dots(info.presets, "preset"));
  $("#marks").replaceChildren(...marks);
}

function paintFrequency() {
  const mhz = khz() / 1000;
  const name = mhz.toFixed(digits(mhz));
  if (needle.held === null) text($("#freq"), name);
  $("#freq").dataset.wait = want !== null;
  scale = band(mhz);
  when("dial", [scale, info.presets, data?.af, $("#dial").clientWidth], paintDial);
  when("knob", [scale, mhz], () => {
    const wheel = $("#wheel");
    wheel.setAttribute("aria-valuemin", scale[0]);
    wheel.setAttribute("aria-valuemax", scale[1]);
    wheel.setAttribute("aria-valuenow", mhz);
    wheel.setAttribute("aria-valuetext", `${name} megahertz`);
    $("#want").placeholder = name;
  });
}

const unit = () => (info.device === "sdr" ? ["dB SNR", 0] : (UNITS[saved.get("signalUnit")] ?? UNITS.dbf));
/** Address of the logo, when the list of transmitters knows the station. */
const logo = (t) => (t?.tx?.length > 1 ? `deck-logo?${new URLSearchParams({ pi: t.pi, itu: t.itu, name: t.tx })}` : "");
const recent = [];
const past = []; // [time, signal, kHz]
const rds = listenRds();
const gauge = (id, share, words) => {
  $(id).style.setProperty("--v", Math.min(1, Math.max(0, share || 0)).toFixed(2));
  text($(`${id} dd`), words);
};

/** Counts the blocks of RDS that arrive whole. The server passes every group on as 16 characters, with ---- for a block with errors. */
function listenRds() {
  const FULL = 1187.5 / 26; // Blocks a second, in every country.
  const SPAN = 5000;
  let got = [];
  let since = performance.now();
  const connect = () => {
    const ws = new WebSocket(socketUrl("rdsspy"));
    ws.binaryType = "arraybuffer"; // The groups come as bytes, only a reset comes as text.
    ws.onmessage = ({ data }) => {
      if (typeof data === "string") return;
      for (const group of new TextDecoder().decode(data).match(/^[\dA-F-]{16}$/gim) ?? []) got.push([performance.now(), 4 - group.split("----").length + 1]);
    };
    ws.onclose = () => setTimeout(connect, 8000);
  };
  connect();
  return {
    start() {
      got = [];
      since = performance.now();
    },
    /** From 0 to 1, or null when it did not listen long enough. */
    good() {
      const now = performance.now();
      const from = Math.max(since, now - SPAN);
      if (now - from < 1500) return null;
      got = got.filter(([at]) => at >= from);
      return Math.min(1, got.reduce((n, [, whole]) => n + whole, 0) / (FULL * ((now - from) / 1000)));
    },
  };
}

function paint() {
  const d = data;
  paintFrequency();

  const on = Math.round(d.freq * 1000);
  if (past.at(-1)?.[2] !== on) {
    recent.length = 0; // The mean of two stations says nothing.
    rds.start();
  }
  recent.push(d.sig);
  if (recent.length > 8) recent.shift();
  past.push([performance.now(), d.sig, on]);
  while (past[0][0] < performance.now() - 61000) past.shift();
  const [name, shift] = unit();
  text($("#signal"), (recent.reduce((a, b) => a + b, 0) / recent.length + shift).toFixed(1));
  text($("#unit"), name);
  const top = parseFloat(d.sigTop ?? "");
  text($("#top"), Number.isFinite(top) ? (top + shift).toFixed(1) : "-");

  const [, same, next] = String(d.sigRaw ?? "").split(",").map((n) => parseInt(n, 10));
  for (const [id, n] of [["#same", same], ["#beside", next]]) {
    $(id).hidden = !(n >= 0 && n <= 100); // Not every tuner measures it.
    gauge(id, n / 100, `${n}%`);
  }
  gauge("#pilot", d.st && !d.stForced ? 1 : 0, d.stForced ? "Mono is on" : d.st ? "Heard" : "Not heard");
  const good = rds.good();
  gauge("#rds-good", good ?? 0, good === null ? "Listening" : good ? `${Math.round(good * 100)}%` : "None");

  const under = saved.get("psUnderscores") === "true";
  when("ps", [d.ps, d.ps_errors, under], () => {
    const ps = d.ps && d.ps !== "?" && d.ps.trim() ? d.ps : "";
    $("#ps").disabled = !ps;
    if (ps) letters($("#ps"), under ? ps.replace(/\s/g, "_") : ps, d.ps_errors);
    else $("#ps").replaceChildren("No name yet");
    fitName();
  });
  when("rt0", [d.rt0, d.rt0_errors], () => letters($("#rt0"), d.rt0 ?? "", d.rt0_errors));
  when("rt1", [d.rt1, d.rt1_errors], () => letters($("#rt1"), d.rt1 ?? "", d.rt1_errors));
  $("#rt").disabled = !d.rt0?.trim() && !d.rt1?.trim();
  when("pi", [d.pi, d.txInfo?.reg && d.txInfo.pi, d.freq, info.place], () => {
    const pi = $("#pi");
    const known = d.pi && d.pi !== "?";
    text(pi, known ? `PI ${d.pi}${d.txInfo?.reg && d.txInfo.pi !== d.pi ? ` (${d.txInfo.pi})` : ""}` : "");
    pi.style.opacity = 1 - (d.pi?.split("?").length - 1) * 0.2; // Not all of it is certain yet.
    pi.title = "Show this station on the FMDX map";
    if (known) pi.href = `https://maps.fmdx.org/#qth=${info.place ?? ""}&freq=${Number(d.freq) > 74 ? Number(d.freq).toFixed(1) : d.freq}&findPi=${d.pi}`;
    else pi.removeAttribute("href");
  });
  text($("#pty"), (info.rbds ? PTY_USA : PTY)[d.pty] ?? "");
  when("flag", [d.country_iso, d.country_name, d.ecc], () => {
    const known = !!d.country_iso && d.country_iso !== "UN";
    $("#flag").hidden = !known;
    if (known) $("#flag").src = `images/flags/${d.country_iso}.svg`;
    text($("#country"), known ? d.country_name : "");
    $("#country").title = known && d.ecc ? `ECC ${Number(d.ecc).toString(16).toUpperCase()}` : "";
  });

  const lamp = (id, lit) => ($(id).dataset.lit = !!lit);
  lamp("#stereo", d.st && !d.stForced);
  lamp("#rds", d.rds);
  lamp("#tp", d.tp);
  lamp("#ta", d.ta);
  lamp("#ms", d.ms === 0 || d.ms === 1);
  text($("#ms"), d.ms === 1 ? "Music" : d.ms === 0 ? "Speech" : "M/S");

  $("#mono")?.setAttribute("aria-pressed", !!d.stForced);
  $("#eq")?.setAttribute("aria-pressed", Number(d.eq) === 1);
  $("#ims")?.setAttribute("aria-pressed", Number(d.ims) === 1);
  const choose = (id, value) => {
    const el = $(id);
    if (el && el !== document.activeElement && value !== undefined && el.value !== String(value)) el.value = value;
  };
  // An XDR answers with the number of the filter, not with its width.
  choose("#bw", (info.bandwidths.find((b) => b.value2 !== undefined && Number(d.bw) < 500 && b.value2 === Number(d.bw)) ?? { value: Number(d.bw) }).value);
  choose("#ant", d.ant);
  choose("#agc", d.agc);

  text($("#listeners"), d.users);
  text($("#users"), d.users === 1 ? "1 listener" : `${d.users} listeners`);
  when("af", [d.af, on], () => {
    const list = d.af.filter((f) => f !== on).sort((a, b) => a - b);
    $("#af").replaceChildren(...(list.length ? list.map((f) => h("button", { class: "key", onclick: () => tune(f, true) }, (f / 1000).toFixed(1))) : [h("p", { class: "small" }, "This station names no other frequencies.")]));
  });
  when("station", d.freq, dropCover);
  when("song", [d.freq, d.rt0, d.rt1], findCover);
  when("logo", logo(d.txInfo), () => {
    $("#logo").hidden = true; // Shows itself when it is there.
    art();
    $("#logo").removeAttribute("src");
    if (logo(d.txInfo)) $("#logo").src = logo(d.txInfo);
  });
  when("preset", [on, d.ant], presets.mark);
  atlas.follow();
  when("tx", [d.txInfo, saved.get("imperialUnits"), info.fmlist], paintTransmitter);
}

/** Makes the name as large as its width allows. An M is three times as wide as an I, so it has to measure. */
function fitName() {
  const el = $("#ps");
  el.style.fontSize = "";
  const room = el.parentElement.clientWidth;
  if (el.scrollWidth > room) el.style.fontSize = `${Math.floor((parseFloat(getComputedStyle(el).fontSize) * room) / el.scrollWidth)}px`;
}

const far = (km) => (saved.get("imperialUnits") === "true" ? `${Math.round(km * 0.621371)} mi` : `${Math.round(km)} km`);
function paintTransmitter() {
  const t = data.txInfo;
  const known = t?.tx?.length > 1;
  $("#tx-copy").hidden = !known;
  $("#tx-log").hidden = !known || !info.fmlist;
  $("#tx-log").disabled = !(t?.dist > 150 && t?.dist < 4000);
  $("#tx-log").title = $("#tx-log").disabled ? "Only for stations between 150 and 4000 km away" : "Add this reception to the logbook of FMLIST";
  if (!known) return $("#tx").replaceChildren(h("p", { class: "small" }, "Appears when the station data matches a known transmitter."));
  const line = (x) => [`${x.city}, ${x.itu}`, `${x.erp} kW ${String(x.pol).toUpperCase()}`, far(x.dist), `${Math.round(x.azi)}°`].join(" · ");
  const others = (t.otherMatches ?? []).map((x) => ({ tx: x.station.replace("R.", "Radio "), city: x.name, itu: x.itu, erp: x.erp, pol: x.pol, dist: x.distanceKm, azi: x.azimuth }));
  $("#tx").replaceChildren(
    h("div", { class: "tx" }, h("i", { class: "compass", style: `--to:${Number(t.azi) || 0}deg`, "aria-hidden": "true" }), h("div", {}, h("b", {}, t.tx), h("span", {}, line(t)))),
    ...(others.length ? [h("details", {}, h("summary", {}, others.length === 1 ? "1 other possibility" : `${others.length} other possibilities`), h("ul", {}, others.map((x) => h("li", {}, h("b", {}, x.tx), h("span", {}, line(x))))))] : []),
  );
}

// ---------------------------------------------------------------- the meter

const SWEEP = 94;
const angle = (sig) => -SWEEP / 2 + (SWEEP * Math.min(104, Math.max(-2, sig))) / 100;
const polar = (deg, r) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [150 + r * Math.cos(a), 190 + r * Math.sin(a)].map((n) => n.toFixed(2)).join(" ");
};
function paintMeter() {
  const [name, shift] = unit();
  const marks = [];
  for (let v = Math.ceil(shift / 10) * 10; v <= 100 + shift; v += 10) {
    const a = angle(v - shift);
    const long = v % 20 === 0;
    const [x, y] = polar(a, 153).split(" ");
    marks.push(`<g class="vu-mark"><path d="M${polar(a, 128)} L${polar(a, long ? 143 : 136)}"/>${long ? `<text x="${x}" y="${y}" transform="rotate(${a} ${x} ${y})">${v}</text>` : ""}</g>`);
  }
  // Only numbers and fixed texts, nothing from outside.
  $("#meter").innerHTML = `
    <defs><radialGradient id="face" cx="50%" cy="104%" r="96%"><stop offset="0" stop-color="#fff6d8"/><stop offset=".5" stop-color="#f6dfa8"/><stop offset="1" stop-color="#b98e4c"/></radialGradient>
    <clipPath id="edge"><rect width="300" height="176" rx="9"/></clipPath></defs>
    <g clip-path="url(#edge)"><rect width="300" height="176" fill="#4a3f2d"/><rect class="vu-lamp" width="300" height="176" fill="url(#face)"/>
    <path class="vu-weak" d="M${polar(angle(0), 125)} A125 125 0 0 1 ${polar(angle(25), 125)}"/>
    <path class="vu-arc" d="M${polar(angle(0), 128)} A128 128 0 0 1 ${polar(angle(100), 128)}"/>${marks.join("")}
    <text x="150" y="116" class="vu-name">Signal</text><text x="150" y="135" class="vu-side">${name}</text>
    <g class="vu-hand" opacity=".22"><path d="M153 195 V49"/></g><g class="vu-hand"><path d="M150 190 V42"/></g>
    <path d="M110 176 a40 24 0 0 1 80 0z" fill="#17150f"/><path d="M0 0 H300 V30 Q150 62 0 78z" fill="#fff" opacity=".1"/></g>`;
}

let view = [20, 60];
/** A strip of paper that runs past a pen, as in a recorder. The same paper and ink as the meter beside it. */
function drawHistory(now) {
  const el = $("#history");
  const c = el.getContext("2d");
  const { width: w, height: hi } = el;
  const dpr = w / Math.max(1, el.clientWidth);
  c.clearRect(0, 0, w, hi);
  if (past.length < 2) return;
  const levels = past.map((p) => p[1]);
  const [low, high] = [Math.min(...levels), Math.max(...levels)];
  const half = Math.max(12, (high - low) / 2 + 4);
  view = [view[0] + ((low + high) / 2 - half - view[0]) * 0.12, view[1] + ((low + high) / 2 + half - view[1]) * 0.12];
  const right = w - 40 * dpr;
  const x = (t) => right - ((now - t) / 60000) * right;
  const y = (s) => hi - ((s - view[0]) / (view[1] - view[0])) * hi;
  const shift = unit()[1];
  const ink = "#2b2214";
  c.font = `640 ${13 * dpr}px Archivo, sans-serif`;
  c.textBaseline = "middle";
  c.fillStyle = ink;
  // The print on the paper: a line for every 5 seconds, which moves along, and one for every 10 dB.
  for (let t = Math.floor(now / 5000) * 5000; x(t) > 0; t -= 5000) {
    c.globalAlpha = t % 30000 ? 0.1 : 0.26;
    c.fillRect(x(t), 0, dpr, hi);
  }
  const step = view[1] - view[0] > 45 ? 20 : 10;
  for (let v = Math.ceil((view[0] + shift) / step) * step; v < view[1] + shift; v += step) {
    const at = y(v - shift);
    c.globalAlpha = 0.2;
    c.fillRect(0, at, right, dpr);
    c.globalAlpha = 1;
    if (at > 9 * dpr && at < hi - 9 * dpr) c.fillText(v, right + 13 * dpr, at);
  }
  // Where someone tuned, the paper says to what. The pen starts again there.
  c.font = `600 ${11.5 * dpr}px Archivo, sans-serif`;
  for (let i = past.length - 1, end = right; i > 0; i--) {
    if (past[i][2] === past[i - 1][2]) continue;
    const at = x(past[i][0]);
    c.globalAlpha = 0.5;
    for (let d = 0; d < hi; d += 6 * dpr) c.fillRect(at, d, dpr, 3 * dpr);
    const words = spell(past[i][2]);
    c.globalAlpha = 0.85;
    if (at + c.measureText(words).width + 8 * dpr < end) c.fillText(words, at + 5 * dpr, 10 * dpr);
    end = at;
  }
  c.globalAlpha = 1;
  c.beginPath();
  past.forEach(([t, s, f], i) => (i && f === past[i - 1][2] ? c.lineTo(x(t), y(s)) : c.moveTo(x(t), y(s))));
  c.strokeStyle = "#b3200f";
  c.lineWidth = 2 * dpr;
  c.lineJoin = c.lineCap = "round";
  c.stroke();
  // The pen.
  const tip = y(past.at(-1)[1]);
  c.fillStyle = "#17150f";
  c.beginPath();
  c.moveTo(right - 2 * dpr, tip);
  c.lineTo(right + 9 * dpr, tip - 4 * dpr);
  c.lineTo(right + 9 * dpr, tip + 4 * dpr);
  c.fill();
}

// ---------------------------------------------------------------- look

let lampCss = LAMPS.theme1[1];
let lampColour = [1, 0.6, 0.2];
function look() {
  const theme = [saved.get("theme"), asked.get("theme"), info.theme, "theme1"].find((t) => LAMPS[t]);
  lampCss = LAMPS[theme][1];
  lampColour = [1, 3, 5].map((i) => (parseInt(lampCss.slice(i, i + 2), 16) / 255) ** 1.6);
  document.documentElement.style.setProperty("--lamp", lampCss);
  $("#theme").value = theme;
  $("link[rel=icon]").href = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#15171b"/><path d="M10 44h44M14 38v6M22 34v10M30 38v6M38 34v10M46 38v6M54 34v10" stroke="${lampCss}" stroke-width="3" stroke-linecap="round"/><path d="M35 12v32" stroke="#ff4a2b" stroke-width="5" stroke-linecap="round"/></svg>`)}`;
  when("meter", unit(), paintMeter);
}

// ---------------------------------------------------------------- animation

const sound = createSound((state) => {
  const el = $("#listen");
  el.setAttribute("aria-pressed", state !== "off");
  el.dataset.state = state;
  peek.connect(); // The meters follow the sound that plays, or read along when none does.
  text($("span", el), { off: "Listen", connecting: "One moment", on: "Listening", lost: "Trying again" }[state]);
  if (state === "lost") say("The sound stopped. Trying again.", true);
});
const scan = createScan({
  tune,
  may,
  view: () => ({ scale, khz: khz(), lamp: lampCss, unit: unit()[0], shift: unit()[1], name: spell }),
  shine: (levels) => !!glass && (glass.band(levels), true),
});
/** The name, once every letter came in. 10 means that a letter did not come yet, and right after tuning the server knows nothing about the letters. Until then the name in the list of transmitters. */
const wholeName = (d) => (d.ps && d.ps !== "?" && d.ps_errors && !d.ps_errors.split(",").includes("10") ? d.ps.trim() : d.txInfo?.tx ?? "");
const presets = createPresets({
  now: () => data && { khz: Math.round(data.freq * 1000), ant: info.antennas.length ? String(data.ant) : "", name: wholeName(data), logo: $("#logo").hidden ? "" : $("#logo").getAttribute("src") },
  recall: (f, ant) => {
    if (data && ant !== "" && stands("ant", data.ant) !== ant && info.antennas.some((a) => String(a.value) === ant)) order("ant", `Z${ant}`);
    tune(f, true);
  },
  name: spell,
  antennas: () => info.antennas,
});
const atlas = createMap({ now: () => ({ khz: khz(), here: (info.place ?? []).map(parseFloat), id: data?.txInfo?.id }), tune, far, name: spell });
const peek = createPeek($("#sound"), () => sound.state === "off" || sound.state === "connecting");
const meters = createMeters({ ear: () => (sound.state === "on" ? sound : peek), lamp: () => lampCss });
const mpx = createMpx({ lamp: () => lampCss });
/** The sleeve next to the name: the cover of the song, with the logo as a sticker on it. Without a cover the logo has it alone. */
function art() {
  const [cover, badge] = [!$("#cover").hidden, !$("#logo").hidden];
  $("#art").hidden = !cover && !badge;
  $("#art").dataset.cover = cover;
  fitName(); // The name has less or more room now.
}
$("#logo").onload = ({ target }) => {
  target.hidden = false;
  target.dataset.plate = plateFor(target);
  art();
};
$("#cover").onload = () => {
  $("#cover").hidden = false;
  art();
};
/** Dark letters need a light plate, and light letters a dark one. */
function plateFor(img) {
  try {
    const c = new OffscreenCanvas(48, 48).getContext("2d");
    c.drawImage(img, 0, 0, 48, 48);
    const { data } = c.getImageData(0, 0, 48, 48);
    let [light, dark] = [0, 0];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const l = (data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11) / 255;
      if (l > 0.75) light++;
      else if (l < 0.35) dark++;
    }
    return dark > light ? "light" : "dark";
  } catch {
    return "light"; // An old browser. Most logos are made for paper.
  }
}
let askCover;
/** The text comes in pieces, so the page asks when it stands still. */
function findCover() {
  clearTimeout(askCover);
  askCover = setTimeout(async () => {
    const heard = [data.freq, data.rt0, data.rt1].join();
    const song = await fetch("deck-track").then((r) => (r.ok ? r.json() : null), () => null);
    if (heard !== [data.freq, data.rt0, data.rt1].join()) return; // Too late, the next question is on its way.
    const at = song?.cover ? `deck-cover/${song.cover}` : "";
    if (at === ($("#cover").getAttribute("src") ?? "")) return;
    dropCover();
    if (!at) return;
    $("#cover").alt = $("#cover").title = `${song.title}, ${song.artist}`;
    $("#cover").src = at;
  }, 2500);
}
function dropCover() {
  $("#cover").hidden = true;
  $("#cover").removeAttribute("src");
  art();
}
const glass = createGlass($("#light"), (a, b) => sound.glow(a, b));
const needle = { x: 0.5, v: 0, held: null };
const hand = { pos: 0, v: 0 };
const colour = [...lampColour];
let lit = 0;
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.033, Math.max(0, (now - last) / 1000));
  last = now;
  sound.listen();
  peek.listen(dt);
  when("follow", sound.state === "on" || peek.on, () => ($("#sound").dataset.on = sound.state === "on" || peek.on));
  const ease = 1 - Math.exp(-dt * 4);

  const goal = Math.min(1, Math.max(0, ((needle.held ?? khz() / 1000) - scale[0]) / (scale[1] - scale[0])));
  // A weighted needle: it glides and settles a little past the mark.
  const [pull, drag] = needle.held === null ? [120, 15] : [900, 60];
  needle.v += ((goal - needle.x) * pull - needle.v * drag) * dt;
  needle.x = calm ? goal : needle.x + needle.v * dt;
  const width = $("#glass").clientWidth;
  $("#needle").style.transform = `translateX(${(needle.x * width).toFixed(1)}px)`;
  for (const m of $("#marks").querySelectorAll("span")) m.style.setProperty("--near", Math.max(0, 1 - (Math.abs(m.dataset.at - needle.x) * width) / 90).toFixed(2));

  lit += ((!data || document.body.dataset.lost ? 0.15 : sound.state === "on" ? 1 : 0.62) - lit) * ease;
  for (let i = 0; i < 3; i++) colour[i] += (lampColour[i] - colour[i]) * ease;
  glass?.draw({ time: calm ? 0 : now / 1000, power: lit, needle: needle.x, onair: 0, lamp: colour, split: $("#plot").clientHeight / $("#window").clientHeight });

  // The hand of a real movement: quick, with a little overshoot.
  const sig = data?.sig ?? 0;
  for (let left = dt; left > 0; left -= 0.004) {
    const s = Math.min(left, 0.004);
    hand.v += (210 * (sig - hand.pos) - 23.8 * hand.v) * s;
    hand.pos += hand.v * s;
  }
  for (const el of $("#meter").querySelectorAll(".vu-hand")) el.style.transform = `rotate(${angle(hand.pos).toFixed(2)}deg)`;
  drawHistory(now);
  scan.draw();
  meters.draw(dt);
  mpx.draw();
}

// ---------------------------------------------------------------- controls

$("#listen").onclick = () => (sound.state === "off" ? sound.start() : sound.stop());

const volume = () => Number(saved.get("volume", 0.7));
function setVolume(v) {
  v = Math.min(1, Math.max(0, Math.round(v * 100) / 100));
  sound.volume = v;
  saved.set("volume", v);
  $("#volume").style.setProperty("--v", v);
  $("#volume").setAttribute("aria-valuenow", Math.round(v * 100));
  text($("#volume-text"), Math.round(v * 100));
}
{
  const el = $("#volume");
  let from = null;
  el.onpointerdown = (e) => {
    el.setPointerCapture(e.pointerId);
    from = { y: e.clientY, x: e.clientX, v: volume() };
  };
  el.onpointermove = (e) => from && setVolume(from.v + (from.y - e.clientY + e.clientX - from.x) / 220);
  el.onpointerup = el.onpointercancel = () => (from = null);
  el.onkeydown = (e) => {
    const by = { ArrowUp: 0.02, ArrowRight: 0.02, ArrowDown: -0.02, ArrowLeft: -0.02, PageUp: 0.1, PageDown: -0.1, Home: -1, End: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    setVolume(volume() + by);
  };
  const roll = (e) => {
    e.preventDefault();
    setVolume(volume() - Math.sign(e.deltaY) * 0.02);
  };
  el.addEventListener("wheel", roll, { passive: false });
}

/** Turns the knob by some clicks. There are 24 in a turn. */
const CLICK = 15;
let turned = 0;
function turn(n) {
  if (may()) $("#wheel").style.setProperty("--turn", `${(turned += n * CLICK)}deg`);
  step(n);
}
{
  const el = $("#wheel");
  let from = null;
  let pending = 0;
  const around = (e) => {
    const r = el.getBoundingClientRect();
    return (Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2) * 180) / Math.PI;
  };
  el.onpointerdown = (e) => {
    el.setPointerCapture(e.pointerId);
    from = around(e);
    pending = 0;
  };
  el.onpointermove = (e) => {
    if (from === null) return;
    const a = around(e);
    pending += ((a - from + 540) % 360) - 180;
    from = a;
    const n = Math.trunc(pending / CLICK);
    if (!n) return;
    pending -= n * CLICK;
    navigator.vibrate?.(4);
    turn(n);
  };
  el.onpointerup = el.onpointercancel = () => (from = null);
  let rolled = 0;
  const roll = (e) => {
    e.preventDefault();
    const n = -Math.sign(e.deltaY || e.deltaX);
    if (!n || performance.now() - rolled < 60) return;
    rolled = performance.now();
    if (e.shiftKey) fine(n);
    else if (e.ctrlKey) tune(khz() + n * 1000);
    else turn(n);
  };
  el.addEventListener("wheel", roll, { passive: false });
  $("#glass").addEventListener("wheel", roll, { passive: false });
  el.onkeydown = (e) => {
    if (e.key !== "PageUp" && e.key !== "PageDown") return;
    e.preventDefault();
    tune(khz() + (e.key === "PageUp" ? 1000 : -1000));
  };
  $("#up").onclick = () => turn(1);
  $("#down").onclick = () => turn(-1);
}
{
  const el = $("#dial");
  const at = (e) => {
    const r = el.getBoundingClientRect();
    const f = (scale[0] + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (scale[1] - scale[0])) * 1000;
    const [size, origin] = raster(f);
    return Math.min(scale[1], Math.max(scale[0], (Math.round((f - origin) / size) * size + origin) / 1000));
  };
  el.onpointerdown = (e) => {
    if (e.button || e.target.closest("button")) return;
    if (!may()) return void tune(khz()); // Only says why not.
    el.setPointerCapture(e.pointerId);
    needle.held = at(e);
  };
  el.onpointermove = (e) => {
    if (needle.held === null) return;
    needle.held = at(e);
    text($("#freq"), needle.held.toFixed(digits(needle.held)));
  };
  el.onpointerup = () => {
    if (needle.held === null) return;
    const to = needle.held;
    needle.held = null;
    tune(to * 1000, true);
  };
  el.onpointercancel = () => {
    needle.held = null;
    paintFrequency();
  };
}
$("#entry").onsubmit = (e) => {
  e.preventDefault();
  const el = $("#want");
  const to = parse(el.value, saved.get("extendedFreqRange") === "true");
  el.value = "";
  el.blur();
  if (to) tune(to, true);
};

// The number keys of an iPhone have no Enter, only a way to close them.
$("#want").onblur = (e) => e.target.value && matchMedia("(pointer: coarse)").matches && $("#entry").requestSubmit();
$("#freq").onclick = () => $("#want").focus();

$("#ps").onclick = () => copy(`${data.freq} - ${data.pi} | ${data.ps} [${$("#signal").textContent} ${$("#unit").textContent}]`);
$("#rt").onclick = () => copy(`[0] RT: ${data.rt0}\n[1] RT: ${data.rt1}`);
$("#tx-copy").onclick = () => {
  const t = data.txInfo;
  void copy(`${data.freq} - ${data.pi} | ${t.tx} [${t.city}, ${t.itu}] - ${far(t.dist)} | ${t.erp} kW`);
};
$("#tx-log").onclick = async () => {
  // Far stations come in by one of two ways, and only the listener knows which.
  let way = "";
  const recent = Date.now() - saved.get("fmlistLogTimestamp", 0) < 600000 && saved.get("fmlistLogChoice", "").split("type=")[1];
  if (data.txInfo.dist > 700 && recent) way = recent; // Someone who logs a series is asked once in ten minutes.
  else if (data.txInfo.dist > 700) {
    way = await new Promise((done) => {
      const box = h("dialog", { class: "sheet", onclose: () => (box.remove(), done(box.returnValue)) },
        h("form", { method: "dialog" }, h("h2", {}, "How did it get here?")),
        h("form", { method: "dialog", class: "keys" }, h("button", { class: "key", value: "tropo" }, "Tropo"), h("button", { class: "key", value: "sporadice" }, "Sporadic E"), h("button", { class: "key", value: "" }, "Cancel")));
      document.body.append(box);
      box.showModal();
    });
    if (!way) return;
    saved.set("fmlistLogChoice", `./log_fmlist?type=${way}`); // Same form as the original.
    saved.set("fmlistLogTimestamp", Date.now());
  }
  const r = await fetch(`log_fmlist${way && `?type=${way}`}`).catch(() => null);
  say(r ? (await r.text()) || "Logged." : "The server does not answer.", !r?.ok);
};

addEventListener("keydown", (e) => {
  // On many keyboards a bracket needs AltGr, which counts as Ctrl and Alt.
  if (e.defaultPrevented || ((e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) && !"[]".includes(e.key)) || $("dialog[open]") || !data) return;
  if (e.target.closest?.("input, select, textarea, #volume")) return;
  const acts = {
    ArrowRight: () => turn(1),
    ArrowLeft: () => turn(-1),
    ArrowUp: () => fine(1),
    ArrowDown: () => fine(-1),
    b: () => before && tune(before, true),
    r: () => tune(khz()),
    "[": () => presets.move(-1, khz()),
    "]": () => presets.move(1, khz()),
    Delete: () => {
      const i = info.antennas.findIndex((a) => String(a.value) === stands("ant", data.ant));
      if (info.antennas.length) order("ant", `Z${info.antennas[(i + 1) % info.antennas.length].value}`);
    },
  };
  info.presets.forEach((f, i) => (acts[`F${i + 1}`] = () => tune(f * 1000, true)));
  const act = acts[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (act) {
    e.preventDefault();
    act();
  } else if (/^\d$/.test(e.key)) $("#want").focus(); // The digit itself then lands in the field.
});

// ---------------------------------------------------------------- dialogs

for (const d of document.querySelectorAll("dialog")) d.addEventListener("click", (e) => e.target === d && d.close()); // A click beside it.
let clock;
$("#about-open").onclick = () => {
  $("#about").showModal();
  const tell = async () => {
    const t = await fetch("server_time").then((r) => r.json()).catch(() => null);
    if (t) text($("#clock"), new Date(t.serverTime).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: t.timeZone }));
  };
  void tell();
  clock = setInterval(tell, 10000);
};
$("#about").addEventListener("close", () => clearInterval(clock));
let pings;
$("#settings-open").onclick = () => {
  $("#settings").showModal();
  const ping = async () => {
    const from = performance.now();
    const ok = await fetch("ping", { cache: "no-store" }).then((r) => r.ok, () => false);
    text($("#ping"), ok ? `Answers in ${Math.round(performance.now() - from)} ms.` : "The server does not answer.");
  };
  void ping();
  pings = setInterval(ping, 5000);
};
$("#settings").addEventListener("close", () => clearInterval(pings));
$("#theme").append(...Object.entries(LAMPS).map(([id, [name]]) => h("option", { value: id }, name)));
$("#theme").onchange = (e) => {
  saved.set("theme", e.target.value);
  build(); // Amoled has no background picture.
};
if (!saved.get("signalUnit") && UNITS[asked.get("signalUnits")]) saved.set("signalUnit", asked.get("signalUnits"));
if (!saved.get("psUnderscores") && asked.get("psUnderscores")) saved.set("psUnderscores", asked.get("psUnderscores") === "true");
$("#units").value = UNITS[saved.get("signalUnit")] ? saved.get("signalUnit") : "dbf";
$("#units").onchange = (e) => {
  saved.set("signalUnit", e.target.value);
  look();
  if (data) paint();
};
for (const [id, key] of [["#manual", "extendedFreqRange"], ["#underscores", "psUnderscores"], ["#miles", "imperialUnits"]]) {
  $(id).checked = saved.get(key) === "true";
  $(id).onchange = (e) => {
    saved.set(key, e.target.checked);
    if (data) paint();
  };
}

// ---------------------------------------------------------------- chat

let talk = null;
function chat() {
  if (talk) return;
  const list = $("#messages");
  let admin = false;
  let unread = 0;
  const count = (n) => {
    unread = n;
    $("#unread").hidden = !n;
    text($("#unread"), n);
  };
  // The server sends names as HTML. This turns them back into text, without running anything.
  const plain = (s) => new DOMParser().parseFromString(s, "text/html").body.textContent;
  const open = () => {
    talk = new WebSocket(socketUrl("chat"));
    list.replaceChildren(); // The server sends the last fifty again.
    talk.onclose = () => setTimeout(open, 4000);
    talk.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === "clientIp") {
        admin = m.admin === true;
        $("#chat-clear").hidden = !admin;
        return;
      }
      if (m.type === "clear") return list.replaceChildren();
      if (m.type === "delete") return list.querySelector(`[data-id="${Number(m.id)}"]`)?.remove();
      if (m.message === undefined) return;
      const end = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
      const remove = () => talk.send(JSON.stringify({ type: "delete", id: m.id }));
      list.append(h("li", { "data-id": m.id }, h("time", {}, m.time.slice(11)), h("b", { title: admin ? m.ip : null, "data-admin": m.admin }, plain(m.nickname)), h("span", {}, m.message), admin && h("button", { class: "link", "aria-label": "Remove this message", onclick: remove }, "Remove")));
      if (end) list.scrollTop = list.scrollHeight;
      if (!m.history && !$("#chat").open) count(unread + 1);
    };
  };
  open();
  $("#chat-open").onclick = () => {
    $("#chat").showModal();
    count(0);
    list.scrollTop = list.scrollHeight;
    $("#message").focus();
  };
  $("#nick").value = saved.get("nickname") ?? `User ${Math.random().toString(36).slice(2, 7)}`;
  $("#nick").onchange = (e) => saved.set("nickname", e.target.value.trim());
  $("#chat-clear").onclick = () => confirm("Remove all messages for everyone?") && talk.send(JSON.stringify({ type: "clear" }));
  $("#chat-form").onsubmit = (e) => {
    e.preventDefault();
    const message = $("#message").value.trim();
    if (!message) return;
    if (talk.readyState !== WebSocket.OPEN) return say("The chat has no connection. Trying again.", true);
    talk.send(JSON.stringify({ nickname: $("#nick").value.trim() || "Anonymous", message }));
    $("#message").value = "";
  };
}

// ---------------------------------------------------------------- start

const fit = () => {
  const el = $("#history");
  const dpr = Math.min(devicePixelRatio, 2);
  el.width = Math.max(1, el.clientWidth * dpr);
  el.height = Math.max(1, el.clientHeight * dpr);
  if (data) paintFrequency();
};
new ResizeObserver(fit).observe($("#history"));
new ResizeObserver(fit).observe($("#dial"));
new ResizeObserver(fitName).observe($(".readout"));
void document.fonts.ready.then(fitName);
setVolume(volume());
look();
window.deck = { sound, parse, meters }; // For the tests.
await refresh();
connect();
setInterval(refresh, 10000);
requestAnimationFrame(frame);
