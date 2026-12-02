import { defineConfig } from "@playwright/test";

/** Repetition generale du mode Mainnet REEL, sur une chaine locale (voir e2e-mainnet/rehearsal.sh). */
export default defineConfig({
  testDir: "./e2e-mainnet",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3000",
    viewport: { width: 1280, height: 1000 },
    screenshot: "only-on-failure",
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
  webServer: { command: "npm run start", url: "http://localhost:3000", reuseExistingServer: true, timeout: 120_000 },
});
