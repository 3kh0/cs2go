import { test, expect } from "@playwright/test";

// 1x1 dark PNG for deterministic offline browser verification of proxied news images.
const stubPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const stubItems = [
  {
    gid: "687524885344290673",
    date: "2026-12-16",
    title: "FURIA, Champions of Singapore",
    description:
      "For the second consecutive Major, FURIA reached the Major Grand Finals in strong form, finishing undefeated in Stage III. And this time, facing Natus Vincere, they would finish the job and capture the organization's first Major Championship.",
    image: "/api/news?image=3381077%2F8b245b473bf178aca844514e94d77fe15954c4b1.png",
    link: "https://www.counter-strike.net/newsentry/687524885344290673",
  },
  {
    gid: "687524885344290194",
    date: "2026-12-12",
    title: "The PGL Singapore Major Grand Finals",
    description:
      "Two teams remain and the Grand Finals of the PGL Singapore Major are set! FURIA have advanced to their second consecutive Major Grand Finals by defeating Team Spirit 2-1 in the Quarterfinals and The One 2-0 in the Semifinals.",
    image: "/api/news?image=3381077%2F469f7f2f270c1460d110016e97ef13f0709b2245.png",
    link: "https://www.counter-strike.net/newsentry/687524885344290194",
  },
  {
    gid: "694279538276829775",
    date: "2026-12-08",
    title: "Playoffs at the PGL Singapore Major",
    description:
      "The Playoffs of the PGL Major Singapore 2026 are upon us, and eight teams have advanced to Singapore Indoor Stadium to compete for a Major Championship.",
    image: "/api/news?image=3381077%2F1d4d4e014e667cb91f445a0a61d33e60b095f28e.png",
    link: "https://www.counter-strike.net/newsentry/694279538276829775",
  },
];

test("news menu renders featured and history entries linking to counter-strike.net", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const external: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("request", (request) => {
    if (
      /^https?:/.test(request.url()) &&
      new URL(request.url()).origin !== new URL(baseURL!).origin
    )
      external.push(request.url());
  });

  await page.route("**/api/news", (route) => route.fulfill({ json: { items: stubItems } }));
  await page.route("**/api/news?image=*", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: stubPng }),
  );

  await page.goto("/");
  await expect(page.locator("#play")).toBeEnabled({ timeout: 100_000 });
  await page.locator("#news-button").click();

  await expect(page.locator("#news-menu")).toBeVisible();
  await expect(page.locator("#news-button")).toHaveAttribute("aria-current", "page");

  const entries = page.locator("#news-list .news-entry");
  await expect(entries).toHaveCount(3);
  await expect(entries.first()).toHaveClass(/featured/);
  await expect(entries.nth(1)).not.toHaveClass(/featured/);
  await expect(entries.first().locator(".news-entry__date")).toHaveText("2026-12-16");
  await expect(entries.first().locator(".news-entry__title")).toHaveText(
    "FURIA, Champions of Singapore",
  );
  await expect(entries.first()).toHaveAttribute(
    "href",
    "https://www.counter-strike.net/newsentry/687524885344290673",
  );
  await expect(entries.first()).toHaveAttribute("target", "_blank");
  await expect(entries.first()).toHaveAttribute("rel", "noopener noreferrer");

  await expect(entries.nth(1)).toHaveAttribute(
    "href",
    "https://www.counter-strike.net/newsentry/687524885344290194",
  );

  // Featured image is wider than history images, matching CS2's 600 vs 350 layout.
  const featuredBox = (await entries.first().locator(".news-entry__media").boundingBox())!;
  const historyBox = (await entries.nth(1).locator(".news-entry__media").boundingBox())!;
  expect(featuredBox.width).toBeGreaterThan(historyBox.width * 1.5);

  await page.keyboard.press("Escape");
  await expect(page.locator("#news-menu")).toBeHidden();
  await expect(page.locator("#news-button")).toBeFocused();

  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});

test("news menu shows retry and external link when the feed fails", async ({ page }) => {
  test.setTimeout(120_000);
  let attempts = 0;
  await page.route("**/api/news", (route) => {
    attempts++;
    if (attempts === 1) {
      return route.fulfill({
        status: 502,
        json: { error: "Counter-Strike news could not be loaded right now." },
      });
    }
    return route.fulfill({ json: { items: stubItems.slice(0, 1) } });
  });
  await page.route("**/api/news?image=*", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: stubPng }),
  );

  await page.goto("/");
  await expect(page.locator("#play")).toBeEnabled({ timeout: 100_000 });
  await page.locator("#news-button").click();

  await expect(page.locator("#news-menu")).toBeVisible();
  await expect(page.locator("#news-list .news-state h2")).toHaveText("NEWS UNAVAILABLE");
  await expect(
    page.locator('#news-list a[href="https://www.counter-strike.net/news"]'),
  ).toBeVisible();

  await page.getByRole("button", { name: "RETRY" }).click();
  await expect(page.locator("#news-list .news-entry")).toHaveCount(1);
});
