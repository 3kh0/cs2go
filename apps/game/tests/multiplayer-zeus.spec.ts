import { joinLobby as join, lobbyPin } from "./multiplayer-helpers";
import { expect, test, type Page, type APIRequestContext } from "@playwright/test";

test.use({ actionTimeout: 15000 });
const ZEUS = 56;

async function command(request: APIRequestContext, room: string, op: string) {
  const response = await request.post("http://127.0.0.1:3004", {
    data: { room: lobbyPin(room), op },
  });
  expect(response.ok()).toBe(true);
  return response.json();
}
async function focus(page: Page) {
  await page.bringToFront();
  if (!(await page.evaluate(() => window.__game.locked))) await page.locator("#game").click();
  await page.waitForFunction(() => window.__game.locked);
}
const local = (page: Page) =>
  page.evaluate(() => {
    const player = window.__game.network!.connection.local!;
    return { weapon: player.weapon, recharge: player.recharge ?? 0 };
  });

test("a Zeus bought online kills through armor and both players see it", async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  const [a, b] = await Promise.all(contexts.map((context) => context.newPage()));
  const room = `zeus-${Date.now()}`,
    errors: string[] = [];
  for (const page of [a, b]) page.on("pageerror", (error) => errors.push(error.message));
  try {
    await join(a, room, "ct");
    await join(b, room, "t");
    await command(request, room, "at-buy");
    await command(request, room, "rich");
    await focus(a);
    await a.waitForFunction(() => window.__game.canBuy() && window.__game.money === 10000);
    await a.keyboard.press("KeyB");
    await a.locator(`#loadout [data-weapon="${ZEUS}"]`).click();
    await a.waitForFunction(() => window.__game.zeus);
    await expect.poll(() => a.evaluate(() => window.__game.money)).toBe(9800);
    await focus(a);
    await a.keyboard.press("Digit3");
    await a.waitForFunction(() => window.__game.selected !== 2);
    await a.keyboard.press("Digit3");
    await expect.poll(async () => (await local(a)).weapon).toBe(ZEUS);
    await command(request, room, "duel");
    // outlast the draw and the lag compensation window
    await a.waitForTimeout(1500);
    const { players, capsules } = await command(request, room, "native-hitboxes");
    const find = (team: string) => players.find((p: { team: string }) => p.team === team);
    const ct = find("ct");
    const chest = capsules[find("t").id].find((c: { group: number }) => c.group === 2);
    const [x, y, z] = chest.start.map((v: number, i: number) => (v + chest.end[i]) / 2);
    await a.evaluate((aim) => void Object.assign(window.__game, aim), {
      yaw: Math.atan2(ct.x - x, ct.z - z),
      pitch: Math.atan2(y - ct.y - ct.eye, Math.hypot(x - ct.x, z - ct.z)),
    });
    await a.waitForTimeout(100);
    await a.mouse.down();
    await a.mouse.up();
    await expect
      .poll(() => b.evaluate(() => window.__game.network!.connection.local!.health))
      .toBe(0);
    await a.screenshot({ path: "../../artifacts/zeus/online-shooter.png" });
    expect((await local(a)).recharge).toBeGreaterThan(20);
    await expect.poll(() => a.evaluate(() => window.__game.zeusRecharge)).toBeGreaterThan(20);
    await expect(a.locator("#ammo")).toHaveText("0");
    await b.bringToFront();
    await b.waitForTimeout(500);
    await b.screenshot({ path: "../../artifacts/zeus/online-victim.png" });
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
