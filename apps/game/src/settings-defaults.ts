import { defaultBindings } from "./key-bindings";

// on macos, chromium 159 and firefox 162 keep only the last mouse report per frame for unadjustedMovement
const RAW_INPUT_DEFAULT = typeof navigator === "undefined" || !navigator.platform.startsWith("Mac");

export const coreSettingsDefaults = () => ({
  sensitivity: 1.25,
  sensitivityUnits: "cs2" as const,
  hudHue: 110,
  fov: 90,
  volume: 60,
  musicVolume: 25,
  effectsVolume: 100,
  autoBunnyhop: false,
  rawInput: RAW_INPUT_DEFAULT,
  bindings: defaultBindings(),
});
