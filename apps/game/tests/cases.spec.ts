import { expect, test, type Page } from "@playwright/test";
import { acceptNew, getItem, inspectTile } from "./inventory";

const saved = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("cs2go-cases-v1") ?? '{"keys":{},"pulls":[]}') as {
        keys: Record<string, number>;
        pulls: { item: string; wear: number; seed: number; at: number }[];
      },
  );
const inventory = (page: Page) =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem("cs2go-local-inventory") ?? "[]") as unknown[],
  );
/** Fixes the secure rolls; the first picks the rarity, the second the item inside it. */
const rig = (page: Page, rolls: number[]) =>
  page.evaluate((values) => {
    let index = 0;
    crypto.getRandomValues = ((array: Uint32Array) => {
      array[0] = Math.floor((values[index++] ?? 0.5) * 2 ** 32);
      return array;
    }) as typeof crypto.getRandomValues;
  }, rolls);
async function openContainers(page: Page, store = false) {
  await page.goto("/");
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await page.locator(store ? "#store-button" : "#skins-button").click();
  await page.locator("#inventory-containers").click();
}
/** Keys and cases owned from the start, by id. */
const own = (page: Page, keys: Record<string, number>, cases: Record<string, number>) =>
  page.addInitScript(
    (owned) => {
      if (!localStorage.getItem("cs2go-cases-v1"))
        localStorage.setItem("cs2go-cases-v1", JSON.stringify({ ...owned, pulls: [] }));
    },
    { keys, cases },
  );
async function openCase(page: Page, id = "kilowatt") {
  await page.locator(`[data-case-tile="case-${id}"]`).first().click();
  await page.getByRole("menuitem", { name: "Unlock Container" }).click();
  await expect(page.locator("#case-stage")).toHaveAttribute("data-case", "ready", {
    timeout: 60_000,
  });
}
function watch(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(response.url());
  });
  return errors;
}
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `../../artifacts/cases/${name}.png` });

test("key tooltips describe the cases each key opens", async ({ page }) => {
  await own(page, { kilowatt: 1, csgo: 1 }, {});
  await openContainers(page);
  const tooltip = page.locator("#inventory-item-tooltip");
  await page.locator('[data-case-tile="key-kilowatt"]').hover();
  await expect(tooltip.locator("h3")).toHaveText("Kilowatt Case Key");
  await expect(tooltip.locator("dd")).toHaveText("Base Grade Key");
  await expect(tooltip).toContainText("This key only opens Kilowatt cases");
  await shot(page, "key-tooltip");
  const shared = page.locator('[data-case-tile="key-csgo"]');
  await shared.hover();
  await expect(tooltip).toContainText("Operation Bravo Case");
  await expect(tooltip).toContainText("CS:GO Weapon Case 3");
  await shared.click();
  await expect(tooltip).toBeHidden();
});

test("a free key opens a case, and the result can be equipped", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watch(page);
  await openContainers(page);
  await expect(page.locator("#skin-grid button")).toHaveCount(0);
  await page.locator("#store-button").click();
  await page.locator("#inventory-containers").click();
  await expect(page.locator('[data-case-tile^="case-"]')).toHaveCount(42);
  await expect(page.locator('[data-case-tile^="key-"]')).toHaveCount(0);
  const kilowatt = page.locator('[data-case-tile="case-kilowatt"]');
  await kilowatt.click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await expect(kilowatt).toBeFocused();
  await inspectTile(page, kilowatt);
  await expect(page.locator("#case-get")).toBeFocused({ timeout: 60_000 });
  await expect(page.locator("#case-title")).toHaveText("Kilowatt Case");
  await expect(page.locator("#case-get-keys")).toBeHidden();
  await expect(page.locator("#case-key-text")).toBeHidden();
  await page.locator("#case-get").click();
  await expect(page.locator("#skin-status")).toHaveText("Kilowatt Case added to your inventory.");
  await expect(page.locator("#case-get")).toHaveText("ADDED");
  await page.locator("#close-case").click();
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-store");
  await page.locator("#skins-button").click();
  await acceptNew(page);
  await page.locator("#inventory-containers").click();
  await expect(page.locator("#skin-grid button")).toHaveCount(1);
  await shot(page, "1-containers");
  await openCase(page);
  await expect(page.locator("#case-unlock")).toBeHidden();
  await expect(page.locator(".case-warning")).toBeHidden();
  await expect(page.locator("#case-key-text")).toHaveText(
    "This action requires a Kilowatt Case Key",
  );
  await expect(page.locator("#case-key-amount option")).toHaveText(
    Array.from({ length: 20 }, (_, index) => String(index + 1)),
  );
  await expect(page.locator("#case-loot .inventory-tile")).toHaveCount(18);
  await expect(page.locator("#case-stage")).toHaveAttribute("data-settled", "true");
  await shot(page, "2-no-keys");
  await page.mouse.move(640, 250);
  await page.mouse.down();
  await page.mouse.move(440, 250, { steps: 5 });
  await shot(page, "2b-spun");
  await page.mouse.up();
  expect(
    await page.evaluate(() => Number(document.getElementById("case-stage")!.dataset.yaw)),
  ).toBeLessThan(-0.5);
  await page.locator("#case-key-amount").selectOption("2");
  await page.locator("#case-get-keys").click();
  await expect(page.locator("#case-key-text")).toHaveText("Use Kilowatt Case Key");
  await expect(page.locator("#case-unlock")).toBeFocused();
  await expect(page.locator("#case-get-keys")).toBeHidden();
  await expect(page.locator("#case-key-amount")).toBeHidden();
  await page.waitForTimeout(700);
  await shot(page, "3-has-keys");

  // covert, AK-47 | Inheritance, field-tested
  await rig(page, [0.995, 0.9, 0.4, 0.5, 0.25]);
  await page.keyboard.press("Enter");
  // the key is spent and the item is saved before anything is shown
  expect(await saved(page)).toMatchObject({ keys: { kilowatt: 1 }, pulls: [{ item: "7_1171" }] });
  await expect(page.locator("#case-stage")).toHaveAttribute("data-clip", "open");
  await page.waitForTimeout(500);
  await shot(page, "4-opening");
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-case-view", "scroll");
  await expect(page.locator("#case-unlock")).toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#case-heading")).toBeVisible();
  await page.waitForTimeout(900);
  await shot(page, "5-scroll-fast");
  await page.waitForTimeout(4200);
  await shot(page, "6-scroll-end");
  const under = await page.evaluate(async () => {
    const rows = [...document.querySelectorAll(".case-row > div")];
    await Promise.all(rows.flatMap((row) => row.getAnimations().map((move) => move.finished)));
    const marker = document.querySelector("#case-scroll > div > i")!.getBoundingClientRect();
    return ["outer", "lens"].map((row) => {
      const cards = [...document.querySelectorAll(`.case-row-${row} > div > div`)];
      return cards.findIndex((card) => {
        const box = card.getBoundingClientRect();
        return box.left <= marker.left && box.right >= marker.right;
      });
    });
  });
  expect(under).toEqual([34, 34]);
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-inspect", "true", {
    timeout: 20_000,
  });
  await expect(page.locator("#skin-title")).toContainText("Inheritance");
  // the case page crossfades with the item and is then gone
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-case-leaving", /./);
  await expect(page.locator("#case-menu")).toBeHidden();
  await expect(page.locator("#case-menu canvas")).toHaveCount(0);
  await page.waitForTimeout(1500);
  await shot(page, "7-reveal");
  // it is an inventory item before it is equipped
  const [pull] = (await saved(page)).pulls;
  const drop = { weapon: 0, id: "7_1171", wear: pull.wear, seed: pull.seed, at: pull.at };
  expect(await inventory(page)).toEqual([drop]);
  await page.locator("#weapon-inspect-customize").click();
  await page.locator('#weapon-inspect-options [data-equip-team="t"]').click();
  await expect(page.locator("#weapon-inspect-customize")).toBeHidden({ timeout: 30_000 });
  expect(await inventory(page)).toEqual([drop]);
  await page.keyboard.press("Escape");
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-inspect", "true");
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-case-view", /./);
  // the case is used up, and the key left over needs another
  await expect(page.locator('[data-case-tile="case-kilowatt"]')).toHaveCount(0);
  await expect(page.locator('[data-case-tile="key-kilowatt"]')).toBeFocused();
  await shot(page, "8-containers");
  await page.locator("#inventory-everything").click();
  await expect(page.locator('#skin-grid [data-skin="7_1171"]')).toBeVisible();
  // the key left over comes first, and survives a reload
  await expect(page.locator("#skin-grid button").nth(0)).toHaveAttribute(
    "data-case-tile",
    "key-kilowatt",
  );
  await expect(page.locator('[data-case-tile="key-kilowatt"]')).toBeInViewport();
  await shot(page, "9-everything");
  await page.reload();
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await page.locator("#skins-button").click();
  await expect(page.locator('[data-case-tile="key-kilowatt"]')).toHaveCount(1);
  await page.locator('[data-case-tile="key-kilowatt"]').click();
  await page.getByRole("menuitem", { name: "Get Kilowatt Case" }).click();
  await expect(page.locator("#case-get")).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press("Escape");
  const key = page.locator('[data-case-tile="key-kilowatt"]');
  await expect(key).toBeFocused();
  await key.click();
  await page.getByRole("menuitem", { name: "Get Kilowatt Case" }).click();
  await page.locator("#case-get").click();
  await acceptNew(page);
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-store");
  await expect(page.locator('[data-case-tile="case-kilowatt"]')).toHaveCount(1);
  await key.click();
  await page.getByRole("menuitem", { name: "Unlock Container" }).click();
  await expect(page.locator("#case-unlock")).toBeEnabled({ timeout: 60000 });
  await page.locator("#close-case").click();
  await expect(key).toBeFocused();
  expect(errors).toEqual([]);
});

test("Escape quick opens the saved drop during opening and scrolling", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watch(page);
  await own(page, { kilowatt: 5 }, { kilowatt: 6 });
  await openContainers(page);
  await expect(page.locator('[data-case-tile="key-kilowatt"]')).toHaveCount(5);
  await shot(page, "9b-five-keys");
  const memory = () =>
    page.evaluate(() => {
      const { geometries, textures } = window.__game.renderer.info.memory;
      return { geometries, textures };
    });
  const counts = [];
  for (let round = 0; round < 3; round++) {
    await openCase(page);
    await rig(page, [0.1, 0.1 + round * 0.2]);
    await page.locator("#case-unlock").click();
    if (round) await expect(page.locator("#skin-menu")).toHaveAttribute("data-case-view", "scroll");
    await page.keyboard.press("Escape");
    await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-case-view", /./);
    await expect(page.locator("#new-item")).toHaveAttribute("data-phase", "open", {
      timeout: 15000,
    });
    await expect(page.locator("#new-item-name")).not.toBeEmpty();
    if (!round) {
      await expect(page.locator(".new-item-panel")).toHaveCSS("opacity", "1");
      await shot(page, "quick-open");
    }
    await page.locator("#new-item-continue").click();
    await expect(page.locator("#new-item")).toBeHidden();
    counts.push(await memory());
  }
  expect(counts[2].geometries).toBeLessThanOrEqual(counts[1].geometries + 8);
  expect(counts[2].textures).toBeLessThanOrEqual(counts[1].textures + 8);
  // nothing from the cancelled openings appears later
  await page.waitForTimeout(7000);
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-inspect", "true");
  expect(await saved(page)).toMatchObject({ keys: { kilowatt: 2 }, pulls: { length: 3 } });

  // a knife shows as the gold rare item until it is revealed
  await openCase(page);
  await rig(page, [0.9999, 0.1, 0.1, 0.5]);
  await page.locator("#case-unlock").click();
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-case-view", "scroll");
  await page.waitForTimeout(5400);
  await shot(page, "10-knife-scroll");
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-inspect", "true", {
    timeout: 20_000,
  });
  await page.waitForTimeout(1500);
  await shot(page, "11-knife-reveal");
  await page.keyboard.press("Escape");
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-case-view", /./);

  // an item left unequipped can be equipped from its card
  await page.locator("#inventory-everything").click();
  const knife = (await inventory(page)).at(-1) as { id: string };
  await page.locator(`#skin-grid > [data-skin="${knife.id}"]`).click();
  await page.locator('#weapon-inspect-context [data-equip-team="both"]').click();
  await expect(page.locator("#skin-status")).toContainText("equipped on both teams", {
    timeout: 30_000,
  });

  // the Zeus is an ordinary drop
  await openCase(page);
  await rig(page, [0.97, 0.5, 0.1, 0.5]);
  await page.locator("#case-unlock").click();
  await expect(page.locator("#skin-title")).toContainText("Zeus x27 | Olympus", {
    timeout: 20_000,
  });
  await page.waitForTimeout(1500);
  await shot(page, "12-zeus");
  await page.keyboard.press("Escape");
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-case-view", /./);
  expect((await inventory(page)).at(-1)).toMatchObject({ weapon: 56, id: "31_1172" });
  await expect(page.locator('[data-case-tile="key-kilowatt"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("reduced motion skips the scroll", async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watch(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await own(page, { kilowatt: 1 }, { kilowatt: 1 });
  await openContainers(page);
  await openCase(page);
  await expect(page.locator("#case-stage")).toHaveAttribute("data-clip", "idle");
  await page.locator("#case-inspect-items").click();
  await expect(page.locator("#skin-title")).toContainText("Hideout", { timeout: 30_000 });
  await expect(page.locator("#weapon-inspect-customize")).toBeHidden();
  await page.locator("#close-item-details").click();
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-case-view", "view");
  await rig(page, [0.1, 0.1, 0.5]);
  await page.locator("#case-unlock").click();
  await expect(page.locator("#case-stage")).toHaveAttribute("data-clip", "open_idle");
  await expect(page.locator(".case-row img")).toHaveCount(0);
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-inspect", "true", {
    timeout: 20_000,
  });
  expect(errors).toEqual([]);
});

test("every drop is its own item, and getting or equipping one leaves the others alone", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = watch(page);
  // drops from before they went to the inventory, the oldest already equipped once
  const pulls = [
    { item: "31_1172", wear: 0.2, seed: 4, at: 4 },
    { item: "7_1171", wear: 0.5, seed: 3, at: 3 },
    { item: "7_1171", wear: 0.1, seed: 2, at: 2 },
    { item: "7_1171", wear: 0.3, seed: 1, at: 1 },
  ];
  await page.addInitScript((pulls) => {
    if (localStorage.getItem("cs2go-cases-v1")) return;
    localStorage.setItem(
      "cs2go-cases-v1",
      JSON.stringify({ keys: { kilowatt: 1 }, cases: { kilowatt: 1 }, pulls }),
    );
    localStorage.setItem(
      "cs2go-local-inventory",
      JSON.stringify([{ weapon: 0, id: "7_1171", wear: 0.3, seed: 1 }]),
    );
  }, pulls);
  await openContainers(page);
  const drop = (wear: number, seed: number, at = seed) => ({
    weapon: 0,
    id: "7_1171",
    wear,
    seed,
    at,
  });
  const zeus = { weapon: 56, id: "31_1172", wear: 0.2, seed: 4, at: 4 };
  const drops = [drop(0.3, 1), drop(0.1, 2), drop(0.5, 3), zeus];
  expect(await inventory(page)).toEqual(drops);
  await page.locator("#inventory-everything").click();
  const copies = page.locator('#skin-grid > [data-skin="7_1171"]');
  await expect(copies).toHaveCount(3);
  await expect(page.locator('#skin-grid > [data-skin="31_1172"]')).toBeVisible();
  await page.locator("#inventory-sort").selectOption("newest");
  await expect(copies.nth(0)).toHaveAttribute("data-wear", "0.5");
  await expect(copies.nth(2)).toHaveAttribute("data-wear", "0.3");

  await copies.nth(1).click();
  await expect(page.locator("#weapon-action-customize")).toBeHidden();
  await page.locator('#weapon-inspect-context [data-equip-team="t"]').click();
  await expect(page.locator("#skin-status")).toContainText("equipped on T", { timeout: 30_000 });
  await expect(copies.nth(0)).toHaveAttribute("data-equipped", "");
  await expect(copies.nth(1)).toHaveAttribute("data-equipped", "t");
  await expect(copies.nth(2)).toHaveAttribute("data-equipped", "");
  await shot(page, "13-copies");

  // the same finish from the store is a fourth copy
  await page.locator("#store-button").click();
  await page.locator("#inventory-weapon").selectOption("0");
  await inspectTile(page, copies);
  await getItem(page);
  await page.locator("#skins-button").click();
  await acceptNew(page);
  await expect(copies).toHaveCount(4);
  expect((await inventory(page)).slice(0, 4)).toEqual(drops);

  // one quick opened is there too, without a reload
  await page.locator("#inventory-containers").click();
  await openCase(page);
  await rig(page, [0.995, 0.9, 0.4, 0.5, 0.25]);
  await page.locator("#case-unlock").click();
  await page.keyboard.press("Escape");
  await expect(page.locator("#new-item-name")).toContainText("Inheritance");
  await page.locator("#new-item-continue").click();
  await page.locator("#inventory-everything").click();
  await expect(copies).toHaveCount(5);
  await page.reload();
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await page.locator("#skins-button").click();
  await expect(copies).toHaveCount(5);
  await expect(page.locator('#skin-grid > [data-skin="7_1171"][data-equipped="t"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("cases are found by name in the store, stack up, and are used up when opened", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = watch(page);
  await page.goto("/");
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await page.locator("#store-button").click();
  const card = page.locator('[data-case-tile="case-fever"]');
  await expect(page.locator("#skin-grid button").first()).toBeVisible();
  await expect(page.locator('[data-case-tile^="case-"]')).toHaveCount(0);
  await page.locator("#inventory-search").click();
  await page.locator("#skin-search").fill("fever case");
  for (const count of [1, 3]) {
    await expect(page.locator("#skin-grid button")).toHaveCount(1);
    await inspectTile(page, card);
    await expect(page.locator("#case-get")).toBeFocused({ timeout: 60_000 });
    await expect(page.locator("#case-key-amount")).toHaveValue("1");
    await expect(page.locator("#case-key-amount option")).toHaveCount(20);
    await page.locator("#case-key-amount").selectOption(String(count));
    if (count > 1) await shot(page, "30-store-amount");
    await page.locator("#case-get").click();
    await expect(page.locator("#skin-status")).toContainText("Fever Case added");
    // read out, not shown
    await expect(page.locator("#skin-status")).toHaveClass("visually-hidden");
    await page.locator("#close-case").click();
    await expect(card).toBeFocused();
  }
  await page.locator("#inventory-containers").click();
  await shot(page, "32-store-containers");
  await expect(page.locator("#skins-button")).toHaveAttribute("data-new-items", "4");
  await page.locator("#skins-button").click();
  await acceptNew(page);
  await expect(card).toHaveCount(4);
  await expect(card.locator("span")).toHaveText(["", "", "", ""]);
  await shot(page, "31-four-cases");
  await page.reload();
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await page.locator("#skins-button").click();
  await expect(card).toHaveCount(4);
  await openCase(page, "fever");
  await page.locator("#case-get-keys").click();
  await page.locator("#case-unlock").click();
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(3);
  expect(errors).toEqual([]);
});

test("gloves, Doppler phases, shared keys and flat cases all open", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watch(page);
  await own(
    page,
    { glove: 1, chroma: 1, esports: 1, csgo: 1 },
    { glove: 1, chroma: 1, "esports-2014-summer": 1 },
  );
  await openContainers(page);
  await expect(page.locator('[data-case-tile^="case-"]')).toHaveCount(3);
  await page.locator('[data-case-tile="key-csgo"]').click();
  await expect(page.locator("#item-context button")).toHaveCount(4);
  await page.keyboard.press("Escape");
  await shot(page, "20-all-cases");

  await openCase(page, "glove");
  await expect(page.locator("#case-stage")).toHaveAttribute("data-settled", "true");
  await shot(page, "21-glove-case");
  // the first pair in the pool
  await rig(page, [0.9999, 0.01, 0.4, 0.5, 0.25]);
  await page.locator("#case-unlock").click();
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-case-view", "scroll");
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-inspect", "true", {
    timeout: 20_000,
  });
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-case-leaving", /./);
  await expect(page.locator("#case-menu")).toBeHidden();
  await page.waitForTimeout(1500);
  await shot(page, "22-gloves");
  const [pair] = (await saved(page)).pulls;
  await expect(page.locator("#cosmetic-customize")).toBeVisible();
  await page.locator("#cosmetic-customize").click();
  await expect(page.locator("#glove-details")).toBeHidden();
  await page.locator('#cosmetic-options [data-equip-team="ct"]').click();
  await expect(page.locator("#cosmetic-inspect-status")).toContainText("equipped", {
    timeout: 30_000,
  });
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem("cs2go-gloves")!) as unknown),
  ).toMatchObject({ ct: { id: pair.item, wear: pair.wear, seed: pair.seed } });
  await page.keyboard.press("Escape");
  await expect(page.locator("#cosmetic-menu")).toBeHidden();
  await expect(page.locator('[data-case-tile="case-glove"]')).toHaveCount(0);
  await expect(page.locator("[data-case-tile]").first()).toBeFocused();
  await page.locator("#inventory-everything").click();
  const drop = page.locator(`[data-case-tile="pull-${pair.at}"]`);
  await expect(drop).toHaveAttribute("data-equipped", "ct");
  await drop.click();
  await page.getByRole("menuitem", { name: "Replace on T" }).click();
  await expect(drop).toHaveAttribute("data-equipped", "ct t", { timeout: 30_000 });

  // the ruby Bayonet, one of seven Dopplers in the pool
  const ruby = await page.evaluate(async () => {
    const path = "/src/cases.ts";
    const { weaponCases } = (await import(path)) as typeof import("../src/cases");
    const rare = weaponCases
      .find(({ id }) => id === "chroma")!
      .items.filter((item) => item.rarity === "rare");
    return (rare.findIndex((item) => item.id === "500_415") + 0.5) / rare.length;
  });
  await page.locator("#inventory-containers").click();
  await openCase(page, "chroma");
  await rig(page, [0.9999, ruby, 0.1, 0.5, 0.5]);
  await page.locator("#case-unlock").click();
  await page.keyboard.press("Escape");
  expect((await saved(page)).pulls[0].item).toBe("500_415");
  await page.locator("#new-item-continue").click();
  await expect(page.locator("#new-item")).toBeHidden();
  await page.locator("#inventory-everything").click();
  await expect(page.locator('#skin-grid > [data-skin="500_415"]')).toContainText("Doppler");
  await expect(drop).toBeVisible();

  // no 3D model: the picture, and the scroll starts right away
  await page.locator("#inventory-containers").click();
  await openCase(page, "esports-2014-summer");
  await expect(page.locator("#case-flat")).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, "23-flat-case");
  await page.locator("#case-unlock").click();
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-case-view", "scroll", {
    timeout: 1500,
  });
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await page.locator("#skins-button").click();
  await expect(drop).toHaveAttribute("data-equipped", "ct t");
  await expect(page.locator('#skin-grid > [data-skin="500_415"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("inspecting a case's contents steps through its items", async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watch(page);
  await openContainers(page, true);
  await inspectTile(page, page.locator('[data-case-tile="case-recoil"]'));
  await expect(page.locator("#case-loot button")).toHaveCount(17);
  const ump = page.locator('#case-loot button[aria-label*="UMP-45"]');
  await ump.click();
  await expect(page.getByRole("menuitem", { name: "Inspect" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ump).toBeFocused();
  await inspectTile(page, ump);
  const title = page.locator("#inspect-contents-title");
  const previous = page.locator('#inspect-contents [data-step="-1"]');
  const next = page.locator('#inspect-contents [data-step="1"]');
  const stage = page.locator("#weapon-inspect-stage");
  await expect(title).toHaveText("Inspecting the Recoil Case6/18", { timeout: 30_000 });
  await expect(page.locator("#skin-title")).toHaveText("UMP-45 | Roadblock");
  await expect(previous).toHaveText("Negev | Drop Me");
  await expect(next).toHaveText("Glock-18 | Winterized");
  await expect(stage).toHaveAttribute("data-intro", "settled");
  // past the warm-up of the case's first item
  await page.waitForTimeout(2500);
  expect(
    await page.evaluate(
      () => (window.__game.weaponInspectPreview as unknown as { weapon: number }).weapon,
    ),
  ).toBe(29);
  await shot(page, "40-contents");
  await page.locator('[data-inspect-view="first-person"]').click();
  await next.click();
  await expect(title).toContainText("7/18");
  await expect(page.locator("#skin-title")).toHaveText("Glock-18 | Winterized");
  await expect(stage).toHaveAttribute("data-weapon", "7", { timeout: 20_000 });
  await expect(stage).toHaveAttribute("data-view", "weapon");
  // the last one before the rare special item, which cannot be inspected
  for (let at = 8; at <= 17; at++) {
    await next.click();
    await expect(title).toContainText(`${at}/18`);
  }
  await expect(next).toBeDisabled();
  await expect(previous).toBeFocused();
  await page.waitForTimeout(1500);
  await shot(page, "41-contents-last");
  const last = (await page.locator("#skin-title").textContent())!;
  await page.keyboard.press("Escape");
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-inspect", /./);
  await expect(page.locator("#case-loot button").last()).toBeFocused();
  expect(await page.locator("#case-loot button").last().getAttribute("aria-label")).toContain(last);
  await page.locator("#case-inspect-items").click();
  await expect(title).toContainText("1/18", { timeout: 20_000 });
  await expect(previous).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-inspect", /./);
  // an owned item has no neighbors
  await page.keyboard.press("Escape");
  await page.locator("#skins-button").click();
  await page.locator("#skin-grid > [data-item-weapon]").first().click();
  await page.locator("#weapon-action-inspect").click();
  await expect(page.locator("#skin-menu")).toHaveAttribute("data-inspect", "true");
  await expect(title).toBeHidden();
  await expect(next).toBeHidden();
  expect(errors).toEqual([]);
});
