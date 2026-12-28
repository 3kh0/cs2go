import { expect, test } from "@playwright/test";
import type { Game } from "../src/game";
declare global {
  interface Window {
    __game: Game;
  }
}

test("native pause navbar fits the full casual scoreboard and keeps match/settings live", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.locator("#play")).toBeEnabled({ timeout: 100_000 });
  await page.locator("#home-play").click();
  await page.locator("#play").click();
  await page.locator('#team-select [data-team="ct"]').click();
  await page.waitForFunction(() => window.__game.locked);
  await page.evaluate(() => {
    const g = window.__game;
    g.freezeTime = 100;
    g.bots.forEach((bot, i) => bot.group.position.set(200 + i, 500, 200));
    document.exitPointerLock();
  });
  await expect(page.locator("#pause")).toBeVisible();
  await expect(page.locator(".pause-toolbar button")).toHaveText([
    "Resume game",
    "Choose team",
    "Call vote ...",
    "Exit to main menu",
  ]);
  await expect(page.locator(".score-team.t .score-row")).toHaveCount(10);
  for (const height of [900, 720]) {
    await page.setViewportSize({ width: height === 900 ? 1440 : 1280, height });
    await page.waitForTimeout(150);
    const nav = (await page.locator(".pause-toolbar").boundingBox())!;
    const board = (await page.locator("#scoreboard").boundingBox())!;
    const finalRow = (await page.locator(".score-team.t .score-row").last().boundingBox())!;
    expect(nav.y).toBeCloseTo((height * 96) / 1080, 0);
    expect(board.y).toBeGreaterThanOrEqual(nav.y + nav.height);
    expect(finalRow.y + finalRow.height).toBeLessThan(height);
    await page.screenshot({ path: `artifacts/pause-casual-${height}.png` });
  }
  const before = await page.evaluate(() => window.__game.freezeTime);
  await expect.poll(() => page.evaluate(() => window.__game.freezeTime)).toBeLessThan(before);
  await page.locator("#settings-button").click();
  await expect(page.locator("#settings")).toBeVisible();
  const header = page.locator(".home-header");
  const underHeader = async (id: string) => {
    const bar = (await header.boundingBox())!;
    expect(bar.y).toBe(0);
    expect((await page.locator(id).boundingBox())!.y).toBeCloseTo(bar.height, 0);
    await expect(page.locator("#scoreboard")).toBeHidden();
  };
  await underHeader("#settings");
  await expect(page.locator("#settings-button")).toHaveAttribute("aria-current", "page");
  await page.waitForTimeout(400);
  await page.screenshot({ path: "artifacts/pause-settings.png" });
  await page.locator("#inventory-button").click();
  await expect(page.locator("#settings")).toBeHidden();
  await expect(page.locator("#loadout-agent-ct")).toHaveAttribute("data-agent", /./);
  await underHeader("#loadout-editor");
  await page.waitForTimeout(500);
  await page.screenshot({ path: "artifacts/pause-loadout.png" });
  for (const [button, menu] of [
    ["#skins-button", "#skin-menu"],
    ["#store-button", "#skin-menu"],
    ["#news-button", "#news-menu"],
  ]) {
    await page.locator(button).click();
    await expect(page.locator(menu)).toBeVisible();
    await page.waitForTimeout(400);
    await underHeader(menu);
  }
  await page.locator("#home-button").click();
  await expect(page.locator("#news-menu")).toBeHidden();
  await expect(page.locator("#scoreboard")).toBeVisible();
  await page.locator("#pause-vote").click();
  await expect(page.getByRole("menuitem", { name: "Kick Player..." })).toBeDisabled();
  await page.screenshot({ path: "artifacts/pause-vote.png" });
  await page.getByRole("menuitem", { name: "Change Map..." }).click();
  await expect(page.locator("#vote-choices")).toBeVisible();
  await expect(page.locator(".vote-choice-list button")).toHaveCount(5);
  await page.waitForTimeout(300);
  await page.screenshot({ path: "artifacts/pause-vote-maps.png" });
  await page.keyboard.press("Escape");
  await expect(page.locator("#vote-choices")).toBeHidden();
  await expect(page.locator("#pause-vote")).toBeFocused();
  await page.locator("#resume").click();
  await page.waitForFunction(() => window.__game.locked);
  await expect(page.locator("#pause")).toBeHidden();
  await expect(header).toBeHidden();
  await page.evaluate(() => document.exitPointerLock());
  await page.locator("#pause-vote").click();
  await page.getByRole("menuitem", { name: "Change Map..." }).click();
  await page.getByRole("button", { name: "Mirage" }).click();
  await page.waitForFunction(
    () => window.__game.active && window.__game.mapId === "mirage" && !window.__game.matchLoading,
    undefined,
    { timeout: 100_000 },
  );
  expect(await page.evaluate(() => [window.__game.mode, window.__game.team])).toEqual([
    "casual",
    "ct",
  ]);
  expect(errors).toEqual([]);
});
