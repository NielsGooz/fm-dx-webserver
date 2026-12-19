/** Puts the new pages under /experimental, beside the original ones. Tuner, sound, sign-in and settings are shared: it is the same server. */
const express = require('express');
const path = require('path');

const PREFIX = '/experimental';
const CHOICE = 'experimental=1';

/** Remembers on this device that it wants the new pages. A cookie of the server, because Safari forgets what a script saves after a week. */
const remember = (res, days) => res.append('Set-Cookie', `${CHOICE}; Path=/; Max-Age=${days * 86400}; SameSite=Lax; HttpOnly`).set('Cache-Control', 'no-store');
const chosen = (req) => (req.headers.cookie ?? '').split(/; */).includes(CHOICE);

module.exports = (app, httpServer, endpoints) => {
  app.get(`${PREFIX}/on`, (req, res) => remember(res, 400).redirect('./'));
  app.get(`${PREFIX}/off`, (req, res) => remember(res, 0).redirect('../'));
  // 400 days is the most a browser allows, so every visit starts them again. `/?old` shows the original page once.
  app.get('/', (req, res, next) => (chosen(req) && req.query.old === undefined ? remember(res, 400).redirect(`experimental/${req.originalUrl.slice(1)}`) : next()));

  app.use(
    PREFIX,
    // The pages use relative addresses, so the address has to end with a slash.
    (req, res, next) => (req.originalUrl.split('?')[0].length === PREFIX.length ? res.redirect('experimental/') : next()),
    require('./server'),
    endpoints,
    express.static(path.join(__dirname, '../web')),
  );

  // WebSockets do not pass through Express. This runs before every listener, also those of plugins.
  const { emit } = httpServer;
  httpServer.emit = function (event, request, ...rest) {
    if (event === 'upgrade') request.url = request.url.replace(/^\/experimental(?=\/)/i, '');
    return emit.call(this, event, request, ...rest);
  };
};
