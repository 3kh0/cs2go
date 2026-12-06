import { assetUrl } from "./asset-url";
import { weapons } from "./physics";

// weapons.vdata weapon_aug and weapon_sg556 m_flIronSight* values
const IRONSIGHT_PULL_UP = 10;
const IRONSIGHT_PUT_DOWN = 8;
// fitted to a 1080p CS2 AUG screenshot: scope opening, housing width and height within 1.5%
export const IRONSIGHT_VIEWMODEL_FOV = 12.5;
/** Eye offset in inches once scoped: forward, plus the shift that puts the opening 10 px low and 5 px left at 1080p */
export const IRONSIGHT_EYE = { x: 0.011, y: 0.0225, forward: 3.5 };

/**
 * The scope's far opening seen from the ironsight eye: the eye in the weapon_offset bone (inches,
 * same for every body) and the opening's tangents in eye space, measured on the native pose
 */
export const ironsightBore = (weapon: number) =>
  weapon === 22
    ? { eye: [-13.9133, 0.10263, 2.61179], x: -0.00118, y: -0.00283, radius: 0.03279 }
    : { eye: [-13.92152, 0.16237, 1.91395], x: -0.00055, y: -0.00155, radius: 0.03748 };

export const hasIronsight = (weapon: number) => weapons[weapon]?.zoomLevels === 1;

export const approachIronsight = (amount: number, scoped: boolean, dt: number) =>
  scoped
    ? Math.min(1, amount + dt * IRONSIGHT_PULL_UP)
    : Math.max(0, amount - dt * IRONSIGHT_PUT_DOWN);

export function showScopeOverlay(weapon: number, level: number) {
  const zoomLevels = weapons[weapon]!.zoomLevels;
  document.getElementById("scope")!.classList.toggle("hidden", !(level > 0 && zoomLevels > 1));
  document.getElementById("crosshair")!.classList.toggle("hidden", level > 0 || zoomLevels > 1);
}

export type ScopeLens = { x: number; y: number; radius: number };

export class IronsightOverlay {
  private root = document.getElementById("ironsight")!;
  private shown = false;
  private amount = -1;
  private spread = -1;
  private dot = "";

  constructor() {
    this.root.querySelector<HTMLElement>(".ironsight-dot")!.style.maskImage =
      `url("${assetUrl("/ui/scope/dot.png")}")`;
  }

  /**
   * `dot` is where shots land in normalized device coordinates, so the dot traces the recoil
   * pattern. `spread` is the inaccuracy cone's radius as a fraction of the screen's half height.
   */
  update(amount: number, dot: { x: number; y: number } | undefined, spread: number) {
    const show = amount > 0;
    if (show !== this.shown) {
      this.shown = show;
      this.root.classList.toggle("hidden", !show);
    }
    if (!show) return;
    if (amount !== this.amount) {
      this.amount = amount;
      this.root.style.setProperty("--ironsight", String(amount));
    }
    const x = (dot?.x ?? 0).toFixed(4);
    const y = (dot?.y ?? 0).toFixed(4);
    if (x + y !== this.dot) {
      this.dot = x + y;
      this.root.style.setProperty("--dot-x", x);
      this.root.style.setProperty("--dot-y", y);
    }
    if (spread !== this.spread) {
      this.spread = spread;
      this.root.style.setProperty("--ironsight-spread", spread.toFixed(4));
    }
  }
}
