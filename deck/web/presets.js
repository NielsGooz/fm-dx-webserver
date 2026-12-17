/**
 * Four banks of ten presets, kept in this browser.
 * They are kept in the form of the Preset Buttons plugin by AmateurAudioDude, so presets made with it show here, and its files can be read.
 */
import { $, h, saved, say, text } from "./common.js";

const BANKS = ["A", "B", "C", "D"];
const SLOTS = 10;
const EMPTY = 87.5; // What the plugin keeps in a place without a station.

const clean = (o) => ({
  values: Array.from({ length: SLOTS }, (_, i) => Number(o?.values?.[i]) || EMPTY),
  ...Object.fromEntries(["antennas", "ps", "images", "tooltips"].map((k) => [k, Array.from({ length: SLOTS }, (_, i) => String(o?.[k]?.[i] ?? ""))])),
});
function read(bank) {
  try {
    return clean(JSON.parse(saved.get(`buttonPresets${bank}`)));
  } catch {
    return clean();
  }
}

/** now() gives { khz, ant, name, logo }. recall(khz, antenna) tunes. name(khz) writes a frequency. */
export function createPresets({ now, recall, name, antennas }) {
  const list = $("#slots");
  const sheet = $("#slot");
  let bank = BANKS.includes(saved.get("deckBank")) ? saved.get("deckBank") : "A";
  let editing = false;
  let open = 0;

  const get = (i) => {
    const b = read(bank);
    const khz = Math.round(b.values[i] * 1000);
    if (khz === EMPTY * 1000 && !b.ps[i] && !b.images[i]) return null;
    return { khz, ant: b.antennas[i], name: b.ps[i], logo: b.images[i] };
  };
  const put = (i, p) => {
    const b = read(bank);
    b.values[i] = p ? p.khz / 1000 : EMPTY;
    b.antennas[i] = p?.ant ?? "";
    b.ps[i] = p?.name ?? "";
    b.images[i] = p?.logo ?? "";
    b.tooltips[i] = "";
    saved.set(`buttonPresets${bank}`, JSON.stringify(b));
    build();
  };
  const store = (i) => {
    const p = now();
    if (!p) return say("There is no station yet.", true);
    put(i, p);
    say(`Kept: ${p.name || `${name(p.khz)} MHz`}`);
  };

  function build() {
    $("#banks").replaceChildren(...BANKS.map((b) => h("button", { class: "key", "aria-pressed": String(b === bank), "aria-label": `Bank ${b}`, onclick: () => choose(b) }, b)));
    list.replaceChildren(
      ...Array.from({ length: SLOTS }, (_, i) => {
        const p = get(i);
        if (!p) return h("button", { class: "slot empty", "aria-label": `Keep this station in place ${i + 1}`, title: "Keep the station that is on now", onclick: () => store(i) }, "+");
        return h("button", { class: "slot", "data-khz": p.khz, "data-ant": p.ant, onclick: () => (editing ? edit(i) : recall(p.khz, p.ant)) },
          p.logo && h("img", { src: p.logo, alt: "", loading: "lazy", referrerpolicy: "no-referrer", onerror: (e) => e.target.remove() }),
          h("b", {}, p.name || name(p.khz)), p.name && h("span", {}, name(p.khz)));
      }),
    );
    mark();
  }
  function choose(b) {
    saved.set("deckBank", (bank = b));
    build();
  }

  /** Shows which of them is on. */
  function mark() {
    const p = now();
    for (const el of list.querySelectorAll("[data-khz]")) {
      const on = !!p && Number(el.dataset.khz) === p.khz && (!el.dataset.ant || el.dataset.ant === p.ant);
      if (on) el.setAttribute("aria-current", "true");
      else el.removeAttribute("aria-current");
    }
  }

  function edit(i) {
    const p = get(i);
    open = i;
    $("#slot-name").value = p.name;
    $("#slot-mhz").value = p.khz / 1000;
    $("#slot-logo").value = p.logo;
    const list = antennas();
    $("#slot-ant").replaceChildren(h("option", { value: "" }, "Leave as it is"), ...list.map((a) => h("option", { value: a.value }, a.label)));
    $("#slot-ant").value = p.ant;
    $("#slot-ant").parentElement.hidden = !list.length;
    sheet.showModal();
  }
  $("#slot-form").onsubmit = () => put(open, { khz: Math.round(Number($("#slot-mhz").value) * 1000), ant: $("#slot-ant").value, name: $("#slot-name").value.trim(), logo: $("#slot-logo").value.trim() });
  $("#slot-now").onclick = () => (store(open), sheet.close());
  $("#slot-remove").onclick = () => (put(open, null), sheet.close());

  $("#presets-edit").onclick = (e) => {
    editing = !editing;
    e.target.setAttribute("aria-pressed", editing);
    text(e.target, editing ? "Done" : "Edit");
    $("#presets-files").hidden = !editing;
    list.dataset.editing = editing;
  };
  $("#presets-save").onclick = () => {
    const keys = BANKS.map((b) => `buttonPresets${b}`).filter((k) => saved.get(k));
    if (!keys.length) return say("There are no presets yet.", true);
    const url = URL.createObjectURL(new Blob([JSON.stringify(Object.fromEntries(keys.map((k) => [k, saved.get(k)])), null, 2)], { type: "application/json" }));
    h("a", { href: url, download: `FM-DX_Webserver_Presets_-_${document.title.replace(/[^a-z0-9]+/gi, "_").slice(0, 32)}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  $("#presets-load").onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    try {
      const data = JSON.parse(await file.text());
      const keys = BANKS.map((b) => `buttonPresets${b}`).filter((k) => typeof data[k] === "string" && Array.isArray(JSON.parse(data[k]).values));
      if (!keys.length) throw 0;
      if (keys.some((k) => saved.get(k)) && !confirm("Replace the presets that you have now?")) return;
      for (const k of keys) saved.set(k, JSON.stringify(clean(JSON.parse(data[k]))));
      build();
      say("Your presets are loaded.");
    } catch {
      say("This file has no presets in it.", true);
    }
  };

  /** To the next one in this bank, or to the one before. khz is where the tuner is going, so quick presses count on. */
  function move(n, khz) {
    const full = Array.from({ length: SLOTS }, (_, i) => get(i)).filter(Boolean);
    if (!full.length) return;
    const i = full.findIndex((x) => x.khz === khz);
    const to = full[i < 0 ? (n > 0 ? 0 : full.length - 1) : (i + n + full.length) % full.length];
    recall(to.khz, to.ant);
  }

  build();
  return { mark, move };
}
