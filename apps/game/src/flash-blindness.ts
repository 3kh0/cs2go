// how much of the live view a flash still hides once this many seconds of it are left
const CLEARING = 1.2;
const AFTERIMAGE_WIDTH = 960;

// the overlay for `left` seconds out of a flash that started at `peak`: `cover` hides the live view, and
// `white` is how much of the cover is white rather than the frozen view under it
export function flashCover(left: number, peak: number) {
  if (left <= 0 || peak <= 0) return { cover: 0, white: 0 };
  return {
    cover: Math.min(1, left / CLEARING),
    white: Math.min(1, left / (peak * 0.6)) ** 1.5,
  };
}

// a flashed player's view: white that clears to a still of what they saw, which then clears to the game
export class FlashBlindness {
  private overlay?: HTMLDivElement;
  private still?: HTMLCanvasElement;
  private white?: HTMLDivElement;
  private left = 0;
  private peak = 0;
  private pending = false;

  update(left: number) {
    if (left > this.left + 0.05) {
      this.peak = left;
      this.pending = true;
    }
    this.left = left;
    if (left <= 0 && !this.overlay) return;
    if (!this.overlay) {
      const fill = "position:absolute;inset:0;width:100%;height:100%;";
      this.overlay = document.createElement("div");
      this.overlay.id = "flash-blindness";
      this.overlay.style.cssText =
        "position:fixed;inset:0;pointer-events:none;z-index:15;opacity:0";
      this.still = document.createElement("canvas");
      this.still.style.cssText = fill;
      this.white = document.createElement("div");
      this.white.style.cssText = `${fill}background:white`;
      this.overlay.append(this.still, this.white);
      document.getElementById("app")!.append(this.overlay);
    }
    const { cover, white } = flashCover(left, this.peak);
    this.overlay.style.opacity = String(cover);
    this.white!.style.opacity = String(white);
  }

  // copies the frame just drawn, once per flash; call before the browser presents it
  capture(source: HTMLCanvasElement) {
    if (!this.pending || !this.still) return;
    this.pending = false;
    const scale = Math.min(1, AFTERIMAGE_WIDTH / source.width);
    this.still.width = Math.max(1, Math.round(source.width * scale));
    this.still.height = Math.max(1, Math.round(source.height * scale));
    this.still.getContext("2d")?.drawImage(source, 0, 0, this.still.width, this.still.height);
  }

  clear() {
    this.left = this.peak = 0;
    this.pending = false;
    if (this.overlay) this.overlay.style.opacity = "0";
  }
}
