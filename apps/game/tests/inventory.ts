import { expect, type Page } from "@playwright/test";

const open = (attribute: string) =>
  ["#weapon-inspect-context", "#weapon-inspect-options"]
    .map((menu) => `${menu} [${attribute}]:visible`)
    .join(", ");

/** Equips the open item through CS2's Replace on Both, CT or T entry, whichever comes first. */
export async function equipItem(page: Page) {
  await page.locator(open("data-equip-team")).first().click();
  await expect(page.locator("#skin-status")).toContainText("equipped on", { timeout: 30_000 });
}

export async function addItem(page: Page) {
  await page.locator(open("data-add-item")).click();
  await expect(page.locator("#skin-status")).toContainText("Added to your inventory");
}
