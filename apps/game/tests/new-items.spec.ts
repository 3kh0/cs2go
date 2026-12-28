import { expect, test } from "@playwright/test";
import { inspectTile } from "./inventory";

test("the inventory presents what came from the store, in 3D and one at a time", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.addInitScript(() => {
    if (localStorage.getItem("cs2go-new-items-v1")) return;
    localStorage.setItem(
      "cs2go-new-items-v1",
      JSON.stringify([
        { kind: "agents", id: "agent-5602-ct", wear: 0, seed: 0 },
        { kind: "case", id: "kilowatt" },
        { kind: "music", id: "vicetone_01", wear: 0, seed: 0 },
        { kind: "gloves", id: "5033_10052", wear: 0.1, seed: 3 },
      ]),
    );
  });
  await page.goto("/");
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  const counter = page.locator("#skins-button");
  await expect(counter).toHaveAttribute("data-new-items", "4");
  await page.locator("#store-button").click();
  await inspectTile(page, page.locator('#skin-grid [data-skin="7_1171"]'));
  const obtain = page.locator("#get-item");
  await obtain.click({ timeout: 60_000 });
  await expect(obtain).toHaveText("ADDED");
  await expect(counter).toHaveAttribute("data-new-items", "5");
  // it stays, and can be pressed again after a moment
  await expect(obtain).toHaveText("GET");
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-inspect");
  await page.locator("#close-item-details").click();
  await expect(page.locator("#new-item")).toBeHidden();
  await counter.click();

  const panel = page.locator(".new-item-panel");
  const next = page.locator('.new-item-step[data-step="1"]');
  const shows = async (name: string | RegExp, count: string) => {
    await expect(page.locator("#new-item-name")).toHaveText(name, { timeout: 60_000 });
    await expect(page.locator("#new-item-count")).toHaveText(count);
    await expect(panel).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `artifacts/new-item-${count[0]}.png` });
  };
  const picture = () =>
    panel.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
      const { width, height } = canvas;
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
      let bright = 0;
      for (let at = 0; at < data.length; at += 4)
        if (data[at] + data[at + 1] + data[at + 2] > 300) bright++;
      return bright / (width * height);
    });
  await shows("AK-47 | Inheritance", "1 / 5");
  await expect(page.locator("#new-item-collection")).toHaveText("The Kilowatt Collection");
  await expect(page.locator(".new-item-stage:visible")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator("#new-item-continue")).toBeFocused();
  expect(await picture()).toBeGreaterThan(0.02);
  const stage = page.locator('.new-item-stage[data-kind="weapon"]');
  const yaw = await stage.getAttribute("data-yaw");
  await page.mouse.move(800, 400);
  await page.mouse.down();
  await page.mouse.move(920, 430, { steps: 5 });
  await page.mouse.up();
  expect(await stage.getAttribute("data-yaw")).not.toBe(yaw);
  await page.screenshot({ path: "artifacts/new-item-turned.png" });
  await next.click();
  await shows("D Squadron Officer | NZSAS", "2 / 5");
  await expect(page.locator("#new-item-loadout")).toBeHidden();
  await next.click();
  await shows("Kilowatt Case", "3 / 5");
  expect(await picture()).toBeGreaterThan(0.02);
  await next.click();
  await shows(/^Music Kit \| /, "4 / 5");
  await next.click();
  await shows(/Moto Gloves \| Polygon/, "5 / 5");
  await expect(next).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.locator("#new-item")).toBeHidden();
  await expect(page.locator("#skin-menu")).toBeVisible();
  await expect(counter).not.toHaveAttribute("data-new-items");
  // once is enough
  await page.locator("#store-button").click();
  await counter.click();
  await expect(page.locator("#skin-grid button").first()).toBeVisible();
  await expect(page.locator("#new-item")).toBeHidden();
  expect(errors).toEqual([]);
});
