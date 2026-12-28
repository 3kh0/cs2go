import { beforeEach, expect, test, vi } from "vitest";
import * as T from "three";

const delays = new Map<string, number>();
const wait = (key: string) => new Promise((resolve) => setTimeout(resolve, delays.get(key) ?? 0));
const gloves = [1, 2].map((paint) => ({
  id: `5030_${paint}`,
  item: 5030,
  paint: 0,
  name: `Gloves | ${paint}`,
  model: `/gloves/${paint}.glb`,
  image: "",
}));
const agents = ["agent-1", "agent-2"].map((id) => ({
  id,
  name: id,
  team: "ct",
  model: `/models/agents/roster/${id}.glb`,
}));
vi.mock("./asset-url", () => ({
  assetUrl: (path: string) => path,
  assetFetch: async (path: string) =>
    Response.json(path.includes("gloves") ? gloves : path.includes("agents") ? agents : []),
}));
vi.mock("./gltf", () => ({
  loadModel: async (path: string) => {
    await wait(path);
    const scene = new T.Group();
    for (const name of ["hand_R", "pelvis"]) scene.add(Object.assign(new T.Bone(), { name }));
    const geometry = new T.BufferGeometry();
    for (const name of ["skinIndex", "skinWeight"])
      geometry.setAttribute(name, new T.BufferAttribute(new Float32Array(4), 4));
    const mesh = new T.SkinnedMesh(geometry, new T.MeshStandardMaterial());
    mesh.bind(new T.Skeleton([new T.Bone()]));
    scene.add(mesh);
    return { scene, animations: [] };
  },
}));

const data = new Map<string, string>();
beforeEach(() => {
  data.clear();
  delays.clear();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  });
});
const saved = (key: string) => JSON.parse(data.get(key)!);
async function tabs<M>(load: () => Promise<M>): Promise<[M, M]> {
  vi.resetModules();
  const first = await load();
  vi.resetModules();
  return [first, await load()];
}

test("two tabs change different choices without undoing each other", async () => {
  const knives = await tabs(() => import("./equipped-knives"));
  knives[0].equipKnife("ct", 6);
  knives[1].equipKnife("t", 5);
  expect(saved("cs2go-equipped-knives")).toEqual({ ct: 6, t: 5 });

  const pairs = await tabs(() => import("./gloves"));
  await pairs[0].setGloves("ct", { id: "5030_1", wear: 0.1, seed: 1 });
  await pairs[1].setGloves("t", { id: "5030_2", wear: 0.1, seed: 1 });
  expect(saved("cs2go-gloves")).toMatchObject({ ct: { id: "5030_1" }, t: { id: "5030_2" } });

  const rosters = await tabs(() => import("./agent-roster"));
  await rosters[0].selectAgentWhenReady("ct", "agent-1");
  rosters[1].setSelectedAgent("t", "default-t");
  expect(saved("cs2go-agents")).toEqual({ ct: "agent-1", t: "default-t" });

  const skins = await tabs(() => import("./skins"));
  const finish = (seed: number) => ({ id: "", wear: 0.5, seed });
  await skins[0].setSkin(0, finish(7));
  await skins[1].setSkin(3, finish(8));
  const slot = (key: string) => saved("cs2go-team-skins-v1")[key];
  expect([slot("t:0"), slot("t:3")]).toEqual([finish(7), finish(8)]);
  await skins[1].setSkin(0, skins[1].skinChoice(0, "t"), false);
  expect(slot("t:0")).toEqual(finish(7));
  await skins[1].setSkin(0, skins[1].skinChoice(0, "t"));
  expect(slot("t:0")).toEqual({ id: "", wear: 0.01, seed: 1 });
  await skins[0].setSkin(6, finish(1), true, ["ct"]);
  await skins[1].setSkin(6, finish(2), true, ["t"]);
  expect([slot("ct:6"), slot("t:6")]).toEqual([finish(1), finish(2)]);
});

test("the last pick wins however long an earlier one takes to load", async () => {
  delays.set("/gloves/1.glb", 30);
  delays.set("/models/agents/roster/agent-1.glb", 30);
  vi.resetModules();
  const { setGloves, gloveChoices } = await import("./gloves");
  await Promise.all(gloves.map(({ id }) => setGloves("ct", { id, wear: 0.1, seed: 1 })));
  expect(gloveChoices.ct.id).toBe("5030_2");

  const { selectAgentWhenReady, selectedAgentId } = await import("./agent-roster");
  const picks = agents.map(({ id }) => selectAgentWhenReady("ct", id));
  expect(await Promise.all(picks)).toEqual([false, true]);
  expect(selectedAgentId("ct")).toBe("agent-2");

  const { equipKnifeWhen, equippedKnives } = await import("./equipped-knives");
  delays.set("slow", 30);
  const knives = [equipKnifeWhen("ct", 6, wait("slow")), equipKnifeWhen("ct", 5, wait("fast"))];
  expect(await Promise.all(knives)).toEqual([false, true]);
  expect(equippedKnives.ct).toBe(5);
});
