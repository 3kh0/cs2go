import { expect, test } from "@playwright/test";
import type { Game } from "../src/game";

test("running on Dust II plays the surface's native CS2 footstep recordings", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.waitForFunction(() => (window as unknown as { __game: Game }).__game?.assetsReady);
  const result = await page.evaluate(() => {
    const g = (window as unknown as { __game: Game }).__game;
    g.start("practice");
    g.locked = false;
    g.useWorld();
    g.updateBots = () => {};
    g.moveBots = () => {};
    g.ensureAudio();
    const clips: { clip: string; seconds: number; positional: boolean }[] = [];
    const strides: string[] = [];
    const footsteps = g.soundscape.footsteps!;
    const stride = footsteps.play.bind(footsteps);
    // simulated ticks outrun the audio clock, so the 0.15 s event block would hide repeats
    footsteps.play = (sound, step, firstPerson, random) => {
      strides.push(step.surface ?? "");
      footsteps.reset();
      return stride(sound, step, firstPerson, random);
    };
    const original = g.soundscape.play.bind(g.soundscape);
    g.soundscape.play = (cue, quiet, surface, position, playback) => {
      if (playback?.clip)
        clips.push({
          clip: playback.clip,
          seconds: g.soundscape.buffers.get(playback.clip)?.duration ?? 0,
          positional: !!position,
        });
      return original(cue, quiet, surface, position, playback);
    };
    const collision = g.world.collision!;
    const x = -9.2075,
      z = -23.5712;
    g.position.set(x, collision.floor(x, z, -0.6, -1.4), z);
    g.velocity.x = g.velocity.z = 0;
    g.vertical = 0;
    g.grounded = true;
    g.dead = 0;
    g.yaw = 0;
    g.keys.clear();
    g.keys.add("KeyW");
    for (let tick = 0; tick < 256; tick++) g.simulate(1 / 128);
    g.keys.clear();
    const surface = collision.supportingSurface(g.position.x, g.position.z, g.position.y)?.surface;
    return { clips, strides, surface, team: g.team };
  });
  expect(result.strides.length).toBeGreaterThan(1);
  expect(result.clips.length).toBe(result.strides.length);
  for (const step of result.clips) {
    expect(step.clip).toMatch(/^footsteps\/player\/footsteps\//);
    expect(step.seconds).toBeGreaterThan(0.05);
    expect(step.positional).toBe(false);
  }
  expect(result.strides).toContain(result.surface);
  expect(errors).toEqual([]);
});
