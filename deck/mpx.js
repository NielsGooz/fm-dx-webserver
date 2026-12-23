/** Measures the whole FM signal (MPX): how far the pilot, the RDS and everything together push the carrier, in kHz. Runs only while a page looks. */
// The idea and the ranges come from MetricsMonitor by Highpoint, https://github.com/Highpoint2000/MetricsMonitor. The code is new.
const { spawn } = require('child_process');
const { WebSocket, WebSocketServer } = require('ws');
const { logInfo, logWarn } = require('../server/console');
const { serverConfig } = require('../server/server_config');
const checkFFmpeg = require('../server/stream/checkFFmpeg');

const RATE = 192000;
const BLOCK = RATE / 20; // 50 ms. Holds whole turns of 19 and 57 kHz, so nothing leaks from one into the other.
const TURN = 192; // Samples after which 19 and 57 kHz both start again.
const POINTS = 512; // Of the spectrum: 375 Hz each.
// The filter gives the mean power of the RDS, but its level in kHz is about the peaks. These are this much higher, measured with the RDS of `bench/mpx.mjs`.
const RDS_PEAK = 1.443;

const wave = (f) => [Math.cos, Math.sin].map((turn) => Float64Array.from({ length: TURN }, (_, i) => turn((2 * Math.PI * f * i) / RATE)));
const [cos19, sin19] = wave(19000);
const [cos57, sin57] = wave(57000);
const hann = Float64Array.from({ length: POINTS }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / POINTS));
const circle = Float64Array.from({ length: POINTS }, (_, i) => Math.cos((2 * Math.PI * i) / POINTS));

/** Lets through what is below f. Three of them in a row make a Butterworth filter of the sixth order: loud stereo sound ends only 1.6 kHz below the RDS. */
function low(f, q) {
  const w = (2 * Math.PI * f) / RATE;
  const a = Math.sin(w) / (2 * q);
  const b = (1 - Math.cos(w)) / 2 / (1 + a);
  const [a1, a2] = [(-2 * Math.cos(w)) / (1 + a), (1 - a) / (1 + a)];
  let [z1, z2] = [0, 0];
  return (x) => {
    const y = b * x + z1;
    z1 = 2 * b * x - a1 * y + z2;
    z2 = b * x - a2 * y;
    return y;
  };
}

const through = ([a, b, c], x) => c(b(a(x)));

/** Takes blocks of 50 ms with two sides, and gives shares of the loudest level that the card can take. */
function createMeter() {
  const x = new Float64Array(BLOCK);
  const filters = [0, 1].map(() => [0.5176, 0.7071, 1.9319].map((q) => low(2400, q)));
  let [dc, peak, pilot, rds] = [null, 0, 0, 0];
  return (pcm, spectrum) => {
    // Many tuners put the signal on one side only.
    const power = [0, 0];
    for (let i = 0; i < BLOCK * 2; i++) power[i & 1] += pcm[i] * pcm[i];
    const side = power[1] > power[0] * 1.5 ? 1 : 0;
    let mean = 0;
    for (let i = 0; i < BLOCK; i++) mean += x[i] = pcm[i * 2 + side] / 32768;
    mean /= BLOCK;
    dc = dc === null ? mean : dc + (mean - dc) * 0.05; // Slow, or it takes the bass for an offset.

    let [max, i19, q19, sum] = [0, 0, 0, 0];
    for (let i = 0; i < BLOCK; i++) {
      const v = (x[i] -= dc);
      const t = i % TURN;
      max = Math.max(max, Math.abs(v));
      i19 += v * cos19[t];
      q19 += v * sin19[t];
      const a = through(filters[0], v * cos57[t]);
      const b = through(filters[1], v * sin57[t]);
      sum += a * a + b * b;
    }
    peak = Math.max(max, peak * Math.exp(-0.05 / 1.5));
    pilot += ((2 * Math.hypot(i19, q19)) / BLOCK - pilot) * 0.25;
    rds += (2 * Math.sqrt(sum / BLOCK) * RDS_PEAK - rds) * 0.25;
    return { peak, pilot, rds, value: spectrum ? lines(x) : [] };
  };
}

/** The strength of 256 frequencies from 0 to 96 kHz. */
// ponytail: a plain transform of 512 points, 20 times a second. An FFT when the picture has to be finer.
function lines(x) {
  return Array.from({ length: POINTS / 2 }, (_, k) => {
    let [re, im] = [0, 0];
    for (let i = 0; i < POINTS; i++) {
      const v = x[i] * hann[i];
      re += v * circle[(k * i) % POINTS];
      im += v * circle[(k * i + POINTS / 4) % POINTS];
    }
    return Number(((4 * Math.hypot(re, im)) / POINTS).toPrecision(3));
  });
}

// ---------------------------------------------------------------- the sound card

/** The program that reads the card. It gets the name of the card as it is, without a shell. */
async function recorder(device) {
  if (process.platform === 'linux') return ['arecord', ['-q', '-D', device.replace(/^hw:/, 'plughw:'), '-f', 'S16_LE', '-r', RATE, '-c', 2, '-t', 'raw']];
  if (process.platform === 'darwin') return ['sox', ['-q', '-t', 'coreaudio', device, '-t', 'raw', '-e', 'signed', '-b', 16, '-L', '-r', RATE, '-c', 2, '-']];
  return [await checkFFmpeg(), ['-loglevel', 'error', '-f', 'dshow', '-audio_buffer_size', 50, '-sample_rate', RATE, '-i', `audio=${device}`, '-f', 's16le', '-ar', RATE, '-ac', 2, 'pipe:1']];
}

const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
let running = null; // { child } while the card is read.
let idle, again;
let told = ''; // The last complaint, so the log does not repeat it every 10 seconds.

async function start() {
  clearTimeout(idle);
  clearTimeout(again);
  const device = serverConfig.mpx?.device;
  if (running || !device || !sockets.clients.size) return;
  const mine = (running = {});
  const [program, args] = await recorder(device);
  if (running !== mine) return; // Everyone left in the meantime.
  const child = (mine.child = spawn(program, args.map(String), { stdio: ['ignore', 'pipe', 'pipe'] }));
  const measure = createMeter();
  const block = Buffer.alloc(BLOCK * 4);
  const pcm = new Int16Array(block.buffer, block.byteOffset, BLOCK * 2);
  let full = 0;
  let why = '';
  child.stdout.on('data', (data) => {
    for (let at = 0; at < data.length; ) {
      const n = data.copy(block, full, at);
      at += n;
      full += n;
      if (full < block.length) break;
      full = 0;
      if (told !== 'on') logInfo(`[MPX] Measuring on ${device}`);
      told = 'on';
      send(measure(pcm, [...sockets.clients].some((ws) => ws.spectrum)));
    }
  });
  child.stderr.on('data', (d) => (why = String(d).trim().split('\n').at(-1) || why));
  child.on('error', (e) => (why = e.message));
  child.on('close', () => {
    if (running !== mine) return;
    running = null;
    if (told !== why) logWarn(`[MPX] Cannot read ${device}: ${why || 'the program stopped'}. Trying again every 10 seconds.`);
    told = why;
    again = setTimeout(start, 10000);
  });
}

function stop() {
  clearTimeout(again);
  const { child } = running ?? {};
  running = null;
  child?.kill();
}

function send({ peak, pilot, rds, value }) {
  const full = Number(serverConfig.mpx.fullScale) || 300;
  const khz = (share) => Number((share * full).toFixed(2));
  const levels = { type: 'MPX', peak: khz(peak), pilotKHz: khz(pilot), rdsKHz: khz(rds) };
  const [short, long] = [JSON.stringify(levels), value.length && JSON.stringify({ ...levels, value })];
  for (const ws of sockets.clients) if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 65536) ws.send(ws.spectrum && long ? long : short);
}

sockets.on('connection', (ws) => {
  ws.on('error', () => {});
  ws.on('message', (m) => (ws.spectrum = String(m).includes('spectrum')));
  // The next page often comes right after this one, and opening a card takes time.
  ws.on('close', () => {
    if (sockets.clients.size) return;
    clearTimeout(idle);
    idle = setTimeout(stop, 10000);
  });
  void start();
});

module.exports = {
  /** What the page needs to know, or null when no card is chosen. */
  info: () => (serverConfig.mpx?.device ? { rate: RATE, at: 'deck-mpx' } : null),
  upgrade: (request, socket, head) => sockets.handleUpgrade(request, socket, head, (ws) => sockets.emit('connection', ws, request)),
  createMeter,
  RATE,
};
