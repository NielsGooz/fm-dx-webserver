// The setup pages. Every setting has to reach the saved file, and nothing else may change with it.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { forget, pause, START, tuner } from "./help.js";

const NEW = "http://localhost:18081";
const PATHS = [...new Set(readFileSync(`${__dirname}/../web/setup.js`, "utf8").matchAll(/\["((?:webserver|xdrd|audio|mpx|identification|password|antennas|extras|tunnel)\.[\w.]+|[a-z]\w+)", "/g).map((m) => m[1]))];

async function signIn(page) {
  await page.goto("/setup");
  await page.locator("#password").fill("admin-bench");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("nav")).toBeVisible();
}
const saved = async (page) => (await page.request.get("/getData")).json();
const save = async (page) => {
  await Promise.all([page.waitForResponse("**/saveData"), page.getByRole("button", { name: "Save", exact: true }).click()]);
  await expect(page.locator(".save-bar")).toContainText("Saved");
};

test.beforeEach(({ page }) => {
  page.on("pageerror", (e) => {
    throw e;
  });
});

test("only the administrator gets in", async ({ page }) => {
  await page.goto("/setup");
  await expect(page.locator("nav")).toHaveCount(0);
  expect((await page.request.get("/deck-admin")).status()).toBe(403);
  await page.locator("#password").fill("tune-bench");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("administrator");
  expect((await page.request.get("/deck-admin")).status()).toBe(403);
});

test("every setting can be changed, saved and put back, without touching another", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  const first = await saved(page);
  const seen = new Set();
  const read = (o, path) => path.split(".").reduce((v, k) => v?.[k], o);
  for (const panel of ["overview", "tuner", "sound", "reception", "start", "about", "people", "page", "extras"]) {
    await page.goto(`/setup#${panel}`);
    const all = await page.locator("#panel [data-path]").evaluateAll((els) => els.map((e) => ({ path: e.dataset.path, kind: e.type, options: e.options && [...e.options].map((o) => o.value), value: e.type === "checkbox" ? e.checked : e.value, hidden: !e.offsetParent })));
    for (const { path, kind, options, value, hidden } of all) {
      if (hidden || seen.has(path)) continue;
      const input = page.locator(`#panel [data-path="${path}"]:visible`);
      // Values that keep the server itself running: these are only checked for being there.
      if (["password.adminPass", "webserver.webserverIp", "webserver.webserverPort", "tunnel.enabled", "device", "xdrd.wirelessConnection"].includes(path)) {
        seen.add(path);
        continue;
      }
      const put = async (v) => {
        if (kind === "checkbox") await input.setChecked(v);
        else if (options) await input.selectOption(v);
        else await input.fill(String(v));
      };
      const other = kind === "checkbox" ? !value : options ? options.find((o) => o !== value && o !== "") : kind === "range" ? "0.5" : kind === "number" ? "7" : /mhz|Freq|Limit|presets/.test(path) ? "99.5" : "test";
      if (other === undefined) continue;
      await put(other);
      await save(page);
      const now = await saved(page);
      const got = read(now, path);
      expect(String(got), path).toBe(String(other));
      if (typeof read(first, path) === "number") expect(typeof got, path).toBe("number");
      seen.add(path);
      // Nothing but this setting differs from the start.
      const strip = (o) => {
        const c = structuredClone(o);
        const keys = path.split(".");
        const parent = keys.slice(0, -1).reduce((v, k) => v?.[k], c);
        if (parent) delete parent[keys.at(-1)];
        return c;
      };
      expect(strip(now), `beside ${path}`).toEqual(strip(first));
      const back = await page.request.post("/saveData", { data: first });
      expect(back.ok()).toBe(true);
      await page.reload();
      await expect(page.locator("nav")).toBeVisible();
    }
  }
  console.log(`MEASURED setup: ${seen.size} settings changed or present. Not visible with this tuner: ${PATHS.filter((p) => !seen.has(p) && !["device"].includes(p)).join(", ")}`);
});

test("settings that belong to a switch", async ({ page }) => {
  await signIn(page);
  const first = await saved(page);
  const values = {
    reception: { "webserver.tuningLimit": true, "webserver.tuningLowerLimit": "88", "webserver.tuningUpperLimit": "107.5" },
    start: { enableDefaultFreq: true, defaultFreq: "99.5" },
    tuner: { "xdrd.wirelessConnection": false },
    extras: { "tunnel.enabled": true, "tunnel.region": "us", "tunnel.username": "u", "tunnel.token": "t", "tunnel.subdomain": "s", "tunnel.lowLatencyMode": true, "tunnel.community.enabled": true, "tunnel.community.host": "tunnel.invalid" },
  };
  for (const [panel, fields] of Object.entries(values)) {
    await page.goto(`/setup#${panel}`);
    for (const [path, v] of Object.entries(fields)) {
      const input = page.locator(`#panel [data-path="${path}"]`);
      if (typeof v === "boolean") await input.setChecked(v);
      else if (path === "tunnel.region") await input.selectOption(v);
      else await input.fill(v);
    }
  }
  await page.goto("/setup#tuner");
  await expect(page.locator('[data-path="xdrd.comPort"]')).toBeVisible();
  await expect(page.locator('[data-path="xdrd.xdrdIp"]')).toBeHidden();
  await save(page);
  const now = await saved(page);
  await page.request.post("/saveData", { data: first });
  for (const fields of Object.values(values)) for (const [path, v] of Object.entries(fields)) expect(path.split(".").reduce((o, k) => o?.[k], now), path).toEqual(v);
  expect((await tuner()).connected).toBe(true);
});

test("blocking an address works at once, and survives saving a setting", async ({ page }) => {
  await signIn(page);
  await page.goto("/setup#people");
  await page.getByLabel("Address to block").fill("203.0.113.9");
  await page.getByLabel("Reason").fill("Test <b>x</b>");
  await page.getByRole("button", { name: "Block", exact: true }).click();
  await expect(page.locator("td", { hasText: "203.0.113.9" })).toBeVisible();
  await expect(page.locator("td", { hasText: "Test <b>x</b>" })).toBeVisible();
  await page.goto("/setup#reception");
  await page.locator('[data-path="webserver.presets.0"]').fill("90.5");
  await page.goto("/setup#extras");
  const plugin = page.locator("#panel .toggle", { hasText: " by " }).first().locator("input");
  const was = await plugin.isChecked();
  await plugin.setChecked(!was);
  await save(page);
  const now = await saved(page);
  expect(now.webserver.presets).toEqual(["90.5", "94.3", "98.5", "101.2"]);
  expect(JSON.stringify(now.webserver.banlist)).toContain("203.0.113.9");
  await page.goto("/setup#people");
  await page.getByRole("button", { name: "Allow again" }).click();
  await expect(page.locator("td", { hasText: "203.0.113.9" })).toHaveCount(0);
  await page.goto("/setup#reception");
  await page.locator('[data-path="webserver.presets.0"]').fill("89.1");
  await page.goto("/setup#extras");
  await plugin.setChecked(was);
  await save(page);
});

test("the map sets the location", async ({ page }) => {
  await page.route("https://tile.openstreetmap.org/**", (r) => r.abort());
  await signIn(page);
  await page.goto("/setup#about");
  await page.locator("#map.leaflet-container").click({ position: { x: 200, y: 150 } });
  await expect(page.locator('[data-path="identification.lat"]')).toHaveValue(/^-?\d+\.\d{6}$/);
  await expect(page.locator(".save-bar")).toContainText("2 changes");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator('[data-path="identification.lat"]')).toHaveValue("52.000000");
});

test("a limit and a new name arrive on the page after a restart", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await tuner(START);
  await signIn(page);
  const first = await saved(page);
  await page.goto("/setup#reception");
  await page.locator('[data-path="webserver.tuningLimit"]').check();
  await page.locator('[data-path="webserver.tuningLowerLimit"]').fill("95");
  await page.locator('[data-path="webserver.tuningUpperLimit"]').fill("100");
  await page.goto("/setup#about");
  await page.locator('[data-path="identification.tunerName"]').fill("Limited");
  await save(page);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Restart now" }).click();
  await expect(page.locator("#password")).toBeVisible({ timeout: 40_000 });
  const guest = await (await browser.newContext()).newPage();
  await guest.goto("/");
  await expect(guest.locator("#about-open")).toHaveText("Limited");
  // The server starts at 87.5, outside of these limits.
  await expect.poll(async () => (await tuner()).connected, { timeout: 20_000 }).toBe(true);
  await pause(1000);
  await tuner({ khz: 98500 });
  await expect(guest.locator("#freq")).toHaveText("98.5");
  await expect(guest.locator("#dial span").first()).toHaveText(/^95/);
  await guest.locator("#want").fill("101");
  await guest.locator("#want").press("Enter");
  await expect(guest.locator("#notice")).toContainText("95 to 100");
  await signIn(page);
  await page.request.post("/saveData", { data: first });
  page.once("dialog", (d) => d.accept());
  await page.request.post("/restart");
  // Saving already removes the limit, so first see the server go down.
  await expect.poll(() => guest.request.get("/ping").then(() => "up", () => "down"), { timeout: 20_000, intervals: [50] }).toBe("down");
  await expect.poll(() => guest.request.get("/deck-info").then((r) => r.json(), () => ({})).then((i) => i.limit), { timeout: 40_000 }).toBe(null);
  await expect.poll(async () => (await tuner()).connected, { timeout: 20_000 }).toBe(true);
});

test("goes on where it was after a restart, when the owner wants that", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);
  const first = await saved(page);
  expect(first.rememberTuner).toBe(true);
  const restart = async () => {
    await forget();
    await page.request.post("/restart");
    await expect.poll(async () => (await tuner()).commands.some((c) => c.line[0] === "Y"), { timeout: 30_000 }).toBe(true); // The last order of a start.
    return (await tuner()).commands.map((c) => c.line);
  };
  await page.goto("/");
  await expect(page.locator("#freq")).not.toBeEmpty();
  await page.locator("#want").fill("94.3");
  await page.locator("#want").press("Enter");
  await expect(page.locator("#freq")).toHaveText("94.3");
  await page.locator("#ant").selectOption({ label: "Attic" });
  await page.locator("#bw").selectOption({ label: "97 kHz" });
  // An earlier run can have left them on, because the server remembers.
  for (const id of ["#eq", "#ims", "#mono"]) {
    if ((await page.locator(id).getAttribute("aria-pressed")) !== "true") await page.locator(id).click();
    await expect(page.locator(id)).toHaveAttribute("aria-pressed", "true");
  }
  await pause(4000); // The server does not trust what it hears in the first three seconds.
  expect(await restart()).toEqual(expect.arrayContaining(["T94300", "Z1", "W97000", "G11", "B1"]));
  await signIn(page);
  await page.request.post("/saveData", { data: { rememberTuner: false } });
  const plain = await restart();
  expect(plain).toContain("T87500");
  expect(plain).not.toContain("T94300");
  // As it was, for the next test.
  await signIn(page);
  await page.request.post("/saveData", { data: first });
  await tuner(START);
});

test("fits on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  for (const panel of ["overview", "tuner", "sound", "reception", "start", "about", "people", "page", "extras"]) {
    await page.goto(`/setup#${panel}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), panel).toBeLessThanOrEqual(0);
  }
});

test("a new receiver: from nothing to live data", async ({ page }) => {
  test.setTimeout(90_000);
  await page.route("https://tile.openstreetmap.org/**", (r) => r.abort());
  await page.goto(NEW);
  test.skip(await page.locator("#ps").count(), "This one is set up already. Start the bench again for a new one.");
  await page.locator('[data-path="xdrd.xdrdPassword"]').fill("bench");
  await page.locator("#next").click();
  await page.locator('[data-path="audio.audioDevice"]').waitFor();
  await page.locator("#next").click();
  await page.locator('[data-path="identification.tunerName"]').fill("Brand new");
  await page.locator("#next").click();
  await page.locator("#next").click();
  await expect(page.locator("#panel h2")).toHaveText("Who may do what"); // Not without a password.
  await page.locator('[data-path="password.adminPass"]').fill("fresh-admin");
  await page.locator("#next").click();
  await expect(page.locator("#about-open")).toHaveText("Brand new", { timeout: 40_000 });
  await expect(page.locator("#ps")).toHaveText("BENCH FM", { timeout: 20_000 });
});
