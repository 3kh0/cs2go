import { expect, test } from "@playwright/test";
import type { Game } from "../src/game";

declare global {
  interface Window {
    __game: Game;
  }
}

async function start(page: import("@playwright/test").Page) {
  await page.goto("/");
  await expect(page.locator("#play")).toBeEnabled({ timeout: 100_000 });
  await page.locator("#home-play").click();
  await page.locator('[data-mode="competitive"]').click();
  await page.locator("#home-play").click();
  await page.locator("#play").click();
  await page.locator('#team-select [data-team="ct"]').click();
  await page.waitForFunction(() => window.__game.locked);
}

async function stagePlantedBomb(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const g = window.__game;
    g.freezeTime = 0;
    g.buyRemaining = 0;
    g.roundPause = 0;
    g.dead = 0;
    g.team = "ct";
    g.keys.clear();
    g.velocity.x = g.velocity.z = 0;
    g.bots.forEach((bot, i) => bot.group.position.set(200 + i, 500, 200));
    g.bomb!.planted = true;
    g.bomb!.carrier = -1;
    g.bomb!.defuser = null;
    g.bomb!.progress = 0;
    g.bomb!.timer = 35;
    g.bomb!.position.copy(g.position);
    g.bomb!.position.z -= 0.6;
    g.bombMesh.position.copy(g.bomb!.position);
    g.bombMesh.visible = true;
    g.updateUI();
  });
}

test("native buy-zone and bound-key defuse hints follow availability and active actions", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await start(page);

  await expect(page.locator("#buy-hint")).toBeVisible();
  await expect(page.locator("#buy-hint-key")).toHaveText("B");
  await expect(page.locator("#buy-hint-key")).toHaveAttribute("data-wide", "false");
  await expect(page.locator("#buy-hint > img")).toHaveJSProperty("complete", true);
  await expect(page.locator("#defuse-hint")).toBeHidden();
  await page.screenshot({ path: "artifacts/issue-32-buy-hint.png" });

  await page.evaluate(() => {
    const g = window.__game;
    g.position.set(30, 5, 30);
    g.updateUI();
  });
  await expect(page.locator("#buy-hint")).toBeHidden();
  await page.evaluate(() => {
    const g = window.__game;
    g.position.set(5, -2, -58);
    g.buyRemaining = 0;
    g.updateUI();
  });
  await expect(page.locator("#buy-hint")).toBeHidden();
  await page.evaluate(() => {
    const g = window.__game;
    g.buyRemaining = 120;
    g.updateUI();
  });
  await expect(page.locator("#buy-hint")).toBeVisible();

  await stagePlantedBomb(page);
  await expect(page.locator("#defuse-hint")).toBeVisible();
  await expect(page.locator("#defuse-hint")).toContainText("Hold to Defuse Bomb");
  await expect(page.locator("#defuse-hint-key")).toHaveText("E");
  await expect(page.locator("#defuse-hint-key")).toHaveAttribute("data-wide", "false");
  await page.screenshot({ path: "artifacts/issue-32-defuse-hint.png" });

  await page.evaluate(() => {
    const g = window.__game;
    g.bomb!.planted = false;
    g.bomb!.defuser = null;
    g.freezeTime = 100;
    g.buyRemaining = 120;
    g.updateUI();
  });
  await expect(page.locator("#defuse-hint")).toBeHidden();
  await page.evaluate(() => document.exitPointerLock());
  await expect(page.locator("#pause")).toBeVisible();
  await page.locator("#pause-settings").click();
  await page.getByRole("tab", { name: "Controls", exact: true }).click();
  await page.getByRole("button", { name: "Rebind Buy menu", exact: true }).click();
  await page.keyboard.press("KeyP");
  await page.getByRole("button", { name: "Rebind Use / plant / defuse", exact: true }).click();
  await page.keyboard.press("ArrowDown");
  await page.locator("#close-settings").click();
  await page.locator("#resume").click();
  await page.waitForFunction(() => window.__game.locked);

  await expect(page.locator("#buy-hint-key")).toHaveText("P");
  await page.keyboard.press("KeyB");
  await expect(page.locator("#loadout")).toBeHidden();
  await page.keyboard.press("KeyP");
  await expect(page.locator("#loadout")).toBeVisible();
  await expect(page.locator("#buy-hint")).toBeHidden();
  await page.locator("#close-loadout").click();
  await page.waitForFunction(() => window.__game.locked);
  await expect(page.locator("#buy-hint-key")).toHaveText("P");

  await stagePlantedBomb(page);
  await expect(page.locator("#defuse-hint-key")).toHaveText("Arrow Down");
  await expect(page.locator("#defuse-hint-key")).toHaveAttribute("data-wide", "true");
  await page.keyboard.down("ArrowDown");
  await expect(page.locator("#bomb-action")).toHaveAttribute("data-state", "active");
  await expect(page.locator("#bomb-action")).toHaveAttribute("data-action", "defuse");
  await expect(page.locator("#defuse-hint")).toBeHidden();
  expect(await page.evaluate(() => window.__game.bomb!.defuser)).toBe("player");
  await page.keyboard.up("ArrowDown");
  await expect(page.locator("#defuse-hint")).toBeVisible();

  await page.evaluate(() => {
    const g = window.__game;
    g.position.x = g.bomb!.position.x + 3;
    g.updateUI();
  });
  await expect(page.locator("#defuse-hint")).toBeHidden();
  await page.evaluate(() => {
    const g = window.__game;
    g.position.copy(g.bomb!.position);
    g.team = "t";
    g.updateUI();
  });
  await expect(page.locator("#defuse-hint")).toBeHidden();
  await page.evaluate(() => {
    const g = window.__game;
    g.team = "ct";
    g.updateUI();
  });
  await expect(page.locator("#defuse-hint")).toBeVisible();
  await page.evaluate(() => {
    const g = window.__game;
    g.dead = 5;
    g.updateUI();
  });
  await expect(page.locator("#defuse-hint")).toBeHidden();
  expect(await page.evaluate(() => window.__game.settings.bindings.KeyE)).toBe("ArrowDown");
  expect(await page.evaluate(() => window.__game.settings.bindings.KeyB)).toBe("KeyP");
  expect(errors).toEqual([]);
});
