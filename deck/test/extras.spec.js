// What plugins add to the original page: band scan, presets, logo, map, meters.
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { forget, pause, START, tuner } from "./help.js";

const lines = async () => (await tuner()).commands.map((c) => c.line);

test.beforeEach(async ({ page }) => {
  await tuner(START);
  page.on("pageerror", (e) => {
    throw e;
  });
  await page.route("https://tile.openstreetmap.org/**", (r) => r.abort());
  await page.goto("/");
  await expect(page.locator("#freq")).toHaveText("98.5");
  await forget();
});

const BAND = { from: 87500, to: 108000, step: 100 };
const post = (context, data) => context.request.post("/deck-scan", { data });

test("scans the band, shows the stations and goes to them", async ({ page }) => {
  await pause(3100); // The tuner rests after a scan of another test.
  await page.locator("#scan-start").click();
  await expect(page.locator("#scan-when")).toHaveText("3 stations, scanned just now");
  expect((await lines()).filter((l) => l[0] === "S")).toEqual(["Sa87500", "Sb108000", "Sc50", "Sf0", "Sw56000", "S"]);
  // The line is drawn where the dial above has the same frequency.
  const plot = page.locator("#plot canvas");
  const box = await plot.boundingBox();
  const dial = await page.locator("#dial").boundingBox();
  expect(Math.abs(box.x - dial.x) + Math.abs(box.width - dial.width)).toBeLessThan(3);
  const x = ((101.2 - 87.5) / 20.5) * box.width;
  await plot.hover({ position: { x: x + 3, y: 60 } });
  await expect(page.locator("#scan-tip")).toHaveText("101.2 MHz, 55 dBfProbably Bench <b>Two</b>, Hillside");
  await plot.click({ position: { x: x + 3, y: 60 } });
  await expect(page.locator("#freq")).toHaveText("101.2");
  await page.getByRole("button", { name: "Next station" }).click();
  await expect(page.locator("#freq")).toHaveText("89.1"); // Starts again at the other end.
  await page.getByRole("button", { name: "Next station" }).click();
  await expect(page.locator("#freq")).toHaveText("98.5");
  await page.getByRole("button", { name: "Previous station" }).click();
  await expect(page.locator("#freq")).toHaveText("89.1");
});

test("goes to the middle of a wide peak", async ({ page }) => {
  const at = { 97650: 30, 97700: 44, 97750: 54.9, 97800: 54.1, 97850: 53.6, 97900: 41, 101050: 40, 101100: 50, 101150: 49, 101200: 39 };
  const points = Array.from({ length: 411 }, (_, i) => 87500 + i * 50).map((f) => [f, at[f] ?? 9]);
  await page.route("**/deck-scan", (r) => r.fulfill({ json: { at: Date.now(), points } }));
  await page.route("**/deck-info", async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), scanned: 1 } }));
  await page.reload();
  await expect(page.locator("#scan-when")).toContainText("2 stations");
  await expect(page.locator("#freq")).toHaveText("98.5");
  await page.getByRole("button", { name: "Next station" }).click();
  await expect(page.locator("#freq")).toHaveText("101.1");
  await page.getByRole("button", { name: "Next station" }).click();
  await expect(page.locator("#freq")).toHaveText("97.8");
});

test("a scan asks for the same right as tuning, and for a possible band", async ({ page, browser }) => {
  await pause(3100);
  for (const bad of [{}, { ...BAND, from: 10 }, { ...BAND, step: 1 }, { ...BAND, to: 87500 }, { ...BAND, from: "87500\nX" }, { ...BAND, step: 0.5 }]) expect((await post(page, bad)).status(), JSON.stringify(bad)).toBe(400);
  expect(await lines()).toEqual([]);
  const [one, two] = await Promise.all([post(page, BAND), post(page, BAND)]);
  expect([one.status(), two.status()].sort()).toEqual([200, 409]);
  expect((await post(page, BAND)).status()).toBe(429);
  // Locked: a visitor may not, and the one with the password may.
  const owner = await browser.newPage();
  await owner.goto("/");
  await owner.request.post("/login", { data: { password: "admin-bench" } });
  await owner.reload();
  await owner.locator("#settings-open").click();
  await owner.getByText("Tuning needs the password").click();
  await pause(3100);
  await forget();
  try {
    expect((await post(page, BAND)).status()).toBe(403);
    expect((await lines()).filter((l) => l[0] === "S")).toEqual([]);
    expect((await post(owner, BAND)).status()).toBe(200);
  } finally {
    await owner.getByText("Tuning needs the password").click();
    await pause(400);
    await owner.close();
  }
});

test("says so when the tuner cannot scan", async ({ page }) => {
  test.setTimeout(60_000);
  await pause(3100);
  await tuner({ scans: false });
  await page.locator("#scan-start").click();
  await expect(page.locator("#scan-start")).toHaveText("Scanning");
  await expect(page.locator("#notice")).toContainText("Not every tuner can scan", { timeout: 20_000 });
  await expect(page.locator("#scan-start")).toBeEnabled();
});

test("keeps presets, with antenna and logo", async ({ page }) => {
  const slot = page.locator(".slot");
  await page.locator("#ant").selectOption({ label: "Roof" }); // The fake tuner remembers the antenna of an earlier run.
  await expect.poll(async () => (await (await page.request.get("/api")).json()).ant).toBe("0");
  // A name that is still coming in is not kept half.
  await tuner({ khz: 101200, pi: "8202" });
  await expect(page.locator("#freq")).toHaveText("101.2");
  await slot.nth(3).click();
  await expect(slot.nth(3)).toHaveText(/^(BENCH FM|Bench <b>Two<\/b>)?101\.2$/);
  await page.getByRole("button", { name: "Edit" }).click();
  await slot.nth(3).click();
  await page.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await tuner(START);
  await expect(page.locator("#logo")).toBeVisible();
  await expect.poll(async () => (await (await page.request.get("/api")).json()).ps_errors).toBe("0,0,0,0,0,0,0,0");
  await expect(page.locator("#ps")).toHaveText("BENCH FM");
  await forget();
  await slot.nth(0).click();
  await expect(slot.nth(0)).toHaveText("BENCH FM98.5");
  await expect(slot.nth(0)).toHaveAttribute("aria-current", "true");
  await expect.poll(() => slot.nth(0).locator("img").evaluate((el) => el.naturalWidth)).toBeGreaterThan(0);
  // Change it by hand.
  await page.getByRole("button", { name: "Edit" }).click();
  await slot.nth(0).click();
  await page.locator("#slot-name").fill("Attic <i>one</i>");
  await page.locator("#slot-mhz").fill("104.6");
  await page.locator("#slot-ant").selectOption({ label: "Attic" });
  await page.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(slot.nth(0).locator("b")).toHaveText("Attic <i>one</i>");
  await page.getByRole("button", { name: "Done" }).click();
  await slot.nth(1).click();
  await page.reload();
  await expect(page.locator("#freq")).toHaveText("98.5");
  await slot.nth(0).click();
  await expect(page.locator("#freq")).toHaveText("104.6");
  await expect.poll(lines).toContain("Z1");
  await expect(slot.nth(0)).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("]");
  await expect(page.locator("#freq")).toHaveText("98.5");
  await page.keyboard.press("[");
  await expect(page.locator("#freq")).toHaveText("104.6");
  // Another bank is empty, and a file brings everything to another browser.
  await page.getByRole("button", { name: "Bank B" }).click();
  await expect(page.locator(".slot.empty")).toHaveCount(10);
  await page.getByRole("button", { name: "Edit" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save to a file" }).click()]);
  const file = await readFile(await download.path());
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator(".slot.empty")).toHaveCount(10);
  await page.getByRole("button", { name: "Edit" }).click();
  await page.locator("#presets-load").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(page.locator("#notice")).toContainText("no presets");
  await page.locator("#presets-load").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: file });
  await expect(slot.nth(0).locator("b")).toHaveText("Attic <i>one</i>");
  await slot.nth(0).click();
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.locator(".slot.empty")).toHaveCount(9);
});

test("shows presets made with the Preset Buttons plugin", async ({ page }) => {
  // The form in which version 1.3.6 of the plugin keeps them.
  const fill = (a, rest) => [...a, ...Array(10 - a.length).fill(rest)];
  await page.evaluate((o) => localStorage.setItem("buttonPresetsA", JSON.stringify(o)), { values: fill([102.5, 94.1], 87.5), antennas: fill(["0"], ""), ps: fill(["RADIO538"], ""), images: fill(["/logos/none.png"], ""), tooltips: fill([], "") });
  await page.reload();
  await expect(page.locator(".slot:not(.empty)")).toHaveText(["RADIO538102.5", "94.1"]);
  await expect(page.locator(".slot img")).toHaveCount(0); // This logo does not exist.
  await page.evaluate(() => localStorage.setItem("buttonPresetsA", "broken"));
  await page.reload();
  await expect(page.locator(".slot.empty")).toHaveCount(10);
});

test("shows the logo, and a script in it cannot run", async ({ page }) => {
  await expect(page.locator("#logo")).toBeVisible();
  await tuner({ khz: 89100, pi: "8301" });
  await expect(page.locator("#logo")).toBeHidden();
  const ran = [];
  page.on("request", (r) => r.url().endsWith("/ran") && ran.push(r.url()));
  await page.goto("/deck-logo?itu=HOL&pi=8201&name=");
  await pause(500);
  expect(ran).toEqual([]);
  for (const bad of ["itu=HOL&pi=../..&name=", "itu=../HOL&pi=8201&name=", "itu=XXX&pi=8201&name=", "itu=HOL&pi=9999&name=", ""]) expect((await page.request.get(`/deck-logo?${bad}`)).status(), bad).toBe(404);
});

test("shows the cover of the song, with the logo on it", async ({ page }) => {
  const cover = page.locator("#cover");
  await expect(page.locator("#logo")).toBeVisible();
  await expect(cover).toBeHidden();
  // Both orders occur on the air.
  for (const text of ["Now on Bench: Bench Band - Made-up Song", "Made-up Song - Bench Band"]) {
    await tuner({ text });
    await expect(cover).toBeVisible({ timeout: 15000 });
    await expect(cover).toHaveAttribute("alt", "Made-Up Song (Remastered), Bench Band & Friends");
    await expect(page.locator("#logo")).toBeVisible();
    await tuner({ text: "The news at noon" });
    await pause(500);
    await tuner({ text: "The news of today" }); // Both lines have to lose the song.
    await expect(cover).toBeHidden({ timeout: 20000 });
  }
  await tuner({ text: "Unknown Person - Unknown Song" });
  await pause(6000);
  await expect(cover).toBeHidden();
  await tuner({ text: "Bench Band - Made-up Song" });
  await expect(cover).toBeVisible({ timeout: 15000 });
  await tuner({ khz: 89100, pi: "8301", text: "Other station" });
  await expect(page.locator("#art")).toBeHidden(); // At once, not after the next text.
  expect((await page.request.get("/deck-cover/0123456789abcdef")).status()).toBe(404);
});

test("the map lists the transmitters, and follows the tuner", async ({ page }) => {
  await page.locator("#map-open").click();
  const rows = page.locator("#atlas-rows tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Bench FMTestville, HOL10 kW V43 km");
  await expect(rows.nth(0)).toHaveAttribute("data-on", "");
  await expect(page.locator("#atlas-map.leaflet-container canvas")).toBeVisible();
  await page.locator("#atlas-reach").selectOption("100");
  await expect(rows).toHaveCount(1);
  await page.locator("#atlas-which").selectOption("all");
  await expect(rows).toHaveCount(3); // Three stations on two places.
  await expect(page.locator("#atlas-reach option[value='4000']")).toBeDisabled();
  await page.locator("#atlas-search").fill("hill");
  await expect(rows).toHaveCount(1);
  await expect(rows.locator("b")).toHaveText("Bench <b>Two</b>");
  await rows.getByRole("button", { name: "101.2" }).click();
  await expect(page.locator("#freq")).toHaveText("101.2");
  await page.locator("#atlas-search").fill("");
  await page.locator("#atlas-which").selectOption("one");
  await expect(rows).toHaveCount(1);
  await tuner({ khz: 89100 });
  await expect(rows).toContainText("Radio North");
});

test("the meters show left and right, and every view draws", async ({ page }) => {
  await tuner({ right: 0.1, level: 0.5 });
  await page.locator("#listen").click();
  await expect(page.locator("#listen")).toHaveText("Listening");
  await pause(1500);
  const [left, right] = await page.evaluate(() => window.deck.meters.sides);
  console.log(`MEASURED meters: left ${left.toFixed(1)} dB, right ${right.toFixed(1)} dB, sent -6.0 and -26.0`);
  expect(Math.abs(left + 6)).toBeLessThan(1.5);
  expect(Math.abs(right + 26)).toBeLessThan(1.5);
  const ink = () => page.locator("#sound canvas").evaluate((el) => el.getContext("2d").getImageData(0, 0, el.width, el.height).data.reduce((n, v, i) => n + (i % 4 === 3 && v > 0), 0));
  const seen = new Set();
  for (const view of ["levels", "bars", "led", "spectrum", "wave", "circle", "mirror"]) {
    await page.locator("#sound-view").selectOption(view);
    await pause(200);
    const n = await ink();
    expect(n, view).toBeGreaterThan(300);
    seen.add(n);
  }
  expect(seen.size).toBeGreaterThan(4);
  await page.reload();
  await expect(page.locator("#sound-view")).toHaveValue("mirror");
});

test("shows the pilot, RDS and MPX when the server measures them", async ({ page }) => {
  const beats = [];
  await page.routeWebSocket(/data_plugins\/metricsmonitor$/, (ws) => {
    ws.onMessage((m) => beats.push(JSON.parse(m).cmd));
    const timer = setInterval(() => ws.send(JSON.stringify({ type: "MPX", value: Array.from({ length: 256 }, (_, i) => (i === 51 ? 0.1 : 0.0001)), scope: [], peak: 74.5, pilotKHz: 6.8, rdsKHz: 2.2 })), 40);
    ws.onClose(() => clearInterval(timer));
  });
  await page.route("**/deck-info", async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), mpx: { rate: 192000 } } }));
  await page.reload();
  await page.evaluate(() => {
    window.words = new Set();
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (t, ...a) {
      window.words.add(String(t));
      return fill.call(this, t, ...a);
    };
  });
  await expect.poll(() => page.evaluate(() => [...window.words])).toEqual(expect.arrayContaining(["Pilot", "6.8 kHz", "RDS", "2.2 kHz", "MPX", "74.5 kHz"]));
  await page.locator("#sound-view").selectOption("mpx");
  await expect.poll(() => page.evaluate(() => [...window.words])).toEqual(expect.arrayContaining(["Pilot 19", "RDS 57"]));
  await expect.poll(() => [...new Set(beats)]).toEqual(["meters_heartbeat", "spectrum_heartbeat"]);
});

test("shows how much other stations disturb", async ({ page }) => {
  await expect(page.locator("#same")).toBeHidden();
  await tuner({ extra: ",12,-1" });
  await expect(page.locator("#same dd")).toHaveText("12%");
  await expect(page.locator("#beside")).toBeHidden();
});

test("shows the pilot, and how much of the RDS arrives whole", async ({ page }) => {
  const good = async () => parseInt(await page.locator("#rds-good dd").textContent(), 10);
  await expect.poll(good, { timeout: 15000 }).toBeGreaterThan(90); // From the tuner, through the server.
  let part = "0548"; // Three blocks of four are whole.
  await page.routeWebSocket(/\/rdsspy$/, (ws) => {
    const t = setInterval(() => part && ws.send(Buffer.from(`G:\r\n83C7${part}9293----\r\n\r\n`)), 1000 / (1187.5 / 104));
    ws.onClose(() => clearInterval(t));
  });
  await page.goto("/");
  await expect(page.locator("#pilot dd")).toHaveText("Heard");
  await page.waitForTimeout(6000); // The page looks back 5 seconds.
  expect(await good()).toBeGreaterThan(65);
  expect(await good()).toBeLessThan(80);
  part = "";
  await expect(page.locator("#rds-good dd")).toHaveText("None", { timeout: 15000 });
  await tuner({ stereo: false });
  await expect(page.locator("#pilot dd")).toHaveText("Not heard");
});
