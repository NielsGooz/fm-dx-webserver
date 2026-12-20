/** Finds the cover of the song that the radio text names. Only artist and title go out. Pages get the picture from this server. */
// The way of comparing comes from BingBong, https://github.com/NielsGooz/BingBong, MIT, Copyright (c) 2026 Gooz.
const crypto = require('crypto');

// Empty switches it off.
const SHOP = (process.env.DECK_COVERS ?? 'https://itunes.apple.com').replace(/\/$/, '');
const MOST = 2000000;

const bare = (s) => s.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').trim();
/** Only what matters for comparing: no accents, capitals, punctuation or text in brackets. */
const plain = (s) => bare(s).normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
/** The first of several artists. Stations and shops join the others in different ways. */
const first = (artist) => plain(artist.split(/\s+(?:&|x|ft\.?|feat\.?|featuring|vs\.?|and|en|with|met)\s+|,|\+|\//i)[0]);

/** "Now on 3FM: Queen - Radio Ga Ga" gives [Queen, Radio Ga Ga]. Which of the two is the artist, the shop tells. */
function song(text, station) {
  const parts = String(text ?? '').split(/\s+[-–]\s+/).map((s) => s.trim()).filter(Boolean);
  if (parts.length && plain(parts[0]) === plain(station ?? '')) parts.shift();
  if (parts.length < 2) return null;
  const a = parts[0].replace(/^.*:\s+/, '');
  const b = parts.slice(1).join(' - ');
  return plain(a) && plain(b) ? [a, b] : null;
}

function choose(songs, a, b) {
  // "All I Want For Christmas" is the song that ends with "Is You". Enough of the same start counts, with the same artist.
  const same = (x, y, exact) => x === y || (!exact && x.length >= 12 && y.length >= 12 && x.slice(0, 12) === y.slice(0, 12));
  const is = (s, artist, title, exact) => {
    const [want, have] = [first(artist), plain(s.artistName)];
    return same(plain(s.trackName), plain(title), exact) && want && have && (have.includes(want) || want.includes(first(s.artistName)));
  };
  const known = songs.filter((s) => s.artistName && s.trackName && first(s.artistName));
  for (const exact of [true, false]) {
    const hit = known.find((s) => is(s, a, b, exact)) ?? known.find((s) => is(s, b, a, exact));
    if (hit) return hit;
  }
}

/** Looks at the bytes, not at what the sender says. No SVG: that can carry scripts. */
const typeOf = (b) => (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'image/jpeg' : b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'image/png' : null);

const pictures = new Map();
const keep = (map, key, value) => {
  map.set(key, value);
  if (map.size > 100) map.delete(map.keys().next().value);
  return value;
};

async function picture(address) {
  // The address comes from outside, so only the shop itself and its picture servers are allowed.
  const at = URL.canParse(address ?? '') ? new URL(address.replace('100x100bb', '600x600bb')) : null;
  if (!at || !((at.protocol === 'https:' && at.hostname.endsWith('.mzstatic.com')) || at.origin === SHOP)) return null;
  const r = await fetch(at, { signal: AbortSignal.timeout(8000), redirect: 'error' });
  if (!r.ok || !(Number(r.headers.get('content-length')) <= MOST)) return null;
  const body = Buffer.from(await r.arrayBuffer());
  const type = typeOf(body);
  if (!type) return null;
  const id = crypto.createHash('sha256').update(body).digest('hex').slice(0, 16);
  keep(pictures, id, { type, body });
  return id;
}

const found = new Map();
let last = Promise.resolve();
/** Gives back { artist, title, cover }, or null. One question at a time, with a pause: the shop allows about 20 a minute. */
function find([a, b]) {
  const key = `${a}\n${b}`;
  const old = found.get(key);
  if (old) return old;
  const answer = last.then(async () => {
    const r = await fetch(`${SHOP}/search?${new URLSearchParams({ term: `${bare(a)} ${bare(b)}`, entity: 'song', limit: 10, country: 'NL' })}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const hit = choose(JSON.parse(await r.text()).results ?? [], a, b);
    return hit ? { artist: hit.artistName, title: hit.trackName, cover: await picture(hit.artworkUrl100) } : null;
  }).catch(() => {
    found.delete(key); // The network, not the song. The next question tries again.
    return null;
  });
  last = answer.then(() => new Promise((done) => setTimeout(done, process.env.DECK_COVERS ? 0 : 3000)));
  return keep(found, key, answer);
}

/** The song in the text that the station sends now. Some send it in the first of the two lines, others in the second. */
async function now({ rt0, rt1, rt_flag: flag, ps }) {
  if (!SHOP) return null;
  for (const text of Number(flag) === 1 ? [rt1, rt0] : [rt0, rt1]) {
    const parts = song(text, ps);
    const hit = parts && (await find(parts));
    if (hit) return hit;
  }
  return null;
}

module.exports = { now, song, choose, picture: (id) => pictures.get(id) };
