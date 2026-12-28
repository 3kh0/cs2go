import { expect, test, type Locator } from "@playwright/test";
import { acceptNew, inspectTile } from "./inventory";
import type { Game } from "../src/game";
declare global {
  interface Window {
    __game: Game;
  }
}

test("store gloves and agents go to the inventory, are worn per team, and defaults come back", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors: string[] = [],
    failed: string[] = [],
    external: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (response.status() >= 400) failed.push(response.url());
    if (/^https?:$/.test(url.protocol) && url.hostname !== "127.0.0.1")
      external.push(response.url());
  });
  await page.goto("/");
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await expect(page.locator("#startup")).toHaveCount(0);
  await page.locator("#store-button").click();
  const menu = page.locator("#cosmetic-menu");
  const stage = page.locator("#cosmetic-preview-stage");
  const status = page.locator("#cosmetic-status");
  const options = page.locator("#cosmetic-options");
  const obtain = page.locator("#get-cosmetic");
  const card = (id: string) => page.locator(`[data-cosmetic-item="${id}"]`);
  const ready = async (id: string) => {
    await expect(page.locator("#skin-menu")).toHaveAttribute("data-inspect", "true", {
      timeout: 60_000,
    });
    await expect(stage).toHaveAttribute("data-item", id);
    await expect(stage).toHaveAttribute("data-ready", "true");
  };
  const inspect = async (id: string) => {
    await inspectTile(page, card(id));
    await ready(id);
  };
  // the same things as inventory items
  const tile = (id: string) => page.locator(`[data-case-tile="${id}"]`);
  const owned = page.locator('[data-case-tile^="own-"]');
  const act = async (item: Locator, name: string) => {
    await item.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  const equipped = (on: string) =>
    expect(page.locator("#skin-status")).toContainText(`equipped on ${on}`, { timeout: 45_000 });
  const openInventory = async (section: string) => {
    await page.locator("#skins-button").click();
    await expect(menu).toBeHidden();
    await acceptNew(page);
    await page.locator(`#inventory-${section}`).click();
  };
  await page.locator("#inventory-gloves").click();
  await expect(menu).toBeVisible();
  await expect(card("default-ct")).toHaveCount(0);
  const glove = await page.evaluate(async () => {
    const path = "/src/gloves.ts";
    const { loadGloveCatalog } = (await import(path)) as typeof import("../src/gloves");
    const catalog = await loadGloveCatalog();
    return (
      catalog.find((glove) => /Pandora/i.test(glove.name)) ?? catalog.find((glove) => glove.paint)!
    );
  });
  await inspect(glove.id);
  await page.locator("#cosmetic-customize").click();
  await page.locator("#glove-float").fill("1.2");
  await expect(options.locator("[data-equip-team]:visible")).toHaveCount(0);
  await obtain.click();
  expect(
    await page
      .locator("#glove-float")
      .evaluate((element) => (element as HTMLInputElement).validity.valid),
  ).toBe(false);
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-inspect", "true");
  await page.locator("#glove-float").fill("0.123456");
  await page.locator("#glove-seed").fill("749");
  // Escape steps back one layer at a time: options, inspection, page.
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();
  await page.locator("#cosmetic-customize").click();
  await obtain.click();
  await expect(obtain).toHaveText("ADDED");
  await page.locator("#close-cosmetic").click();
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-inspect");
  await expect(status).toContainText("added to your inventory");
  await page.locator("#cosmetic-search-toggle").click();
  await expect(page.locator("#cosmetic-search")).toBeFocused();
  await page.locator("#cosmetic-search").fill("pandora");
  await expect(page.locator("#cosmetic-count")).toHaveText("1 item");
  await page.keyboard.press("Escape");
  await expect(page.locator("#cosmetic-count")).not.toHaveText("1 item");

  await openInventory("gloves");
  await expect(tile("default-gloves:default-ct")).toHaveAttribute("data-equipped", "ct", {
    timeout: 30_000,
  });
  await expect(tile("default-gloves:default-t")).toHaveAttribute("data-equipped", "t");
  await expect(owned).toHaveCount(1);
  await expect(owned).toHaveAttribute("data-equipped", "");
  await act(owned, "Replace on CT");
  await equipped("CT");
  const choices = () =>
    page.evaluate(
      () =>
        JSON.parse(localStorage.getItem("cs2go-gloves") ?? "{}") as Record<
          "ct" | "t",
          { id: string; wear: number; seed: number }
        >,
    );
  expect((await choices()).ct).toEqual({ id: glove.id, wear: 0.123456, seed: 749 });
  await expect(owned).toHaveAttribute("data-equipped", "ct");
  await act(owned, "Inspect");
  await ready(glove.id);
  await expect(obtain).toBeHidden();
  await page.locator("#cosmetic-customize").click();
  await expect(page.locator("#glove-details")).toBeHidden();
  await page.screenshot({ path: "artifacts/inventory-gloves.png" });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-inspect");
  await expect(owned).toBeFocused();
  await owned.click();
  await expect(page.getByRole("menuitem", { name: "Replace on CT" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Replace on T", exact: true }).click();
  await equipped("T");
  await expect(owned).toHaveAttribute("data-equipped", "ct t");
  await act(tile("default-gloves:default-t"), "Replace on T");
  await expect(page.locator("#skin-status")).toContainText("Default T Gloves equipped on T");
  expect((await choices()).ct.id).toBe(glove.id);
  expect((await choices()).t.id).toBe("");

  await page.locator("#store-button").click();
  await page.locator("#inventory-agents").click();
  await expect(page.locator("#cosmetic-items img").first()).toBeVisible();
  expect(
    await page
      .locator("#cosmetic-items img")
      .evaluateAll((images) => images.filter((image) => !image.getAttribute("src")).length),
  ).toBe(0);
  await openInventory("everything");
  await expect(tile("default-agents:default-ct")).toHaveAttribute("data-equipped", "ct");
  await expect(tile("default-agents:default-t")).toHaveAttribute("data-equipped", "t");
  await expect(page.locator('[data-case-tile^="default-"]')).toHaveCount(2);
  await page.locator("#inventory-agents").click();
  await expect(tile("default-agents:default-t")).toHaveAttribute("data-equipped", "t");
  await act(tile("default-agents:default-ct"), "Inspect");
  await ready("default-ct");
  await page.locator("#cosmetic-customize").click();
  await expect(options.locator("[data-equip-team]:visible")).toHaveCount(0);
  await page.locator("#agent-animation-controls summary").click();
  await page.locator("#agent-animation").selectOption("weapon/ak::ct_buymenu_ak");
  await page.locator("#play-agent-animation").click();
  await expect(stage).toHaveAttribute("data-animation", "weapon/ak::ct_buymenu_ak", {
    timeout: 45_000,
  });
  await page.screenshot({ path: "artifacts/inventory-default-sas.png" });
  await page.locator("#stop-agent-animation").click();
  await expect(stage).toHaveAttribute("data-animation", /^base::/);
  await page.locator("#close-cosmetic").click();
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-inspect");

  await page.locator("#store-button").click();
  await page.locator("#inventory-agents").click();
  await page.locator("#cosmetic-filter").selectOption("t");
  await expect(page.locator('#cosmetic-items [data-team="ct"]')).toHaveCount(0);
  const agent = await page.evaluate(async () => {
    const path = "/src/agent-roster.ts";
    const { loadAgentCatalog } = (await import(path)) as typeof import("../src/agent-roster");
    return (await loadAgentCatalog()).find((agent) => /Little Kev/i.test(agent.name))!;
  });
  await inspect(agent.id);
  await obtain.click();
  // one of each is enough
  await expect(obtain).toBeDisabled();
  await expect(obtain).toHaveText("IN INVENTORY");
  const cheer = page.locator("#agent-cheer");
  await cheer.click();
  await expect(cheer).toHaveAttribute("aria-pressed", "true", { timeout: 45_000 });
  await expect(stage).toHaveAttribute("data-animation", /^taunt\/celebrate_/);
  await page.locator("#agent-defeat").click();
  await expect(stage).toHaveAttribute("data-animation", /^taunt\/defeat_/, { timeout: 45_000 });
  await expect(cheer).toHaveAttribute("aria-pressed", "false");
  await page.locator("#agent-zoom").click();
  await expect(page.locator("#agent-zoom")).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(700);
  await page.screenshot({ path: "artifacts/inventory-agent-animation.png" });
  await page.locator("#agent-defeat").click();
  await expect(stage).toHaveAttribute("data-animation", /^base::/);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Tab");
  expect(await menu.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await page.locator("#cosmetic-customize").click();
  await page.locator("#agent-animation-controls summary").click();
  await page.locator("#agent-animation-group").selectOption("weapon");
  await page.locator("#agent-animation-search").fill("buy menu");
  await page.locator("#agent-animation").selectOption("weapon/ak::t_buymenu_ak_03");
  await page.locator("#play-agent-animation").click();
  await expect(stage).toHaveAttribute("data-animation", "weapon/ak::t_buymenu_ak_03", {
    timeout: 45_000,
  });
  await page.screenshot({ path: "artifacts/inventory-agent-armed.png" });
  await page.locator("#close-cosmetic").click();
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-inspect");
  await openInventory("agents");
  await act(owned, "Replace on T");
  await equipped("T");
  await expect(owned).toHaveAttribute("data-equipped", "t");
  await act(tile("default-agents:default-t"), "Replace on T");
  await expect(page.locator("#skin-status")).toContainText("Default T Agent equipped on T");
  await expect(page.locator("#skin-grid")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("#home-play").click();
  await page.locator("#play").click();
  await page.locator('#team-select [data-team="ct"]').click();
  await page.waitForFunction(() => window.__game.active && !window.__game.matchLoading);
  const botGloves = () =>
    page.evaluate(() =>
      window.__game.bots.map((bot) => ({
        team: bot.team,
        choice: bot.rig.gloveChoice?.id,
        customModel: !!bot.group.getObjectByName("equipped-gloves"),
      })),
    );
  const expectDefaultBotGloves = async () => {
    const bots = await botGloves();
    expect(new Set(bots.map((bot) => bot.team))).toEqual(new Set(["ct", "t"]));
    for (const bot of bots) {
      expect(bot.choice).toBe("");
      expect(bot.customModel).toBe(false);
    }
  };
  await expectDefaultBotGloves();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.__game.gun.getObjectByName("equipped-gloves")?.userData.gloveChoice.id,
      ),
    )
    .toBe(glove.id);
  await page.evaluate(() => document.exitPointerLock());
  // Updating the inventory during a match must leave both teams' bots on defaults.
  await page.evaluate(async (id) => {
    const path = "/src/gloves.ts";
    const { setGloves } = (await import(path)) as typeof import("../src/gloves");
    await setGloves("ct", { id, wear: 0.2, seed: 12 });
    await setGloves("t", { id, wear: 0.2, seed: 12 });
  }, glove.id);
  await expectDefaultBotGloves();
  await page.screenshot({ path: "artifacts/bot-default-gloves.png" });
  await page.locator("#skins-button").click();
  await page.locator("#inventory-agents").click();
  await act(tile("default-agents:default-ct"), "Inspect");
  await ready("default-ct");
  await page.keyboard.press("Escape");
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-inspect");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(page.locator("#skin-menu")).toBeHidden();
  await expect(page.locator("#resume")).toBeVisible();
  expect(errors).toEqual([]);
  expect(failed).toEqual([]);
  expect(external).toEqual([]);
});
