import { expect, test } from "@playwright/test";

test("the loadout offers every owned item and the default gloves", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    if (localStorage.getItem("cs2go-cosmetics-v1")) return;
    const wear = 0.01;
    localStorage.setItem(
      "cs2go-local-inventory",
      JSON.stringify([
        { weapon: 9, id: "16_309", wear, seed: 1, at: 1 },
        { weapon: 3, id: "9_344", wear, seed: 1, at: 2 },
        { weapon: 3, id: "9_344", wear: 0.3, seed: 7, at: 3 },
        { weapon: 0, id: "7_44", wear, seed: 1, at: 4 },
      ]),
    );
    localStorage.setItem(
      "cs2go-cosmetics-v1",
      JSON.stringify([
        { kind: "gloves", id: "5030_1417", wear: 0.2, seed: 5, at: 5 },
        { kind: "agents", id: "agent-5602-ct", wear: 0, seed: 0, at: 6 },
      ]),
    );
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/");
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await page.locator("#skins-button").click();
  // tiles are redrawn as the catalogs load
  await expect(async () => {
    await page.mouse.move(0, 0);
    await page.locator('[data-skin="16_309"]').hover();
    await expect(page.locator("#inventory-item-tooltip")).toContainText("The Huntsman Collection", {
      timeout: 2000,
    });
  }).toPass({ timeout: 30_000 });

  await page.locator("#inventory-button").click();
  const awps = page.locator('[data-loadout-weapon="3"]');
  await expect(awps).toHaveCount(3);
  await expect(page.locator(".inventory-choices button").filter({ hasText: "Howl" })).toHaveCount(
    1,
  );
  // the AK-47 is not a CT weapon
  await expect(page.locator('[data-loadout-weapon="0"]')).toHaveCount(0);
  const slot = (kind: string) =>
    page.locator(`.loadout-team [data-loadout-cosmetic="${kind}"] img`);
  await expect(slot("gloves")).toHaveAttribute("alt", "Default CT Gloves");
  await expect
    .poll(() => slot("gloves").evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await expect(
    page.locator('.loadout-opponent [data-loadout-cosmetic="gloves"] img'),
  ).toHaveAttribute("alt", "Default T Gloves");
  await page.screenshot({ path: "../../artifacts/loadout-items/all.png" });

  const weapons = () =>
    page
      .locator(".loadout-team [data-loadout-slot]")
      .evaluateAll((slots) => slots.map((node) => (node as HTMLElement).dataset.weapon));
  const before = await weapons();
  await awps.nth(1).click();
  await expect(awps.nth(1)).toHaveAttribute("data-equipped", "true", { timeout: 60_000 });
  await expect(awps.nth(0)).toHaveAttribute("data-equipped", "false");
  await expect(awps.nth(2)).toHaveAttribute("data-equipped", "false");
  expect(await weapons()).toEqual(before);
  await awps.nth(0).dragTo(page.locator('[data-category="Rifles"][data-inventory-slot="0"]'));
  await expect(awps.nth(0)).toHaveAttribute("data-equipped", "true", { timeout: 60_000 });
  const first = page.locator('[data-category="Rifles"][data-inventory-slot="0"]');
  await expect(first).toHaveAttribute("data-weapon", "3");
  await expect(first.locator("img")).toHaveAttribute("src", /9_344/);

  await page.locator('.loadout-team [data-loadout-cosmetic="gloves"]').click();
  await page.locator('[data-cosmetic-choice="5030_1417"]').click();
  await expect(slot("gloves")).not.toHaveAttribute("alt", /Default/, { timeout: 60_000 });
  await page.screenshot({ path: "../../artifacts/loadout-items/gloves.png" });
  await page.locator('[data-cosmetic-choice=""]').click();
  await expect(slot("gloves")).toHaveAttribute("alt", "Default CT Gloves");
  await page.locator('[data-cosmetic-choice="5030_1417"]').click();
  await expect(slot("gloves")).not.toHaveAttribute("alt", /Default/);

  await page.reload();
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await page.locator("#inventory-button").click();
  await expect(awps.nth(0)).toHaveAttribute("data-equipped", "true");
  await expect(slot("gloves")).not.toHaveAttribute("alt", /Default/);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cs2go-gloves")!).ct)).toEqual({
    id: "5030_1417",
    wear: 0.2,
    seed: 5,
  });
  expect(errors).toEqual([]);
});
