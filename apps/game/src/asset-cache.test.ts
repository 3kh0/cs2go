import { afterEach, expect, test, vi } from "vitest";
import { setAssetCacheMatchActive, startAssetCache } from "./asset-cache";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
test("a stalled service-worker registration cannot hold application startup", () => {
  vi.stubEnv("PROD", true);
  const register = vi.fn(() => new Promise(() => {}));
  vi.stubGlobal("navigator", {
    serviceWorker: { controller: null, addEventListener: vi.fn(), register },
  });
  expect(startAssetCache()).toBeUndefined();
  expect(register).toHaveBeenCalledWith("/sw.js", { updateViaCache: "none" });
});

test("an update waits for the menu instead of interrupting a map change", async () => {
  vi.stubEnv("PROD", true);
  vi.useFakeTimers();
  const reload = vi.fn();
  const serviceWorker = Object.assign(new EventTarget(), {
    controller: {
      postMessage: (_: unknown, [port]: MessagePort[]) => port!.postMessage({ current: false }),
    },
    register: () => new Promise(() => {}),
  });
  vi.stubGlobal("navigator", { serviceWorker });
  vi.stubGlobal("document", { querySelectorAll: () => [] });
  vi.stubGlobal("location", { reload });
  try {
    startAssetCache();
    setAssetCacheMatchActive(true);
    serviceWorker.dispatchEvent(new Event("controllerchange"));
    await vi.advanceTimersByTimeAsync(2000);

    setAssetCacheMatchActive(false);
    setAssetCacheMatchActive(true);
    await vi.runAllTimersAsync();
    expect(reload).not.toHaveBeenCalled();

    setAssetCacheMatchActive(false);
    await vi.runAllTimersAsync();
    expect(reload).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
