import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  use: {
    baseURL: "http://localhost:1420",
    channel: process.env.CI ? "chromium" : "chrome",
  },
  webServer: { command: "npm run dev", url: "http://localhost:1420" },
});
