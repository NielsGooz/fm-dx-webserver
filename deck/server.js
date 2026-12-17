/** Serves the pages in `deck/web`, and the data that the old templates had built in. The old pages stay at `/?old` and `/setup?old`. */
const express = require('express');
const fs = require('fs');
const path = require('path');
const { SerialPort } = require('serialport');
const helpers = require('../server/helpers');
const storage = require('../server/storage');
const dataHandler = require('../server/datahandler');
const tunerProfiles = require('../server/tuner_profiles');
const { serverConfig, configExists, configPath } = require('../server/server_config');
const { parseAudioDevice } = require('../server/stream/parser');
const { allPluginConfigs } = require('../server/plugins');
const { version } = require('../package.json');

const router = express.Router();
const page = (name) => path.join(__dirname, 'web', name);
const started = Date.now();
const blocked = (res, why) => res.send(fs.readFileSync(page('blocked.html'), 'utf8').replace('<!--why-->', () => (why ? `Reason: ${helpers.escapeHtml(String(why))}` : '')));

router.use('/deck', express.static(page('')));

router.use((req, res, next) => {
  if (req.method !== 'GET' || req.query.old !== undefined) return next();
  const send = (name) => res.set('Cache-Control', 'no-cache').sendFile(page(name));
  switch (req.path) {
    case '/': {
      const ban = helpers.isBanned(req);
      if (ban) return blocked(res.status(403), Array.isArray(ban) && ban[3]);
      if (!configExists()) return send('setup.html');
      // Programs that show a preview of a link do not run scripts, so the name is in the page itself.
      const { tunerName, tunerDesc } = serverConfig.identification;
      const words = { name: tunerName || 'FM-DX Webserver', about: helpers.removeMarkdown(tunerDesc || '') };
      return res.set('Cache-Control', 'no-cache').send(fs.readFileSync(page('index.html'), 'utf8').replace(/<!--(name|about)-->/g, (_, w) => helpers.escapeHtml(words[w])));
    }
    case '/403': return blocked(res, req.query.reason);
    case '/setup':
    case '/wizard': return send('setup.html');
  }
  next();
});

/** What the main page shows besides the live data. The page asks again now and then, because the locks can change. */
router.get('/deck-info', (req, res) => {
  const { identification: id, webserver: web, antennas, extras } = serverConfig;
  const profile = tunerProfiles.find((p) => p.id === serverConfig.device);
  res.json({
    version,
    name: id.tunerName || '',
    about: helpers.parseMarkdown(id.tunerDesc || ''),
    contact: id.contact || '',
    place: [id.lat, id.lon],
    device: serverConfig.device,
    deviceName: profile?.label ?? serverConfig.device,
    bandwidths: serverConfig.bwSwitch ? (profile?.fmBandwidths ?? []) : [],
    agc: serverConfig.device === 'si47xx' && !!serverConfig.si47xx?.agcControl,
    antennas: antennas?.enabled ? [1, 2, 3, 4].filter((n) => antennas[`ant${n}`]?.enabled).map((n) => ({ value: n - 1, label: antennas[`ant${n}`].name })) : [],
    limit: web.tuningLimit ? [Number(web.tuningLowerLimit), Number(web.tuningUpperLimit)] : null,
    presets: (web.presets || []).map(Number).filter((f) => f > 0),
    theme: web.defaultTheme,
    background: web.bgImage || '',
    rbds: !!web.rdsMode,
    chat: !!web.chatEnabled,
    fmlist: !!extras.fmlistIntegration && (!extras.fmlistAdminOnly || !!req.session.isTuneAuthenticated),
    plugins: (serverConfig.plugins || []).length,
    admin: !!req.session.isAdminAuthenticated,
    tune: !!req.session.isTuneAuthenticated,
    adminLock: !!serverConfig.lockToAdmin,
    passwordLock: !serverConfig.publicTuner,
  });
});

/** What the setup page shows besides the settings. Open to all until there is a first setup, as `/getData` is. */
router.get('/deck-admin', async (req, res) => {
  const first = !configExists();
  if (!first && !req.session.isAdminAuthenticated) return res.status(403).json({ message: 'Sign in as administrator first.' });
  const [ports, sound] = await Promise.all([
    SerialPort.list().catch(() => []), // A computer without serial ports is fine: the tuner can be on the network.
    new Promise((done) => parseAudioDevice(done)),
  ]);
  const saved = first ? serverConfig : JSON.parse(fs.readFileSync(configPath, 'utf8'));
  res.json({
    first,
    version,
    ports: ports.map((p) => ({ value: p.path, label: p.friendlyName ? `${p.path}, ${p.friendlyName}` : p.path })),
    // Their parser gives the two lists swapped on some systems, so take both.
    sounds: [...new Set([...sound.audioDevices, ...sound.videoDevices].map((d) => d.name))],
    devices: tunerProfiles.map((p) => ({ value: p.id, label: p.label })),
    plugins: allPluginConfigs.map((p) => ({ value: p.frontEndPath, label: `${p.name} ${p.version}`, author: p.author })),
    ...(!first && {
      up: Math.floor((Date.now() - started) / 1000),
      memory: Math.round(process.memoryUsage.rss() / 1048576),
      online: dataHandler.dataToSend.users,
      users: storage.connectedUsers.map(({ ip, location, isp, time }) => ({ ip, location, isp, time })),
      visits: storage.connectionLog.map(({ ip, location, connected, disconnected }) => ({ ip, location, connected, disconnected })),
      bans: (saved.webserver.banlist || []).map((b) => (Array.isArray(b) ? { ip: b[0], place: b[1], at: Number(b[2]), why: b[3] } : { ip: b })),
    }),
  });
});

module.exports = router;
