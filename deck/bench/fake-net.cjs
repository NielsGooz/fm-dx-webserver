// Loaded before the server. Sends what it asks of two services on the internet to the fake tuner, which has a small answer.
const real = fetch;
const FAKE = ["maps.fmdx.org", "tef.noobish.eu"];
globalThis.fetch = (address, options) => {
  const url = new URL(address);
  return FAKE.includes(url.hostname) ? real(`http://127.0.0.1:${process.env.BENCH_PORT ?? 9000}${url.pathname}`, options) : real(address, options);
};
