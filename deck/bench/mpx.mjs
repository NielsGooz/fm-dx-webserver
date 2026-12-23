// The whole FM signal of a station that does not exist: a tone, the pilot, and RDS as the norm shapes it. In kHz, so a test knows what a meter has to show.
export const RATE = 192000;
const BITS = 380;
const LENGTH = (BITS * RATE) / 1187.5; // 0.32 seconds, after which everything starts again without a jump.
const turn = (f, i) => Math.sin((2 * Math.PI * f * i) / RATE);

const rds = (() => {
  const bit = RATE / 1187.5;
  const pulse = (t) => {
    const u = 64 * t * t;
    return Math.abs(1 - u) < 1e-6 ? Math.PI / 4 : Math.cos(4 * Math.PI * t) / (1 - u);
  };
  const out = new Float64Array(LENGTH);
  let seed = 1;
  for (let b = 0; b < BITS; b++) {
    seed = (seed * 48271) % 2147483647;
    const sign = seed & 1024 ? 1 : -1;
    // Each bit is a pulse and half a bit later the same one upside down.
    for (let i = Math.floor((b - 4) * bit); i < (b + 5) * bit; i++) out[(i + LENGTH) % LENGTH] += sign * (pulse(i / bit - b) - pulse(i / bit - b - 0.5));
  }
  const top = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return out.map((v, i) => (v / top) * turn(57000, i));
})();

/** `count` samples from number `from` on, for both sides. The loudest level of the card stands for `full` kHz. */
export function mpx({ tone, pilot, rds: data }, from, count, full = 300) {
  const pcm = Buffer.alloc(count * 4);
  for (let i = 0; i < count; i++) {
    const n = (from + i) % LENGTH;
    const v = Math.round(((tone * turn(1000, n) + pilot * turn(19000, n) + data * rds[n]) / full) * 32767);
    pcm.writeInt16LE(v, i * 4);
    pcm.writeInt16LE(v, i * 4 + 2);
  }
  return pcm;
}
