import { beforeEach, expect, test, vi } from "vitest";
import { saveEntry, SharedList, without } from "./shared-storage";

const data = new Map<string, string>();
let full = false;
beforeEach(() => {
  data.clear();
  full = false;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem(key: string, value: string) {
      if (full) throw new Error("QuotaExceededError");
      data.set(key, value);
    },
  });
});
type Item = { id: string };
const parse = (text: string | null) => JSON.parse(text ?? "[]") as Item[];
const tab = () => new SharedList("list", parse, false);
const ids = (list: SharedList<Item>) => list.read().map(({ id }) => id);

test("tabs add and remove without undoing each other", () => {
  const [a, b] = [tab(), tab()];
  a.write([...a.read(), { id: "1" }, { id: "2" }]);
  b.write([...b.read(), { id: "3" }]);
  const kept = a.read()[1];
  b.write(b.read().filter(({ id }) => id !== "1"));
  a.write([...a.read(), { id: "4" }]);
  expect(ids(a)).toEqual(["2", "3", "4"]);
  expect(ids(b)).toEqual(["2", "3", "4"]);
  expect(a.read()[0]).toBe(kept);
});

test("what did not fit in storage is saved with the next change", () => {
  const [a, b] = [tab(), tab()];
  full = true;
  expect(a.write([...a.read(), { id: "1" }])).toBe(false);
  expect(ids(a)).toEqual(["1"]);
  full = false;
  b.write([...b.read(), { id: "2" }]);
  a.write([...a.read(), { id: "3" }]);
  expect(ids(b)).toEqual(["2", "1", "3"]);
});

test("copies are told apart by number", () => {
  const [x, y] = [{ id: "x" }, { id: "y" }];
  expect(without([x, x, y], [{ id: "x" }])).toEqual([x, y]);
});

test("saving one entry leaves the others alone", () => {
  data.set("choice", '{"ct":1,"t":2}');
  const read = () => JSON.parse(data.get("choice")!) as { ct: number; t: number };
  saveEntry("choice", read, "ct", 5);
  expect(read()).toEqual({ ct: 5, t: 2 });
});
