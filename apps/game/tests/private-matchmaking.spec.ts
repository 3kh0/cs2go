import { expect, test } from "@playwright/test";
import { PROTOCOL_VERSION } from "@cs2go/protocol";

test("private matchmaking keeps native-style actions, map selection and accessible PIN errors", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.route("https://na1-cs.3kh0.dev/lobbies", (route) =>
    route.fulfill({ json: { version: PROTOCOL_VERSION, lobbies: [] } }),
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.locator("#play")).toBeEnabled({ timeout: 100000 });
  await expect(page.locator("#startup")).toHaveCount(0);
  await page.locator("#home-play").click();
  await page.locator('[data-session="multi"]').click();
  await expect(page.locator("#multiplayer-options")).toBeVisible();
  await expect(page.locator('[data-mode="deathmatch"]')).toBeVisible();
  await expect(page.locator('[data-mode="practice"]')).toBeHidden();
  await page.locator("#match-join").click();
  await expect(page.locator("#match-room")).toBeFocused();
  await page.locator("#match-room").fill("123");
  await page.keyboard.press("Enter");
  await expect(page.locator("#match-status")).toContainText("six-digit");
  await page.locator('.match-maps [data-map="mirage"]').click();
  await expect(page.locator('.match-maps [data-map="mirage"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        page.locator("#app").evaluate((node) => Math.round(node.getBoundingClientRect().width)),
      )
      .toBe(width);
    const actions = await page.locator(".private-match-actions").boundingBox();
    const details = await page.locator(".private-match-details").boundingBox();
    const maps = await page.locator(".match-maps").boundingBox();
    expect(actions!.x + actions!.width).toBeLessThan(details!.x);
    expect(maps!.x).toBeCloseTo(details!.x, 0);
    expect(details!.x + details!.width).toBeLessThan(width - 20);
    await page.screenshot({ path: `artifacts/private-matchmaking-${width}.png` });
  }
  await page.locator('[data-session="single"]').click();
  await expect(page.locator("#multiplayer-options")).toBeHidden();
  await expect(page.locator('[data-mode="practice"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test("online actions chosen while the game loads continue when it is ready", async ({ page }) => {
  test.setTimeout(120000);
  const asked: string[] = [];
  await page.route(/\/(lobbies|healthz)(\/\d+)?$/, (route) => {
    asked.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto("/");
  await expect(page.locator("#play")).toBeEnabled({ timeout: 100000 });
  await expect(page.locator("#startup")).toHaveCount(0);
  let finish = async () => {};
  const load = async () => {
    await page.evaluate(() => {
      const game = window.__game;
      const play = document.querySelector<HTMLButtonElement>("#play")!;
      game.assetsReady = false;
      play.disabled = true;
      const ready = new Promise<void>((resolve) =>
        document.addEventListener("test-assets-ready", () => resolve(), { once: true }),
      );
      game.waitForAssets = async () => {
        await ready;
        game.assetsReady = true;
        play.disabled = false;
      };
    });
    finish = () => page.evaluate(() => void document.dispatchEvent(new Event("test-assets-ready")));
    asked.length = 0;
  };
  const status = page.locator("#match-status");
  await page.locator("#home-play").click();
  await page.locator('[data-session="multi"]').click();
  await load();
  await page.locator("#match-create").click();
  await expect(status).toContainText("Preparing the game");
  await finish();
  await expect(status).toContainText("Server unavailable");
  expect(asked).toEqual(["/healthz"]);

  await load();
  await page.locator("#match-create").click();
  await page.locator("#match-room").fill("123456");
  await expect(status).toHaveText("");
  await page.keyboard.press("Enter");
  await expect(status).toContainText("Preparing the game");
  await finish();
  await expect(status).toContainText("Lobby not found");
  expect(asked).toEqual(["/lobbies/123456"]);

  await load();
  await page.locator("#match-create").click();
  await page.locator("#news-button").click();
  await finish();
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
});
