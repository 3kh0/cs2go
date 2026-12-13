import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "/Users/sh/Documents/GitHub/cs2go/apps/game/tests",
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  use: {
    baseURL: "http://localhost:5173",
    viewport: { width: 1440, height: 900 },
    channel: "chromium",
    storageState: {
      cookies: [],
      origins: [
        {
          origin: "http://localhost:5173",
          localStorage: [{ name: "cs2go-welcomed", value: "true" }],
        },
      ],
    },
  },
  webServer: [
    {
      command: "bun ../server/tests/browser-server.ts",
      url: "http://127.0.0.1:3002/healthz",
      env: { PORT: "3002", ALLOWED_ORIGINS: "http://localhost:5173,http://127.0.0.1:5183" },
      reuseExistingServer: false,
    },
  ],
});
