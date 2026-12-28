import { expect, test } from "@playwright/test";
import { joinLobby } from "./multiplayer-helpers";

test("a match moves to datagrams, then carries on over the WebSocket when they close", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const network: string[] = [];
  let snapshotFrames = 0;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.text().startsWith("[network]")) network.push(message.text());
  });
  page.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => {
      if (String(payload).startsWith('{"type":"snapshot')) snapshotFrames++;
    }),
  );
  await joinLobby(page, `datagrams-${Date.now()}`, "ct");
  await expect.poll(() => network.join("\n")).toContain("Using datagrams");
  await page.locator("#game").click();
  const state = () =>
    page.evaluate(() => {
      const connection = window.__game.network!.connection;
      const { x, z, ack } = connection.local!;
      return {
        x,
        z,
        ack,
        tick: connection.history.at(-1)!.tick,
        pending: connection.pending.length,
      };
    });
  const walk = async (key: string) => {
    const frames = snapshotFrames,
      before = await state();
    await page.keyboard.down(key);
    await page.waitForTimeout(1500);
    await page.keyboard.up(key);
    const after = await state();
    expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(0.5);
    expect(after.ack - before.ack).toBeGreaterThan(100);
    expect(after.tick - before.tick).toBeGreaterThan(150);
    expect(after.pending).toBeLessThan(40);
    return snapshotFrames - frames;
  };
  await page.waitForTimeout(1000);
  expect(await walk("KeyW")).toBe(0);
  await page.evaluate(() => {
    const connection = window.__game.network!.connection as unknown as {
      datagrams: { close(): void };
    };
    connection.datagrams.close();
  });
  expect(await walk("KeyS")).toBeGreaterThan(60);
  expect(network.join("\n")).toContain("Datagrams closed");
  expect(network.join("\n")).not.toContain("interrupted");
  expect(errors).toEqual([]);
});
