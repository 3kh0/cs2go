import { expect, it } from "vitest";
import { flashCover } from "./flash-blindness";

it("clears white to the frozen view before the frozen view clears to the game", () => {
  const peak = 4;
  expect(flashCover(peak, peak)).toEqual({ cover: 1, white: 1 });
  const held = flashCover(1.4, peak);
  expect(held.cover).toBe(1);
  expect(held.white).toBeLessThan(0.6);
  let previous = flashCover(peak, peak);
  for (let left = peak; left >= 0; left -= 0.05) {
    const next = flashCover(left, peak);
    expect(next.cover).toBeLessThanOrEqual(previous.cover);
    expect(next.white).toBeLessThanOrEqual(previous.white);
    previous = next;
  }
  expect(flashCover(0, peak)).toEqual({ cover: 0, white: 0 });
});
