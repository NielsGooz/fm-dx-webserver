/**
 * Follows the sound without playing it, for the meters. A browser lets a page make sound only after a click, but reading along is fine:
 * nothing here is connected to a speaker. It takes the whole stream, so it runs only while someone looks at the meters.
 */
import { socketUrl, watch } from "./common.js";
import { cutter, loudest } from "./sound.js";

const RATE = 48000;
const PER_FRAME = 1152;
const GROUP = 8; // Frames that are decoded at once.
const LEAD = 2; // Frames in front of them that only warm up the decoder.
const STOCK = 0.5 * RATE; // The network delivers in bursts, the needles should not move in bursts.
const N = 4096;

const half = N / 2;
const cos = Float32Array.from({ length: half }, (_, i) => Math.cos((2 * Math.PI * i) / N));
const sin = Float32Array.from({ length: half }, (_, i) => -Math.sin((2 * Math.PI * i) / N));
const blackman = Float32Array.from({ length: N }, (_, i) => 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / N) + 0.08 * Math.cos((4 * Math.PI * i) / N));
const flipped = Uint16Array.from({ length: N }, (_, i) => parseInt(i.toString(2).padStart(Math.log2(N), "0").split("").reverse().join(""), 2));

/** Fourier transform in place. The input must be in the order of `flipped`. */
function transform(re, im) {
  for (let size = 2; size <= N; size *= 2) {
    for (let start = 0; start < N; start += size) {
      for (let i = 0; i < size / 2; i++) {
        const [a, b, t] = [start + i, start + i + size / 2, (i * N) / size];
        const x = re[b] * cos[t] - im[b] * sin[t];
        const y = re[b] * sin[t] + im[b] * cos[t];
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
    }
  }
}

/** `idle` says whether nobody else measures the sound now. */
export function createPeek(box, idle) {
  const decoder = new OfflineAudioContext(2, 1, RATE);
  const [re, im, smooth] = [new Float32Array(N), new Float32Array(N), new Float32Array(half)];
  const spectrum = new Uint8Array(half);
  let sides = [new Float32Array(N), new Float32Array(N)]; // What was, and what still comes.
  let at = N; // Where we are in it.
  let running = false; // False while it waits for a stock.
  let seen = false;
  let socket;

  function connect() {
    // Someone who saves data did not ask for a stream.
    const look = seen && idle() && !navigator.connection?.saveData;
    if (look === !!socket) return;
    const old = socket;
    socket = null;
    old?.close();
    sides = sides.map(() => new Float32Array(N));
    at = N;
    running = false;
    if (!look) return;
    const ws = (socket = new WebSocket(socketUrl("audio")));
    const cut = cutter();
    let frames = [];
    let order = Promise.resolve();
    ws.binaryType = "arraybuffer";
    ws.onopen = () => ws.send('{"type":"fallback","data":"mp3"}');
    ws.onmessage = ({ data }) => {
      if (typeof data === "string") return;
      frames.push(...cut(new Uint8Array(data)));
      while (frames.length >= LEAD + GROUP) {
        const bytes = new Blob(frames.slice(0, LEAD + GROUP)).arrayBuffer();
        frames = frames.slice(GROUP);
        order = order.then(async () => {
          const sound = await decoder.decodeAudioData(await bytes).catch(() => null);
          if (ws === socket && sound) add(sound);
        });
      }
    };
    ws.onclose = () =>
      ws === socket &&
      setTimeout(() => {
        if (ws !== socket) return;
        socket = null;
        connect();
      }, 5000);
  }
  watch(box, (now) => {
    seen = now;
    connect();
  });

  function add(sound) {
    const fresh = Math.min(sound.length, GROUP * PER_FRAME); // The end is what counts. Browsers differ in how much they drop at the start.
    // Drop what was shown. After a pile from the network, drop what is too old too.
    const end = sides[0].length;
    if (end - at > 3 * STOCK) at = end - STOCK;
    const from = Math.floor(at) - N;
    sides = sides.map((old, i) => {
      const next = new Float32Array(end - from + fresh);
      next.set(old.subarray(from));
      next.set(sound.getChannelData(Math.min(i, sound.numberOfChannels - 1)).subarray(sound.length - fresh), end - from);
      return next;
    });
    at -= from;
  }

  return {
    connect,
    /** Whether there is something to see. */
    get on() {
      return running;
    },
    /** Call once per frame. */
    listen(dt) {
      if (!socket) return;
      const left = sides[0].length - at;
      if (left >= STOCK) running = true;
      if (!running) return;
      at += Math.min(left, dt * RATE);
      if (at >= sides[0].length) running = false;
      // The same sums as an AnalyserNode with the settings of `fine` in sound.js, so the views look the same with and without Listen.
      const start = Math.floor(at) - N;
      for (let i = 0; i < N; i++) re[flipped[i]] = ((sides[0][start + i] + sides[1][start + i]) / 2) * blackman[i];
      im.fill(0);
      transform(re, im);
      for (let i = 0; i < half; i++) {
        smooth[i] = smooth[i] * 0.6 + (Math.hypot(re[i], im[i]) / N) * 0.4;
        spectrum[i] = Math.min(255, Math.max(0, ((20 * Math.log10(smooth[i] + 1e-12) + 85) / 77) * 255));
      }
    },
    wave(side, samples) {
      if (running) samples.set(sides[side].subarray(Math.floor(at) - samples.length, Math.floor(at)));
      else samples.fill(0);
    },
    band: (from, to) => (running ? loudest(spectrum, RATE, from, to) : 0),
  };
}
