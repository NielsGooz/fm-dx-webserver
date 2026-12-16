// The page of FM-DX Webserver itself. Its numbers are the ones that our page has to meet.
import { expect, test } from "@playwright/test";
import { forget, listen, pause, report, START, timeUntil, tuner } from "./help.js";

test.beforeEach(() => tuner(START));

test("the server passes live data on, 13 times a second at most", async () => {
  const socket = new WebSocket("ws://localhost:18080/text");
  let count = 0;
  let last;
  socket.onmessage = (e) => (count++, (last = JSON.parse(e.data)));
  await new Promise((done) => (socket.onopen = done));
  await pause(2000);
  count = 0;
  await pause(10_000);
  socket.close();
  console.log(`MEASURED live data: ${count / 10} messages a second`);
  expect(count / 10).toBeGreaterThan(5);
  expect(count / 10).toBeLessThan(14);
  expect(last).toMatchObject({ freq: "98.500", ps: "BENCH FM", pi: "8201", sig: 45, st: true });
});

test("the page shows the station", async ({ page }) => {
  await page.goto("/?old");
  await expect(page.locator("#data-frequency")).toHaveText("98.500");
  await expect(page.locator("#data-ps")).toHaveText("BENCH FM");
  await expect(page.locator("#data-rt0, #data-rt1").filter({ hasText: "Nothing here is real" })).toHaveCount(1);
});

test("tuning on the page reaches the tuner, and the page follows", async ({ page }) => {
  await page.goto("/?old");
  await expect(page.locator("#data-frequency")).toHaveText("98.500");
  await forget();
  await page.locator("#commandinput").fill("101.2");
  await page.locator("#commandinput").press("Enter");
  await expect(page.locator("#data-frequency")).toHaveText("101.200");
  expect((await tuner()).commands.map((c) => c.line)).toContain("T101200");
});

test("delay of live data", async ({ page }) => {
  await page.goto("/?old");
  await expect(page.locator("#data-frequency")).toHaveText("98.500");
  const times = [];
  for (let i = 0; i < 30; i++) {
    const khz = 90000 + i * 100;
    times.push(await timeUntil(page, `document.querySelector("#data-frequency").textContent === arg`, (khz / 1000).toFixed(3), { khz }));
    await pause(150 + i * 7); // Not in step with the messages.
  }
  report("original page, a new frequency", times);
});

test("delay of the sound", async ({ page }) => {
  await listen(page);
  await page.goto("/?old");
  await page.locator(".playbutton").first().click();
  await expect.poll(() => page.evaluate(() => window.level()), { timeout: 20_000 }).toBeGreaterThan(0.05);
  await pause(5000);
  const times = [];
  for (let i = 0; i < 15; i++) {
    await tuner({ level: 0 });
    await expect.poll(() => page.evaluate(() => window.level())).toBeLessThan(0.005);
    await pause(500 + i * 13);
    times.push(await timeUntil(page, "window.level() > 0.05", null, { level: START.level }));
    await pause(300);
  }
  report("original page, the sound", times);
});
