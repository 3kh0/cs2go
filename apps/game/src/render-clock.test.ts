import { describe, expect, it } from "vitest";
import { advanceRenderClock, DisplayRefresh, pacedRenderInterval } from "./render-clock";

describe("render cap cadence", () => {
  it("matches the cap across common refresh rates without double-rendering early frames", () => {
    for (const refresh of [60, 120, 144, 165, 240, 360]) {
      for (const cap of [30, 60, 90, 120, 144, 165, 240, 360]) {
        let clock = 0,
          renders = 0;
        for (let frame = 1; frame <= refresh * 10; frame++) {
          const next = advanceRenderClock(clock, (frame * 1000) / refresh, cap);
          if (next === null) continue;
          clock = next;
          renders++;
        }
        expect(Math.abs(renders - Math.min(refresh, cap) * 10)).toBeLessThanOrEqual(1);
      }
    }
  });
  it("advances an early accepted frame and skips its next too-early callback", () => {
    const clock = advanceRenderClock(0, 33, 30)!;
    expect(clock).toBeCloseTo(1000 / 30);
    expect(advanceRenderClock(clock, 33, 30)).toBeNull();
    expect(advanceRenderClock(clock, 50, 30)).toBeNull();
    expect(advanceRenderClock(clock, 66.5, 30)).toBeCloseTo(2000 / 30);
  });
  it("skips missed render deadlines after stalls without a burst of catch-up renders", () => {
    const clock = advanceRenderClock(0, 501, 60)!;
    expect(clock).toBeCloseTo(500);
    expect(advanceRenderClock(clock, 502, 60)).toBeNull();
    expect(advanceRenderClock(clock, 516.4, 60)).toBeCloseTo(500 + 1000 / 60);
    expect(advanceRenderClock(clock, 502, 0)).toBe(502);
  });
});

describe("vsync-paced render cap", () => {
  const presented = (refresh: number, cap: number) => {
    const vsync = 1000 / refresh;
    let clock = 0;
    const intervals = new Set<string>();
    let renders = 0,
      last: number | undefined;
    for (let frame = 1; frame <= refresh * 2; frame++) {
      // Real rAF timestamps jitter slightly around each vsync.
      const now = frame * vsync + (frame % 3) * 0.05;
      const next = advanceRenderClock(clock, now, cap, vsync);
      if (next === null) continue;
      if (last !== undefined) intervals.add(Math.round((now - last) / vsync).toString());
      clock = last = next;
      renders++;
    }
    return { intervals: [...intervals], fps: renders / 2 };
  };
  it("presents every frame on the same number of vsyncs", () => {
    for (const refresh of [60, 120, 144, 165, 240, 360])
      for (const cap of [30, 60, 90, 120, 144, 165, 240, 360])
        expect(presented(refresh, cap).intervals).toHaveLength(1);
  });
  it("chooses an even cadence near the cap", () => {
    expect(presented(240, 144).fps).toBeCloseTo(120, 0);
    expect(presented(165, 144).fps).toBeCloseTo(165, 0);
    expect(presented(144, 144).fps).toBeCloseTo(144, 0);
    expect(presented(240, 30).fps).toBeCloseTo(30, 0);
    expect(pacedRenderInterval(60, 1000 / 60)).toBeCloseTo(1000 / 60);
  });
  it("estimates the refresh interval from the shortest recent rAF delta", () => {
    const display = new DisplayRefresh();
    const vsync = 1000 / 240;
    let now = 0;
    for (let frame = 0; frame < 15; frame++) display.sample((now += vsync));
    expect(display.interval).toBe(0);
    // Slow frames mostly skip a vsync; the shortest interval remains the display's.
    for (let frame = 0; frame < 60; frame++)
      display.sample((now += frame % 10 ? vsync * 2 : vsync));
    expect(display.interval).toBeCloseTo(vsync);
  });
});
