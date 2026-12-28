import { expect, test } from "@playwright/test";
import { joinLobby } from "./multiplayer-helpers";
import type { Game } from "../src/game";

declare global {
  interface Window {
    __game: Game;
  }
}

test("a called vote reaches the other player and kicks on two yes votes", async ({ browser }) => {
  test.setTimeout(360_000);
  const room = `vote-${Date.now()}`;
  const errors: string[] = [];
  const open = async (name: string) => {
    const page = await (await browser.newContext({ reducedMotion: "reduce" })).newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript((value) => localStorage.setItem("cs2go-player-name", value), name);
    await joinLobby(page, room, "ct");
    return page;
  };
  const a = await open("Caller");
  const b = await open("Target");
  await a.bringToFront();
  await a.evaluate(() => document.exitPointerLock());
  await a.locator("#pause-vote").click();
  await a.getByRole("menuitem", { name: "Kick Player..." }).click();
  await a.locator(".vote-choice-list button").click();
  await expect(a.locator("#match-vote .vote-cast")).toHaveText("You voted: Yes");
  await expect(a.locator("#match-vote .yes b")).toHaveText("1");
  await a.screenshot({ path: "artifacts/match-vote-caller.png" });
  await b.bringToFront();
  await expect(b.locator("#match-vote")).toContainText("Kick player:");
  await b.screenshot({ path: "artifacts/match-vote-voter.png" });
  await b.keyboard.press("F1");
  await expect(b.locator("#match-vote header")).toHaveText("Vote Passed!");
  await expect(b.locator("#menu")).toBeVisible({ timeout: 10_000 });
  await expect(b.locator("#match-status")).toContainText("kicked by a vote");
  await expect(b.locator("#match-vote")).toBeHidden();
  await expect
    .poll(() => a.evaluate(() => window.__game.network!.connection.players.length))
    .toBe(1);
  expect(errors).toEqual([]);
});
