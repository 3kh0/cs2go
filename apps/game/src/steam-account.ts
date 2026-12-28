import { loadAgentCatalog } from "./agent-roster";
import type { CaseMenu } from "./case-menu";
import { loadGloveCatalog } from "./gloves";
import { matchesSearch, rarityColors, toolbarIcon } from "./inventory-search";
import { loadMusicKits } from "./music-kits";
import type { SkinMenu } from "./skin-menu";
import { skinCatalog } from "./skins";
import { translateSteamItem, type SteamItem } from "./steam-inventory";
import { setPlayerProfile, type SteamProfile } from "./player-profile";
import "./steam-account.css";
import { importSteamInventory } from "../steam-inventory-data.mjs";

export function setupSteamAccount(skins: SkinMenu, cases: CaseMenu) {
  const overlay = document.createElement("section");
  overlay.id = "steam-account";
  overlay.setAttribute("aria-label", "Steam sync");
  overlay.innerHTML = `<p id="steam-status" role="status" aria-live="polite"></p>`;
  document.querySelector("#skin-menu .inventory-toolbar")!.after(overlay);
  const actions = document.createElement("div");
  actions.className = "steam-account-actions";
  actions.innerHTML = `<button id="steam-sync" type="button">${toolbarIcon("steam_logo_white")}<span>SYNC WITH STEAM</span></button><button id="steam-import-open" type="button" hidden>IMPORT FILE</button><button id="steam-logout" type="button" hidden>SIGN OUT</button>`;
  document.querySelector("#skin-menu .inventory-actions")!.prepend(actions);
  const importer = document.createElement("section");
  importer.id = "steam-import";
  importer.className = "popup-overlay hidden";
  importer.setAttribute("role", "dialog");
  importer.setAttribute("aria-modal", "true");
  importer.setAttribute("aria-labelledby", "steam-import-title");
  importer.innerHTML = `<div class="home-popup"><h2 id="steam-import-title">IMPORT INVENTORY</h2><p>Open your Steam inventory, save the page as a file, then choose that file here. It is read on this device and never uploaded.</p><p class="steam-import-note">If the file says <b>more_items</b>, open the page again with <b>start_assetid</b> set to its <b>last_assetid</b>, save that too, and choose all the files together.</p><input id="steam-local-file" type="file" accept=".json,application/json" multiple hidden><div class="home-popup-actions"><a id="steam-local-open" target="_blank" rel="noopener noreferrer">OPEN STEAM INVENTORY</a><button id="steam-local-choose" type="button">CHOOSE FILES</button><button id="steam-import-close" type="button">CLOSE</button></div></div>`;
  document.getElementById("app")!.append(importer);
  const steamGrid = document.createElement("div");
  steamGrid.id = "steam-items";
  steamGrid.setAttribute("aria-label", "Owned Steam items");
  document.getElementById("skin-grid")!.append(steamGrid);
  const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const status = el("steam-status");
  let profile: SteamProfile | null = null;
  let busy = false;
  let items: SteamItem[] = [];
  /** What this game has no counterpart for, only shown. */
  let others: SteamItem[] = [];
  let reportedTotal = 0;
  let store = false;
  let filter = "all";
  let applied = 0;
  let retryUntil = 0;
  let retryTimer = 0;
  try {
    const saved = Number(sessionStorage.getItem("cs2go-steam-sync-retry"));
    if (Number.isFinite(saved) && saved > Date.now() && saved < Date.now() + 86400000) {
      retryUntil = saved;
      retryTimer = window.setTimeout(controls, saved - Date.now() + 50);
    }
  } catch {}
  const cacheKey = "cs2go-steam-inventory";
  function saveSnapshot(data: { items: SteamItem[]; reportedTotal: number; syncedAt: number }) {
    try {
      const value = JSON.stringify({ steamId: profile!.steamId, ...data });
      if (value.length < 4000000) localStorage.setItem(cacheKey, value);
    } catch {
      /* Storage may be unavailable or full; the in-memory view remains usable. */
    }
  }
  function restoreSnapshot() {
    try {
      const data = JSON.parse(localStorage.getItem(cacheKey) || "null");
      if (
        (profile && data?.steamId !== profile.steamId) ||
        !Array.isArray(data.items) ||
        data.items.length > 100000 ||
        !Number.isFinite(data.syncedAt) ||
        !data.items.every(
          (item: SteamItem) =>
            typeof item.assetId === "string" &&
            typeof item.name === "string" &&
            typeof item.weaponName === "string" &&
            typeof item.finish === "string",
        )
      )
        return null;
      return data;
    } catch {
      return null;
    }
  }
  function cooldown(seconds: number) {
    retryUntil = Date.now() + seconds * 1000;
    try {
      sessionStorage.setItem("cs2go-steam-sync-retry", String(retryUntil));
    } catch {}
    window.clearTimeout(retryTimer);
    retryTimer = window.setTimeout(controls, seconds * 1000 + 50);
  }
  function controls() {
    el("steam-logout").hidden = !profile;
    el<HTMLButtonElement>("steam-sync").disabled = busy || (!!profile && Date.now() < retryUntil);
    el("steam-import-open").hidden = !profile;
    if (!profile) showImporter(false);
    el<HTMLButtonElement>("steam-local-choose").disabled = busy;
    if (profile)
      el<HTMLAnchorElement>("steam-local-open").href =
        `https://steamcommunity.com/inventory/${profile.steamId}/730/2?l=english&count=2000`;
    el<HTMLButtonElement>("steam-logout").disabled = busy;
  }
  async function api(action: string, method = "GET") {
    const response = await fetch(`/api/steam?action=${action}`, {
      method,
      credentials: "same-origin",
      cache: "no-store",
    });
    const type = response.headers.get("content-type") || "";
    if (!type.includes("application/json"))
      throw new Error(
        "Steam login needs a server endpoint. Run bun run dev or configure the deployed Steam endpoint.",
      );
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 429 && action === "sync") {
        const seconds = Number(response.headers.get("Retry-After") || data.retryAfter || 120);
        cooldown(Number.isFinite(seconds) ? Math.max(1, Math.min(86400, seconds)) : 120);
      }
      if (response.status === 401) {
        profile = null;
        setPlayerProfile(null);
      }
      throw new Error(
        (data.error || "Steam could not be reached.") +
          (response.status === 429 && action === "sync"
            ? ` Retry in ${Math.ceil((retryUntil - Date.now()) / 1000)} seconds.`
            : ""),
      );
    }
    return data;
  }
  /** Turns the Steam items into the game's own; returns how many have a counterpart. */
  async function apply(next: SteamItem[]) {
    const version = ++applied;
    const [skinList, gloves, agents, { kits }] = next.length
      ? await Promise.all([skinCatalog(), loadGloveCatalog(), loadAgentCatalog(), loadMusicKits()])
      : [[], [], [], { kits: [] }];
    if (version !== applied) return 0;
    const catalogs = { skins: skinList, gloves, agents, kits };
    const found = next.map((item) => ({ item, match: translateSteamItem(item, catalogs) }));
    items = next;
    others = found.flatMap(({ item, match }) => (match ? [] : [item]));
    cases.setSteam(
      found.flatMap(({ item: { assetId: asset }, match }) =>
        match?.kind === "container" ? [{ asset, type: match.type, of: match.of }] : [],
      ),
      found.flatMap(({ item: { assetId: asset }, match }) =>
        match?.kind === "cosmetic" ? [{ ...match.cosmetic, asset }] : [],
      ),
    );
    // Steam lists the newest first
    const saved = await skins.setSteam(
      found
        .toReversed()
        .flatMap(({ item: { assetId: steam }, match }) =>
          match?.kind === "skin" ? [{ weapon: match.weapon, ...match.choice, steam }] : [],
        ),
    );
    if (!saved && next.length)
      throw new Error("Browser storage is full, so these items last until you leave.");
    return items.length - others.length;
  }
  const summary = (ready: number) =>
    `${items.length} Steam items synced, ${ready} ready to use.${reportedTotal > items.length ? ` Steam lists ${reportedTotal} in total and does not share the rest.` : ""}`;
  function renderItems() {
    const query = el<HTMLInputElement>("skin-search").value;
    const sort = el<HTMLSelectElement>("inventory-sort").value;
    const visible =
      store || filter !== "all"
        ? []
        : others.filter((item) => matchesSearch(`${item.name} ${item.type ?? ""}`, query));
    if (sort !== "newest") {
      const rank = (item: SteamItem) =>
        sort === "quality" ? rarityColors.indexOf(item.color?.toLowerCase() ?? "") : 0;
      const group = (item: SteamItem) => (sort === "type" ? (item.type ?? "") : "");
      visible.sort(
        (a, b) =>
          rank(b) - rank(a) || group(a).localeCompare(group(b)) || a.name.localeCompare(b.name),
      );
    }
    steamGrid.replaceChildren(
      ...visible.map((item) => {
        const card = document.createElement("div");
        card.className = "steam-item inventory-tile";
        card.dataset.steamAsset = item.assetId;
        card.dataset.name = item.name;
        card.style.setProperty(
          "--item-rarity",
          /^#[0-9a-f]{6}$/i.test(item.color ?? "") ? item.color! : "#b0c3d9",
        );
        card.title = [item.name, item.type, item.rarity].filter(Boolean).join("\n");
        const art = document.createElement("div");
        art.className = "inventory-item-art";
        if (item.image) {
          const image = document.createElement("img");
          image.src = item.image;
          image.loading = "lazy";
          image.alt = "";
          image.referrerPolicy = "no-referrer";
          art.append(image);
        }
        const name = document.createElement("b");
        name.textContent = item.weaponName ? item.name.split(" | ")[0] : item.name;
        const detail = document.createElement("span");
        detail.textContent = item.finish || item.type || item.rarity || "";
        card.append(art, name, detail);
        return card;
      }),
    );
    el("inventory-count").textContent =
      `${el("skin-grid").querySelectorAll(".inventory-tile").length} items`;
    const empty = el("skin-grid").firstChild;
    if (visible.length && empty?.nodeType === Node.TEXT_NODE) empty.remove();
  }
  document.addEventListener("cs2go-inventory-render", (event) => {
    const state = (event as CustomEvent<{ store: boolean; filter: string }>).detail;
    store = state.store;
    filter = state.filter;
    el("skin-grid").append(steamGrid);
    renderItems();
  });
  async function sync() {
    if (busy || !profile || Date.now() < retryUntil) return;
    busy = true;
    controls();
    status.textContent = "Syncing your CS2 inventory...";
    try {
      const data = await api("sync", "POST");
      reportedTotal = data.reportedTotal;
      saveSnapshot(data);
      const ready = await apply(data.items);
      status.textContent = items.length ? summary(ready) : "Your public CS2 inventory is empty.";
    } catch (error) {
      status.textContent =
        (error instanceof Error ? error.message : "Steam sync failed. Try again later.") +
        (items.length ? " Showing your last successful inventory." : "");
    } finally {
      busy = false;
      controls();
    }
  }
  el<HTMLInputElement>("steam-local-file").onchange = async (event) => {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files || [])];
    if (busy || !profile || !files.length) return;
    showImporter(false);
    busy = true;
    controls();
    try {
      if (files.length > 50 || files.reduce((sum, file) => sum + file.size, 0) > 25000000)
        throw new Error("Choose up to 50 JSON pages, totaling no more than 25 MB.");
      const pages = await Promise.all(files.map(async (file) => JSON.parse(await file.text())));
      const data = importSteamInventory(
        pages.flatMap((page) => (Array.isArray(page) ? page : [page])),
      );
      reportedTotal = data.reportedTotal;
      saveSnapshot(data);
      status.textContent = summary(await apply(data.items));
    } catch (error) {
      status.textContent =
        error instanceof Error ? error.message : "Inventory JSON could not be imported.";
    } finally {
      input.value = "";
      busy = false;
      controls();
    }
  };
  function showImporter(open: boolean) {
    if (importer.classList.contains("hidden") !== open) return;
    importer.classList.toggle("hidden", !open);
    importer.inert = !open;
    el("skin-menu").inert = open;
    if (open) el("steam-local-open").focus();
    else if (!el("steam-import-open").hidden) el("steam-import-open").focus();
  }
  el("steam-import-open").onclick = () => showImporter(true);
  el("steam-import-close").onclick = () => showImporter(false);
  el("steam-local-choose").onclick = () => el("steam-local-file").click();
  importer.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      showImporter(false);
    } else if (event.key === "Tab") {
      event.preventDefault();
      const controls = [...importer.querySelectorAll<HTMLElement>("a, button:not(:disabled)")];
      const step = event.shiftKey ? -1 : 1;
      const at = controls.indexOf(document.activeElement as HTMLElement);
      controls[(at + step + controls.length) % controls.length].focus();
    }
  });
  const open = () => {
    if (el("skin-menu").classList.contains("hidden")) el("skins-button").click();
    el("steam-sync").focus();
  };
  el("steam-account-button").onclick = open;
  el("steam-sync").onclick = () => {
    if (profile) void sync();
    else signIn();
  };
  el("steam-logout").onclick = async () => {
    if (busy) return;
    busy = true;
    controls();
    try {
      await api("logout", "POST");
      profile = null;
      try {
        localStorage.removeItem(cacheKey);
      } catch {}
      setPlayerProfile(null);
      await apply([]);
      status.textContent = "Signed out. Your Steam items are gone; equipped finishes stay.";
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Sign out failed.";
    } finally {
      busy = false;
      controls();
    }
  };
  let popup: Window | null = null;
  let popupTimer = 0;
  const finishSignIn = (result: string) => {
    window.clearInterval(popupTimer);
    popup?.close();
    popup = null;
    void refreshSession(result);
  };
  window.addEventListener("message", (event) => {
    if (
      event.origin !== location.origin ||
      !popup ||
      event.source !== popup ||
      event.data?.type !== "cs2go-steam-auth"
    )
      return;
    finishSignIn(event.data.result === "connected" ? "connected" : "failed");
  });
  const signIn = () => {
    if (popup && !popup.closed) {
      popup.focus();
      return;
    }
    popup = window.open(
      "/api/steam?action=login&popup=1",
      "cs2go-steam-login",
      `popup,width=720,height=800,left=${Math.round(window.screenX + (window.outerWidth - 720) / 2)},top=${Math.round(window.screenY + (window.outerHeight - 800) / 2)}`,
    );
    if (!popup) {
      status.textContent = "Allow popups for this site, then try signing in again.";
      return;
    }
    status.textContent = "Complete Steam sign-in in the popup window.";
    const deadline = Date.now() + 600000;
    popupTimer = window.setInterval(() => {
      let result: string | null = null;
      try {
        if (popup && popup.location.origin === location.origin)
          result = new URL(popup.location.href).searchParams.get("steam");
      } catch {
        // Steam's page is cross-origin; wait for its verified callback to return here.
      }
      if (!result && popup && !popup.closed && Date.now() < deadline) return;
      finishSignIn(result ?? "cancelled");
    }, 250);
  };
  async function refreshSession(result: string | null) {
    const message = (error: unknown) =>
      error instanceof Error ? error.message : "Steam is unavailable. Local play is ready.";
    let failure = "";
    try {
      profile = (await api("session")).profile;
      setPlayerProfile(profile);
    } catch (error) {
      failure = message(error);
    }
    try {
      controls();
      // a lapsed sign-in keeps the items; signing out removes them
      const saved = restoreSnapshot();
      if (saved) {
        reportedTotal = saved.reportedTotal;
        const ready = await apply(saved.items);
        if (profile) status.textContent = summary(ready);
      }
      if (failure) status.textContent = failure;
      else if (profile) {
        if (!saved || Date.now() - saved.syncedAt > 600000) await sync();
      } else
        status.textContent =
          result === "failed" || result === "cancelled"
            ? "Steam sign-in was cancelled or could not be verified. Please try again."
            : "";
    } catch (error) {
      status.textContent = failure || message(error);
    }
    if (result) open();
  }
  controls();
  const url = new URL(location.href);
  const result = url.searchParams.get("steam");
  if (result) {
    url.searchParams.delete("steam");
    history.replaceState(null, "", url);
  }
  void refreshSession(result);
}
