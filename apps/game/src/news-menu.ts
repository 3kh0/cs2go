import type { NewsEntry } from "../news-feed.mjs";
import "./news-menu.css";

const NEWS_SITE_URL = "https://www.counter-strike.net/news";
const NEWS_ENTRY_PREFIX = "https://www.counter-strike.net/newsentry/";
const LOCAL_IMAGE_PREFIX = "/api/news?image=";

function validNewsEntry(value: unknown): value is NewsEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.gid === "string" &&
    typeof entry.date === "string" &&
    typeof entry.title === "string" &&
    entry.title.length > 0 &&
    typeof entry.description === "string" &&
    (entry.image === null ||
      (typeof entry.image === "string" && entry.image.startsWith(LOCAL_IMAGE_PREFIX))) &&
    typeof entry.link === "string" &&
    entry.link.startsWith(NEWS_ENTRY_PREFIX)
  );
}

function createMediaFrame(entry: NewsEntry, featured: boolean) {
  const frame = document.createElement("div");
  frame.className = "news-entry__media";
  const showFallback = () => {
    frame.replaceChildren();
    const fallback = document.createElement("span");
    fallback.className = "news-entry__fallback";
    fallback.textContent = "COUNTER-STRIKE 2";
    frame.append(fallback);
  };
  if (!entry.image) {
    showFallback();
    return frame;
  }
  const image = document.createElement("img");
  image.className = "news-entry__image";
  image.src = entry.image;
  image.alt = "";
  image.decoding = "async";
  image.loading = featured ? "eager" : "lazy";
  image.onerror = showFallback;
  frame.append(image);
  return frame;
}

function createNewsCard(entry: NewsEntry, index: number) {
  const link = document.createElement("a");
  link.className = index === 0 ? "news-entry featured" : "news-entry";
  link.href = entry.link;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.dataset.newsGid = entry.gid;

  const info = document.createElement("div");
  info.className = "news-entry__info";

  const date = document.createElement("time");
  date.className = "news-entry__date";
  date.dateTime = entry.date;
  date.textContent = entry.date;

  const title = document.createElement("h2");
  title.className = "news-entry__title";
  title.textContent = entry.title;

  const body = document.createElement("p");
  body.className = "news-entry__body";
  body.textContent = entry.description;

  info.append(date, title, body);
  link.append(createMediaFrame(entry, index === 0), info);
  return link;
}

export function setupNewsMenu() {
  const overlay = document.createElement("section");
  overlay.id = "news-menu";
  overlay.className = "overlay hidden";
  overlay.setAttribute("aria-label", "Counter-Strike News");

  const list = document.createElement("div");
  list.id = "news-list";
  list.className = "news-list";
  overlay.append(list);
  document.getElementById("app")!.append(overlay);

  let loaded: NewsEntry[] | null = null;
  let loading = false;

  function renderLoading() {
    const state = document.createElement("div");
    state.className = "news-state";
    state.setAttribute("role", "status");
    const heading = document.createElement("h2");
    heading.textContent = "LOADING NEWS";
    const text = document.createElement("p");
    text.textContent = "Fetching the latest Counter-Strike 2 updates...";
    state.append(heading, text);
    list.replaceChildren(state);
  }

  function renderError(message: string) {
    const state = document.createElement("div");
    state.className = "news-state";
    state.setAttribute("role", "status");
    const heading = document.createElement("h2");
    heading.textContent = "NEWS UNAVAILABLE";
    const text = document.createElement("p");
    text.textContent = message;
    const actions = document.createElement("div");
    actions.className = "news-state-actions";

    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "RETRY";
    retry.onclick = () => void fetchNews(true);

    const external = document.createElement("a");
    external.href = NEWS_SITE_URL;
    external.target = "_blank";
    external.rel = "noopener noreferrer";
    external.textContent = "COUNTER-STRIKE.NET";

    actions.append(retry, external);
    state.append(heading, text, actions);
    list.replaceChildren(state);
  }

  function renderEntries(entries: NewsEntry[]) {
    if (!entries.length) {
      renderError("No Counter-Strike news entries were returned.");
      return;
    }
    list.replaceChildren(...entries.map((entry, index) => createNewsCard(entry, index)));
  }

  async function fetchNews(force = false) {
    if (loading) return;
    if (loaded && !force) {
      renderEntries(loaded);
      return;
    }
    loading = true;
    renderLoading();
    try {
      const response = await fetch("/api/news", {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      const contentType = response.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) {
        throw new Error(
          "News requires the CS2GO server endpoint. Run bun run dev or visit counter-strike.net directly.",
        );
      }
      const data = (await response.json()) as { items?: unknown; error?: unknown };
      if (!response.ok) {
        throw new Error(
          typeof data.error === "string" && data.error
            ? data.error
            : "Counter-Strike news could not be loaded right now.",
        );
      }
      const items = Array.isArray(data.items) ? data.items.filter(validNewsEntry) : [];
      loaded = items;
      renderEntries(items);
    } catch (error) {
      renderError(
        error instanceof Error
          ? error.message
          : "Counter-Strike news could not be loaded right now.",
      );
    } finally {
      loading = false;
    }
  }

  function open() {
    overlay.classList.remove("hidden");
    void fetchNews();
  }

  function close() {
    if (overlay.classList.contains("hidden")) return;
    overlay.classList.add("hidden");
  }

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || overlay.classList.contains("hidden")) return;
    event.stopPropagation();
    close();
    document.getElementById("news-button")?.focus();
  });

  document.getElementById("news-button")!.onclick = open;

  return { open, close };
}
