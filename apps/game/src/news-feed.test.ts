import { expect, test } from "vitest";
import { createNewsHandler, parseCs2NewsFeed } from "../news-feed.mjs";

const samplePayload = {
  success: 1,
  events: [
    {
      gid: "697658505892463122",
      event_type: 12,
      rtime32_start_time: 1797462540,
      jsondata: "{}",
      announcement_body: {
        gid: "697658505892463123",
        event_gid: "697658505892463122",
        clanid: "3381077",
        headline: "Counter-Strike 2 Update",
        posttime: 1797462593,
        body: "[p]\\[ MAPS ][/p][list][*]Fixed a gap[/list]",
      },
    },
    {
      gid: "687524885344290673",
      event_type: 13,
      rtime32_start_time: 1797462500,
      jsondata: JSON.stringify({
        localized_capsule_image: ["8b245b473bf178aca844514e94d77fe15954c4b1.png", null],
      }),
      announcement_body: {
        gid: "687524885344290674",
        event_gid: "687524885344290673",
        clanid: "3381077",
        headline: "FURIA, Champions of Singapore",
        posttime: 1797462590,
        body: "[img]{STEAM_CLAN_LOC_IMAGE}/3381077/12a435309a64d041ae1f50c80b5485f6553342fc.jpg[/img]\nFor the second consecutive Major, [b]FURIA[/b] won [url=https://example.com]the series 3-1[/url].",
      },
    },
    {
      gid: "687524885344290194",
      event_type: 11,
      rtime32_start_time: 1797103600,
      jsondata: JSON.stringify({ localized_capsule_image: [null] }),
      announcement_body: {
        gid: "687524885344290195",
        event_gid: "687524885344290194",
        clanid: "3381077",
        headline: "The PGL Singapore Major Grand Finals",
        posttime: 1797103680,
        body: '[img src="{STEAM_CLAN_IMAGE}/3381077/fc872e428a2ea89432ed86e31b273e76dc645048.png"][/img]\n[video webm="x.webm"][/video]Two teams remain.',
      },
    },
    {
      gid: "not-a-gid",
      event_type: 13,
      announcement_body: {
        event_gid: "not-a-gid",
        headline: "Invalid GID entry",
        posttime: 1797103680,
        body: "Should be dropped",
      },
    },
  ],
};

test("parseCs2NewsFeed filters patch notes and formats entries like CS2", () => {
  const items = parseCs2NewsFeed(samplePayload);
  expect(items).toEqual([
    {
      gid: "687524885344290673",
      date: "2026-12-16",
      title: "FURIA, Champions of Singapore",
      description: "For the second consecutive Major, FURIA won the series 3-1.",
      image: "/api/news?image=3381077%2F8b245b473bf178aca844514e94d77fe15954c4b1.png",
      link: "https://www.counter-strike.net/newsentry/687524885344290673",
    },
    {
      gid: "687524885344290194",
      date: "2026-12-12",
      title: "The PGL Singapore Major Grand Finals",
      description: "Two teams remain.",
      image: "/api/news?image=3381077%2Ffc872e428a2ea89432ed86e31b273e76dc645048.png",
      link: "https://www.counter-strike.net/newsentry/687524885344290194",
    },
  ]);
});

test("createNewsHandler caches feed, falls back to stale cache, and proxies validated images", async () => {
  let clock = 1_700_000_000_000;
  let feedCalls = 0;
  let imageCalls = 0;
  let failFeed = false;
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

  const fetcher = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes("ajaxgetpartnereventspageable")) {
      feedCalls++;
      if (failFeed) return new Response("upstream error", { status: 503 });
      return Response.json(samplePayload);
    }
    if (
      url ===
      "https://clan.fastly.steamstatic.com/images/3381077/8b245b473bf178aca844514e94d77fe15954c4b1.png"
    ) {
      imageCalls++;
      return new Response(pngBytes, { headers: { "Content-Type": "image/png" } });
    }
    throw new Error(`Unexpected upstream fetch: ${url}`);
  }) as typeof fetch;

  const handle = createNewsHandler({ fetcher, now: () => clock });

  // Concurrent requests share one upstream call and cache the parsed feed.
  const [first, second] = await Promise.all([
    handle(new Request("http://127.0.0.1:5173/api/news")),
    handle(new Request("http://127.0.0.1:5173/api/news")),
  ]);
  expect(first.status).toBe(200);
  expect(second.status).toBe(200);
  expect(feedCalls).toBe(1);
  const body = (await first.json()) as { items: unknown[] };
  expect(body.items).toHaveLength(2);

  // Stale cache is served if Steam errors after TTL expires.
  clock += 6 * 60 * 1000;
  failFeed = true;
  const stale = await handle(new Request("http://127.0.0.1:5173/api/news"));
  expect(stale.status).toBe(200);
  expect(feedCalls).toBe(2);
  expect(((await stale.json()) as { items: unknown[] }).items).toHaveLength(2);

  // Validated image proxy caches bytes and rejects path traversal or invalid targets.
  const imgUrl =
    "http://127.0.0.1:5173/api/news?image=3381077%2F8b245b473bf178aca844514e94d77fe15954c4b1.png";
  const img1 = await handle(new Request(imgUrl));
  const img2 = await handle(new Request(imgUrl));
  expect(img1.status).toBe(200);
  expect(img1.headers.get("Content-Type")).toBe("image/png");
  expect(img1.headers.get("Cache-Control")).toContain("immutable");
  expect(new Uint8Array(await img1.arrayBuffer())).toEqual(pngBytes);
  expect(img2.status).toBe(200);
  expect(imageCalls).toBe(1);

  for (const bad of ["../secret.png", "3381077/file.svg", "https://evil.example/a.png", ""]) {
    const res = await handle(
      new Request(`http://127.0.0.1:5173/api/news?image=${encodeURIComponent(bad)}`),
    );
    expect(res.status).toBe(400);
  }

  expect(
    (await handle(new Request("http://127.0.0.1:5173/api/news", { method: "POST" }))).status,
  ).toBe(405);
  const head = await handle(new Request("http://127.0.0.1:5173/api/news", { method: "HEAD" }));
  expect(head.status).toBe(200);
  expect(await head.text()).toBe("");
});

test("createNewsHandler respects upstream 429 cooldown when no cache exists", async () => {
  let clock = 1_700_000_000_000;
  let calls = 0;
  const fetcher = (async () => {
    calls++;
    return new Response("rate limited", { status: 429, headers: { "Retry-After": "90" } });
  }) as typeof fetch;

  const handle = createNewsHandler({ fetcher, now: () => clock });
  const first = await handle(new Request("http://127.0.0.1:5173/api/news"));
  expect(first.status).toBe(429);
  expect(first.headers.get("Retry-After")).toBe("90");
  expect(calls).toBe(1);

  clock += 10_000;
  const duringCooldown = await handle(new Request("http://127.0.0.1:5173/api/news"));
  expect(duringCooldown.status).toBe(429);
  expect(calls).toBe(1);
});
