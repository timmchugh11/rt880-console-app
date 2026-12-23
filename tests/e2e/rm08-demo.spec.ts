// One Console for both radios (core/src/model.rs): the demo radio as an RM-08 (`?demo=rm08`, the RM-08's wasm core)
// names itself in HELLO, and Console follows: the landscape screen, the RM-08's face (front keys and the hand mic),
// its supply in volts, writes offered (GOAL-14 lifted for storing), its own Install and Back to stock. The demo as an RT-950 Pro
// (`?demo`) stays as it was. Screenshots: test-results/shots/sim-rm08-*.png.
import { expect, noSaveDialog, shot, test, onRadio } from "./helpers";
import type { Page } from "@playwright/test";

test.skip(() => onRadio(), "the demo radio, no radio needed");

async function openDemo(page: Page, which: "rm08" | "", section = "live") {
  await noSaveDialog(page);
  await page.goto(`/?demo${which ? `=${which}` : ""}#/${section}`);
  await expect(page.locator("[data-readback-screen]")).toBeVisible({ timeout: 15_000 });
}

const model = (page: Page) => page.evaluate(() => (window as any).ferrite.radio.model?.slug ?? null);

test("RM-08 demo: its screen, face, supply and keys", async ({ page }, info) => {
  await openDemo(page, "rm08");
  expect(await model(page)).toBe("rm08");
  const screen = page.locator("[data-readback-screen]");
  const box = await screen.evaluate((el) => [el.offsetWidth, el.offsetHeight]);
  expect(box).toEqual([320, 240]);
  await expect(page.locator('[data-face="rm08"]')).toBeVisible();
  await expect(screen.locator('[data-k="supply"]')).toHaveText("13.8V");
  await expect(page.locator('[data-k="supply"]').last()).toContainText("13.8 V"); // the side panel
  await shot(page, info, "rm08-live");
  // The front panel's MENU (code 30): the demo's quick menu, as the keypad's MENU opens it
  await page.getByRole("button", { name: "Front MENU" }).click();
  await expect(screen).toContainText("Squelch");
  await shot(page, info, "rm08-live-menu");
  await page.getByRole("button", { name: "Front EXIT" }).click();
  await expect(screen).not.toContainText("Squelch");
  await expect(screen).toContainText("CH 12 · Club"); // the demo's pages cut on a character's boundary
  // BAND (code 28) reaches the radio: the demo says it does nothing there
  await page.getByRole("button", { name: "BAND", exact: true }).click();
  await expect(screen).toContainText("BAND does nothing here");
  await page.getByRole("button", { name: "Front EXIT" }).click(); // any key clears the demo's toast
  await expect(screen).not.toContainText("BAND does nothing here");
  // The screen alone, landscape
  await page.getByLabel("Keypad").uncheck();
  await shot(page, info, "rm08-live-bare");
});

test("RM-08 demo: writes are offered as on the RT-950 Pro (GOAL-14 lifted), the RM-08's own firmware pages", async ({ page }, info) => {
  await openDemo(page, "rm08");
  await page.goto("/?demo=rm08#/channels");
  await expect.poll(() => model(page), { timeout: 15_000 }).toBe("rm08");
  await expect(page.locator('[data-k="writes-refused"]')).toHaveCount(0);
  const toolbar = page.getByRole("toolbar", { name: "Channels" });
  await toolbar.getByRole("button", { name: "Read from radio" }).click();
  await expect(toolbar.getByRole("button", { name: /^Write to radio/ })).toBeVisible();
  expect(await page.evaluate(() => (window as any).ferrite.radio.writeRefusal)).toBeNull();
  await shot(page, info, "rm08-channels");
  // Firmware: the RM-08's own page (a .binX over its USB: usb.spec.ts); the demo isn't on USB
  await page.goto(`/?demo=rm08#/firmware`);
  await expect(page.getByRole("region", { name: "RM-08 firmware" })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-k="rm08-not-usb"]')).toBeVisible();
  await shot(page, info, "rm08-firmware");
  for (const [section, region] of [
    ["install", "RM-08 install"],
    ["restore", "RM-08 back to stock"],
  ]) {
    await page.goto(`/?demo=rm08#/${section}`);
    await expect(page.getByRole("region", { name: region })).toBeVisible({ timeout: 15_000 });
  }
  await shot(page, info, "rm08-restore");
});

test("RT-950 demo: as before (portrait screen, battery, its own face, writes offered)", async ({ page }) => {
  await openDemo(page, "");
  expect(await model(page)).toBe("rt950");
  const screen = page.locator("[data-readback-screen]");
  expect(await screen.evaluate((el) => [el.offsetWidth, el.offsetHeight])).toEqual([240, 320]);
  await expect(page.locator('[data-face="rm08"]')).toHaveCount(0);
  await expect(screen.locator('[data-k="supply"]')).toHaveCount(0);
  await expect(screen.locator(".batt")).toBeVisible();
  await page.goto("/?demo#/channels");
  await expect.poll(() => model(page), { timeout: 15_000 }).toBe("rt950");
  await expect(page.locator('[data-k="writes-refused"]')).toHaveCount(0);
  await page.goto("/?demo#/firmware");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.locator('[data-k="not-on-this-radio"]')).toHaveCount(0);
});
