import { beforeEach, expect, test, vi } from "vitest";

const data = new Map<string, string>();
beforeEach(() => {
  data.clear();
  vi.resetModules();
  vi.stubGlobal("document", { getElementById: () => null });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  });
});

test("new items are listed newest first, one by one, until they are accepted", async () => {
  const store = await import("./new-items");
  const gun = { kind: "weapon" as const, weapon: 0, id: "7_1171", wear: 0.1, seed: 4 };
  store.addNewItem(gun);
  store.addNewItem({ kind: "case", id: "fever" }, 3);
  vi.resetModules();
  const reloaded = await import("./new-items");
  expect(reloaded.newItems().map(({ kind }) => kind)).toEqual(["case", "case", "case", "weapon"]);
  expect(reloaded.newItems()[3]).toEqual(gun);
  reloaded.addNewItem(gun, 2000);
  expect(reloaded.newItems()).toHaveLength(reloaded.MAX_NEW_ITEMS);
  reloaded.clearNewItems();
  expect(reloaded.parseNewItems([...data.values()][0])).toEqual([]);
});

test("damaged entries are left out", async () => {
  const { parseNewItems } = await import("./new-items");
  expect(parseNewItems("{")).toEqual([]);
  expect(
    parseNewItems(
      JSON.stringify([
        null,
        { kind: "hat", id: "x" },
        { kind: "weapon", id: "7_44" },
        { kind: "gloves", id: "5033_10052", wear: 4, seed: 1 },
        { kind: "case", id: "fever" },
      ]),
    ),
  ).toEqual([{ kind: "case", id: "fever" }]);
});
