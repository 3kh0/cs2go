import { reportLoadingAsset } from "./loading";
/** Only bundled asset paths move to the CDN; authenticated APIs remain same-origin. */
const urls: Record<string, string> = JSON.parse(import.meta.env.VITE_ASSET_URLS ?? "{}");
const topFolder = (path: string) => path.split("/", 2)[1];
const folders = new Set(Object.keys(urls).map(topFolder));
export function assetUrl(path: string): string {
  if (!folders.has(topFolder(path))) return path;
  const url = urls[path];
  if (!url) throw new Error(`Asset missing from manifest: ${path}`);
  return url;
}
export function assetFetch(path: string, init?: RequestInit) {
  reportLoadingAsset(path);
  return fetch(assetUrl(path), init);
}
