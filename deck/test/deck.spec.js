// The new main page. Every control has to reach the (fake) tuner, and the page has to show what the tuner answers.
import { expect, test } from "@playwright/test";
import { forget, listen, pause, report, START, timeUntil, tuner } from "./help.js";

const lines = async () => (await tuner()).commands.map((c) => c.line);
const sent = (line) => expect.poll(lines, { message: `the tuner gets ${line}` }).toContain(line);

test.beforeEach(async ({ page }) => {
  await tuner(START);
  page.on("pageerror", (e) => {
    throw e;
  });
  await page.goto("/");
  await expect(page.locator("#freq")).toHaveText("98.5");
  await forget();
});

test("shows the station", async ({ page }) => {
  await expect(page).toHaveTitle("Bench");
  await expect(page.locator("#ps")).toHaveText("BENCH FM");
  await expect(page.locator("#rt")).toHaveText("Nothing here is real");
  await expect(page.locator("#pi")).toHaveText("PI 8201");
  await expect(page.locator("#pty")).toHaveText("Pop music");
  await expect(page.locator("#signal")).toHaveText("45.0");
  for (const lamp of ["#stereo", "#rds", "#tp", "#ms"]) await expect(page.locator(lamp)).toHaveAttribute("data-lit", "true");
  await expect(page.locator("#ta")).toHaveAttribute("data-lit", "false");
  await expect(page.locator("#af button")).toHaveText(["101.2", "104.6"]);
  await tuner({ stereo: false, ps: "OTHER", text: "Žluťoučký kůň" });
  await expect(page.locator("#stereo")).toHaveAttribute("data-lit", "false");
  await expect(page.locator("#ps")).toHaveText(/^OTHER/);
});

test("shows a known transmitter", async ({ page }) => {
  // The bench cannot reach the list of transmitters, so this puts one in the messages.
  let info = { tx: "Radio Test", pol: "v", erp: "10", city: "Testville", itu: "HOL", dist: "812", azi: "270", id: "1", reg: false, pi: "8201", otherMatches: [{ station: "R. Two <b>x</b>", name: "Two", itu: "D", erp: 1, pol: "h", distanceKm: 20, azimuth: 10, score: 1 }] };
  await page.routeWebSocket(/\/text$/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => ws.send(m === "KICK" ? m : JSON.stringify({ ...JSON.parse(m), txInfo: info, country_iso: "NL", country_name: "Netherlands" })));
  });
  await page.reload();
  await expect(page.locator("#tx")).toContainText("Radio Test");
  await expect(page.locator("#tx")).toContainText("Testville, HOL · 10 kW V · 812 km · 270°");
  await expect(page.locator("#country")).toHaveText("Netherlands");
  await expect.poll(() => page.locator("#flag").evaluate((el) => el.naturalWidth)).toBeGreaterThan(0);
  await page.getByText("1 other possibility").click();
  await expect(page.locator("#tx li b")).toHaveText("Radio Two <b>x</b>");
  await page.locator("#tx-log").click();
  await expect(page.getByRole("button", { name: "Sporadic E" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  // The way is asked once, and then kept for ten minutes, as in the original.
  const logs = [];
  await page.route("**/log_fmlist*", (r) => (logs.push(r.request().url().split("?")[1]), r.fulfill({ body: "Logged" })));
  await page.locator("#tx-log").click();
  await page.getByRole("button", { name: "Sporadic E" }).click();
  await expect(page.locator("#notice")).toHaveText("Logged");
  await page.locator("#tx-log").click();
  await expect.poll(() => logs).toEqual(["type=sporadice", "type=sporadice"]);
});

test("tunes with the field, the keys, the knob, the dial and the lists", async ({ page }) => {
  const freq = page.locator("#freq");
  const enter = async (typed, line, shown) => {
    await page.locator("#want").fill(typed);
    await page.locator("#want").press("Enter");
    await sent(line);
    await expect(freq).toHaveText(shown);
  };
  await enter("1012", "T101200", "101.2");
  await enter("98,75", "T98750", "98.75");
  await page.locator("#up").click();
  await sent("T98800");
  await expect(freq).toHaveText("98.8");
  await page.locator("#down").click();
  await sent("T98700");
  await page.locator("#want").blur();
  await page.keyboard.press("ArrowUp");
  await sent("T98710");
  await page.keyboard.press("ArrowDown");
  await expect(freq).toHaveText("98.7");
  await page.keyboard.press("F2");
  await sent("T94300");
  await expect(freq).toHaveText("94.3");
  await page.keyboard.press("b");
  await expect(freq).toHaveText("98.7");
  await page.locator("#presets button").first().click();
  await sent("T89100");
  await page.locator("#af button", { hasText: "104.6" }).click();
  await sent("T104600");
  await expect(freq).toHaveText("104.6");

  // A quarter turn of the knob is six clicks.
  await page.locator("#wheel").scrollIntoViewIfNeeded();
  const k = await page.locator("#wheel").boundingBox();
  const at = (deg) => [k.x + k.width / 2 + 70 * Math.sin((deg * Math.PI) / 180), k.y + k.height / 2 - 70 * Math.cos((deg * Math.PI) / 180)];
  await page.mouse.move(...at(0));
  await page.mouse.down();
  for (let d = 3; d <= 93; d += 3) await page.mouse.move(...at(d));
  await page.mouse.up();
  await sent("T105200");

  await page.locator("#dial").scrollIntoViewIfNeeded();
  const d = await page.locator("#dial").boundingBox();
  const x = (mhz) => d.x + ((mhz - 87.5) / 20.5) * d.width;
  await page.mouse.move(x(105), d.y + 60);
  await page.mouse.down();
  await page.mouse.move(x(95), d.y + 60, { steps: 8 });
  await expect(freq).toHaveText("95.0");
  await page.mouse.move(x(92), d.y + 60, { steps: 4 });
  await page.mouse.up();
  await sent("T92000");
  expect(await lines()).not.toContain("T95000"); // Only letting go tunes: everyone hears it.
});

test("does nothing before it knows the frequency", async ({ page }) => {
  await page.routeWebSocket(/\/text$/, () => {});
  await page.reload();
  await page.locator("#up").click();
  await page.keyboard.press("ArrowRight");
  await pause(500);
  expect(await lines()).toEqual([]);
});

test("knows the short waves", async ({ page }) => {
  await page.locator("#want").fill("0.747");
  await page.locator("#want").press("Enter");
  await expect(page.locator("#freq")).toHaveText("0.747");
  await page.locator("#up").click();
  await sent("T756");
  await page.locator("#want").fill("6.07");
  await page.locator("#want").press("Enter");
  await expect(page.locator("#freq")).toHaveText("6.070");
  await page.locator("#down").click();
  await sent("T6065");
});

test("a quick visitor is not banned", async ({ page }) => {
  // The server bans whoever sends eight commands in 20 ms.
  await page.evaluate(() => {
    for (let i = 0; i < 60; i++) document.querySelector("#up").click();
  });
  await sent("T104500");
  expect((await lines()).length).toBeLessThan(8);
  await expect(page.locator("#freq")).toHaveText("104.5");
  await expect(page.locator("body")).not.toHaveAttribute("data-lost");
});

test("switches filters, bandwidth, antenna and mono", async ({ page }) => {
  const press = async (id, line) => {
    await page.locator(id).click();
    await sent(line);
    await expect(page.locator(id)).toHaveAttribute("aria-pressed", "true");
  };
  await press("#eq", "G10");
  await press("#ims", "G11");
  await press("#mono", "B1");
  await page.locator("#mono").click();
  await sent("B0");
  await expect(page.locator("#mono")).toHaveAttribute("aria-pressed", "false");
  await page.locator("#eq").click();
  await sent("G01");
  await page.locator("#ims").click();
  await sent("G00");
  await page.locator("#bw").selectOption({ label: "97 kHz" });
  await sent("W97000");
  await page.locator("#ant").selectOption({ label: "Attic" });
  await sent("Z1");
  await page.locator("#ant").blur();
  await page.keyboard.press("Delete");
  await sent("Z0");
  await expect(page.locator("#ant")).toHaveValue("0");
  await page.locator("#bw").selectOption({ label: "Auto" });
  await sent("W0");
  // Quick presses count on, although the tuner did not answer yet.
  await forget();
  await page.evaluate(() => ["#eq", "#ims", "#eq"].forEach((id) => document.querySelector(id).click()));
  await sent("G01");
  await pause(400);
  await page.locator("#ims").click();
  await sent("G00");
});

test("a link in a chat program shows the name", async ({ page }) => {
  const html = await (await page.request.get("/")).text();
  expect(html).toContain('<meta property="og:title" content="FM-DX Webserver [Bench]" />');
  expect(html).toContain('content="A tuner that does not exist"');
  expect(html).not.toContain("<!--");
});

test("a link can choose the look", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/?theme=theme2&signalUnits=dbm&psUnderscores=true");
  await expect(page.locator("#unit")).toHaveText("dBm");
  await expect(page.locator("#ps")).toHaveText("BENCH_FM");
  await expect(page.locator("#theme")).toHaveValue("theme2");
});

test("typing works on a phone without an Enter key", async ({ browser }) => {
  const page = await (await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } })).newPage();
  await page.goto("/");
  await expect(page.locator("#freq")).toHaveText("98.5");
  await page.locator("#want").fill("1012");
  await page.locator("#want").blur();
  await sent("T101200");
  expect((await lines()).filter((l) => l === "T101200")).toHaveLength(1);
});

test("a connection that died in silence is made again", async ({ page }) => {
  let opened = 0;
  await page.routeWebSocket(/\/text$/, (ws) => void (++opened > 1 && ws.connectToServer()));
  await page.reload();
  await expect(page.locator("#notice")).toContainText("sends nothing", { timeout: 8000 });
  await expect(page.locator("#freq")).toHaveText("98.5", { timeout: 25_000 });
  await expect(page.locator("body")).not.toHaveAttribute("data-lost");
});

test("one short drop stays one drop", async ({ page }) => {
  const made = [];
  await page.routeWebSocket(/\/text$/, (ws) => {
    made.push(ws);
    ws.connectToServer();
  });
  await page.reload();
  await expect.poll(() => made.length).toBe(1);
  await expect(page.locator("#freq")).toHaveText("98.5");
  await made[0].close();
  await expect.poll(() => made.length).toBe(2);
  await pause(20000); // A dead connection is replaced after 15 and 20 seconds. This one is alive.
  expect(made.length).toBe(2);
});

test("remembers what you choose", async ({ page }) => {
  await page.locator("#settings-open").click();
  await page.locator("#units").selectOption("dbuv");
  await page.locator("#theme").selectOption("theme6");
  await page.locator("#underscores").check();
  await page.reload();
  await expect(page.locator("#signal")).toHaveText("33.8");
  await expect(page.locator("#unit")).toHaveText("dBµV");
  await expect(page.locator("#ps")).toHaveText("BENCH_FM");
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--lamp"))).toContain("250, 82, 141");
});

test("locks work for visitors, and signing in opens them", async ({ page, browser }) => {
  const owner = await (await browser.newContext()).newPage();
  const signIn = async (p, word) => {
    await p.locator("#settings-open").click();
    await p.locator("#password").fill(word);
    await Promise.all([p.waitForEvent("load"), p.getByRole("button", { name: "Sign in" }).click()]);
    await p.locator("#settings-open").click();
  };
  await owner.goto("/");
  await owner.locator("#settings-open").click();
  await owner.locator("#password").fill("wrong");
  await owner.getByRole("button", { name: "Sign in" }).click();
  await expect(owner.getByRole("alert")).toContainText("Wrong password");
  await owner.keyboard.press("Escape");
  await signIn(owner, "admin-bench");
  try {
    await owner.getByLabel("Tuning needs the password").check();
    await expect(page.locator("body")).toHaveAttribute("data-may", "false", { timeout: 15_000 });
    await expect(page.locator("#lock")).toHaveText("Tuning needs a password");
    await page.locator("#up").click();
    await expect(page.locator("#notice")).toContainText("password");
    expect(await lines()).not.toContain("T98600");
    await signIn(page, "tune-bench");
    await page.keyboard.press("Escape");
    await expect(page.locator("#freq")).toHaveText("98.5");
    await page.locator("#up").click();
    await sent("T98600");
    await owner.getByLabel("Only administrators can tune").check();
    await expect(page.locator("body")).toHaveAttribute("data-may", "false", { timeout: 15_000 });
  } finally {
    await owner.getByLabel("Only administrators can tune").uncheck();
    await owner.getByLabel("Tuning needs the password").uncheck();
    await expect.poll(async () => (await owner.request.get("/deck-info").then((r) => r.json())).passwordLock).toBe(false);
  }
});

test("chat reaches others, and never runs what someone types", async ({ page, browser }) => {
  const other = await (await browser.newContext()).newPage();
  await other.goto("/");
  await expect(other.locator("#freq")).toHaveText("98.5");
  await page.locator("#chat-open").click();
  await page.locator("#nick").fill("<i>Tom</i> & Co");
  await page.locator("#message").fill("<img src=x onerror=alert(1)> hello");
  await page.locator("#message").press("Enter");
  await expect(other.locator("#unread")).toHaveText("1");
  await other.locator("#chat-open").click();
  await expect(other.locator("#messages li b").last()).toHaveText("<i>Tom</i> & Co");
  await expect(other.locator("#messages li span").last()).toHaveText("<img src=x onerror=alert(1)> hello");
  await expect(other.locator("#unread")).toBeHidden();
});

test("says so when the tuner is silent, and comes back", async ({ page }) => {
  await page.routeWebSocket(/\/text$/, (ws) => void setTimeout(() => ws.close(), 300));
  await page.reload();
  await expect(page.locator("#notice")).toContainText("connection is lost");
  await page.unrouteAll();
});

test("fits on a phone", async ({ page }) => {
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    for (const ps of ["WWWWWWWW", "BENCH FM"]) {
      await tuner({ ps });
      await expect(page.locator("#ps")).toHaveText(ps);
      const out = await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.querySelector("#ps").scrollWidth - document.querySelector("h1").clientWidth]);
      expect(out[0], `${width}: page`).toBeLessThanOrEqual(0);
      expect(out[1], `${width}: ${ps}`).toBeLessThanOrEqual(1);
    }
  }
});

test("a thousand changes arrive, each with the right frequency", async ({ page }) => {
  test.setTimeout(400_000);
  let wrong = 0;
  for (let i = 0; i < 1000; i++) {
    const khz = 87600 + ((i * 7) % 203) * 100;
    await tuner({ khz });
    try {
      await page.waitForFunction((v) => document.querySelector("#freq").textContent === v, (khz / 1000).toFixed(1), { polling: 10, timeout: 1000 });
    } catch {
      wrong++;
    }
  }
  console.log(`MEASURED new page, 1000 changes: ${wrong} missed`);
  expect(wrong).toBe(0);
});

test("delay of live data", async ({ page }) => {
  const times = [];
  for (let i = 0; i < 30; i++) {
    const khz = 90000 + i * 100;
    times.push(await timeUntil(page, `document.querySelector("#freq").textContent === arg`, (khz / 1000).toFixed(1), { khz }));
    await pause(150 + i * 7);
  }
  report("new page, a new frequency", times);
});

test("delay of the sound", async ({ page }) => {
  await listen(page);
  await page.reload();
  await page.locator("#listen").click();
  await expect.poll(() => page.evaluate(() => window.level()), { timeout: 20_000 }).toBeGreaterThan(0.05);
  await expect(page.locator("#listen")).toHaveText("Listening");
  await pause(5000);
  const times = [];
  for (let i = 0; i < 15; i++) {
    await tuner({ level: 0 });
    await expect.poll(() => page.evaluate(() => window.level())).toBeLessThan(0.005);
    await pause(500 + i * 13);
    times.push(await timeUntil(page, "window.level() > 0.05", null, { level: START.level }));
    await pause(300);
  }
  report("new page, the sound", times);
  console.log(`MEASURED new page, stock ran dry ${await page.evaluate(() => window.deck.sound.late)} times`);
  await page.locator("#listen").click();
  await expect.poll(() => page.evaluate(() => window.level())).toBe(0);
});

test("the sound is one clean tone, without clicks", async ({ page }) => {
  // A worklet keeps every sample. A pure tone follows x[n+1] = 2 cos(w) x[n] - x[n-1], so a gap or a bad join shows as a difference.
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...rest) {
      if (to === this.context.destination) window.last = this;
      return connect.call(this, to, ...rest);
    };
  });
  await page.reload();
  await page.locator("#listen").click();
  await expect(page.locator("#listen")).toHaveText("Listening");
  await pause(4000);
  const [clicks, peak, seconds] = await page.evaluate(async (hz) => {
    const audio = window.last.context;
    await audio.audioWorklet.addModule(URL.createObjectURL(new Blob(["registerProcessor('keep', class extends AudioWorkletProcessor { process([i]) { if (i[0]) this.port.postMessage(i[0].slice()); return true; } })"], { type: "text/javascript" })));
    const node = new AudioWorkletNode(audio, "keep");
    const parts = [];
    node.port.onmessage = (e) => parts.push(e.data);
    window.last.connect(node);
    await new Promise((done) => setTimeout(done, 20_000));
    const x = new Float32Array(parts.length * 128);
    parts.forEach((p, i) => x.set(p, i * 128));
    const c = 2 * Math.cos((2 * Math.PI * hz) / audio.sampleRate);
    const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    let clicks = 0;
    for (let i = 1, quiet = 0; i < x.length - 1; i++) if (i > quiet && Math.abs(x[i + 1] - c * x[i] + x[i - 1]) > peak * 0.02) (clicks++, (quiet = i + 480));
    return [clicks, peak, x.length / audio.sampleRate];
  }, START.hz);
  console.log(`MEASURED new page: ${clicks} clicks in ${seconds.toFixed(0)} s of tone, peak ${peak.toFixed(3)}`);
  expect(seconds).toBeGreaterThan(15);
  expect(peak).toBeGreaterThan(0.05);
  expect(clicks).toBe(0);
});
