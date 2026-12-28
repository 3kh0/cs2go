import { expect, test, type Page } from "@playwright/test";

const [lightRail, tilted] = ["1_841", "1_138"];

async function openLoadout(page: Page, team: "ct" | "t") {
  await page.locator("#inventory-button").click();
  await expect(page.locator(".loadout-team")).toBeVisible();
  if ((await page.locator(".loadout-team").getAttribute("data-team")) !== team)
    await page.locator(".loadout-opponent .loadout-agent").click();
  await expect(page.locator(".loadout-team")).toHaveAttribute("data-team", team);
}
const slot = (page: Page, index: number) =>
  page.locator(`.loadout-team [data-category="Pistols"][data-inventory-slot="${index}"]`);
async function dragDeagle(page: Page, team: "ct" | "t", skin: string, index: number) {
  await openLoadout(page, team);
  await page.locator('[data-filter-category="Pistols"][data-filter-slot="1"]').click();
  await page
    .locator('[data-loadout-weapon="8"]')
    .filter({ has: page.locator(`img[src*="${skin}"]`) })
    .dragTo(slot(page, index));
  await expect(slot(page, index).locator("img")).toHaveAttribute("src", new RegExp(skin));
}

test("each team's loadout slot keeps the exact gun dragged into it", async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(
    (skins) => {
      if (!localStorage.getItem("cs2go-local-inventory"))
        localStorage.setItem(
          "cs2go-local-inventory",
          JSON.stringify(skins.map((id) => ({ weapon: 8, id, wear: 0.05, seed: 1 }))),
        );
    },
    [lightRail, tilted],
  );
  await page.goto("/");
  await page.waitForFunction(() => window.__game?.assetsReady, undefined, { timeout: 100_000 });
  await dragDeagle(page, "ct", lightRail, 3);
  await dragDeagle(page, "t", tilted, 2);
  await page.reload();
  await page.waitForFunction(() => window.__game?.assetsReady, undefined, { timeout: 100_000 });
  for (const [team, index, skin] of [
    ["ct", 3, lightRail],
    ["t", 2, tilted],
  ] as const) {
    await openLoadout(page, team);
    await expect(slot(page, index)).toHaveAttribute("data-weapon", "8");
    await expect(slot(page, index).locator("img")).toHaveAttribute("src", new RegExp(skin));
    await page.screenshot({ path: `artifacts/loadout-deagle-${team}.png` });
  }
  for (const [team, skin] of [
    ["ct", lightRail],
    ["t", tilted],
  ] as const) {
    const held = await page.evaluate((side) => {
      const game = window.__game;
      game.team = side;
      game.start("practice");
      game.buy(8);
      return [game.selected, game.groundInventory.playerWeapon(8).skin.id];
    }, team);
    expect(held).toEqual([8, skin]);
  }
});
