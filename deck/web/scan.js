/** The band scan under the glass, on the same scale as the dial above it. */
import { $, reeds, say, text } from "./common.js";

const ago = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** shine(levels) gives the stations to the glass, and says whether there is one. view() gives { scale, khz, lamp, unit, shift, name(khz) }, with the scale in MHz. */
export function createScan({ tune, may, view, shine }) {
  const canvas = $("#plot canvas");
  const tip = $("#scan-tip");
  const button = $("#scan-start");
  let found = null; // { at, points: [[kHz, dBf, "probably this station"]] }
  let tops = [];
  let over = null;
  let drawn = "";

  /** The stations: higher than everything within 100 kHz, and clearly above the noise. */
  function peaks(points) {
    const noise = points.map((p) => p[1]).sort((a, b) => a - b)[Math.floor(points.length / 5)];
    const reach = points[0][0] < 30000 ? 5 : 100;
    const highest = points.filter(([f, sig], i) => {
      if (sig < noise + 10) return false;
      for (let j = i - 1; j >= 0 && f - points[j][0] <= reach; j--) if (points[j][1] >= sig) return false;
      for (let j = i + 1; j < points.length && points[j][0] - f <= reach; j++) if (points[j][1] > sig) return false;
      return true;
    });
    // A strong station is as loud on the frequencies beside it, so take the middle of its top. Of two in the middle, the round one.
    return highest.map((top) => {
      const on = (j) => points[j] && points[j][1] >= top[1] - 3 && Math.abs(points[j][0] - top[0]) <= reach;
      let a = points.indexOf(top);
      let b = a;
      while (on(a - 1)) a--;
      while (on(b + 1)) b++;
      const [low, high] = [points[Math.floor((a + b) / 2)], points[Math.ceil((a + b) / 2)]];
      return low[0] % 100 ? high : low;
    });
  }

  async function load() {
    const r = await fetch("deck-scan", { cache: "no-store" }).catch(() => null);
    if (!r?.ok) return;
    found = await r.json();
    tops = found ? peaks(found.points) : [];
    tell();
  }

  function tell() {
    const seconds = found ? (found.at - Date.now()) / 1000 : 0;
    $("#window").dataset.scan = !!found;
    text($("#scan-when"), !found ? "Shows every station in the band. The sound stops for a moment, for everyone who listens." : `${tops.length === 1 ? "1 station" : `${tops.length} stations`}, scanned ${seconds > -60 ? "just now" : seconds > -3600 ? ago.format(Math.round(seconds / 60), "minute") : ago.format(Math.round(seconds / 3600), "hour")}`);
    for (const b of [$("#scan-down"), $("#scan-up")]) b.disabled = !tops.length;
  }

  button.onclick = async () => {
    if (!may()) return tune(view().khz); // Only says why not.
    const { scale, khz } = view();
    let [from, to] = scale.map((f) => Math.round(f * 1000));
    // The short waves are too wide for one scan.
    if (from < 30000 && to - from > 3000) [from, to] = [Math.max(from, khz - 500), Math.min(to, khz + 500)];
    const step = from >= 30000 ? 50 : to <= 520 ? 1 : to <= 1710 ? 3 : 2;
    button.disabled = true;
    text(button, "Scanning");
    const r = await fetch("deck-scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from, to, step }) }).catch(() => null);
    if (r?.ok) await load();
    else say(r ? (await r.json().catch(() => ({}))).message ?? "The scan did not work." : "The server does not answer.", true);
    button.disabled = false;
    text(button, "Scan the band");
  };
  const jump = (n) => {
    const now = view().khz;
    const to = n > 0 ? tops.find((p) => p[0] > now + 50) ?? tops[0] : tops.findLast((p) => p[0] < now - 50) ?? tops.at(-1);
    if (to) tune(to[0], true);
  };
  $("#scan-down").onclick = () => jump(-1);
  $("#scan-up").onclick = () => jump(1);

  /** A scan of a small part has its own scale. Otherwise it would be a stripe under a wide dial. */
  function axis() {
    const { scale } = view();
    const [a, b] = scale.map((f) => f * 1000);
    if (!found) return [a, b];
    const [first, last] = [found.points[0][0], found.points.at(-1)[0]];
    return first >= a && last <= b && last - first < (b - a) / 5 ? [first, last] : [a, b];
  }

  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    const [a, b] = axis();
    const f = a + ((e.clientX - r.left) / r.width) * (b - a);
    const near = (list, reach) => list.reduce((best, p) => (Math.abs(p[0] - f) < Math.abs((best?.[0] ?? Infinity) - f) && Math.abs(p[0] - f) <= reach ? p : best), null);
    return near(tops, ((b - a) / r.width) * 7) ?? near(found?.points ?? [], (b - a) / 20);
  };
  canvas.onpointermove = (e) => {
    over = at(e);
    tip.hidden = !over;
    if (!over) return;
    const { unit, shift, name } = view();
    const [a, b] = axis();
    tip.replaceChildren(`${name(over[0])} MHz, ${(over[1] + shift).toFixed(0)} ${unit}`, ...(over[2] ? [document.createElement("br"), `Probably ${over[2]}`] : []));
    const width = canvas.clientWidth;
    tip.style.left = `${Math.min(width - tip.offsetWidth, Math.max(0, ((over[0] - a) / (b - a)) * width - tip.offsetWidth / 2))}px`;
  };
  canvas.onpointerleave = () => {
    over = null;
    tip.hidden = true;
  };
  canvas.onclick = (e) => {
    const p = at(e);
    if (p) tune(p[0], true);
  };

  /** Call once per frame. Draws only when something changed. */
  function draw() {
    if (!found || !canvas.clientWidth) return;
    const { khz, lamp, shift, name, scale } = view();
    const [a, b] = axis();
    const own = a !== scale[0] * 1000 || b !== scale[1] * 1000; // Then the needle of the dial points at something else.
    $("#window").dataset.own = own;
    const dpr = Math.min(devicePixelRatio, 2);
    const w = Math.round(canvas.clientWidth * dpr);
    const hi = Math.round(canvas.clientHeight * dpr);
    const key = [found.at, a, b, khz, lamp, shift, over?.[0], w, hi, document.fonts.status].join();
    if (key === drawn) return;
    drawn = key;
    canvas.width = w;
    canvas.height = hi;
    const c = canvas.getContext("2d");
    const points = found.points.filter((p) => p[0] >= a && p[0] <= b);
    c.font = `600 ${13 * dpr}px Archivo, sans-serif`;
    if (points.length < 2) {
      c.fillStyle = "oklch(0.76 0.014 88)";
      c.textAlign = "center";
      return c.fillText("This band is not scanned yet.", w / 2, hi / 2);
    }
    // Noise is dark, so the stations light up.
    const floor = points.map((p) => p[1]).sort((p, q) => p - q)[Math.floor(points.length / 2)];
    const high = Math.max(floor + 25, ...points.map((p) => p[1]));
    const room = 24 * dpr; // For the names.
    const x = (f) => ((f - a) / (b - a)) * w;
    const share = (s) => Math.max(0, (s - floor) / (high - floor));
    const y = (s) => hi - Math.max(3 * dpr, share(s) * (hi - room));
    const step = points[1][0] - points[0][0];
    // A station is a lamp, so its light is wider than the station.
    const N = 1024;
    const wide = (5 * dpr * N) / w;
    const levels = new Float32Array(N);
    for (const [f, s] of points) {
      const [mid, v] = [(x(f) / w) * N, share(s)];
      if (v) for (let i = Math.max(0, Math.floor(mid - 3 * wide)); i < Math.min(N, mid + 3 * wide); i++) levels[i] = Math.max(levels[i], v * Math.exp(-(((i - mid) / wide) ** 2)));
    }
    if (!shine(levels)) reeds(c, w, hi, dpr, lamp, (from, to) => {
      const [f, t] = [a + from * (b - a), a + to * (b - a)];
      // The strongest in this reed.
      return (share(Math.max(...points.filter((p) => p[0] >= f - step / 2 && p[0] < t + step / 2).map((p) => p[1]))) * (hi - room)) / hi;
    });
    if (own && khz >= a && khz <= b) {
      c.fillStyle = "oklch(0.68 0.25 30)";
      c.fillRect(x(khz) - dpr, 0, 2 * dpr, hi);
    }
    // The frequency above each station, the strongest first, as long as they do not touch.
    c.textAlign = "center";
    const taken = [];
    const tuned = (p) => Math.abs(p[0] - khz) < 50;
    for (const p of tops.filter((p) => p[0] >= a && p[0] <= b && (share(p[1]) > 0.22 || tuned(p))).sort((p, q) => tuned(q) - tuned(p) || q[1] - p[1])) {
      const words = name(p[0]);
      const half = c.measureText(words).width / 2 + 5 * dpr;
      const on = tuned(p);
      // Beside the needle, not under it.
      const beside = on ? (x(khz) + 2 * half > w ? -half : half) : 0;
      const mid = Math.min(w - half, Math.max(half, x(p[0]) + beside));
      if (taken.some(([from, to]) => mid + half > from && mid - half < to) || (!on && Math.abs(mid - x(khz)) < half - 3 * dpr)) continue;
      taken.push([mid - half, mid + half]);
      c.fillStyle = on ? lamp : "oklch(0.88 0.012 88)";
      c.fillText(words, mid, Math.max(13 * dpr, y(p[1]) - 5 * dpr));
    }
    if (over) {
      c.fillStyle = "oklch(1 0 0 / 0.5)";
      c.fillRect(x(over[0]), 0, dpr, hi);
    }
  }

  tell();
  return { draw, load, tell, get found() { return found; } };
}
