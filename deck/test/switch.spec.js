import { expect, test } from "@playwright/test";

const choice = async (context) => (await context.cookies()).find((c) => c.name === "experimental");
const isOld = (page) => expect(page.locator("#tuner-name")).toBeVisible();
const isNew = (page) => expect(page.locator("#wheel")).toBeVisible();

test("the button on the original page switches this device, until you go back", async ({ page, context, browser, baseURL }) => {
  await page.goto("/");
  await isOld(page);
  await page.locator("#experimental-button").click();
  await page.waitForURL("**/experimental/");
  await isNew(page);
  expect((await choice(context)).expires).toBeGreaterThan(Date.now() / 1000 + 390 * 86400);

  // From now on the normal address goes to the new pages, with what stands behind it.
  await page.goto("/");
  expect(new URL(page.url()).pathname).toBe("/experimental/");
  await page.goto("/?freq=95.9");
  expect(page.url()).toBe(`${baseURL}/experimental/?freq=95.9`);
  // The original page is still there for once.
  await page.goto("/?old");
  await isOld(page);

  // Another device sees nothing of this.
  const other = await browser.newContext();
  const theirs = await other.newPage();
  await theirs.goto(`${baseURL}/`);
  await isOld(theirs);
  await other.close();

  await page.goto("/");
  await page.locator("#settings-open").click();
  await page.getByRole("link", { name: "Back to the original page" }).click();
  await isOld(page);
  expect(await choice(context)).toBeUndefined();
  await page.goto("/");
  await isOld(page);
});

test("looking at the new pages does not choose them", async ({ page, context }) => {
  await page.goto("/experimental");
  await isNew(page);
  expect(await choice(context)).toBeUndefined();
  await page.goto("/");
  await isOld(page);
});

test("a phone has the switch in the settings", async ({ browser, baseURL }, info) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto(`${baseURL}/`);
  await expect(page.locator("#experimental-button")).toBeHidden();
  await page.locator("button.settings:visible").click();
  const label = page.locator('label[for="experimental-version"]');
  await label.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("phone.png") });
  await label.click();
  await page.waitForURL("**/experimental/");
  await isNew(page);
  // Back in the browser shows the original page as it was, but not with the switch on. With the choice made, it may also go forward at once.
  await page.locator("#settings-open").click();
  await expect(page.locator("#old")).toBeVisible();
  await page.screenshot({ path: info.outputPath("back.png") });
  await context.close();
});
