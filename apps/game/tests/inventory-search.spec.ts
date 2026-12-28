import { expect, test } from "@playwright/test";

test("searching the inventory suggests items until something matches", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.addInitScript(() => {
    localStorage.setItem(
      "cs2go-local-inventory",
      JSON.stringify(
        ["7_44", "7_1171", "9_344", "1_37", "36_102"].map((id, index) => ({
          weapon: [0, 0, 3, 7, 13][index],
          id,
          wear: 0.1,
          seed: index,
        })),
      ),
    );
  });
  await page.goto("/");
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await page.locator("#skins-button").click();
  const shot = (name: string) =>
    page.screenshot({ path: `../../artifacts/cases/${name}.png`, animations: "disabled" });
  const sort = page.locator("#inventory-sort");
  await expect(sort).toHaveValue("newest");
  await expect(sort.locator("option")).toHaveText([
    "Newest",
    "Quality",
    "Alphabetical",
    "Type",
    "Collection",
    "Equipped",
  ]);
  await shot("40-everything");
  await sort.click();
  await page.locator('#inventory-sort option[value="name"]').hover();
  await shot("41-sort");
  await page.keyboard.press("Escape");

  const suggested = page.locator(".skin-dialog:not(#cosmetic-menu) > .inventory-suggested button");
  const tiles = page.locator("#skin-grid .inventory-tile");
  await page.locator("#inventory-search").click();
  await expect(suggested).toHaveCount(7);
  await expect(page.locator("#skin-grid")).toBeHidden();
  await expect(page.locator("#inventory-weapon")).toBeHidden();
  await shot("42-suggested");
  const names = await suggested.allTextContents();
  await page.locator("#skin-search").fill("this does not exist");
  await expect(suggested.first()).toBeVisible();
  expect(await suggested.allTextContents()).toEqual(names);
  await shot("43-nothing");
  await page.locator("#skin-search").fill("ak-47");
  await expect(suggested.first()).toBeHidden();
  await expect(tiles.first()).toContainText("AK-47");
  await shot("44-found");
  await page.locator("#skin-search").fill("");
  await suggested.first().click();
  await expect(page.locator("#skin-search")).toHaveValue(names[0]);
  await expect(tiles).not.toHaveCount(0);
  await page.locator("#inventory-search").click();
  await expect(page.locator("#skin-grid")).toBeVisible();
  await expect(page.locator("#inventory-weapon")).toBeVisible();

  await page.locator("#store-button").click();
  await page.locator("#inventory-gloves").click();
  await expect(page.locator("#cosmetic-items .inventory-tile").first()).toBeVisible();
  await page.locator("#cosmetic-search-toggle").click();
  const gloves = page.locator("#cosmetic-menu > .inventory-suggested button");
  await expect(gloves).toHaveCount(7);
  await shot("45-gloves");
  await gloves.last().click();
  await expect(page.locator("#cosmetic-items .inventory-tile")).toHaveCount(1);
  await page.locator("#cosmetic-music-kits").click();
  await page.locator("#music-kit-search-toggle").click();
  await expect(page.locator("#music-kit-menu > .inventory-suggested button")).toHaveCount(7);
  await shot("46-music");
  expect(errors).toEqual([]);
});
