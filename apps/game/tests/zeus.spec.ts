import { expect, test, type Page } from "@playwright/test";
import type { Game } from "../src/game";
import { teamChoiceVisible } from "./team-choice";

declare global {
  interface Window {
    __game: Game;
  }
}
const ZEUS = 56;
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `../../artifacts/zeus/${name}.png` });

test("the Zeus is bought, fires once, kills up close, charges and is dropped with its charge", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(response.url());
  });
  await page.goto("/");
  await page.locator("#play").evaluate((button) => {
    button.onclick = () => window.__game.start("practice");
  });
  await page.locator("#home-play").click();
  await page.locator("#play").click();
  if (await teamChoiceVisible(page)) await page.locator('#team-select [data-team="ct"]').click();
  await page.waitForFunction(() => window.__game.locked);

  await page.keyboard.press("KeyB");
  const card = page.locator(`#loadout [data-weapon="${ZEUS}"]`);
  await expect(card).toBeVisible();
  await card.hover();
  await page.waitForTimeout(1200);
  await shot(page, "buy");
  const held = await page.evaluate(() => window.__game.selected);
  await card.click();
  expect(await page.evaluate(() => [window.__game.zeus, window.__game.selected])).toEqual([
    true,
    held,
  ]);
  await expect(page.locator("#loadout")).toBeHidden();
  await page.evaluate(() => {
    const game = window.__game;
    game.locked = true;
    for (const bot of game.bots) {
      bot.health = 0;
      bot.respawn = Infinity;
      bot.group.visible = false;
    }
    const target = game.bots[0]!;
    target.health = 100;
    target.armor = 100;
    target.helmet = true;
    target.group.visible = true;
    game.updateBots = game.moveBots = () => {};
    const ahead = { x: -Math.sin(game.yaw), z: -Math.cos(game.yaw) };
    target.group.position.copy(game.position);
    target.group.position.x += ahead.x * 2.4;
    target.group.position.z += ahead.z * 2.4;
    target.group.updateMatrixWorld(true);
    game.pitch = -0.2;
  });
  await expect(page.locator(`[data-weapon-index="${ZEUS}"]`)).toBeVisible();
  // 3 holds the knife first and the Zeus on the second press
  await page.keyboard.press("Digit3");
  await page.keyboard.press("Digit3");
  expect(await page.evaluate(() => window.__game.selected)).toBe(ZEUS);
  await expect(page.locator("#ammo")).toHaveText("1");
  await page.waitForTimeout(1300);
  await shot(page, "ready");

  const fired = await page.evaluate(() => {
    const game = window.__game;
    game.updateAimCamera();
    game.fire();
    return {
      ammo: game.ammo,
      recharge: game.zeusRecharge,
      health: game.bots[0]!.health,
      clip: game.weaponAudio.lastClip,
    };
  });
  expect(fired).toMatchObject({ ammo: 0, recharge: 30, health: 0 });
  expect(fired.clip).toMatch(/^taser_/);
  await page.waitForTimeout(120);
  await shot(page, "shot");
  await page.waitForTimeout(900);
  await shot(page, "charging");
  const empty = await page.evaluate(() => {
    const game = window.__game;
    game.fire();
    return [game.ammo, game.reload, game.weaponAudio.lastClip];
  });
  expect(empty).toEqual([0, 0, "taser_empty"]);

  // the charge goes on while the knife is out
  await page.keyboard.press("Digit3");
  await page.evaluate(() => (window.__game.zeusRecharge = 0.2));
  await expect
    .poll(() => page.evaluate(() => window.__game.magazines[56]!.ammo), { timeout: 10_000 })
    .toBe(1);
  await page.keyboard.press("Digit3");
  await expect(page.locator("#ammo")).toHaveText("1");

  // a miss at the edge of its range costs the charge too
  const dropped = await page.evaluate(() => {
    const game = window.__game;
    const target = game.bots[0]!;
    target.health = 100;
    target.group.visible = true;
    target.group.position.copy(game.position);
    target.group.position.x -= Math.sin(game.yaw) * 4;
    target.group.position.z -= Math.cos(game.yaw) * 4;
    target.group.updateMatrixWorld(true);
    game.drawTime = game.cooldown = game.pitch = 0;
    game.fire();
    const missed = target.health;
    game.groundInventory.drop();
    const drop = game.groundInventory.drops.at(-1)!;
    return { missed, owned: game.zeus, id: drop.id, ammo: drop.ammo, recharge: drop.recharge };
  });
  expect(dropped).toEqual({ missed: 100, owned: false, id: ZEUS, ammo: 0, recharge: 30 });
  const picked = await page.evaluate(() => {
    const game = window.__game;
    const drop = game.groundInventory.drops.at(-1)!;
    drop.age = 5;
    drop.mesh.position.copy(game.position);
    game.groundInventory.pickup();
    return [game.zeus, game.zeusRecharge, game.selected === 56];
  });
  expect(picked).toEqual([true, 25, false]);
  expect(errors).toEqual([]);
});
