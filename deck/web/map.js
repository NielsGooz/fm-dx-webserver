/** The map and the list of transmitters. The server sends them. Only the streets come from OpenStreetMap, and only when you open this. */
import { $, h, leaflet, say, streets, text } from "./common.js";

const LIMIT = 200;

/** now() gives { khz, here: [lat, lon], id }. far(km) writes a distance, name(khz) a frequency. */
export function createMap({ now, tune, far, name }) {
  const sheet = $("#atlas");
  const which = $("#atlas-which");
  const reach = $("#atlas-reach");
  const search = $("#atlas-search");
  let map, layer, L;
  let masts = [];
  let only = null; // One place that was clicked.
  let turn = 0;
  let shown = "";

  async function load() {
    const { khz, here } = now();
    const all = which.value === "all";
    for (const o of reach.options) o.hidden = o.disabled = all && Number(o.value) > 300;
    if (reach.selectedOptions[0].disabled) reach.value = "200";
    text(which.options[0], `On ${name(khz)} MHz`);
    const mine = ++turn;
    const r = await fetch(`deck-masts?km=${reach.value}${all ? "" : `&khz=${khz}`}`).catch(() => null);
    if (mine !== turn) return;
    if (!r?.ok) return say("The list of transmitters did not come.", true);
    masts = await r.json();
    only = null;
    paint();
    if (L) {
      const places = [here, ...masts.map((m) => m.place)].filter((p) => p.every(Number.isFinite));
      if (places.length) map.fitBounds(L.latLngBounds(places).pad(0.1), { maxZoom: 10, animate: false });
    }
  }

  function paint() {
    const { khz, here, id } = now();
    const words = search.value.trim().toLowerCase();
    const rows = masts
      .filter((m) => !only || m.id === only)
      .flatMap((m) => m.stations.map((s) => ({ m, s })))
      .filter(({ m, s }) => !words || `${s.name} ${m.name} ${m.itu} ${s.pi} ${name(s.khz)}`.toLowerCase().includes(words));
    if (only) rows.sort((a, b) => a.s.khz - b.s.khz);
    const place = only && masts.find((m) => m.id === only);
    text($("#atlas-count"), place ? `${place.name}, ${place.itu}` : rows.length > LIMIT ? `The nearest ${LIMIT} of ${rows.length} stations` : rows.length === 1 ? "1 station" : `${rows.length} stations`);
    $("#atlas-all").hidden = !only;
    $("#atlas-rows").replaceChildren(
      ...rows.slice(0, LIMIT).map(({ m, s }) =>
        h("tr", { "data-on": s.id === Number(id) || null },
          h("td", {}, h("button", { class: "link", title: "Tune to it", "aria-current": s.khz === khz || null, onclick: () => tune(s.khz, true) }, name(s.khz))),
          h("td", {}, h("b", {}, s.name), h("span", {}, only ? s.pi : `${m.name}, ${m.itu}`)),
          h("td", {}, s.erp ? `${s.erp} kW ${s.pol}` : s.pol),
          h("td", {}, far(m.km), h("i", { class: "way", style: `rotate:${Number(m.azi)}deg`, title: `${m.azi}°` }, "↑")),
          h("td", {}, h("a", { href: `https://fmscan.org/stream.php?i=${Number(s.id)}`, target: "_blank", rel: "noopener noreferrer", title: "Its internet stream, to compare. Opens fmscan.org." }, "Stream"), h("a", { href: `https://fmscan.org/transmitter.php?i=${Number(s.id)}`, target: "_blank", rel: "noopener noreferrer", title: "All about this transmitter. Opens fmscan.org." }, "Info")),
        )),
    );
    if (!L) return;
    layer.clearLayers();
    const lamp = getComputedStyle(document.documentElement).getPropertyValue("--lamp");
    if (here.every(Number.isFinite)) L.circleMarker(here, { radius: 7, color: "#fff", weight: 3, fillColor: "#d0341c", fillOpacity: 1 }).bindTooltip("This receiver").addTo(layer);
    for (const m of masts) {
      const heard = m.stations.some((s) => s.id === Number(id));
      if (heard) L.polyline([here, m.place], { color: "#d0341c", weight: 2.5 }).addTo(layer);
      L.circleMarker(m.place, { radius: m.id === only || heard ? 9 : 4 + Math.log10(1 + Math.max(...m.stations.map((s) => s.erp))) * 2.2, color: "#17191d", weight: 1.5, fillColor: heard ? "#d0341c" : lamp, fillOpacity: 0.9 })
        .bindTooltip(h("span", {}, m.stations.length === 1 ? `${m.stations[0].name}, ${m.name}` : `${m.name}, ${m.stations.length} stations`))
        .on("click", () => {
          only = only === m.id ? null : m.id;
          paint();
        })
        .addTo(layer);
    }
  }

  which.onchange = reach.onchange = load;
  search.oninput = paint;
  $("#atlas-all").onclick = () => {
    only = null;
    paint();
  };
  $("#map-open").onclick = async () => {
    sheet.showModal();
    shown = "";
    const lib = await leaflet().catch(() => null);
    if (lib && !map) {
      L = lib;
      map = L.map($("#atlas-map"), { worldCopyJump: true, preferCanvas: true }).setView([50, 8], 5);
      streets(L).addTo(map);
      layer = L.layerGroup().addTo(map);
    }
    map?.invalidateSize();
    follow();
  };

  /** Call when the station changes. */
  function follow() {
    if (!sheet.open) return;
    const { khz, id } = now();
    const key = which.value === "all" ? "all" : String(khz);
    if (key !== shown) {
      shown = key;
      void load();
    } else if (layer?.heard !== id) paint();
    if (layer) layer.heard = id;
  }
  return { follow };
}
