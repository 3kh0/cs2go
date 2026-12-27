import { expect, test } from "@playwright/test";
import { joinLobby, lobbyPin } from "./multiplayer-helpers";

test("an online lobby votes for the next map and everyone rejoins it", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  const [a, b] = await Promise.all(contexts.map((context) => context.newPage()));
  const errors: string[] = [];
  for (const page of [a, b]) page.on("pageerror", (error) => errors.push(error.message));
  const label = `vote-${Date.now()}`;
  try {
    await joinLobby(a, label, "ct");
    await joinLobby(b, label, "t");
    const pin = lobbyPin(label);
    const response = await request.post("http://127.0.0.1:3004", {
      data: { room: pin, op: "finish" },
    });
    expect(response.ok()).toBe(true);
    const mirage = '[data-vote-map="mirage"]';
    await a.bringToFront();
    await expect(a.locator(mirage)).toBeVisible({ timeout: 25_000 });
    await expect(a.locator("[data-vote-map]")).toHaveCount(2);
    await expect(a.locator("#again")).toBeHidden();
    await expect(a.locator(".eom-timer")).toBeVisible();
    await a.locator(mirage).click();
    await expect(a.locator(mirage)).toHaveAttribute("aria-pressed", "true");
    await expect(a.locator(`${mirage} .eom-votes`)).toHaveText("1");
    await a.screenshot({ path: "artifacts/map-vote-online.png" });
    await b.bringToFront();
    await expect(b.locator(`${mirage} .eom-votes`)).toHaveText("1", { timeout: 25_000 });
    await expect(b.locator(mirage)).toHaveAttribute("aria-pressed", "false");
    await b.locator(mirage).click();
    await expect(b.locator(mirage)).toHaveClass(/winner/);
    for (const page of [b, a]) {
      await page.bringToFront();
      await page.waitForFunction(
        () =>
          window.__game.active &&
          window.__game.mapId === "mirage" &&
          !!window.__game.network?.connection.local,
        undefined,
        { timeout: 100_000 },
      );
      await expect(page.locator("#result")).toBeHidden();
      await expect(page.locator("#match-room")).toHaveValue(pin);
    }
    expect(await a.evaluate(() => window.__game.team)).toBe("ct");
    expect(await b.evaluate(() => window.__game.team)).toBe("t");
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
