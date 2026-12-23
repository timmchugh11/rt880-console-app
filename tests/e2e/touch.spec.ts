// The RM-08 through a Ferrite Touch panel, without one: the bridge answers as the panel's relay does (tools/bridge.py
// --touch CODE in front of the fake RM-08: ws://HOST/bridge, ?token= checked, the panel's refusals and hello). Console
// connects from its Ferrite Touch dialog with the address and access code typed, as an owner does; the link is the
// RM-08's USB link (hidpipe.ts) over the relay. The browser can't look for panels (no mDNS): the dialog says so.
// Screenshots: test-results/shots/sim-touch-*.png.
import { closeWelcome, disconnect, expect, noSaveDialog, shot, test } from "./helpers";
import { startRm08Bridge, type Bridges } from "./procs";
import { onRadio } from "./helpers";
import type { Page } from "@playwright/test";

test.skip(onRadio(), "the fake RM-08 is the simulator's only");

const CODE = "K7MQ-29XD";
let b: Bridges | null = null;
test.afterEach(async ({ page }) => {
  await disconnect(page);
  b?.stop();
  b = null;
});

const status = (page: Page) => page.locator(".bar .status");
/** The bridge's address as the owner types it: host and port, no ws://. */
const address = (url: string) => url.replace(/^ws:\/\//, "");

async function open(page: Page) {
  await noSaveDialog(page);
  await page.goto("/#/live");
  await closeWelcome(page);
}

/** The bar's Ferrite Touch, the address and code typed, Connect. */
async function touch(page: Page, url: string, code: string) {
  await page.getByRole("button", { name: "Ferrite Touch", exact: true }).click();
  const dialog = page.locator('[data-k="touch"]');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Panel address").fill(address(url));
  await dialog.getByLabel("Access code").fill(code);
  await dialog.getByRole("button", { name: "Connect" }).click();
  return dialog;
}

test("touch: connects through the panel with its access code typed by hand; kept for next time, never logged", async ({ page }, info) => {
  b = await startRm08Bridge("ferrite", undefined, ["--touch", CODE]);
  await open(page);
  const dialog = await touch(page, b.url, "k7mq 29xd"); // either case, spaces for the dash
  await expect(status(page)).toContainText(`Connected: Ferrite Touch (${address(b.url)})`, { timeout: 20_000 });
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).ferrite.radio.kind)).toBe("usb");
  expect(await page.evaluate(() => (window as any).ferrite.radio.model?.slug)).toBe("rm08");
  await shot(page, info, "touch-connected");
  // kept on this computer, the code as the panel shows it; the debug log has the address, never the code
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("rt880-console-touch") ?? "{}"));
  expect(saved).toEqual({ address: address(b.url), code: "k7mq 29xd", path: "/bridge" }); // the relay path: a found panel's, else /bridge
  const log = (await page.evaluate(() => (window as any).ferrite.debugLines())).join("\n");
  expect(log).toContain("touch: opening");
  expect(log).not.toMatch(/K7MQ|k7mq|token=/);
  // the dialog opens again with them filled in
  await disconnect(page);
  await page.getByRole("button", { name: "Ferrite Touch", exact: true }).click();
  await expect(page.locator('[data-k="touch"]').getByLabel("Panel address")).toHaveValue(address(b.url));
  await expect(page.locator('[data-k="touch"]').getByLabel("Access code")).toHaveValue("k7mq 29xd");
  await expect(page.locator('[data-k="touch-nolook"]')).toContainText("A browser can't look for panels");
});

test("touch: the panel's refusals in plain words: the access code, another Console, no radio on its USB", async ({ page, browser }, info) => {
  b = await startRm08Bridge("ferrite", undefined, ["--touch", CODE]);
  await open(page);
  // no code, then a wrong one (well-formed)
  let dialog = await touch(page, b.url, "");
  await expect(dialog.locator('[data-k="touch-error"]')).toContainText("The panel asks for its access code", { timeout: 10_000 });
  await dialog.getByLabel("Access code").fill("AAAA-BBBB");
  await dialog.getByRole("button", { name: "Connect" }).click();
  await expect(dialog.locator('[data-k="touch-error"]')).toContainText("The panel didn't take that access code");
  await shot(page, info, "touch-bad-code");
  // a malformed code is caught before anything is sent
  await dialog.getByLabel("Access code").fill("K7MQ");
  await expect(dialog.getByText("The access code is 8 letters and digits")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Connect" })).toBeDisabled();
  await dialog.getByLabel("Access code").fill(CODE);
  await dialog.getByRole("button", { name: "Connect" }).click();
  await expect(status(page)).toContainText("Connected: Ferrite Touch", { timeout: 20_000 });
  // a second Console while this one has the radio
  const other = await browser.newPage();
  try {
    await open(other);
    dialog = await touch(other, b.url, CODE);
    await expect(dialog.locator('[data-k="touch-error"]')).toContainText("Another Console (127.0.0.1) has the radio. Disconnect it there first.", { timeout: 10_000 });
    await shot(other, info, "touch-another-console");
  } finally {
    await other.close();
  }
});

test("touch: a panel with no radio on its USB says so", async ({ page }) => {
  b = await startRm08Bridge("ferrite", undefined, ["--touch", "", "--touch-no-radio"]);
  await open(page);
  const dialog = await touch(page, b.url, "");
  await expect(dialog.locator('[data-k="touch-error"]')).toContainText("No radio on the panel's USB.", { timeout: 10_000 });
});

test("touch: nothing at the address: no panel there", async ({ page }) => {
  await open(page);
  const dialog = await touch(page, "ws://127.0.0.1:9", "");
  await expect(dialog.locator('[data-k="touch-error"]')).toContainText("No answer from a Ferrite Touch panel at 127.0.0.1:9", { timeout: 10_000 });
});

test("touch: an RM-08 on its stock firmware behind the panel is told apart, as over USB", async ({ page }, info) => {
  b = await startRm08Bridge("stock", undefined, ["--touch", CODE]);
  await open(page);
  const dialog = await touch(page, b.url, CODE);
  await expect(status(page)).toContainText("RM-08 on its stock firmware", { timeout: 20_000 });
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).ferrite.radio.usbFound?.label)).toBe(`Ferrite Touch (${address(b!.url)})`);
  await shot(page, info, "touch-stock");
});

/** A flat image with the RM-08's tags, packed by the core into a test .binX (as usb.spec.ts's). */
async function binx(page: Page) {
  const raw = Array.from({ length: 30000 }, (_, i) => (i * 13 + 5) & 0xff);
  const put32 = (at: number, v: number) => [0, 1, 2, 3].forEach((k) => (raw[at + k] = (v >>> (8 * k)) & 0xff));
  put32(0, 0x20018000);
  put32(4, 0x08004000 + 0x191);
  for (const off of [0x3e0, 0x7e0]) [..."C8000       "].forEach((c, k) => (raw[off + k] = c.charCodeAt(0)));
  const bytes = await page.evaluate(async (r) => Array.from(await (window as any).ferrite.rm08panel.pack(Uint8Array.from(r))), raw);
  return { name: "ferrite-test.binX", mimeType: "application/octet-stream", buffer: Buffer.from(bytes as number[]) };
}

test("touch: the update through the panel: 'U', the bootloader, then Console connects again through the panel", async ({ page }, info) => {
  b = await startRm08Bridge("ferrite", undefined, ["--touch", CODE]);
  await noSaveDialog(page);
  await page.goto("/#/firmware");
  await closeWelcome(page);
  await touch(page, b.url, CODE);
  await expect(status(page)).toContainText("Connected: Ferrite Touch", { timeout: 20_000 });
  await expect(page.locator('[data-k="rm08-firmware"]')).toContainText("Ferrite");
  const adv = page.getByText(/^Advanced: (update with|send) a bare \.binX/);
  if (await adv.count()) await adv.click();
  const card = page.getByRole("region", { name: "RM-08 update" });
  const file = await binx(page);
  await card.getByLabel("RM-08 update file").setInputFiles(file);
  const confirm = card.getByLabel("The supply gives 13.8 V");
  if (await confirm.count()) await confirm.check();
  await card.getByRole("button", { name: `Update with ${file.name}` }).click();
  await expect(card.getByText("the radio acknowledged 'U'")).toBeVisible({ timeout: 30_000 });
  await expect(card.getByText("Done: the radio restarts")).toBeVisible({ timeout: 60_000 });
  await expect(status(page)).toContainText("Connected: Ferrite Touch", { timeout: 30_000 });
  await shot(page, info, "touch-updated");
});
