/**
 * Plays the sound of the server: MP3 frames over a WebSocket.
 * It decodes with `decodeAudioData`, because WebCodecs and AudioWorklet need HTTPS and many receivers have none.
 */
import { socketUrl } from "./common.js";

const RATES = [44100, 48000, 32000];
const BITS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const PER_FRAME = 1152;
const GROUP = 2; // Frames that are played at once: 48 ms.
const LEAD = 2; // Frames in front of them that only warm up the decoder: MP3 frames overlap.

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

/** state: "off", "connecting", "on" or "lost". */
export function createSound(onState) {
  let audio, gain, ear, fine, sides, socket, retry, watch;
  let state = "off";
  let volume = 1;
  let spectrum = new Uint8Array(1024);
  const wide = new Uint8Array(2048);
  let late = 0;
  const set = (s) => s !== state && onState((state = s));

  function connect() {
    let next = 0; // In samples, so groups join without a gap.
    let ahead = 0.12; // Seconds in stock. Grows when the network proves to be uneven.
    let mean = null;
    let frames = [];
    let order = Promise.resolve();
    const cut = cutter();
    const ws = (socket = new WebSocket(socketUrl("audio")));
    ws.binaryType = "arraybuffer";
    ws.onopen = () => ws.send('{"type":"fallback","data":"mp3"}');
    ws.onclose = () => {
      if (ws !== socket) return;
      set("lost");
      retry = setTimeout(connect, 1500);
    };
    const alive = () => {
      clearTimeout(watch);
      watch = setTimeout(() => ws === socket && ws.close(), 4000);
    };
    alive();
    ws.onmessage = ({ data }) => {
      if (ws !== socket || typeof data === "string") return;
      alive();
      frames.push(...cut(new Uint8Array(data)));
      while (frames.length >= LEAD + GROUP) {
        const part = frames.slice(0, LEAD + GROUP);
        frames = frames.slice(GROUP);
        const bytes = new Uint8Array(part.reduce((n, f) => n + f.length, 0));
        part.reduce((at, f) => (bytes.set(f, at), at + f.length), 0);
        const decoded = audio.decodeAudioData(bytes.buffer).catch(() => null);
        order = order.then(async () => {
          const sound = await decoded;
          if (sound && ws === socket) play(sound);
        });
      }
    };
    function play(sound) {
      const rate = audio.sampleRate;
      // The end is what counts. Browsers differ in how much they drop at the start.
      const want = Math.min(sound.length, GROUP * PER_FRAME);
      const now = audio.currentTime;
      let stock = next / rate - now;
      if (stock < 0.005) {
        if (mean !== null) {
          ahead = Math.min(0.6, ahead + 0.04);
          late++;
        }
        next = Math.ceil((now + ahead) * rate);
        mean = stock = ahead;
      } else if (stock > ahead + 0.4) return; // A page that slept wakes up with a pile. Drop it.
      mean += (stock - mean) * 0.02;
      const source = new AudioBufferSourceNode(audio, { buffer: sound });
      // The clock of the sender is never exactly ours. Half a percent faster or slower is not audible.
      const speed = mean > ahead + 0.05 ? 1.005 : mean < ahead - 0.05 ? 0.995 : 1;
      source.playbackRate.value = speed;
      source.connect(ear);
      source.start(next / rate, (sound.length - want) / rate, want / rate);
      source.onended = () => source.disconnect();
      next += Math.round(want / speed);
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
    get rate() {
      return audio?.sampleRate ?? 48000;
    },
    start() {
      if (state !== "off") return;
      if (!audio) {
        if (navigator.audioSession) navigator.audioSession.type = "playback"; // iPhone: also with the ring switch off.
        audio = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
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
    /** The same for the glass. */
    glow(from, to) {
      return this.band(from, to, spectrum);
    },
    /** Loudest level between two frequencies, 0 to 1. */
    band(from, to, spectrum = wide) {
      const scale = spectrum.length / ((audio?.sampleRate ?? 48000) / 2);
      const a = from * scale;
      const b = to * scale;
      const i = Math.min(spectrum.length - 2, Math.floor(a));
      if (b - a < 1) return (spectrum[i] + (spectrum[i + 1] - spectrum[i]) * (a - i)) / 255;
      let max = 0;
      for (let n = i; n < b && n < spectrum.length; n++) max = Math.max(max, spectrum[n]);
      return max / 255;
    },
  };
}
