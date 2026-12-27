import { defineConfig } from "vite";
import { buildAssets } from "../../scripts/build-assets.mjs";
import { newsFeedPlugin } from "./news-feed.mjs";
import { steamAuthPlugin } from "./steam-auth.mjs";

export default defineConfig({
  publicDir: "../../packages/assets/public",
  envDir: "../..",
  plugins: [buildAssets(), steamAuthPlugin(), newsFeedPlugin()],
  build: {
    // Three.js changes rarely; a separate chunk stays cached across game deploys.
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: "three", test: /node_modules[\\/]three/ }] } },
    },
    chunkSizeWarningLimit: 700,
  },
});
