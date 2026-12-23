/** Steers the fake tuner of `bench/fake.mjs`. */
const BENCH = "http://127.0.0.1:19000";
export const tuner = async (change) => (await fetch(BENCH, change && { method: "PUT", body: JSON.stringify(change) })).json();
export const forget = () => fetch(BENCH, { method: "DELETE" });
export const START = { khz: 98500, signal: 45, stereo: true, mono: false, pi: "8201", ps: "BENCH FM", tp: true, text: "Nothing here is real", hz: 440, level: 0.25, right: 1, extra: "", scans: true, mpx: { tone: 60, pilot: 6.8, rds: 2.2 } };

/** Puts an ear of our own on whatever the page sends to the loudspeaker. Call it before the page opens. */
export const listen = (page) =>
  page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...rest) {
      if (to === this.context.destination) {
        this.context.ear ??= new AnalyserNode(this.context, { fftSize: 256 });
        window.ear = this.context.ear;
        connect.call(this, this.context.ear);
      }
      return connect.call(this, to, ...rest);
    };
    const data = new Float32Array(256);
    window.level = () => {
      if (window.ear?.context.state !== "running") return 0; // A paused ear keeps its last samples.
      window.ear.getFloatTimeDomainData(data);
      return Math.sqrt(data.reduce((s, x) => s + x * x, 0) / data.length);
    };
  });

/** Milliseconds from sending a change to the tuner until the page passes the test. Includes the few milliseconds that the order itself takes. */
export async function timeUntil(page, test, arg, change) {
  const seen = page.evaluate(
    ([test, arg]) =>
      new Promise((done) => {
        const passes = new Function("arg", `return ${test}`);
        const t = setInterval(() => {
          if (!passes(arg)) return;
          clearInterval(t);
          done(Date.now());
        }, 4);
      }),
    [test, arg],
  );
  await page.evaluate(() => 0); // The watch runs before the change goes out.
  const sent = Date.now();
  await tuner(change);
  return (await seen) - sent;
}

export const pause = (ms) => new Promise((done) => setTimeout(done, ms));
export function report(what, times) {
  const t = times.toSorted((a, b) => a - b);
  console.log(`MEASURED ${what}: median ${t[t.length >> 1]} ms, lowest ${t[0]} ms, highest ${t.at(-1)} ms, ${t.length} times`);
}
