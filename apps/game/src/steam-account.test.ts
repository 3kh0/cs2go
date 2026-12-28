import { expect, test, vi } from "vitest";
import { stubDom } from "./fixtures/stub-dom";

const glove = { id: "5030_10009", item: 5030, paint: 10009, name: "Sport Gloves | One" };
let offline = false;
vi.mock("./asset-url", () => ({
  assetUrl: (path: string) => path,
  assetFetch: async (path: string) =>
    offline
      ? Promise.reject(new Error("offline"))
      : Response.json(
          path.includes("gloves") ? [glove] : path.includes("music") ? { kits: [] } : [],
        ),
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

test("signing out removes the Steam items even when no catalog loads", async () => {
  vi.resetModules();
  offline = true;
  const { data, element } = stubDom();
  data.set("cs2go-steam-inventory", "{}");
  const profile = { steamId: "1", name: "One" };
  vi.stubGlobal("fetch", async (url: string) =>
    url.includes("sync")
      ? Response.json({ error: "Steam is down." }, { status: 502 })
      : Response.json({ profile }),
  );
  const { setupSteamAccount } = await import("./steam-account");
  const [containers, finishes] = [vi.fn(), vi.fn(async () => true)];
  setupSteamAccount({ setSteam: finishes } as any, { setSteam: containers } as any);
  await vi.waitFor(() => expect(element("steam-status").textContent).toContain("Steam is down"));
  await vi.waitFor(() => expect(element("steam-logout").disabled).toBe(false));
  await element("steam-logout").onclick();
  offline = false;
  expect(element("steam-status").textContent).toContain("Signed out");
  expect(containers).toHaveBeenCalledWith([], []);
  expect(finishes).toHaveBeenCalledWith([]);
  expect(data.has("cs2go-steam-inventory")).toBe(false);
});
