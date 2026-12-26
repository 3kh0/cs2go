import type { MapId } from "@cs2go/protocol";
import { assetUrl } from "./asset-url";

// loadingscreen_title_*; CS2 ships no titles for Cache
const slides: Record<MapId, string[]> = {
  dust2: ["Dust II", "Mid", "Bomb Site A", "Bomb Site B"],
  mirage: ["Mirage", "Bomb Site A", "Bomb Site B", "Sniper's Window", "Palace"],
  vertigo: ["Vertigo", "Bomb Site A", "Bomb Site B", "Mid", "T Spawn"],
  nuke: ["Nuke", "Bomb Site A", "Bomb Site B", "Ramp", "Garage"],
  inferno: ["Inferno", "Bomb Site A", "Bomb Site B", "Banana", "Church"],
  cache: ["", "", "", "", ""],
};
const SLIDE_SECONDS = 4;

/** CS2's loading slideshow: a random first image, then the rest in order. */
export function openLoadingSlides(root: HTMLElement, map: MapId) {
  const titles = slides[map];
  const start = Math.floor(Math.random() * titles.length);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hiding: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let current: HTMLElement | undefined;
  const load = async (index: number) => {
    const slide = document.createElement("div");
    slide.className = "match-loading-slide";
    slide.dataset.slide = String(index);
    const image = new Image();
    image.alt = "";
    image.src = assetUrl(`/ui/loading/${map}-${index}.webp`);
    const title = document.createElement("span");
    title.textContent = titles[index];
    slide.append(image, title);
    try {
      await image.decode();
    } catch {
      return undefined;
    }
    return slide;
  };
  const show = (slide: HTMLElement) => {
    const previous = current;
    current = slide;
    slide.classList.add(previous ? "show" : "show-first");
    // the next image has to cover this one before it goes
    root.append(slide);
    hiding = setTimeout(() => previous?.remove(), 250);
  };
  void (async () => {
    for (let step = 0, failed = 0; !closed && failed < titles.length; step++) {
      const next = load((start + step) % titles.length);
      if (current)
        await new Promise((resolve) => (timer = setTimeout(resolve, SLIDE_SECONDS * 1000)));
      const slide = await next;
      if (closed) return;
      if (slide) {
        failed = 0;
        show(slide);
      } else failed++;
    }
  })();
  return () => {
    closed = true;
    clearTimeout(timer);
    clearTimeout(hiding);
  };
}
