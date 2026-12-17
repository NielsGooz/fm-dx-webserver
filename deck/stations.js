/** Transmitters and logos. The list of transmitters is the one that the server already keeps, so visitors ask nobody else for it. */
const fs = require('fs');
const path = require('path');
const { getLocalDb } = require('../server/tx_search');
const { serverConfig } = require('../server/server_config');

// ---------------------------------------------------------------- transmitters

const RAD = Math.PI / 180;
/** Kilometres and direction from one place to another. */
function away([lat1, lon1], [lat2, lon2]) {
  const [a, b, d] = [lat1 * RAD, lat2 * RAD, (lon2 - lon1) * RAD];
  const s = Math.sin((b - a) / 2) ** 2 + Math.cos(a) * Math.cos(b) * Math.sin(d / 2) ** 2;
  const azi = Math.atan2(Math.sin(d) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d)) / RAD;
  return [Math.round(12742 * Math.asin(Math.sqrt(s))), Math.round(azi + 360) % 360];
}

let masts = { db: null, at: '', list: [], countries: new Set() };
/** All places with a transmitter, nearest first. */
function all() {
  const db = getLocalDb();
  const { lat, lon } = serverConfig.identification;
  const at = `${lat},${lon}`; // ponytail: the place in the settings. A receiver that moves with GPS keeps the distances of its start.
  if (masts.db === db && masts.at === at) return masts;
  const here = [parseFloat(lat), parseFloat(lon)];
  const list = Object.entries(here.every(Number.isFinite) ? (db.locations ?? {}) : {}).map(([id, m]) => {
    const place = [Number(m.lat), Number(m.lon)];
    const [km, azi] = away(here, place);
    const stations = m.stations.filter((s) => !s.inactive).map((s) => ({ id: s.id, khz: Math.round(s.freq * 1000), name: String(s.station).replace('R.', 'Radio '), pol: String(s.pol ?? '').toUpperCase(), erp: Number(s.erp) || 0, pi: s.pi ?? '' }));
    return { id, name: m.name, itu: m.itu, place, km, azi, stations };
  });
  list.sort((a, b) => a.km - b.km);
  return (masts = { db, at, list, countries: new Set(list.map((m) => m.itu)) });
}

/** The places within some kilometres, with only the stations on one frequency when that is given. */
function near(km, khz) {
  const out = [];
  for (const m of all().list) {
    if (m.km > km) break;
    const stations = khz ? m.stations.filter((s) => s.khz === khz) : m.stations;
    if (stations.length) out.push({ ...m, stations });
  }
  return out;
}

/** The station that should be the strongest on each frequency, by power and distance only. A guess, so the page says "probably". */
function likely() {
  const best = new Map();
  for (const m of all().list) {
    if (m.km > 300) break;
    for (const s of m.stations) {
      const score = 10 * Math.log10(s.erp || 0.01) - 20 * Math.log10(m.km + 1) - m.km / 10;
      if (!(best.get(s.khz)?.score >= score)) best.set(s.khz, { score, text: `${s.name}, ${m.name}` });
    }
  }
  return best;
}

// ---------------------------------------------------------------- logos

// The collection that the Station Logo plugin by Highpoint uses.
const LOGOS = 'https://tef.noobish.eu/logos/';
const OWN = path.join(__dirname, '../web/logos');
const TYPES = { svg: 'image/svg+xml', png: 'image/png', gif: 'image/gif', webp: 'image/webp', jpg: 'image/jpeg' };
const DAY = 86400000;

const kept = new Map();
/** Remembers an answer, so this server asks for it once. After a failure it tries again in ten minutes. */
function keep(key, get) {
  const old = kept.get(key);
  if (old && old.until > Date.now()) return old.value;
  const entry = { until: Date.now() + DAY, value: get().catch(() => ((entry.until = Date.now() + 600000), null)) };
  kept.delete(key);
  kept.set(key, entry);
  if (kept.size > 120) kept.delete(kept.keys().next().value);
  return entry.value;
}
async function fetchOk(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
}

/** Same rule as the plugin: the name in capitals without marks, and first the logo of PI code and name together. */
function pick(files, pi, name) {
  const clean = name.toUpperCase().replace(/[/\-*+:.,§%&"!?|><=)([\]´`'~#\s]/g, '');
  const known = new Map(files.map((f) => [f.toUpperCase(), f]));
  for (const base of [clean && `${pi}_${clean}`, pi]) for (const end of Object.keys(TYPES)) if (base && known.has(`${base}.${end}`.toUpperCase())) return known.get(`${base}.${end}`.toUpperCase());
}

/** Gives back { type, body }, or nothing. First the folder `web/logos` of the owner, then the collection on the internet. */
async function logo({ pi, itu, name }) {
  pi = String(pi ?? '').toUpperCase();
  itu = String(itu ?? '').split(', ').at(-1); // "Texas, USA"
  name = String(name ?? '').slice(0, 64);
  if (!/^[0-9A-F]{4}$/.test(pi)) return;
  const type = (file) => TYPES[file.split('.').pop().toLowerCase()];
  const own = pick(await fs.promises.readdir(OWN).catch(() => []), pi, name);
  if (own) return { type: type(own), body: await fs.promises.readFile(path.join(OWN, own)) };
  if (!all().countries.has(itu)) return; // Only folders of real countries are worth asking for.
  const files = await keep(itu, async () => [...(await (await fetchOk(`${LOGOS}${itu}/`)).text()).matchAll(/href="([^"/?]+)"/g)].map((m) => decodeURIComponent(m[1])).filter((f) => !/[/\\]/.test(f)));
  const file = files && pick(files, pi, name);
  if (!file) return;
  return keep(`${itu}/${file}`, async () => {
    const body = Buffer.from(await (await fetchOk(`${LOGOS}${itu}/${encodeURIComponent(file)}`)).arrayBuffer());
    if (body.length > 1048576) throw new Error('too large');
    return { type: type(file), body };
  });
}

module.exports = { near, likely, logo, known: () => all().list.length > 0 };
