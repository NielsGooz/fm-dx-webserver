/** Shows the sound that plays: levels, bands, spectrum and wave. When the server measures the whole FM signal also the pilot, MPX and RDS. */
import { $, h, reeds, saved, socketUrl } from "./common.js";

const VIEWS = { meters: "Meters", levels: "Levels", bars: "Bars", led: "LED", spectrum: "Spectrum", wave: "Wave", circle: "Circle", mirror: "Mirror" };
const LOW = -48; // dB, the left end of the level meters.
const N = 2048;
const RED = "oklch(0.66 0.23 28)";
const INK = "oklch(0.8 0.014 88)";

/** `signal` gives the strength in dBf, the name of the unit that the visitor chose, and how far that unit is from dBf. */
export function createMeters({ sound, lamp, signal }) {
  const canvas = $("#sound canvas");
  const choose = $("#sound-view");
  const wave = [new Float32Array(N), new Float32Array(N)];
  const side = [0, 1].map(() => ({ db: -99, top: -99, held: 0 }));
  const held = [];
  let mpx = null; // { rate, at } when the server measures it: samples a second, and the address of the socket.
  let heard = null; // Its last message.
  let smooth = [];
  let socket, pulse;
  let view = "levels";

  function views() {
    held.length = 0;
    const list = { ...VIEWS, ...(mpx && { mpx: "MPX" }) };
    view = list[saved.get("deckView")] ? saved.get("deckView") : mpx ? "meters" : "levels";
    choose.replaceChildren(...Object.entries(list).map(([id, name]) => h("option", { value: id }, name)));
    choose.value = view;
    $("#sound").dataset.live = view === "meters" || view === "mpx"; // These have something to show without Listen.
    connect();
  }
  choose.onchange = () => {
    saved.set("deckView", choose.value);
    views();
  };

  /** The server measures only while a page looks. */
  function connect() {
    clearInterval(pulse);
    const old = socket;
    socket = null;
    old?.close();
    heard = null;
    smooth = [];
    if (!mpx || (view !== "meters" && view !== "mpx")) return;
    const ws = (socket = new WebSocket(socketUrl(mpx.at)));
    const beat = () => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: "MPX", cmd: view === "mpx" ? "spectrum_heartbeat" : "meters_heartbeat" }));
    ws.onopen = beat;
    pulse = setInterval(beat, 3000);
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type !== "MPX") return;
      heard = m;
      if (m.value?.length) smooth = m.value.map((v, i) => (smooth[i] ?? v) * 0.7 + v * 0.3);
    };
    ws.onclose = () => socket === ws && setTimeout(() => socket === ws && connect(), 8000);
  }

  function measure(dt) {
    side.forEach((s, i) => {
      sound.wave(i, wave[i]);
      let max = 0;
      for (const v of wave[i]) max = Math.max(max, Math.abs(v));
      const db = max ? 20 * Math.log10(max) : -99;
      s.db = db > s.db ? db : Math.max(db, s.db - 26 * dt);
      if (db >= s.top) [s.top, s.held] = [db, 1.2];
      else if ((s.held -= dt) < 0) s.top = Math.max(db, s.top - 30 * dt);
    });
  }

  /** n values from 0 to 1, in steps that sound equally wide. */
  const bands = (n) => {
    const at = (i) => 40 * (15000 / 40) ** (i / n);
    return Array.from({ length: n }, (_, i) => sound.band(at(i), at(i + 1)));
  };
  const fall = (values, dt) => values.map((v, i) => (held[i] = Math.max(v, (held[i] ?? 0) - 0.45 * dt)));

  /** One bar made of lamps. From left to right, or from below to above. Red from `hot` on, or in the colours that a function gives. */
  function ladder(c, x, y, w, hi, value, top, dpr, count, hot) {
    const up = hi > w;
    const step = (up ? hi : w) / count;
    for (let i = 0; i < count; i++) {
      const share = (i + 0.5) / count;
      const on = share <= value || (top > 0 && Math.floor(top * count - 1e-6) === i);
      c.fillStyle = typeof hot === "function" ? hot(share) : share > hot ? RED : lamp();
      c.globalAlpha = on ? 1 : 0.13;
      if (up) c.fillRect(x, y + hi - (i + 1) * step, w, step - 2 * dpr);
      else c.fillRect(x + i * step, y, step - 2 * dpr, hi);
    }
    c.globalAlpha = 1;
  }

  const paint = {
    /** The station at a glance, each on its own scale. Light is where a station should be, red is too much, or for the signal too little. */
    meters(c, w, hi, dpr) {
      const [sig, unit, shift] = signal();
      const good = (a, b) => (v) => (v > b ? RED : v >= a ? "oklch(0.94 0.012 88)" : lamp());
      const khz = (name, v, max, step, a, b) => ({ name, unit: "kHz", v: v ?? null, from: 0, to: max, step, tint: good(a, b) });
      const columns = [
        ...side.map((s, i) => ({ name: i ? "Right" : "Left", unit: "dB", v: s.db > LOW ? s.db : null, top: s.top, from: LOW, to: 0, step: 12, tint: (v) => (v > -3 ? RED : lamp()) })),
        { name: "Signal", unit, v: sig + shift, from: shift, to: 100 + shift, step: 20, tint: (v) => (v - shift < 30 ? RED : lamp()) },
        // A station may use 75 kHz in all. The pilot takes 8 to 10% of that, and RDS mostly 2 to 4 kHz.
        ...(mpx ? [khz("Pilot", heard?.pilotKHz, 16, 4, 6, 7.5), khz("MPX", heard?.peak, 120, 15, 60, 75), khz("RDS", heard?.rdsKHz, 16, 4, 2, 4)] : []),
      ];
      const [top, bottom] = [22 * dpr, hi - 22 * dpr];
      const wide = w / columns.length;
      const bar = Math.min(26 * dpr, wide * 0.45);
      c.textBaseline = "middle";
      columns.forEach(({ name, unit, v, top: held, from, to, step, tint }, i) => {
        const share = (value) => (value - from) / (to - from);
        const x = i * wide + (wide - bar) / 2 + 13 * dpr;
        c.fillStyle = INK;
        c.textAlign = "center";
        c.fillText(v === null ? "-" : v.toFixed(1), x + bar / 2, 7 * dpr);
        c.fillText(name, x + bar / 2, hi - 7 * dpr);
        c.textAlign = "right";
        c.fillStyle = "oklch(0.68 0.014 88)";
        c.fillText(unit, x - 5 * dpr, bottom - 4 * dpr); // In the place of the lowest number.
        for (let mark = Math.ceil(from / step) * step; mark <= to; mark += step) if (share(mark) > 0.09) c.fillText(mark, x - 5 * dpr, Math.max(top + 4 * dpr, bottom - share(mark) * (bottom - top)));
        ladder(c, x, top, bar, bottom - top, v === null ? 0 : share(v), held === undefined ? 0 : share(held), dpr, 32, (s) => tint(from + s * (to - from)));
      });
    },
    levels(c, w, hi, dpr, dt) {
      const rows = side.map((s, i) => ({ name: i ? "Right" : "Left", value: 1 - s.db / LOW, top: 1 - s.top / LOW, hot: 1 - 3 / -LOW, words: s.db > LOW ? `${Math.round(s.db)} dB` : "" }));
      const high = 20 * dpr;
      const gap = 9 * dpr;
      c.textBaseline = "middle";
      rows.forEach((r, i) => {
        const y = i * (high + gap);
        c.fillStyle = INK;
        c.textAlign = "left";
        c.fillText(r.name, 0, y + high / 2);
        c.textAlign = "right";
        c.fillText(r.words, w, y + high / 2);
        ladder(c, 44 * dpr, y, w - 112 * dpr, high, r.value, r.top, dpr, 32, r.hot);
      });
      const top = rows.length * (high + gap) + 6 * dpr;
      const values = bands(10);
      const tops = fall(values, dt);
      const wide = w / 10;
      values.forEach((v, i) => ladder(c, i * wide, top, wide - 5 * dpr, hi - top - 18 * dpr, v, tops[i], dpr, 12, 0.92));
      c.fillStyle = INK;
      c.textAlign = "center";
      for (let i = 0; i < 10; i++) {
        const f = 40 * (15000 / 40) ** ((i + 0.5) / 10);
        c.fillText(f < 1000 ? Math.round(f / 10) * 10 : `${(f / 1000).toFixed(f < 9000 ? 1 : 0)}k`, i * wide + (wide - 5 * dpr) / 2, hi - 7 * dpr);
      }
    },
    bars(c, w, hi, dpr, dt) {
      const values = bands(40);
      const wide = w / values.length;
      const tops = fall(values, dt);
      c.fillStyle = lamp();
      values.forEach((v, i) => c.fillRect(i * wide, hi - v * hi, wide - 2 * dpr, v * hi));
      c.fillStyle = "oklch(0.94 0.012 88)";
      tops.forEach((v, i) => c.fillRect(i * wide, Math.min(hi - 2 * dpr, hi - v * hi), wide - 2 * dpr, 2 * dpr));
    },
    led(c, w, hi, dpr, dt) {
      const values = bands(20);
      const tops = fall(values, dt);
      const wide = w / values.length;
      values.forEach((v, i) => ladder(c, i * wide, 0, wide - 4 * dpr, hi, v, tops[i], dpr, 18, 0.86));
    },
    spectrum(c, w, hi, dpr) {
      const bottom = hi - 18 * dpr;
      const [low, high] = [40, 16000];
      const x = (f) => (Math.log(f / low) / Math.log(high / low)) * w;
      c.fillStyle = "oklch(0.76 0.014 88)";
      c.textAlign = "center";
      for (const f of [100, 1000, 10000]) {
        c.fillText(f < 1000 ? f : `${f / 1000}k`, x(f), hi - 4 * dpr);
        c.globalAlpha = 0.16;
        c.fillRect(x(f), 0, dpr, bottom);
        c.globalAlpha = 1;
      }
      const f = (share) => low * (high / low) ** share;
      reeds(c, w, bottom, dpr, lamp(), (from, to) => sound.band(f(from), f(to)));
    },
    wave(c, w, hi, dpr) {
      // Starts where the wave goes up, so it stands still.
      const s = wave[0];
      let from = 1;
      while (from < N / 2 && !(s[from - 1] < 0 && s[from] >= 0)) from++;
      if (from === N / 2) from = 0;
      c.fillStyle = "oklch(1 0 0 / 0.1)";
      c.fillRect(0, hi / 2, w, dpr);
      c.beginPath();
      for (let i = 0; i < N / 2; i++) c.lineTo((i / (N / 2 - 1)) * w, hi / 2 - s[from + i] * hi * 0.48);
      c.strokeStyle = lamp();
      c.lineWidth = 2 * dpr;
      c.lineJoin = "round";
      c.stroke();
    },
    circle(c, w, hi, dpr) {
      const values = bands(48);
      const r = hi * 0.2;
      c.strokeStyle = lamp();
      c.lineWidth = 3 * dpr;
      c.lineCap = "round";
      // Both halves the same, so there is no jump where bass and treble meet.
      for (let i = 0; i < 96; i++) {
        const v = values[i < 48 ? i : 95 - i];
        const a = ((i + 0.5) / 96) * 2 * Math.PI - Math.PI / 2;
        c.beginPath();
        c.moveTo(w / 2 + Math.cos(a) * r, hi / 2 + Math.sin(a) * r);
        c.lineTo(w / 2 + Math.cos(a) * (r + 1 + v * hi * 0.28), hi / 2 + Math.sin(a) * (r + 1 + v * hi * 0.28));
        c.stroke();
      }
    },
    mirror(c, w, hi, dpr) {
      const values = bands(24);
      const wide = w / 48;
      c.fillStyle = lamp();
      for (let i = 0; i < 48; i++) {
        const v = Math.max(0.01, values[i < 24 ? 23 - i : i - 24]);
        c.fillRect(i * wide, hi / 2 - (v * hi) / 2, wide - 3 * dpr, v * hi);
      }
    },
    mpx(c, w, hi, dpr) {
      const bottom = hi - 18 * dpr;
      const end = mpx.rate / 2000; // kHz
      c.fillStyle = "oklch(0.76 0.014 88)";
      c.textAlign = "center";
      for (const [f, name] of [[19, "Pilot 19"], [38, "Stereo 38"], [57, "RDS 57"]]) if (f < end) {
        c.fillText(name, (f / end) * w, hi - 4 * dpr);
        c.globalAlpha = 0.16;
        c.fillRect((f / end) * w, 0, dpr, bottom);
        c.globalAlpha = 1;
      }
      if (!smooth.length) return c.fillText("Waiting for the server", w / 2, hi / 2);
      const db = smooth.map((v) => 20 * Math.log10(Math.max(1e-9, v)));
      const top = Math.max(...db) + 4;
      reeds(c, w, bottom, dpr, lamp(), (from, to) => 1 - (top - Math.max(...db.slice(Math.floor(from * db.length), Math.ceil(to * db.length)))) / 80);
    },
  };
  views();
  return {
    set mpx(value) {
      if (JSON.stringify(value) === JSON.stringify(mpx)) return;
      mpx = value;
      views();
    },
    /** Levels of both sides in dB. */
    get sides() {
      return side.map((s) => s.db);
    },
    /** Call once per frame, after sound.listen(). */
    draw(dt) {
      measure(dt);
      const dpr = Math.min(devicePixelRatio, 2);
      const w = Math.round(canvas.clientWidth * dpr);
      const hi = Math.round(canvas.clientHeight * dpr);
      if (!w || !hi) return;
      if (canvas.width !== w || canvas.height !== hi) [canvas.width, canvas.height] = [w, hi];
      const c = canvas.getContext("2d");
      c.clearRect(0, 0, w, hi);
      c.font = `${12 * dpr}px Archivo, sans-serif`;
      c.textBaseline = "alphabetic";
      paint[view](c, w, hi, dpr, dt);
    },
  };
}
