/** Shows the sound that plays: a VU meter with a needle for each side, and bands, spectrum and wave. */
import { $, h, ladder, RED, reeds, saved, still } from "./common.js";

const VIEWS = { led: "LED", bars: "Bars", spectrum: "Spectrum", wave: "Wave", circle: "Circle", mirror: "Mirror" };
const N = 2048;

// ---------------------------------------------------------------- the VU meter

// The scale and the movement are those of BingBong, https://github.com/NielsGooz/BingBong, MIT, Copyright (c) 2026 Gooz.
// A VU scale is linear in voltage: 0 VU sits at 71% of full travel, +3 VU at 100%.
const MARKS = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3];
const NAMED = [-20, -10, -5, -3, 0, 3]; // There is no room for all of them.
const volts = (vu) => 10 ** (vu / 20);
// ponytail: one level for every tuner, -20 dBFS as in a studio. A TEF gives its stations at -21 to -27. Make it a setting when a louder tuner pins the needles.
const ZERO = 0.1;
const REACH = 104; // Degrees from rest to full.
const lean = (v) => REACH * Math.min(1.04, v * 0.708) - REACH / 2; // From level: down is quiet, up is loud.

/** One housing with a scale at both ends. Both needles go up with the sound, so they mirror each other when left and right are as loud. */
function drawVu(svg) {
  const half = (side) => {
    const out = side ? 1 : -1;
    const x0 = 150 + out * 11;
    const at = (v, r) => {
      const a = (lean(v) * Math.PI) / 180;
      return [x0 + out * r * Math.cos(a), 105 - r * Math.sin(a)].map((n) => n.toFixed(2)).join(" ");
    };
    const arc = (a, b, r) => `M${at(a, r)} A${r} ${r} 0 0 ${side ? 0 : 1} ${at(b, r)}`;
    const marks = MARKS.map((vu) => {
      const [x, y] = at(volts(vu), 105).split(" ");
      const named = NAMED.includes(vu);
      return `<g class="vu-mark${vu > 0 ? " hot" : ""}"><path d="M${at(volts(vu), 84)} L${at(volts(vu), named ? 94 : 90)}"/>${named ? `<text x="${x}" y="${y}" dy="4.6">${Math.abs(vu)}</text>` : ""}</g>`;
    });
    const hand = (shade) => `<g class="twin-hand" data-side="${side}"${shade ? ' opacity=".2"' : ""}><path d="M${x0} ${shade ? 109 : 105} h${out * 112}"/></g>`;
    return `<path class="vu-arc" d="${arc(0, 1, 84)}"/><path class="vu-hot" d="${arc(volts(0.15), volts(3), 86)}"/>${marks.join("")}<text class="vu-side" x="${150 + out * 34}" y="190">${side ? "R" : "L"}</text>${hand(true)}${hand(false)}`;
  };
  // Only numbers and fixed texts, nothing from outside.
  svg.innerHTML = `
    <defs><radialGradient id="twin-face" cx="50%" cy="50%" r="62%"><stop offset="0" stop-color="#fff6d8"/><stop offset=".55" stop-color="#f6dfa8"/><stop offset="1" stop-color="#b98e4c"/></radialGradient>
    <clipPath id="twin-edge"><rect width="300" height="210" rx="34"/></clipPath></defs>
    <g clip-path="url(#twin-edge)"><rect width="300" height="210" fill="#4a3f2d"/><rect class="vu-lamp" width="300" height="210" fill="url(#twin-face)"/>
    <text x="150" y="38" class="vu-name">VU</text><circle class="vu-peak" cx="150" cy="185" r="5" fill="#f5200c"/>
    ${half(0)}${half(1)}
    <rect x="137" y="79" width="26" height="52" rx="6" fill="#17150f"/><rect x="137.5" y="79.5" width="25" height="51" rx="5.5" fill="none" style="stroke:#fff;stroke-opacity:.14"/>
    <path d="M0 0 H300 V34 Q150 74 0 94z" fill="#fff" opacity=".1"/></g>`;
}

/** A damped spring that reaches 99% in about 300 ms with roughly 1% overshoot, as in a real VU meter. 1 is 0 VU. */
function createNeedle() {
  let [pos, v] = [0, 0];
  return (target, dt) => {
    for (let left = Math.min(dt, 0.1); left > 0; left -= 0.004) {
      const s = Math.min(left, 0.004);
      v += (14.5 * 14.5 * (target - pos) - 2 * 0.82 * 14.5 * v) * s;
      pos += v * s;
    }
    if (pos < 0 || pos > 1.5) [pos, v] = [pos < 0 ? 0 : 1.5, 0];
    return pos;
  };
}

// ---------------------------------------------------------------- the views

/** `ear` gives what to measure: the sound that plays, or the one that is only followed. */
export function createMeters({ ear, lamp }) {
  const canvas = $("#sound canvas");
  const choose = $("#sound-view");
  const wave = [new Float32Array(N), new Float32Array(N)];
  const vu = $("#vu");
  drawVu(vu);
  const side = [0, 1].map((i) => ({ db: -99, move: createNeedle(), hands: vu.querySelectorAll(`[data-side="${i}"]`), pivot: `${150 + (i ? 11 : -11)} 105` }));
  const led = $(".vu-peak", vu);
  const held = [];
  let lit = 0; // Seconds that the red lamp stays on.
  let view;

  choose.replaceChildren(...Object.entries(VIEWS).map(([id, name]) => h("option", { value: id }, name)));
  const show = () => {
    held.length = 0;
    view = VIEWS[saved.get("deckView")] ? saved.get("deckView") : "led";
    choose.value = view;
  };
  choose.onchange = () => {
    saved.set("deckView", choose.value);
    show();
  };
  show();

  function measure(dt) {
    lit -= dt;
    side.forEach((s, i) => {
      ear().wave(i, wave[i]);
      let [max, sum] = [0, 0];
      for (const v of wave[i]) {
        max = Math.max(max, Math.abs(v));
        sum += Math.abs(v);
      }
      s.db = max ? 20 * Math.log10(max) : -99;
      if (max > 0.97) lit = 0.25;
      // The mean of the sound without its sign, scaled so a tone reads right.
      const turn = lean(s.move(((sum / N) * 1.1107) / ZERO, dt)) * (i ? -1 : 1);
      for (const el of s.hands) el.setAttribute("transform", `rotate(${turn.toFixed(2)} ${s.pivot})`);
    });
    led.style.opacity = lit > 0 ? 1 : 0.16;
  }

  /** n values from 0 to 1, in steps that sound equally wide. */
  const bands = (n) => {
    const at = (i) => 40 * (15000 / 40) ** (i / n);
    return Array.from({ length: n }, (_, i) => ear().band(at(i), at(i + 1)));
  };
  const fall = (values, dt) => values.map((v, i) => (held[i] = Math.max(v, (held[i] ?? 0) - 0.45 * dt)));

  const paint = {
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
      values.forEach((v, i) => ladder(c, i * wide, 0, wide - 4 * dpr, hi, v, tops[i], dpr, 18, (share) => (share > 0.86 ? RED : lamp())));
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
      reeds(c, w, bottom, dpr, lamp(), (from, to) => ear().band(f(from), f(to)));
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
  };
  return {
    /** Loudest of the last moment on both sides, in dB. */
    get sides() {
      return side.map((s) => s.db);
    },
    /** Call once per frame, after sound.listen(). */
    draw(dt) {
      measure(dt);
      const sheet = still(canvas);
      if (sheet) paint[view](sheet.c, sheet.w, sheet.hi, sheet.dpr, dt);
    },
  };
}
