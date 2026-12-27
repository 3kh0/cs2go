import { expect, test, type Page } from "@playwright/test";

const saved = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("cs2go-cases-v1") ?? '{"keys":0,"pulls":[]}') as {
        keys: number;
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
async function openContainers(page: Page) {
  await page.goto("/");
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await page.locator("#skins-button").click();
  await page.locator("#inventory-containers").click();
  await expect(page.locator('[data-case-tile="case"]')).toBeVisible();
}
async function openCase(page: Page) {
  await page.locator('[data-case-tile="case"]').click();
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

test("a free key opens a case, and the result can be equipped", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watch(page);
  await openContainers(page);
  await shot(page, "1-containers-empty");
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
  expect(await saved(page)).toMatchObject({ keys: 1, pulls: [{ item: "7_1171" }] });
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
  await expect(page.locator("#case-menu > canvas")).toHaveCount(0);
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
  await expect(page.locator('[data-case-tile^="pull-"]')).toHaveCount(1);
  await expect(page.locator('[data-case-tile^="pull-"]')).toBeFocused();
  await shot(page, "8-history");
  await page.locator("#inventory-everything").click();
  await expect(page.locator('#skin-grid [data-skin="7_1171"]')).toBeVisible();
  // the case and the key left over come first, and survive a reload
  await expect(page.locator("#skin-grid button").nth(1)).toHaveAttribute("data-case-tile", "key");
  await expect(page.locator('[data-case-tile="key"]')).toBeInViewport();
  await shot(page, "9-everything");
  await page.reload();
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await page.locator("#skins-button").click();
  await expect(page.locator('[data-case-tile="key"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("leaving mid-opening stops it, keeps the item and frees the case", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watch(page);
  await page.addInitScript(() =>
    localStorage.setItem("cs2go-cases-v1", JSON.stringify({ keys: 5, pulls: [] })),
  );
  await openContainers(page);
  await expect(page.locator('[data-case-tile="key"]')).toHaveCount(5);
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
    await expect(page.locator("#skin-status")).toContainText("You unboxed");
    await expect(page.locator('[data-case-tile="case"]')).toBeFocused();
    counts.push(await memory());
  }
  expect(counts[2].geometries).toBeLessThanOrEqual(counts[1].geometries + 8);
  expect(counts[2].textures).toBeLessThanOrEqual(counts[1].textures + 8);
  // nothing from the cancelled openings appears later
  await page.waitForTimeout(7000);
  await expect(page.locator("#skin-menu")).not.toHaveAttribute("data-inspect", "true");
  expect(await saved(page)).toMatchObject({ keys: 2, pulls: { length: 3 } });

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
  await page.locator('[data-case-tile^="pull-"]').first().click();
  await page.locator('#weapon-inspect-context [data-equip-team="both"]').click();
  await expect(page.locator("#skin-status")).toContainText("equipped on both teams", {
    timeout: 30_000,
  });

  // the Zeus has no model in this game
  await openCase(page);
  await rig(page, [0.97, 0.99, 0.1, 0.5]);
  await page.locator("#case-unlock").click();
  await expect(page.locator("#case-result")).toContainText("Zeus x27 | Olympus", {
    timeout: 20_000,
  });
  await shot(page, "12-zeus");
  await page.locator("#close-case").click();
  await expect(page.locator('[data-case-tile="key"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("reduced motion skips the scroll", async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watch(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() =>
    localStorage.setItem("cs2go-cases-v1", JSON.stringify({ keys: 1, pulls: [] })),
  );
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

test("every drop is its own item, and adding or equipping one leaves the others alone", async ({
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
    localStorage.setItem("cs2go-cases-v1", JSON.stringify({ keys: 1, pulls }));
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
  const drops = [drop(0.3, 1), drop(0.1, 2), drop(0.5, 3)];
  expect(await inventory(page)).toEqual(drops);
  await page.locator("#inventory-everything").click();
  const copies = page.locator('#skin-grid > [data-skin="7_1171"]');
  await expect(copies).toHaveCount(3);
  await expect(page.locator('#case-items [aria-label*="Zeus x27"]')).toBeVisible();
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

  // the same finish from the catalog is a fourth copy
  await page.locator("#add-inventory-item").click();
  await copies.first().click();
  await page.locator("#weapon-inspect-context [data-add-item]").click();
  await expect(copies).toHaveCount(4);
  expect((await inventory(page)).slice(0, 3)).toEqual(drops);

  // one left mid-opening is there too, without a reload
  await page.locator("#inventory-containers").click();
  await openCase(page);
  await rig(page, [0.995, 0.9, 0.4, 0.5, 0.25]);
  await page.locator("#case-unlock").click();
  await page.keyboard.press("Escape");
  await page.locator("#inventory-everything").click();
  await expect(copies).toHaveCount(5);
  await page.reload();
  await expect(page.locator("#play")).toBeEnabled({ timeout: 120_000 });
  await page.locator("#skins-button").click();
  await expect(copies).toHaveCount(5);
  await expect(page.locator('#skin-grid > [data-skin="7_1171"][data-equipped="t"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});
