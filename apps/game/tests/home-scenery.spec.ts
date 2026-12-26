import { expect, test } from "@playwright/test";
import { selectHomeScenery } from "./home-controls";

test("menu scenery fades between maps, survives a reload and keeps the old scene on failure", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const ready = () => expect(page.locator("#startup")).toHaveCount(0, { timeout: 100_000 });
  const stage = page.locator("#home-agent-stage");
  const fade = page.locator("#home-fade");
  await page.goto("/");
  await ready();
  await expect(stage).toHaveAttribute("data-scenery", "dust2");

  await selectHomeScenery(page, "Nuke");
  await expect(stage).toHaveAttribute("data-scenery", "nuke");
  await expect(fade).toHaveCSS("opacity", "0");
  await page.reload();
  await ready();
  await expect(stage).toHaveAttribute("data-scenery", "nuke");

  await page.route("**/backdrops/cache.webp", (route) => route.abort());
  await selectHomeScenery(page, "Cache");
  await expect(fade).toHaveClass("");
  await expect(fade).toHaveCSS("opacity", "0");
  await expect(stage).toHaveAttribute("data-scenery", "nuke");

  await selectHomeScenery(page, "Dust II");
  await expect(stage).toHaveAttribute("data-scenery", "dust2");
  expect(errors).toEqual([]);
});
