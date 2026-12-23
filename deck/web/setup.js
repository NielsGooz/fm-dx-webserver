import { $, h, LAMPS, leaflet, say, signIn, streets, text } from "./common.js";

let admin; // What the server knows, from /deck-admin.
let config; // The saved settings.
let changes = new Map(); // Path of a setting -> new value.

const read = (path) => path.split(".").reduce((o, k) => o?.[k], config);
const now = (path) => (changes.has(path) ? changes.get(path) : read(path));

// ---------------------------------------------------------------- the settings

const list = (...names) => names.map((label, i) => ({ value: String(i), label }));
const onOff = list("Off", "On");
const leave = list("Leave as it is", "Off", "On");
const tef = () => now("device") === "tef";
const xdr = () => now("device") === "xdr";
const network = () => now("xdrd.wirelessConnection");
const antennaNames = () => [1, 2, 3, 4].map((n) => now(`antennas.ant${n}.name`) || `Antenna ${n}`);
const is = (path) => () => !!now(path);

/** One setting: [path, label, options]. `type` is text, password, number, area, toggle or range. A list of `options` makes a menu. */
const CONNECTION = {
  title: "Address",
  about: "0.0.0.0 means: reachable on every address of this computer. Do not enter your public address here.",
  fields: [["webserver.webserverIp", "Address to listen on", { required: true }], ["webserver.webserverPort", "Port", { type: "number", min: 1, max: 65535, required: true }]],
};
const TUNER = [
  { title: "Tuner", fields: [["device", "Type", { options: () => admin.devices }]] },
  {
    title: "Connection",
    fields: [
      ["xdrd.wirelessConnection", "Over the network, or through xdrd", { type: "toggle" }],
      ["xdrd.comPort", "Serial port", { options: () => admin.ports, when: () => !network(), hint: "The USB cable of the tuner." }],
      ["xdrd.xdrdIp", "Address of the tuner or xdrd", { when: network, required: true, hint: "127.0.0.1 for xdrd on this computer." }],
      ["xdrd.xdrdPort", "Port", { type: "number", min: 1, max: 65535, when: network, required: true }],
      ["xdrd.xdrdPassword", "Password", { type: "password", when: network }],
    ],
  },
];
const SOUND = [
  {
    title: "Sound card",
    fields: [
      ["audio.audioDevice", "The tuner is connected to", { options: () => admin.sounds.map((s) => ({ value: s, label: s })) }],
      ["audio.audioChannels", "Channels", { options: () => [{ value: "2", label: "Stereo" }, { value: "1", label: "Mono" }] }],
      ["audio.audioBitrate", "Quality", { options: () => [64, 96, 128, 192, 256, 320].map((k) => ({ value: `${k}k`, label: `${k} kbit/s${k === 128 ? ", standard" : ""}` })) }],
    ],
  },
  {
    title: "Meters for pilot, RDS and MPX",
    about: "For a tuner that also gives the whole FM signal (MPX), on a second input that can take 192 kHz. The page then shows how many kHz the station uses.",
    fields: [
      ["mpx.device", "The MPX signal comes in on", { options: () => [{ value: "", label: "Nothing, no meters" }, ...admin.sounds.map((s) => ({ value: s, label: s }))] }],
      ["mpx.fullScale", "Loudest level of that input, in kHz", { type: "number", min: 1, max: 5000, required: true, when: is("mpx.device"), hint: "Tune to a strong station in stereo. Its pilot is mostly 6.8 kHz. Does the meter show half of that? Then double this number." }],
    ],
  },
  {
    title: "When the sound is not right",
    fields: [
      ["audio.audioBoost", "Louder", { type: "toggle", hint: "For a tuner with a weak output." }],
      ["audio.softwareMode", "ALSA software mode", { type: "toggle", hint: "Can help with a USB sound card on Linux." }],
      ["audio.ffmpeg", "Extra FFmpeg", { type: "toggle", hint: "Older way for Linux and macOS. Costs more processor time." }],
      ["audio.samplerateOffset", "Correction of the sample rate", { type: "number", min: -10, max: 10, hint: "In hertz. A little below 0 helps when the delay grows during a long time of listening." }],
    ],
  },
];
const ABOUT = { title: "Name", fields: [["identification.tunerName", "Name of this receiver", { max: 32, wide: true }], ["identification.tunerDesc", "About it", { type: "area", max: 255, wide: true, hint: "For example your antenna. You can use **bold**, *italic* and [a link](https://example.com)." }]] };
const LOCATION = { title: "Location", about: "Used to recognise transmitters, and to show how far away they are. Click on the map, or type it.", map: true, fields: [["identification.lat", "Latitude"], ["identification.lon", "Longitude"]] };
const LISTING = {
  title: "Public list",
  about: ["Puts this receiver, its location and the contact on ", h("a", { href: "https://servers.fmdx.org", target: "_blank", rel: "noopener" }, "servers.fmdx.org"), ". By doing so you accept their ", h("a", { href: "https://fmdx.org/projects/webserver.php#rules", target: "_blank", rel: "noopener" }, "rules"), "."],
  fields: [["identification.broadcastTuner", "Show on the public list", { type: "toggle" }], ["identification.contact", "Contact", { hint: "Everyone can read this." }], ["identification.proxyIp", "Public web address", { hint: "Only with a proxy or tunnel." }]],
};
const ACCESS = [["publicTuner", "Anyone may tune", { type: "toggle" }], ["lockToAdmin", "Only administrators may tune", { type: "toggle" }], ["password.tunePass", "Password to tune", { type: "password" }], ["password.adminPass", "Password of the administrator", { type: "password", required: true }]];
const FILTERS = (end, options) => [["ceq" + end, "cEQ", { options: () => options, when: tef }], ["ims" + end, "iMS", { options: () => options, when: tef }], ["ceq" + end, "RF+", { options: () => options, when: xdr }], ["ims" + end, "IF+", { options: () => options, when: xdr }]];

const PANELS = {
  overview: ["Overview", overview],
  tuner: ["Tuner", () => [
    ...TUNER.map(group),
    group({
      title: "Controls for listeners",
      fields: [
        ["bwSwitch", "Choose the bandwidth", { type: "toggle" }],
        ["si47xx.agcControl", "Choose the gain (AGC)", { type: "toggle", when: () => now("device") === "si47xx" }],
        ["autoShutdown", "Let the tuner sleep when nobody listens", { type: "toggle" }],
      ],
    }),
    group({ title: "Antennas", fields: [["antennas.enabled", "The tuner has an antenna switch", { type: "toggle" }], ...[1, 2, 3, 4].flatMap((n) => [[`antennas.ant${n}.enabled`, `Use input ${n}`, { type: "toggle", when: is("antennas.enabled") }], [`antennas.ant${n}.name`, `Name of input ${n}`, { when: is("antennas.enabled") }]])] }),
  ]],
  sound: ["Sound", () => SOUND.map(group)],
  reception: ["Frequencies", () => [
    group({ title: "Limits", fields: [["webserver.tuningLimit", "Listeners can only tune between two frequencies", { type: "toggle", wide: true }], ["webserver.tuningLowerLimit", "From, in MHz", { mhz: true, when: is("webserver.tuningLimit") }], ["webserver.tuningUpperLimit", "To, in MHz", { mhz: true, when: is("webserver.tuningLimit") }]] }),
    group({ title: "Presets", about: "In MHz. Listeners can also use F1 to F4.", fields: [0, 1, 2, 3].map((i) => [`webserver.presets.${i}`, `Preset ${i + 1}`, { mhz: true }]) }),
    group({
      title: "Station data",
      fields: [
        ["webserver.rdsMode", "American station types (RBDS)", { type: "toggle" }],
        ["webserver.rdsTimeout", "Clear old station data after", { type: "number", min: 0, hint: "In seconds. 0 keeps it." }],
        ["webserver.txIdAlgorithm", "Way to recognise transmitters", { options: () => list("Way 1", "Way 2", "Way 3"), hint: "Try another one when it often names the wrong transmitter." }],
      ],
    }),
  ]],
  start: ["Start and stop", () => [
    group({ title: "When the server starts", fields: [["rememberTuner", "Go on where it was", { type: "toggle", wide: true, hint: "Back to the last station, antenna, bandwidth, filters and mono, also when the tuner itself was off. What you choose below then counts only the first time, except the volume." }], ["audio.startupVolume", "Volume of the tuner", { type: "range" }], ...FILTERS("Startup", onOff), ["stereoStartup", "Sound", { options: () => list("Stereo", "Mono") }], ["antennaStartup", "Antenna", { options: () => list(...antennaNames()) }]] }),
    group({
      title: "When the last listener leaves",
      fields: [
        ["enableDefaultFreq", "Go back to one frequency", { type: "toggle" }],
        ["defaultFreq", "Frequency, in MHz", { mhz: true, when: is("enableDefaultFreq") }],
        ["bwAutoNoUsers", "Bandwidth", { options: () => list("Leave as it is", "Automatic") }],
        ...FILTERS("NoUsers", leave),
        ["stereoNoUsers", "Sound", { options: () => list("Leave as it is", "Stereo", "Mono") }],
        ["antennaNoUsers", "Antenna", { options: () => list("Leave as it is", ...antennaNames()) }],
        ["antennaNoUsersDelay", "Wait 15 seconds before the antenna changes", { type: "toggle" }],
      ],
    }),
  ]],
  about: ["Name and place", () => [group(ABOUT), group(LOCATION), group(LISTING)]],
  people: ["People", people],
  page: ["Page and address", () => [
    group({ title: "Look", fields: [["webserver.defaultTheme", "Lamp colour", { options: () => Object.entries(LAMPS).map(([value, [label]]) => ({ value, label })), hint: "Listeners can choose their own." }], ["webserver.bgImage", "Address of a background picture"]] }),
    group(CONNECTION),
  ]],
  extras: ["Extras", () => [
    group({ title: "FMLIST", about: "Listeners can add far receptions to the logbook of fmlist.org. The receiver has to be on the public list.", fields: [["extras.fmlistIntegration", "Offer the logbook", { type: "toggle" }], ["extras.fmlistAdminOnly", "Only with a password", { type: "toggle", when: is("extras.fmlistIntegration") }], ["extras.fmlistOmid", "Your FMLIST number (OMID)", { when: is("extras.fmlistIntegration"), hint: "Puts the receptions on your account." }]] }),
    group({
      title: "Tunnel",
      about: "Makes this receiver reachable without opening a port. FMDX.org gives a tunnel to its supporters, and others can run one too. Whoever runs it can see the traffic.",
      fields: [
        ["tunnel.enabled", "Use a tunnel", { type: "toggle" }],
        ["tunnel.community.enabled", "Not from FMDX.org", { type: "toggle", when: is("tunnel.enabled") }],
        ["tunnel.community.host", "Address of that tunnel", { when: () => now("tunnel.enabled") && now("tunnel.community.enabled") }],
        ["tunnel.region", "Region", { options: () => [{ value: "eu", label: "Europe" }, { value: "us", label: "Americas" }, { value: "sg", label: "Asia and Oceania" }], when: () => now("tunnel.enabled") && !now("tunnel.community.enabled") }],
        ["tunnel.username", "User name", { when: is("tunnel.enabled") }],
        ["tunnel.token", "Token", { type: "password", when: is("tunnel.enabled") }],
        ["tunnel.subdomain", "Subdomain", { when: is("tunnel.enabled") }],
        ["tunnel.lowLatencyMode", "Less delay, more traffic", { type: "toggle", when: is("tunnel.enabled") }],
      ],
    }),
    plugins(),
  ]],
};

// ---------------------------------------------------------------- fields

const watchers = new Set(); // Fields that show or hide because of another field.
let ids = 0;

function change(path, value) {
  const was = read(path);
  if (typeof was === "number" && value !== "" && value !== null) value = Number(value); // Their code compares some of these as numbers.
  if (JSON.stringify(value) === JSON.stringify(was) || (value === "" && (was === null || was === undefined))) changes.delete(path);
  else changes.set(path, value);
  for (const w of watchers) w();
  bar();
}

function field([path, label, o = {}]) {
  const id = `f${ids++}`;
  const value = now(path) ?? "";
  let input;
  let box;
  const hint = o.hint && h("small", { id: `${id}-hint` }, o.hint);
  const base = { id, "data-path": path, "aria-describedby": hint ? `${id}-hint` : null };
  if (o.type === "toggle") {
    input = h("input", { ...base, type: "checkbox", role: "switch", checked: !!value, onchange: () => change(path, input.checked) });
    box = h("div", { class: "field" }, h("label", { class: "toggle" }, input, h("span", {}, label)), hint);
  } else {
    const options = o.options?.();
    if (options?.length) {
      // A saved value that is not in the list, such as a cable that is not plugged in, stays visible.
      if (value !== "" && !options.some((x) => String(x.value) === String(value))) options.unshift({ value, label: `${value} (not found)` });
      if (value === "" && !options.some((x) => x.value === "")) options.unshift({ value: "", label: "Choose one" });
      input = h("select", { ...base, onchange: () => change(path, input.value) }, options.map((x) => h("option", { value: x.value }, x.label)));
      input.value = value;
    } else if (o.type === "area") input = h("textarea", { ...base, rows: 3, maxlength: o.max, value, oninput: () => change(path, input.value) });
    else if (o.type === "range") input = h("input", { ...base, type: "range", min: 0, max: 1, step: 0.01, value, oninput: () => change(path, input.value) });
    else {
      input = h("input", {
        ...base, value, maxlength: o.max, required: o.required,
        type: o.type ?? "text",
        ...(o.type === "number" && { min: o.min, max: o.max, step: 1 }),
        ...(o.type === "password" && { autocomplete: "new-password" }),
        ...(o.mhz && { inputmode: "decimal", pattern: "\\d{1,3}(\\.\\d{1,3})?", title: "A frequency in MHz, such as 98.5" }),
        oninput: () => change(path, path.startsWith("webserver.presets.") ? input.value || null : input.value),
      });
    }
    box = h("label", { class: "field" }, label, input, hint);
  }
  if (o.wide) box.classList.add("wide");
  if (o.when) {
    const show = () => {
      box.hidden = !o.when();
      input.disabled = box.hidden; // A hidden field must not stop the form with "fill this in".
    };
    watchers.add(show);
    show();
  }
  return box;
}

function group({ title, about, fields, map }) {
  const box = h("section", { class: "group" }, h("h3", {}, title), about && h("p", {}, about), h("div", { class: "fields" }, fields.map(field)));
  if (map) {
    const el = h("div", { id: "map", role: "application", "aria-label": "Map to choose the location" });
    box.append(el);
    void showMap(el);
  }
  return box;
}

async function showMap(el) {
  const L = await leaflet();
  if (!el.isConnected) await new Promise(requestAnimationFrame);
  if (!el.isConnected) return;
  const at = [now("identification.lat"), now("identification.lon")].map(parseFloat);
  const known = at.every(Number.isFinite);
  const map = L.map(el, { worldCopyJump: true }).setView(known ? at : [48, 10], known ? 9 : 3);
  streets(L).addTo(map);
  let pin;
  const put = (where) => {
    where = where.wrap();
    if (pin) pin.setLatLng(where);
    else {
      pin = L.marker(where, { draggable: true }).addTo(map);
      pin.on("dragend", () => choose(pin.getLatLng()));
    }
  };
  const choose = (where) => {
    put(where);
    for (const [path, n] of [["identification.lat", where.wrap().lat], ["identification.lon", where.wrap().lng]]) {
      const input = $(`[data-path="${path}"]`);
      input.value = n.toFixed(6);
      change(path, input.value);
    }
  };
  if (known) put(L.latLng(at));
  map.on("click", (e) => choose(e.latlng));
}

// ---------------------------------------------------------------- saving

/** Only what changed goes to the server, so a ban or a lock from a minute ago is not undone. */
async function save() {
  if (!$("#panel").reportValidity()) return false;
  if (now("password.adminPass") === "" || !now("password.adminPass")) return say("Without a password of the administrator, nobody can come back to this page. Choose one first.", true), false;
  const out = {};
  for (const [path, value] of changes) {
    const keys = path.split(".");
    if (keys[1] === "presets") {
      out.webserver ??= {};
      out.webserver.presets = [0, 1, 2, 3].map((i) => now(`webserver.presets.${i}`) || null);
      continue;
    }
    keys.slice(0, -1).reduce((o, k) => (o[k] ??= {}), out)[keys.at(-1)] = value;
  }
  // The server takes the bans and the plugins together: with one it expects the other.
  if (out.plugins && out.webserver) out.webserver.banlist = (await (await fetch("getData", { cache: "no-store" })).json()).webserver.banlist ?? [];
  const r = await fetch("saveData", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(out) }).catch(() => null);
  if (!r?.ok) return say("The server did not save this. Nothing changed.", true), false;
  return true;
}

/** Starts the server again, and waits until it answers. */
async function restart() {
  const port = String(read("webserver.webserverPort"));
  await fetch("restart", { method: "POST" });
  say("The server starts again. This page follows by itself.");
  await new Promise((done) => setTimeout(done, 1500));
  // Behind a proxy or in Docker the port of the page is not the port of the server.
  const direct = location.port === before.port && port !== before.port;
  if (direct) return void (location.href = `${location.protocol}//${location.hostname}:${port}/`);
  for (let i = 0; i < 60; i++) {
    if (await fetch("ping", { cache: "no-store", signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false)) return void location.reload();
    await new Promise((done) => setTimeout(done, 500));
  }
  say("The server does not come back. Look at its console.", true);
}
const before = { port: "" };

let needsRestart = false;
function bar() {
  if (admin.first) return;
  let el = $(".save-bar");
  if (!changes.size && !needsRestart) return el?.remove();
  if (!el) document.body.append((el = h("div", { class: "save-bar", role: "region", "aria-label": "Save" })));
  const key = `${changes.size},${needsRestart}`;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.replaceChildren(
    ...(changes.size
      ? [
          h("span", {}, changes.size === 1 ? "1 change" : `${changes.size} changes`),
          h("button", { class: "key", onclick: () => (changes.clear(), bar(), open()) }, "Undo"),
          h("button", { class: "key primary", onclick: store }, "Save"),
        ]
      : [h("span", {}, "Saved. Some settings start to work after a restart."), h("button", { class: "key primary", onclick: () => confirm("Start the server again? Everyone is disconnected for a moment, and you have to sign in again.") && restart() }, "Restart now")]),
  );
}
async function store() {
  if (!(await save())) return;
  needsRestart = true;
  changes.clear();
  await load();
  bar();
  open();
}

// ---------------------------------------------------------------- panels that are more than settings

const table = (heads, rows, empty) => h("div", { class: "table" }, h("table", {}, h("thead", {}, h("tr", {}, heads.map((x) => h("th", {}, x)))), h("tbody", {}, rows.length ? rows.map((r) => h("tr", {}, r.map((x) => h("td", {}, x)))) : h("tr", {}, h("td", { colspan: heads.length }, empty)))));
const when = (t) => (Number.isFinite(t) ? new Date(t).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : "");
const act = (url) => async () => {
  await fetch(url).catch(() => {});
  await load();
  open();
};

let consoleTimer;
function overview() {
  const days = Math.floor(admin.up / 86400);
  const up = days ? `${days} d ${Math.floor((admin.up % 86400) / 3600)} h` : admin.up < 3600 ? `${Math.floor(admin.up / 60)} min` : `${Math.floor(admin.up / 3600)} h ${Math.floor((admin.up % 3600) / 60)} min`;
  const out = h("div", { class: "console", tabindex: 0, "aria-label": "Console of the server" });
  const tell = async () => {
    const lines = document.hidden ? null : await fetch("console").then((r) => r.json(), () => null);
    if (!lines) return;
    const end = out.scrollHeight - out.scrollTop - out.clientHeight < 30;
    out.replaceChildren(
      ...lines.map((l) => {
        const line = l.replace(/\u001b\[[\d;]*m/g, "");
        return h("div", { class: /\[(ERROR|WARN)\]/.exec(line)?.[1] }, line);
      }),
    );
    if (end) out.scrollTop = out.scrollHeight;
  };
  void tell();
  consoleTimer = setInterval(tell, 3000);
  return [
    h("div", { class: "totals" }, [[admin.online, "listening"], [up, "running"], [`${admin.memory} MB`, "memory"]].map(([b, s]) => h("div", {}, h("b", {}, b), h("span", {}, s)))),
    group({ title: "Who may tune", fields: ACCESS }),
    h("section", { class: "group" }, h("h3", {}, "Listening now"), table(["Address", "Place", "Since", ""], admin.users.map((u) => [u.ip, [u.location, u.isp && `(${u.isp})`].filter(Boolean).join(" "), u.time, h("button", { type: "button", class: "link", onclick: act(`kick?ip=${encodeURIComponent(u.ip)}`) }, "Remove")]), "Nobody")),
    h("section", { class: "group" }, h("h3", {}, "Console"), out),
    h("section", { class: "group" }, h("h3", {}, "Visits"), table(["Address", "Place", "From", "Until"], admin.visits.slice(0, 15).map((v) => [v.ip, v.location ?? "", when(v.connected), v.disconnected ? when(v.disconnected) : "now"]), "No visits yet"), h("p", {}, h("a", { href: "connectionlog.txt" }, "Download all visits"))),
  ];
}

function people() {
  const ip = h("input", { "aria-label": "Address to block", placeholder: "IP address" });
  const why = h("input", { "aria-label": "Reason", placeholder: "Reason" });
  const add = () => (ip.value.trim() ? act(`addToBanlist?ip=${encodeURIComponent(ip.value.trim())}&reason=${encodeURIComponent(why.value)}`)() : ip.focus());
  return [
    group({ title: "Chat", fields: [["webserver.chatEnabled", "Listeners can chat", { type: "toggle" }]] }),
    h("section", { class: "group" }, h("h3", {}, "Blocked"), h("p", {}, "You find the address of a listener under Overview, or in the chat by pointing at a name. This works at once, without saving."),
      table(["Address", "Place", "Since", "Reason", ""], admin.bans.map((b) => [b.ip, b.place ?? "", when(b.at), b.why ?? "", h("button", { type: "button", class: "link", onclick: act(`removeFromBanlist?ip=${encodeURIComponent(b.ip)}`) }, "Allow again")]), "Nobody"),
      h("div", { class: "keys" }, ip, why, h("button", { type: "button", class: "key", onclick: add }, "Block"))),
  ];
}

function plugins() {
  const on = () => now("plugins") ?? [];
  return h("section", { class: "group" }, h("h3", {}, "Plugins"),
    h("p", {}, "Plugins change the old page, so they only show there. The old page stays at ", h("a", { href: "./?old" }, "this address"), ", and their own settings are in the ", h("a", { href: "setup?old#plugins-tab" }, "old setup"), "."),
    h("div", { class: "fields" }, admin.plugins.length ? admin.plugins.map((p) => {
      const input = h("input", { type: "checkbox", role: "switch", checked: on().includes(p.value), onchange: () => change("plugins", input.checked ? [...on(), p.value] : on().filter((x) => x !== p.value)) });
      return h("label", { class: "toggle" }, input, h("span", {}, p.label, p.author && ` by ${p.author}`));
    }) : "There are no plugins in the folder plugins."));
}

/** Shows how far away each tunnel is. */
async function tunnels() {
  const list = await fetch("tunnelservers").then((r) => r.json(), () => []);
  for (const { value, label } of list) {
    const option = $(`[data-path="tunnel.region"] option[value="${value}"]`);
    if (option) text(option, label);
  }
}

// ---------------------------------------------------------------- pages

function open() {
  clearInterval(consoleTimer);
  watchers.clear();
  const name = PANELS[location.hash.slice(1)] ? location.hash.slice(1) : "overview";
  for (const a of document.querySelectorAll("nav a[href^='#']")) a.hash === `#${name}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  $("#panel").replaceChildren(h("header", {}, h("h2", {}, PANELS[name][0])), ...PANELS[name][1]());
  if (name === "extras") void tunnels();
}

async function load() {
  const r = await fetch("deck-admin", { cache: "no-store" });
  if (r.status === 403) return false;
  admin = await r.json();
  config = await (await fetch("getData", { cache: "no-store" })).json();
  if (!admin.first) {
    // Listeners with a password can move these locks without saving. Show how they are now.
    const info = await (await fetch("deck-info", { cache: "no-store" })).json();
    config.publicTuner = !info.passwordLock;
    config.lockToAdmin = info.adminLock;
  }
  before.port ||= String(config.webserver.webserverPort);
  return true;
}

function gate() {
  const pass = h("input", { type: "password", id: "password", autocomplete: "current-password", required: true });
  const why = h("p", { role: "alert" });
  const send = async (e) => {
    e.preventDefault();
    const wrong = await signIn(pass.value);
    if (wrong) return text(why, wrong);
    if (!(await start())) text(why, "This is the password to tune. The setup needs the one of the administrator.");
  };
  document.body.replaceChildren(h("main", { class: "gate" }, h("form", { onsubmit: send }, h("h1", {}, "Setup"), h("label", { class: "field" }, "Password of the administrator", pass), h("button", { class: "key primary" }, "Sign in"), why, h("a", { href: "./" }, "Back to the receiver"))));
  pass.focus();
}

function firstTime() {
  const steps = [
    ["Your tuner", () => TUNER.map(group)],
    ["Its sound", () => [group(SOUND[0])]],
    ["About this receiver", () => [group(ABOUT), group(LOCATION), group(LISTING)]],
    ["Who may do what", () => [group({ title: "Passwords", fields: ACCESS.filter(([path]) => path !== "lockToAdmin") }), group(CONNECTION)]],
  ];
  let at = 0;
  const main = h("main", { class: "setup first" }, h("nav", {}, h("h1", {}, "Set up your receiver"), h("div", { class: "steps", "aria-hidden": "true" }, steps.map(() => h("i", {})))), h("form", { id: "panel", novalidate: false, onsubmit: next }));
  function show() {
    watchers.clear();
    main.querySelectorAll(".steps i").forEach((el, i) => el.classList.toggle("done", i <= at));
    $("#panel", main).replaceChildren(
      h("header", {}, h("h2", {}, steps[at][0]), h("p", { class: "small" }, `Step ${at + 1} of ${steps.length}`)),
      ...steps[at][1](),
      h("div", { class: "keys" }, at > 0 && h("button", { type: "button", class: "key", onclick: () => (at--, show()) }, "Back"), h("button", { class: "key primary", id: "next" }, at === steps.length - 1 ? "Save and start" : "Next")),
    );
    scrollTo(0, 0);
  }
  async function next(e) {
    e.preventDefault();
    if (at < steps.length - 1) return at++, show();
    const button = $("#next");
    button.disabled = true;
    const password = now("password.adminPass");
    if (!(await save())) return void (button.disabled = false);
    config.webserver.webserverPort = now("webserver.webserverPort");
    const wrong = await signIn(password);
    if (wrong) return say(`Saved, but the restart failed: ${wrong} Start the server again yourself.`, true);
    await restart();
  }
  document.body.replaceChildren(main);
  show();
}

async function start() {
  if (!(await load())) return false;
  if (admin.first) return firstTime(), true;
  const out = async () => {
    await fetch("logout");
    location.href = "./";
  };
  document.body.replaceChildren(
    h("main", { class: "setup" },
      h("nav", { "aria-label": "Setup" }, h("h1", {}, "Setup"), Object.entries(PANELS).map(([id, [name]]) => h("a", { href: `#${id}` }, name)),
        h("div", { class: "small" }, h("a", { href: "./" }, "Back to the receiver"), h("button", { class: "link", style: "text-align:left", onclick: out }, "Sign out"), h("span", {}, `Version ${admin.version}`))),
      h("form", { id: "panel", onsubmit: (e) => (e.preventDefault(), changes.size && store()) })),
  );
  open();
  bar();
  return true;
}

addEventListener("hashchange", () => admin && !admin.first && (open(), scrollTo(0, 0)));
addEventListener("beforeunload", (e) => changes.size && admin && !admin.first && e.preventDefault());
addEventListener("keydown", (e) => {
  if (!e.ctrlKey || e.key !== "s") return;
  e.preventDefault();
  if (changes.size && !admin?.first) void store();
});
if (!(await start())) gate();
