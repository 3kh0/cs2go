/// <reference lib="webworker" />
// Worker-only replacements for three.js loaders that need DOM images. Import
// before any loader runs. Main-thread code keeps the stock implementations.
import * as T from "three";

// TextureLoader uses <img>. An ImageBitmap decoded upside down with no
// premultiplication or colour conversion uploads the same texels that
// TextureLoader's default flipY=true image upload produces.
T.TextureLoader.prototype.load = function (url, onLoad, _onProgress, onError) {
  // The bitmap stands in for the HTMLImageElement the stock loader would give.
  const texture = new T.Texture() as T.Texture<HTMLImageElement>;
  const loader = new T.ImageBitmapLoader(this.manager);
  loader.setCrossOrigin(this.crossOrigin);
  loader.setRequestHeader(this.requestHeader);
  loader.setPath(this.path);
  loader.setOptions({
    imageOrientation: "flipY",
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  loader.load(
    url,
    (bitmap) => {
      texture.image = bitmap as unknown as HTMLImageElement;
      texture.flipY = false;
      texture.needsUpdate = true;
      onLoad?.(texture);
    },
    undefined,
    onError,
  );
  return texture;
};
