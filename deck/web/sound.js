/**
 * Plays the sound of the server: MP3 frames over a WebSocket.
 * It decodes with `decodeAudioData`, because WebCodecs and AudioWorklet need HTTPS and many receivers have none.
 */
import { socketUrl } from "./common.js";

const RATES = [44100, 48000, 32000];
const BITS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const PER_FRAME = 1152;
const GROUP = 4; // Frames that are played at once: 96 ms.
const LEAD = 2; // Frames in front of them that only warm up the decoder: MP3 frames overlap.

// Seconds in stock. The least on an even network, the first guess, and the most. More would make tuning feel slow.
const LEAST = 0.2;
const GUESS = 0.6;
const MOST = 2.5;
const SPARE = 0.12; // On top of what the network needs: time to decode, and a page that is busy drawing.
const MEMORY = 180; // Seconds that one hiccup of the network counts.

/** Bytes of the MPEG-1 layer 3 frame that starts here, or 0. */
function frameSize(b, i) {
  if (b[i] !== 0xff || (b[i + 1] & 0xfe) !== 0xfa) return 0;
  const bits = BITS[b[i + 2] >> 4];
  const rate = RATES[(b[i + 2] >> 2) & 3];
  return bits && rate ? Math.floor((144000 * bits) / rate) + ((b[i + 2] >> 1) & 1) : 0;
}

/** Cuts the stream into whole frames. A listener can join in the middle of one. */
export function cutter() {
  let rest = new Uint8Array(0);
  let locked = false;
  return (data) => {
    const b = new Uint8Array(rest.length + data.length);
    b.set(rest);
    b.set(data, rest.length);
    const frames = [];
    let i = 0;
    while (i + 4 <= b.length) {
      const size = frameSize(b, i);
      // Until it is sure of the rhythm, it wants to see the next frame too.
      if (!size || (!locked && i + size + 4 <= b.length && !frameSize(b, i + size))) {
        locked = false;
        i++;
        continue;
      }
      if (i + size + (locked ? 0 : 4) > b.length) break;
      locked = true;
      frames.push(b.slice(i, i + size));
      i += size;
    }
    rest = b.slice(i);
    return frames;
  };
}

/**
 * The last `want` samples in `takes` samples: a little faster or slower. The playbackRate of a browser is not exact where two pieces meet,
 * and that clicks at every join. This is: the first sample of the next piece is one step after the last one here.
 */
export function stretch(sound, want, takes) {
  const out = new AudioBuffer({ numberOfChannels: sound.numberOfChannels, length: takes, sampleRate: sound.sampleRate });
  const from = sound.length - want;
  for (let side = 0; side < sound.numberOfChannels; side++) {
    const a = sound.getChannelData(side);
    const b = out.getChannelData(side);
    for (let i = 0; i < takes; i++) {
      const at = from + (i * want) / takes;
      const n = Math.floor(at);
      const x = at - n;
      // A curve through four samples. At the very end one is missing: go straight on.
      const p1 = a[n];
      const p0 = n ? a[n - 1] : p1;
      const p2 = n + 1 < a.length ? a[n + 1] : 2 * p1 - p0;
      const p3 = n + 2 < a.length ? a[n + 2] : 2 * p2 - p1;
      b[i] = p1 + 0.5 * x * (p2 - p0 + x * (2 * p0 - 5 * p1 + 4 * p2 - p3 + x * (3 * (p1 - p2) + p3 - p0)));
    }
  }
  return out;
}

/** Loudest level between two frequencies, 0 to 1. The spectrum is that of an AnalyserNode. */
export function loudest(spectrum, rate, from, to) {
  const scale = spectrum.length / (rate / 2);
  const a = from * scale;
  const b = to * scale;
  const i = Math.min(spectrum.length - 2, Math.floor(a));
  if (b - a < 1) return (spectrum[i] + (spectrum[i + 1] - spectrum[i]) * (a - i)) / 255;
  let max = 0;
  for (let n = i; n < b && n < spectrum.length; n++) max = Math.max(max, spectrum[n]);
  return max / 255;
}

/** state: "off", "connecting", "on" or "lost". */
export function createSound(onState) {
  let audio, gain, ear, fine, sides, socket, retry, watch;
  let state = "off";
  let volume = 1;
  let spectrum = new Uint8Array(1024);
  const wide = new Uint8Array(2048);
  let late = 0;
  const set = (s) => s !== state && onState((state = s));

  let target = GUESS; // Seconds that should be in stock. Stays when the connection has to start again.

  function connect() {
    let next = 0; // When the sound so far ends, in samples, so groups join without a gap.
    let run = 0; // Counts the starts. Zero is a wait for the first stock.
    let playing = false;
    let speed = 1;
    let frames = [];
    let order = Promise.resolve();
    // How far each delivery ran behind the sound in it. The difference between the best and the worst is the stock that is needed.
    const born = performance.now() / 1000;
    let heard = 0;
    let behind = [];
    let best = 0;
    const cut = cutter();
    const ws = (socket = new WebSocket(socketUrl("audio")));
    ws.binaryType = "arraybuffer";
    ws.onopen = () => ws.send('{"type":"fallback","data":"mp3"}');
    ws.onclose = () => {
      if (ws !== socket) return;
      set("lost");
      retry = setTimeout(connect, 1500);
    };
    // Wi-Fi can be silent for seconds and then deliver everything. A new connection would lose that.
    const alive = () => {
      clearTimeout(watch);
      watch = setTimeout(() => ws === socket && ws.close(), 12000);
    };
    alive();

    const length = (f) => PER_FRAME / RATES[(f[2] >> 2) & 3];
    function learn(fresh) {
      const now = performance.now() / 1000;
      for (const f of fresh) heard += length(f);
      behind.push([now, now - heard]);
      while (behind[0][0] < now - MEMORY) behind.shift();
      const late = behind.map((b) => b[1]);
      best = Math.min(...late);
      const need = Math.max(...late) - best + SPARE;
      // Nothing is known yet in the first seconds. Then the old value is the best guess.
      target = Math.min(MOST, Math.max(LEAST, need, now - born < 10 ? target : 0));
      return now - heard - best;
    }
    let decoding = 0; // Seconds that are with the decoder.
    const stock = () => next / audio.sampleRate - audio.currentTime + decoding;

    ws.onmessage = ({ data }) => {
      if (ws !== socket || typeof data === "string") return;
      alive();
      const fresh = cut(new Uint8Array(data));
      if (!fresh.length) return;
      frames.push(...fresh);
      const delay = learn(fresh);
      if (audio.state !== "running") return void (frames = frames.slice(-LEAD), (playing = false)); // It would only pile up.
      if (playing && stock() < 0.01) {
        playing = false;
        late++;
      }
      if (playing) {
        // What would be in stock if this delivery had been on time. A page that slept wakes up with a pile: start again.
        const room = stock() + (frames.length - LEAD) * length(fresh[0]) + delay;
        if (room > target + 1.5) playing = false;
        // The clock of the sender is never exactly ours. Half a percent faster or slower is not audible.
        else if (Math.abs(room - target) > 0.1) speed = room > target ? 1.005 : 0.995;
        else if (Math.abs(room - target) < 0.02) speed = 1;
      }
      if (!playing) {
        const enough = Math.ceil(target / length(fresh[0])) + LEAD;
        if (frames.length < enough) return;
        // After a hiccup everything comes at once. The oldest part is too late to play.
        frames = frames.slice(-enough);
        run++;
        decoding = 0;
        playing = true;
        speed = 1;
        next = Math.ceil((audio.currentTime + 0.05) * audio.sampleRate);
      }
      while (frames.length >= LEAD + GROUP) {
        const part = frames.slice(0, LEAD + GROUP);
        frames = frames.slice(GROUP);
        const bytes = new Uint8Array(part.reduce((n, f) => n + f.length, 0));
        part.reduce((at, f) => (bytes.set(f, at), at + f.length), 0);
        const decoded = audio.decodeAudioData(bytes.buffer).catch(() => null);
        const mine = run;
        const takes = GROUP * length(part[0]);
        decoding += takes;
        order = order.then(async () => {
          const sound = await decoded;
          if (ws !== socket || mine !== run) return;
          decoding -= takes;
          if (sound) play(sound);
        });
      }
    };
    function play(sound) {
      const rate = audio.sampleRate;
      // The end is what counts. Browsers differ in how much they drop at the start.
      const want = Math.min(sound.length, Math.round((GROUP * PER_FRAME * sound.sampleRate) / 48000));
      if (next / rate < audio.currentTime) next = Math.ceil((audio.currentTime + 0.02) * rate); // The decoder was late.
      const takes = Math.round(want / speed);
      const source = new AudioBufferSourceNode(audio, { buffer: takes === want ? sound : stretch(sound, want, takes) });
      source.connect(ear);
      source.start(next / rate, takes === want ? (sound.length - want) / rate : 0, takes / rate);
      source.onended = () => source.disconnect();
      next += takes;
      set("on");
    }
  }

  return {
    get state() {
      return state;
    },
    /** Times that the stock ran dry. */
    get late() {
      return late;
    },
    /** Seconds that the player wants in stock. */
    get target() {
      return target;
    },
    get rate() {
      return audio?.sampleRate ?? 48000;
    },
    start() {
      if (state !== "off") return;
      if (!audio) {
        if (navigator.audioSession) navigator.audioSession.type = "playback"; // iPhone: also with the ring switch off.
        audio = new AudioContext({ sampleRate: 48000, latencyHint: "balanced" });
        // A call, or another app, pauses the sound of a phone. Go on when the page is back.
        const wake = () => state !== "off" && audio.state !== "running" && void audio.resume().catch(() => {});
        document.addEventListener("visibilitychange", () => !document.hidden && wake());
        document.addEventListener("pointerup", wake);
        ear = new AnalyserNode(audio, { fftSize: 2048, smoothingTimeConstant: 0.72, channelCount: 2, channelCountMode: "explicit" });
        gain = new GainNode(audio, { gain: volume * volume });
        ear.connect(gain).connect(audio.destination);
        const split = new ChannelSplitterNode(audio, { numberOfOutputs: 2 });
        sides = [0, 1].map(() => new AnalyserNode(audio, { fftSize: 2048 }));
        ear.connect(split);
        // The meters show the whole range. The glass above looks only at what is easy to see.
        fine = new AnalyserNode(audio, { fftSize: 4096, smoothingTimeConstant: 0.6, minDecibels: -85, maxDecibels: -8 });
        ear.connect(fine);
        sides.forEach((s, i) => split.connect(s, i));
      }
      void audio.resume();
      set("connecting");
      connect();
    },
    stop() {
      clearTimeout(retry);
      clearTimeout(watch);
      const ws = socket;
      socket = null;
      ws?.close();
      void audio?.suspend();
      set("off");
    },
    set volume(v) {
      volume = v;
      gain?.gain.setTargetAtTime(v * v, audio.currentTime, 0.015); // Squared: the ear hears in steps of that kind.
    },
    /** Call once per frame, before `band`. */
    listen() {
      if (state !== "on") return [spectrum, wide].forEach((s) => s.fill(0));
      ear.getByteFrequencyData(spectrum);
      fine.getByteFrequencyData(wide);
    },
    /** The last 2048 samples of the left (0) or right (1) side. */
    wave(side, samples) {
      if (state === "on") sides[side].getFloatTimeDomainData(samples);
      else samples.fill(0);
    },
    band: (from, to) => loudest(wide, audio?.sampleRate ?? 48000, from, to),
    /** The same for the glass. */
    glow: (from, to) => loudest(spectrum, audio?.sampleRate ?? 48000, from, to),
  };
}
