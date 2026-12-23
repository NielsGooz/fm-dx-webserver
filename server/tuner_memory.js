/** Remembers what the tuner was set to, so it goes on there after a restart of the server, the tuner or the computer. */
const fs = require('fs');
const path = require('path');
const { logWarn } = require('./console');
const { configName, serverConfig } = require('./server_config');
const { dataToSend } = require('./datahandler');

const file = path.join(__dirname, '..', `${configName}.tuner.json`);
const SETTLE = 3000; // A tuner that just started first answers with its own settings.

const whole = (v) => (Number.isInteger(Number(v)) ? Number(v) : 0);
const now = () => ({
  khz: Math.round(dataToSend.freq * 1000),
  ant: whole(dataToSend.ant),
  bw: whole(dataToSend.bw),
  eq: whole(dataToSend.eq),
  ims: whole(dataToSend.ims),
  mono: dataToSend.stForced === true,
});

let last = null;
try {
  last = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (err) {
  if (err.code !== 'ENOENT') logWarn(`Cannot read ${path.basename(file)}, starting without it: ${err.message}`);
}

let watching = false;
let settle;
let failed = false;

function save() {
  if (!watching) return;
  const state = now();
  if (!(state.khz > 0) || JSON.stringify(state) === JSON.stringify(last)) return;
  last = state;
  try {
    // First beside it: a power cut in the middle of writing must not cost the old one.
    fs.writeFileSync(`${file}.new`, JSON.stringify(state));
    fs.renameSync(`${file}.new`, file);
    failed = false;
  } catch (err) {
    if (!failed) logWarn(`Cannot remember the station: ${err.message}`);
    failed = true;
  }
}
setInterval(save, 1000).unref();
process.on('exit', save);

module.exports = {
  /** What to go back to, or null: nothing is known yet, or the owner does not want it. */
  recall: () => (serverConfig.rememberTuner && last && Number(last.khz) > 0 ? { ...last, ant: whole(last.ant), khz: whole(last.khz) } : null),
  /** The orders for the bandwidth, the filters and mono. Some tuners give the width in Hz, an XDR gives the number of its filter. */
  // ponytail: 0 is automatic here, but on an XDR it is also the narrowest filter. That one comes back as automatic.
  orders: ({ bw, eq, ims, mono }) => [...(whole(bw) > 0 ? [`${whole(bw) > 500 ? 'W' : 'F'}${whole(bw)}`] : []), `G${eq ? 1 : 0}${ims ? 1 : 0}`, `B${mono ? 1 : 0}`],
  /** The tuner has its orders. From the moment that it has settled, remember what changes. */
  watch() {
    clearTimeout(settle);
    settle = setTimeout(() => (watching = true), SETTLE);
  },
  /** The tuner is gone. What it says when it comes back is not what someone chose. */
  pause() {
    clearTimeout(settle);
    save();
    watching = false;
  },
};
