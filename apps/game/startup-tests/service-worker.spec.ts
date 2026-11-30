import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const workerSource = readFileSync(
  new URL("../../../scripts/service-worker.js", import.meta.url),
  "utf8",
);
const hash = (body: string) => createHash("sha256").update(body).digest("hex");
const html =
  '<!doctype html><main id="ready">offline shell</main><script src="/assets/app.js"></script>';
const script = 'document.getElementById("ready").dataset.loaded = "true";';
const asset = "cached game asset";

async function serveFixture(corruptBundle = false) {
  const revisions = {
    "/": hash(html),
    "/assets/app.js": hash(script),
    "/models/example.bin": hash(asset),
  };
  const metadata = {
    ASSET_REVISIONS: revisions,
    ASSET_DECODED_REVISIONS: {},
    ASSET_SIZES: { "/models/example.bin": asset.length },
    ASSET_URLS: {},
    BUILD_ID: "edge-html-regression",
    SHELL_HTML: html,
    SHELL_URLS: ["/", "/assets/app.js"],
  };
  const worker =
    Object.entries(metadata)
      .map(([key, value]) => `const ${key}=${JSON.stringify(value)};`)
      .join("\n") + workerSource;
  const server = createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    if (request.url === "/sw.js") {
      response.setHeader("Content-Type", "application/javascript");
      response.end(worker);
    } else if (request.url === "/") {
      response.setHeader("Content-Type", "text/html");
      response.end(html + "<script>window.edgeInjected = true;</script>");
    } else if (request.url === "/assets/app.js") {
      response.setHeader("Content-Type", "application/javascript");
      response.end(corruptBundle ? 'console.log("altered bundle");' : script);
    } else if (request.url === "/models/example.bin") {
      response.setHeader("Content-Type", "application/octet-stream");
      response.end(asset);
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture server did not start");
  return {
    url: `http://127.0.0.1:${address.port}`,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

test("edge-modified HTML permits installation, cached assets, and an original offline shell", async ({
  page,
  context,
}) => {
  const server = await serveFixture();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    const online = await page.goto(server.url);
    expect(await online!.text()).toContain("window.edgeInjected");
    await page.evaluate(() => navigator.serviceWorker.register("/sw.js"));
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    expect(await page.evaluate(() => fetch("/models/example.bin").then((r) => r.text()))).toBe(
      asset,
    );
    await page.waitForFunction(async () => {
      const cache = await caches.open("cs2go-assets-v1");
      return (await cache.keys()).some(
        (key) => new URL(key.url).pathname === "/models/example.bin",
      );
    });
    await context.setOffline(true);
    const offline = await page.reload();
    expect(await offline!.text()).toBe(html);
    await expect(page.locator("#ready")).toHaveAttribute("data-loaded", "true");
    expect(await page.evaluate(() => fetch("/models/example.bin").then((r) => r.text()))).toBe(
      asset,
    );
    await page.reload();
    await expect(page.locator("#ready")).toHaveAttribute("data-loaded", "true");
    expect(errors).toEqual([]);
  } finally {
    await server.close();
  }
});

test("edge-modified HTML does not allow corrupted bundles into the offline cache", async ({
  page,
}) => {
  const server = await serveFixture(true);
  try {
    await page.goto(server.url);
    const state = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.register("/sw.js");
      const worker = registration.installing ?? registration.waiting ?? registration.active;
      if (!worker) return "missing";
      if (worker.state === "redundant" || worker.state === "activated") return worker.state;
      return new Promise<string>((resolve) =>
        worker.addEventListener("statechange", () => {
          if (worker.state === "redundant" || worker.state === "activated") resolve(worker.state);
        }),
      );
    });
    expect(state).toBe("redundant");
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(false);
    expect(
      await page.evaluate(
        async () => !!(await (await caches.open("cs2go-code-v1")).match("/assets/app.js")),
      ),
    ).toBe(false);
  } finally {
    await server.close();
  }
});
