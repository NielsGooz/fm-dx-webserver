/**
 * Band scan: asks the tuner for the signal of every frequency in a band.
 * The orders to the tuner are those of the Spectrum Graph plugin by AmateurAudioDude (MIT). Both can run: a scan by one also shows in the other.
 */
const { sendPrivilegedCommand } = require('../server/plugins_api');
const dataHandler = require('../server/datahandler');
const { serverConfig } = require('../server/server_config');

const REST = 3000; // The sound stops during a scan, for everyone. So not without a pause.
const PATIENCE = 15000;
const scans = new Map(); // The last one of each antenna.
let waiting = null;
let free = 0;

/** "U87500=12.3, 87600=4.5," as pairs of kHz and dBf. Some firmware ends with a comma or with the answer to another order. */
function parse(line) {
  return line.slice(1).split(',').map((p) => p.split('=').map(parseFloat)).filter(([khz, sig]) => khz > 0 && Number.isFinite(sig));
}

const antenna = () => Number(dataHandler.dataToSend.ant) || 0;
const handle = dataHandler.handleData;
dataHandler.handleData = (wss, received, rdsWss) => {
  for (const line of received.split('\n')) {
    if (line[0] !== 'U') continue;
    const points = parse(line);
    if (points.length < 2) continue;
    scans.set(antenna(), { at: Date.now(), points });
    waiting?.();
  }
  return handle(wss, received, rdsWss);
};

const last = () => scans.get(antenna());

/** Gives back null, or the reason why not as [HTTP status, text]. */
async function start({ from, to, step } = {}) {
  if (![from, to, step].every(Number.isInteger) || from < 144 || to > 108000 || to <= from || step < 1 || (to - from) / step > 1000) return [400, 'This band cannot be scanned.'];
  const { tuningLimit, tuningLowerLimit, tuningUpperLimit } = serverConfig.webserver;
  if (tuningLimit && (from < tuningLowerLimit * 1000 || to > tuningUpperLimit * 1000)) return [400, `This tuner goes from ${tuningLowerLimit} to ${tuningUpperLimit} MHz.`];
  if (waiting) return [409, 'Someone else is scanning now.'];
  if (Date.now() < free) return [429, 'One moment. The tuner just did a scan.'];
  let timer;
  const answer = new Promise((done) => {
    waiting = () => done(true);
    timer = setTimeout(done, PATIENCE, false);
  });
  try {
    // The smallest filter. Some firmware wants its number, some its width. Each ignores the other.
    const width = from < 30000 ? 3000 : 56000;
    for (const order of [`Sa${from}`, `Sb${to}`, `Sc${step}`, 'Sf0', `Sw${width}`, 'S']) {
      if (!(await sendPrivilegedCommand(order, true))) return [503, 'There is no connection with the tuner.'];
    }
    return (await answer) ? null : [504, 'The tuner did not answer. Not every tuner can scan.'];
  } finally {
    clearTimeout(timer);
    waiting = null;
    free = Date.now() + REST;
  }
}

module.exports = { start, last };
