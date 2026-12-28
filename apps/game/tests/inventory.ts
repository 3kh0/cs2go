import { expect, type Locator, type Page } from "@playwright/test";

const open = (attribute: string) =>
  ["#weapon-inspect-context", "#weapon-inspect-options"]
    .map((menu) => `${menu} [${attribute}]:visible`)
    .join(", ");

/** Equips the open item through CS2's Replace on Both, CT or T entry, whichever comes first. */
export async function equipItem(page: Page) {
  await page.locator(open("data-equip-team")).first().click();
  await expect(page.locator("#skin-status")).toContainText("equipped on", { timeout: 30_000 });
}

/** Switches the open page between what is owned and the store. */
export async function showStore(page: Page, store: boolean) {
  const menu = page.locator("#skin-menu");
  const now = (await menu.isVisible()) && (await menu.getAttribute("data-store")) !== null;
  if ((await menu.isVisible()) && now === store) return;
  if (await page.evaluate(() => window.__game.active)) {
    if (await menu.isVisible()) {
      if (await page.locator("#skin-search").isVisible()) await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
    }
    await page.locator(store ? "#pause-store" : "#pause-skins").click();
  } else await page.locator(store ? "#store-button" : "#skins-button").click();
  await expect(menu).toBeVisible();
  if (!store) await acceptNew(page);
}

/** Opening the inventory presents what came from the store, if anything did. */
export async function acceptNew(page: Page) {
  const count = await page.evaluate(
    () => (JSON.parse(localStorage.getItem("cs2go-new-items-v1") ?? "[]") as unknown[]).length,
  );
  if (!count) return;
  await page.locator("#new-item-continue").click();
  await expect(page.locator("#new-item")).toBeHidden();
}

/** A store tile offers only Inspect. */
export async function inspectTile(page: Page, tile: Locator) {
  await tile.click();
  await expect(page.getByRole("menuitem")).toHaveText(["Inspect"]);
  await page.getByRole("menuitem").click();
}

/** Takes the inspected store item. */
export async function getItem(page: Page) {
  // a second press right after does not take another
  await page.locator("#get-item").dblclick();
  await expect(page.locator("#get-item")).toHaveText("ADDED");
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-inspect");
  await page.locator("#close-item-details").click();
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-inspect");
}
