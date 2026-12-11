import * as T from "three";
import { accuracyParameters } from "./accuracy";
import { ParticleLayer, ParticleLibrary, type ParticleData } from "./particles";
import type { MuzzleAttachment } from "./weapon-motion";

// CS2's particles/unified_weapon_fx muzzle flashes on the shared particle runtime (particles.ts).
// Sources and approximations are in packages/assets/public/effects/muzzle/README.md.

type EffectRef = { system: string; config: string | null; attachment: string; follow: boolean };
type FlashData = ParticleData & {
  weapons: Record<
    string,
    {
      world: EffectRef;
      view: EffectRef;
      ironsight?: EffectRef;
      worldAlt?: EffectRef;
      viewAlt?: EffectRef;
    }
  >;
  attachments: Record<string, Record<string, MuzzleAttachment>>;
};
export type FlashKind = "world" | "view" | "ironsight";

export class MuzzleFlashLibrary extends ParticleLibrary {
  declare data?: FlashData;

  constructor() {
    super("/effects/muzzle", "flashes.json");
  }
}

export class MuzzleFlashLayer extends ParticleLayer {
  declare protected library: MuzzleFlashLibrary;

  constructor(library: MuzzleFlashLibrary, scene: T.Object3D, withLight = false) {
    super(library, scene, { light: withLight, name: "muzzle-flashes" });
  }

  // `place` writes the attachment's frame in the scene, scaled to Source inches; PATTACH_POINT_FOLLOW keeps calling it
  spawn(
    weapon: string,
    kind: FlashKind,
    alternate: boolean,
    place: (attachment: MuzzleAttachment, out: T.Matrix4) => boolean,
  ) {
    const data = this.library.data;
    const entry = data?.weapons[weapon];
    if (!entry) return;
    const ref =
      (alternate && entry[kind === "world" ? "worldAlt" : "viewAlt"]) ||
      (kind === "ironsight" ? (entry.ironsight ?? entry.view) : entry[kind]);
    const attachment = data.attachments[weapon]?.[ref.attachment];
    if (!attachment) return;
    const anchor = new T.Matrix4();
    if (!place(attachment, anchor)) return;
    this.spawnSystem(ref.system, anchor, {
      follow: ref.follow ? (out) => place(attachment, out) : undefined,
      config: ref.config,
    });
  }
}

export function flashWeapon(index: number, suppressed: boolean) {
  const slug = accuracyParameters[index]?.slug ?? "";
  if (slug === "m4a1_silencer" || slug === "usp_silencer") return suppressed ? slug : `${slug}_off`;
  return slug;
}
