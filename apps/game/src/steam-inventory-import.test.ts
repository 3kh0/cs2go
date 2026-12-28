import { expect, test } from "vitest";
import { certificateId, importSteamInventory } from "../steam-inventory-data.mjs";
const page = (id = "1", more = false) => ({
  success: 1,
  assets: [{ assetid: id, classid: "4", instanceid: "0" }],
  descriptions: [
    {
      classid: "4",
      instanceid: "0",
      market_hash_name: "AK-47 | Case Hardened (Field-Tested)",
      tags: [{ category: "Weapon", localized_tag_name: "AK-47" }],
    },
  ],
  asset_properties: [
    {
      assetid: id,
      asset_properties: [
        { propertyid: 1, int_value: 661 },
        { propertyid: 2, float_value: 0.231234565 },
      ],
    },
  ],
  total_inventory_count: 2,
  more_items: more ? 1 : 0,
  last_assetid: id,
});
test("local JSON import preserves exact properties and rejects partial or repeated pages", () => {
  const data = importSteamInventory([page("1", true), page("2")], 1234);
  expect(data.items).toHaveLength(2);
  expect(data.items[0]).toMatchObject({ finish: "Case Hardened", wear: 0.231234565, seed: 661 });
  expect(data.syncedAt).toBe(1234);
  expect(() => importSteamInventory([page("1", true)])).toThrow("Incomplete inventory");
  expect(() => importSteamInventory([page("1", true), page("1")])).toThrow("Duplicate");
  expect(() => importSteamInventory([{ success: 1, total_inventory_count: 2000 }])).toThrow();
  expect(() => importSteamInventory([{ ...page(), descriptions: [] }])).toThrow("incomplete");
});

test("pages import in whatever order the file picker lists them", () => {
  const pages = [page("30", true), page("20", true), page("10")];
  const inOrder = importSteamInventory(pages, 1);
  expect(importSteamInventory([pages[2], pages[1], pages[0]], 1)).toEqual(inOrder);
  expect(() => importSteamInventory([page("10"), page("9")])).toThrow("Incomplete inventory");
});

test("a certificate names the exact finish, and only if it fits the item", () => {
  // item 507, paint 418, float 0.25, pattern 661, behind the key 0x5a and with a blank checksum
  const plain = [0x18, 0xfb, 3, 0x20, 0xa2, 3, 0x38, 0x80, 0x80, 0x80, 0xf4, 3, 0x40, 0x95, 5];
  const hex = [0x5a, ...plain.map((byte) => byte ^ 0x5a), 0, 0, 0, 0]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  expect(certificateId(hex, 0.25, 661)).toBe("507_418");
  expect(certificateId(hex, null, null)).toBe("507_418");
  expect(certificateId(hex, 0.5, 661)).toBeUndefined();
  expect(certificateId(hex, 0.25, 662)).toBeUndefined();
  for (const broken of [undefined, "", "zz", hex.slice(0, 14), "00".repeat(9)])
    expect(certificateId(broken, 0.25, 661)).toBeUndefined();
});
