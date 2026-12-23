// A tuner that does not exist: speaks like xdrd, sends RDS, and plays a tone. Tests steer it over HTTP.
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import net from "node:net";
import { mpx, RATE as WIDE } from "./mpx.mjs";

const PASSWORD = "bench";
const RATE = 48000;
const state = { khz: 87500, signal: 45, stereo: true, mono: false, pi: "8201", ps: "BENCH FM", af: [98500, 101200, 104600], tp: true, text: "Nothing here is real", hz: 440, level: 0.25, right: 1, extra: "", scans: true, mpx: { tone: 60, pilot: 6.8, rds: 2.2 } };
// What the list of transmitters knows, and what a band scan finds.
const STATIONS = [
  { khz: 89100, sig: 38, name: "R. North", pi: "8301", mast: 1 },
  { khz: 98500, sig: 62, name: "Bench FM", pi: "8201", mast: 1 },
  { khz: 101200, sig: 55, name: "Bench <b>Two</b>", pi: "8202", mast: 2 },
  { khz: 98500, sig: 20, name: "Far Away", pi: "D301", mast: 3 },
];
const MASTS = { 1: { name: "Testville", itu: "HOL", lat: "52.100000", lon: "5.600000" }, 2: { name: "Hillside", itu: "HOL", lat: "52.500000", lon: "6.200000" }, 3: { name: "Farburg", itu: "D", lat: "48.100000", lon: "11.600000" } };
const commands = [];
let client = null;
const say = (line) => client?.write(`${line}\n`);

// ---------------------------------------------------------------- the tuner, as xdrd offers it

net.createServer((socket) => {
  const salt = randomBytes(8).toString("hex");
  let known = false;
  let rest = "";
  socket.write(`${salt}\n`);
  socket.on("error", () => {});
  socket.on("close", () => client === socket && (client = null));
  socket.on("data", (data) => {
    const lines = (rest + data).split("\n");
    rest = lines.pop();
    for (const line of lines) {
      if (!known) {
        if (line !== createHash("sha1").update(salt + PASSWORD).digest("hex")) return socket.end("a0\n");
        known = true;
        client = socket;
        socket.write("o1,0\nOK\n");
      } else obey(line);
    }
  });
}).listen(7373);

function obey(line) {
  commands.push({ at: Date.now(), line });
  if (commands.length > 5000) commands.shift();
  const value = line.slice(1);
  if (line[0] === "T" && Number(value) > 0) {
    state.khz = Number(value);
    say(`T${state.khz}`);
  } else if (line[0] === "B") state.mono = value === "1";
  else if ("ZAGW".includes(line[0])) say(line);
  else if (line[0] === "S") scan(line[1], Number(line.slice(2)));
}

// A band scan: three orders set the band, and a lone S starts it. The stations of STATIONS stand out from the noise.
const range = { a: 87500, b: 108000, c: 100 };
function scan(what, value) {
  if (what) return void (what in range && (range[what] = value));
  if (!state.scans) return;
  const points = [];
  for (let f = range.a; f <= range.b; f += range.c) points.push(`${f}=${Math.max(8 + ((f / 10) % 7) / 2, ...STATIONS.map((s) => s.sig - Math.abs(f - s.khz) * 0.25)).toFixed(1)}`);
  setTimeout(say, 400, `U${points.join(", ")}, `); // The comma at the end is real: some firmware sends it.
}

// A capital letter means: forced to mono.
const level = () => {
  const kind = state.stereo ? "s" : "m";
  say(`S${state.mono ? kind.toUpperCase() : kind}${state.signal.toFixed(2)}${state.extra}`);
};
setInterval(level, 66);

// ---------------------------------------------------------------- RDS, in the order and at the speed of a real station

const hex = (n) => n.toString(16).toUpperCase().padStart(4, "0");
const pair = (s, i) => hex((s.charCodeAt(i) << 8) | s.charCodeAt(i + 1));
// The firmware sends the PI code twice: on its own line, which the server reads, and in front of the group.
const group = (rest) => say(`P${state.pi}\nR${state.pi}${rest}00`);
let turn = 0;
let flag = 0;
setInterval(() => {
  const n = turn++;
  if (n % 2 === 0) {
    const part = (n / 2) % 4;
    // The list of other frequencies goes out in pairs, and starts with how many there are.
    const codes = [224 + state.af.length, ...state.af.map((f) => (f - 87500) / 100)];
    if (codes.length % 2) codes.push(205);
    const i = ((n / 2) % (codes.length / 2)) * 2;
    group(`${hex((state.tp ? 1024 : 0) | (10 << 5) | 8 | part)}${hex((codes[i] << 8) | codes[i + 1])}${pair(state.ps.padEnd(8), part * 2)}`);
  } else {
    const text = `${state.text}\r`.padEnd(Math.ceil((state.text.length + 1) / 4) * 4);
    const part = ((n - 1) / 2) % (text.length / 4);
    group(`${hex(0x2000 | (state.tp ? 1024 : 0) | (10 << 5) | (flag << 4) | part)}${pair(text, part * 4)}${pair(text, part * 4 + 2)}`);
  }
}, 1000 / 11.4);

// ---------------------------------------------------------------- the sound, for the fake arecord

const ears = new Set();
net.createServer((socket) => {
  ears.add(socket);
  socket.on("error", () => {});
  socket.on("close", () => ears.delete(socket));
}).listen(7374);

const FRAME = RATE / 100;
const start = performance.now();
let made = 0;
let phase = 0;
setInterval(() => {
  // On the clock, so a late timer does not make the sound run slow.
  for (; made * 10 <= performance.now() - start; made++) {
    const pcm = Buffer.alloc(FRAME * 4);
    for (let i = 0; i < FRAME; i++) {
      phase += (2 * Math.PI * state.hz) / RATE;
      const v = Math.round(Math.sin(phase) * state.level * 32767);
      pcm.writeInt16LE(v, i * 4);
      pcm.writeInt16LE(Math.round(v * state.right), i * 4 + 2);
    }
    phase %= 2 * Math.PI;
    for (const e of ears) e.write(pcm);
  }
}, 5);

// ---------------------------------------------------------------- the whole FM signal, for the same arecord

const meters = new Set();
net.createServer((socket) => {
  meters.add(socket);
  let sent = 0;
  const from = performance.now();
  const timer = setInterval(() => {
    const count = Math.round(((performance.now() - from) / 1000) * WIDE) - sent;
    socket.write(mpx(state.mpx, sent, count));
    sent += count;
  }, 20);
  socket.on("error", () => {});
  socket.on("close", () => {
    clearInterval(timer);
    meters.delete(socket);
  });
}).listen(7375);

// ---------------------------------------------------------------- for the tests

http.createServer((request, response) => {
  // The two services on the internet that fake-net.cjs sends here.
  if (request.url === "/api") {
    const locations = Object.fromEntries(Object.entries(MASTS).map(([id, m]) => [id, { ...m, stations: STATIONS.filter((s) => s.mast === Number(id)).map((s, i) => ({ id: id * 100 + i, freq: s.khz / 1000, station: s.name, pol: "v", erp: 10, pi: s.pi, ps: s.name.padEnd(8, "_").replaceAll(" ", "_") })) }]));
    return response.setHeader("Content-Type", "application/json").end(JSON.stringify({ locations }));
  }
  if (request.url === "/logos/HOL/") return response.end('<a href="../">../</a><a href="8201.svg">8201.svg</a>');
  if (request.url === "/logos/HOL/8201.svg") return response.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80" width="120" height="80"><rect width="120" height="80" rx="12" fill="#c81e3c"/><text x="60" y="52" font-family="sans-serif" font-weight="800" font-size="30" fill="#fff" text-anchor="middle">BENCH</text><script>fetch("/ran")</script></svg>');
  // The shop with the covers. The first answer is another singer with the same song.
  if (request.url.startsWith("/search?")) {
    const picture = (name) => `http://127.0.0.1:9000/${name}/100x100bb.png`;
    return response.end(JSON.stringify({ results: [{ artistName: "Someone Else", trackName: "Made-up Song", artworkUrl100: picture("wrong") }, { artistName: "Bench Band & Friends", trackName: "Made-Up Song (Remastered)", artworkUrl100: picture("right") }] }));
  }
  if (request.url === "/right/600x600bb.png") return response.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  let body = "";
  request.on("data", (d) => (body += d));
  request.on("end", () => {
    if (request.method === "PUT") {
      const { khz, ...rest } = JSON.parse(body);
      if (rest.text !== undefined && rest.text !== state.text) flag ^= 1; // Tells receivers that this is a new text.
      Object.assign(state, rest);
      if (khz) obey(`T${khz}`);
      if (rest.signal !== undefined) level();
    }
    if (request.method === "DELETE") commands.length = 0;
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ ...state, connected: !!client, listeners: ears.size, meters: meters.size, commands }));
  });
}).listen(9000);
