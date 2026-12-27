const STEAM_NEWS_URL =
  "https://store.steampowered.com/events/ajaxgetpartnereventspageable/?clan_accountid=0&appid=730&offset=0&count=50&exclude_tags=hide_library_detail,mod_hide_library_detail&origin=https%3A%2F%2Fwww.counter-strike.net&l=english";
const STEAM_CLAN_IMAGE_BASE = "https://clan.fastly.steamstatic.com/images";
const FEED_TTL_MS = 5 * 60 * 1000;
const ERROR_TTL_MS = 30 * 1000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_CACHED_IMAGES = 32;
const MAX_DESCRIPTION_CHARS = 600;

const gidPattern = /^\d+$/;
const clanIdPattern = /^\d{1,12}$/;
const imageFilePattern = /^[a-zA-Z0-9._-]{1,128}\.(?:png|jpe?g|webp|gif)$/i;
const imageKeyPattern = /^\d{1,12}\/[a-zA-Z0-9._-]{1,128}\.(?:png|jpe?g|webp|gif)$/i;
const clanImageUrlPattern =
  /^https:\/\/clan\.(?:fastly\.|cloudflare\.|akamai\.)?steamstatic\.com\/images\/(\d{1,12}\/[a-zA-Z0-9._-]{1,128}\.(?:png|jpe?g|webp|gif))$/i;

function validImageKey(key) {
  return typeof key === "string" && imageKeyPattern.test(key) && !key.includes("..");
}

function formatUtcDate(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return "";
  return new Date(value * 1000).toISOString().slice(0, 10);
}

function extractBodyImageKey(body) {
  const match =
    body.match(/\[img\s+src="([^"]+)"\s*\]\s*\[\/img\]/i) ??
    body.match(/\[img\]([^\[]+)\[\/img\]/i);
  if (!match) return null;
  const resolved = match[1].trim().replace(/^\{STEAM_CLAN(?:_LOC)?_IMAGE\}/, STEAM_CLAN_IMAGE_BASE);
  const urlMatch = resolved.match(clanImageUrlPattern);
  return urlMatch && validImageKey(urlMatch[1]) ? urlMatch[1] : null;
}

function extractCapsuleImageKey(event, announcement) {
  const clanId = String(announcement.clanid ?? "");
  if (clanIdPattern.test(clanId) && typeof event.jsondata === "string" && event.jsondata) {
    try {
      const parsed = JSON.parse(event.jsondata);
      const capsules = parsed?.localized_capsule_image;
      if (Array.isArray(capsules)) {
        const chosen =
          (typeof capsules[0] === "string" && capsules[0]) ||
          capsules.find((entry) => typeof entry === "string" && entry.length > 0);
        if (typeof chosen === "string" && imageFilePattern.test(chosen) && !chosen.includes("..")) {
          const key = `${clanId}/${chosen}`;
          if (validImageKey(key)) return key;
        }
      }
    } catch {
      /* Malformed jsondata falls back to inline body image extraction. */
    }
  }
  return typeof announcement.body === "string" ? extractBodyImageKey(announcement.body) : null;
}

function cleanDescription(body) {
  if (typeof body !== "string" || !body) return "";
  // Mirror CS2 client.dll CUiComponent_Blog: drop [img...[/img], then strip BBCode tags.
  let text = body
    .replace(/\[img[\s\S]*?\[\/img\]/gi, " ")
    .replace(/\[video[\s\S]*?\[\/video\]/gi, " ")
    .replace(/\\\[/g, "\u0001")
    .replace(/\[\/(?:p|h[1-6]|div|list|\*|quote|code)\]/gi, " ")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\u0001/g, "[")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length > MAX_DESCRIPTION_CHARS) {
    const cut = text.slice(0, MAX_DESCRIPTION_CHARS);
    const space = cut.lastIndexOf(" ");
    text = `${(space > MAX_DESCRIPTION_CHARS - 80 ? cut.slice(0, space) : cut).trimEnd()}...`;
  }
  return text;
}

/** Parse Steam's ajaxgetpartnereventspageable response using CS2's BlogAPI filtering rules. */
export function parseCs2NewsFeed(payload) {
  if (!payload || !Array.isArray(payload.events)) return [];
  const items = [];
  for (const event of payload.events) {
    // CS2 skips event_type === 12 (patch notes / minor updates) in the News tab.
    if (!event || typeof event !== "object" || event.event_type === 12) continue;
    const announcement = event.announcement_body;
    if (!announcement || typeof announcement !== "object") continue;
    const gid = String(announcement.event_gid ?? event.gid ?? "");
    if (!gidPattern.test(gid)) continue;
    const title = String(announcement.headline ?? event.event_name ?? "").trim();
    if (!title) continue;
    const imageKey = extractCapsuleImageKey(event, announcement);
    items.push({
      gid,
      date: formatUtcDate(announcement.posttime ?? event.rtime32_start_time),
      title,
      description: cleanDescription(announcement.body),
      image: imageKey ? `/api/news?image=${encodeURIComponent(imageKey)}` : null,
      link: `https://www.counter-strike.net/newsentry/${gid}`,
    });
  }
  return items;
}

/** Same-origin cached proxy for CS2's Steam news feed and validated capsule images. */
export function createNewsHandler({ fetcher = fetch, now = Date.now } = {}) {
  let feedCache = null;
  let feedPromise = null;
  let cooldownUntil = 0;
  const imageCache = new Map();
  const imagePending = new Map();

  function parseRetryAfter(response) {
    const header = response.headers.get("retry-after");
    const seconds = /^\d+$/.test(header || "")
      ? Number(header)
      : header
        ? Math.ceil((Date.parse(header) - now()) / 1000)
        : 60;
    return Number.isFinite(seconds) ? Math.max(5, Math.min(3600, seconds)) : 60;
  }

  async function loadFeed() {
    const current = now();
    if (feedCache && feedCache.until > current) return feedCache.items;
    if (current < cooldownUntil) {
      if (feedCache) return feedCache.items;
      const error = new Error("Steam news is temporarily rate limited. Please try again shortly.");
      error.status = 429;
      error.retryAfter = Math.max(1, Math.ceil((cooldownUntil - current) / 1000));
      throw error;
    }
    if (feedPromise) return feedPromise;
    feedPromise = (async () => {
      try {
        const response = await fetcher(STEAM_NEWS_URL, {
          redirect: "error",
          signal: AbortSignal.timeout(15000),
          headers: { Accept: "application/json" },
        });
        if (!response.ok) {
          if (response.status === 429) {
            const retryAfter = parseRetryAfter(response);
            cooldownUntil = now() + retryAfter * 1000;
            const error = new Error(
              "Steam news is temporarily rate limited. Please try again shortly.",
            );
            error.status = 429;
            error.retryAfter = retryAfter;
            throw error;
          }
          throw new Error("Counter-Strike news could not be loaded right now.");
        }
        const items = parseCs2NewsFeed(await response.json());
        feedCache = { items, until: now() + FEED_TTL_MS };
        return items;
      } catch (error) {
        if (feedCache) {
          feedCache = { items: feedCache.items, until: now() + ERROR_TTL_MS };
          return feedCache.items;
        }
        if (!error.status) cooldownUntil = Math.max(cooldownUntil, now() + ERROR_TTL_MS);
        throw error;
      } finally {
        feedPromise = null;
      }
    })();
    return feedPromise;
  }

  async function loadImage(key) {
    const cached = imageCache.get(key);
    if (cached) {
      imageCache.delete(key);
      imageCache.set(key, cached);
      return cached;
    }
    const existing = imagePending.get(key);
    if (existing) return existing;
    const pending = (async () => {
      try {
        const response = await fetcher(`${STEAM_CLAN_IMAGE_BASE}/${key}`, {
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) return null;
        const type = (response.headers.get("content-type") || "").split(";")[0].trim();
        if (!type.startsWith("image/")) return null;
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (!bytes.byteLength || bytes.byteLength > MAX_IMAGE_BYTES) return null;
        const entry = { type, bytes };
        if (imageCache.size >= MAX_CACHED_IMAGES) imageCache.delete(imageCache.keys().next().value);
        imageCache.set(key, entry);
        return entry;
      } finally {
        imagePending.delete(key);
      }
    })();
    imagePending.set(key, pending);
    return pending;
  }

  return async function handleNews(request) {
    const headers = new Headers({ "X-Content-Type-Options": "nosniff" });
    if (request.method !== "GET" && request.method !== "HEAD") {
      headers.set("Allow", "GET, HEAD");
      return new Response("Method not allowed", { status: 405, headers });
    }
    const url = new URL(request.url);
    const image = url.searchParams.get("image");
    if (image !== null) {
      if (!validImageKey(image))
        return new Response("Invalid news image", { status: 400, headers });
      try {
        const entry = await loadImage(image);
        if (!entry) return new Response("News image unavailable", { status: 404, headers });
        headers.set("Content-Type", entry.type);
        headers.set("Content-Length", String(entry.bytes.byteLength));
        headers.set("Cache-Control", "public, max-age=86400, immutable");
        return new Response(request.method === "HEAD" ? null : entry.bytes, { headers });
      } catch {
        return new Response("News image unavailable", { status: 502, headers });
      }
    }
    try {
      const items = await loadFeed();
      headers.set("Content-Type", "application/json; charset=utf-8");
      headers.set("Cache-Control", "public, max-age=300");
      const body = request.method === "HEAD" ? null : JSON.stringify({ items });
      return new Response(body, { headers });
    } catch (error) {
      headers.set("Content-Type", "application/json; charset=utf-8");
      headers.set("Cache-Control", "no-store");
      if (error.retryAfter) headers.set("Retry-After", String(error.retryAfter));
      const body =
        request.method === "HEAD"
          ? null
          : JSON.stringify({
              error:
                error instanceof Error
                  ? error.message
                  : "Counter-Strike news could not be loaded right now.",
            });
      return new Response(body, { status: error.status || 502, headers });
    }
  };
}

export function newsNodeHandler(options) {
  const handler = createNewsHandler(options);
  return async (req, res) => {
    const host = `http://${req.headers.host || "127.0.0.1"}`;
    const request = new Request(new URL(req.url, host), {
      method: req.method,
      headers: req.headers,
    });
    const response = await handler(request);
    res.statusCode = response.status;
    for (const [name, value] of response.headers) res.setHeader(name, value);
    res.end(Buffer.from(await response.arrayBuffer()));
  };
}

export function newsFeedPlugin() {
  return {
    name: "cs2go-news-feed",
    configureServer(server) {
      server.middlewares.use("/api/news", newsNodeHandler());
    },
    configurePreviewServer(server) {
      server.middlewares.use("/api/news", newsNodeHandler());
    },
  };
}
