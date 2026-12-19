import { defineConfig } from "@playwright/test";

// One tuner, so one test at a time.
export default defineConfig({
  testDir: "test",
  workers: 1,
  timeout: 120_000,
  reporter: "list",
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:18080",
    channel: process.env.CHANNEL ?? "msedge",
    launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
  },
});
