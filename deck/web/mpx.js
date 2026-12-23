/** The whole FM signal of the station: how many kHz the pilot, everything together and the RDS take, and what is where in it. */
import { $, INK, ladder, RED, reeds, socketUrl, still, watch } from "./common.js";

/** A station may use 75 kHz in all. The pilot takes 8 to 10% of that, and RDS mostly 2 to 4 kHz. */
const SCALES = [
  { name: "Pilot", key: "pilotKHz", to: 16, step: 4, good: [6, 7.5] },
  { name: "MPX", key: "peak", to: 120, step: 30, good: [60, 75] },
  { name: "RDS", key: "rdsKHz", to: 16, step: 4, good: [2, 4] },
];

export function createMpx({ lamp }) {
  const box = $("#mpx");
  const [levels, lines] = box.querySelectorAll("canvas");
  let from = null; // { rate, at } when the server measures it: samples a second, and the address of the socket.
  let heard = null; // Its last message.
  let smooth = [];
  let then = 0;
  let seen = false;
  let socket, pulse;

  /** The server measures only while a page looks, so the socket is there only while this part is on the screen. */
  function connect() {
    const look = !!from && seen;
    if (look === !!socket) return;
    clearInterval(pulse);
    const old = socket;
    socket = null;
    old?.close();
    heard = null;
    smooth = [];
    if (!look) return;
    const ws = (socket = new WebSocket(socketUrl(from.at)));
    // The plugin stops when it does not hear this.
    const beat = () => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: "MPX", cmd: "spectrum_heartbeat" }));
    ws.onopen = beat;
    pulse = setInterval(beat, 3000);
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type !== "MPX") return;
      heard = m;
      if (!m.value?.length) return;
      const now = performance.now();
      const k = 1 - Math.exp((then - now) / 250); // The plugin sends more often than we do.
      then = now;
      smooth = m.value.map((v, i) => (smooth[i] ?? v) + (v - (smooth[i] ?? v)) * k);
    };
    ws.onclose = () =>
      socket === ws &&
      setTimeout(() => {
        if (socket !== ws) return;
        socket = null;
        connect();
      }, 8000);
  }
  watch(box, (now) => {
    seen = now;
    connect();
  });

  function paintLevels({ c, w, hi, dpr }) {
    const [top, bottom] = [22 * dpr, hi - 22 * dpr];
    const wide = w / SCALES.length;
    const bar = Math.min(34 * dpr, wide * 0.42);
    c.textBaseline = "middle";
    SCALES.forEach(({ name, key, to, step, good }, i) => {
      const v = heard?.[key];
      const x = i * wide + (wide - bar) / 2 + 13 * dpr;
      c.fillStyle = INK;
      c.textAlign = "center";
      c.fillText(v === undefined ? "-" : v.toFixed(1), x + bar / 2, 7 * dpr);
      c.fillText(name, x + bar / 2, hi - 7 * dpr);
      c.textAlign = "right";
      c.fillStyle = "oklch(0.68 0.014 88)";
      c.fillText("kHz", x - 6 * dpr, bottom - 4 * dpr); // In the place of the 0.
      for (let mark = step; mark <= to; mark += step) c.fillText(mark, x - 6 * dpr, Math.max(top + 4 * dpr, bottom - (mark / to) * (bottom - top)));
      // Light is where a station should be, red is too much.
      ladder(c, x, top, bar, bottom - top, (v ?? 0) / to, 0, dpr, 32, (s) => (s * to > good[1] ? RED : s * to >= good[0] ? "oklch(0.94 0.012 88)" : lamp()));
    });
  }

  function paintLines({ c, w, hi, dpr }) {
    const bottom = hi - 18 * dpr;
    const end = from.rate / 2000; // kHz
    c.fillStyle = "oklch(0.76 0.014 88)";
    c.textAlign = "center";
    for (const [f, name] of [[7.5, "Mono"], [19, "Pilot"], [38, "Stereo"], [57, "RDS"]]) if (f < end) {
      c.fillText(name, (f / end) * w, hi - 4 * dpr);
      if (name === "Mono") continue; // A whole piece of the band, not one line.
      c.globalAlpha = 0.16;
      c.fillRect((f / end) * w, 0, dpr, bottom);
      c.globalAlpha = 1;
    }
    if (!smooth.length) return c.fillText("Waiting for the server", w / 2, hi / 2);
    const db = smooth.map((v) => 20 * Math.log10(Math.max(1e-9, v)));
    const top = Math.max(...db) + 4;
    reeds(c, w, bottom, dpr, lamp(), (a, b) => 1 - (top - Math.max(...db.slice(Math.floor(a * db.length), Math.ceil(b * db.length)))) / 80);
  }

  return {
    set from(value) {
      if (JSON.stringify(value) === JSON.stringify(from)) return;
      from = value;
      box.hidden = !from;
      connect();
    },
    draw() {
      if (!from || !seen) return;
      for (const [el, paint] of [[levels, paintLevels], [lines, paintLines]]) {
        const sheet = still(el);
        if (sheet) paint(sheet);
      }
    },
  };
}
