import { expect, test, vi } from "vitest";
import { stubDom } from "./fixtures/stub-dom";

const glove = { id: "5030_10009", item: 5030, paint: 10009, name: "Sport Gloves | One" };
vi.mock("./asset-url", () => ({
  assetUrl: (path: string) => path,
  assetFetch: async (path: string) =>
    Response.json(path.includes("gloves") ? [glove] : path.includes("music") ? { kits: [] } : []),
}));

test.each([
  ["Steam is down", async () => Response.json({ error: "Steam is down." }, { status: 502 })],
  ["offline", () => Promise.reject(new TypeError("offline"))],
])("the last synced items stay when the session cannot load: %s", async (message, session) => {
  const { data, element } = stubDom();
  const item = { assetId: "9", name: glove.name, weaponName: "", finish: "One" };
  const items = [{ ...item, catalogId: glove.id, wear: 0.2, seed: 3 }];
  const snapshot = { steamId: "1", items, reportedTotal: 1, syncedAt: Date.now() };
  data.set("cs2go-steam-inventory", JSON.stringify(snapshot));
  const fetch = vi.fn(session);
  vi.stubGlobal("fetch", fetch);
  const { setupSteamAccount } = await import("./steam-account");
  const setSteam = vi.fn();
  setupSteamAccount({ setSteam: async () => true } as any, { setSteam } as any);
  await vi.waitFor(() => expect(element("steam-status").textContent).toContain(message));
  expect(setSteam).toHaveBeenCalledWith(
    [],
    [{ kind: "gloves", id: glove.id, wear: 0.2, seed: 3, asset: "9" }],
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});
