// A tuner that does not exist: speaks like xdrd, sends RDS, and plays a tone. Tests steer it over HTTP.
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import net from "node:net";

const PASSWORD = "bench";
const RATE = 48000;
const state = { khz: 87500, signal: 45, stereo: true, pi: "8201", ps: "BENCH FM", text: "Nothing here is real", hz: 440, level: 0.25 };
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
  } else if (line[0] === "B") state.stereo = value !== "1";
  else if ("ZAGW".includes(line[0])) say(line);
}

setInterval(() => say(`S${state.stereo ? "s" : "m"}${state.signal.toFixed(2)}`), 66);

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
    group(`${hex((10 << 5) | 8 | part)}E0CD${pair(state.ps.padEnd(8), part * 2)}`);
  } else {
    const text = `${state.text}\r`.padEnd(Math.ceil((state.text.length + 1) / 4) * 4);
    const part = ((n - 1) / 2) % (text.length / 4);
    group(`${hex(0x2000 | (10 << 5) | (flag << 4) | part)}${pair(text, part * 4)}${pair(text, part * 4 + 2)}`);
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
      pcm.writeInt16LE(v, i * 4 + 2);
    }
    phase %= 2 * Math.PI;
    for (const e of ears) e.write(pcm);
  }
}, 5);

// ---------------------------------------------------------------- for the tests

http.createServer((request, response) => {
  let body = "";
  request.on("data", (d) => (body += d));
  request.on("end", () => {
    if (request.method === "PUT") {
      const { khz, ...rest } = JSON.parse(body);
      if (rest.text !== undefined && rest.text !== state.text) flag ^= 1; // Tells receivers that this is a new text.
      Object.assign(state, rest);
      if (khz) obey(`T${khz}`);
      if (rest.signal !== undefined) say(`S${state.stereo ? "s" : "m"}${state.signal.toFixed(2)}`);
    }
    if (request.method === "DELETE") commands.length = 0;
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ ...state, connected: !!client, listeners: ears.size, commands }));
  });
}).listen(9000);
