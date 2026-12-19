/** Puts the new pages under /experimental, beside the original ones. Tuner, sound, sign-in and settings are shared: it is the same server. */
const express = require('express');
const path = require('path');

const PREFIX = '/experimental';

module.exports = (app, httpServer, endpoints) => {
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
