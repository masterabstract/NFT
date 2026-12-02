import { defineConfig } from "@playwright/test";

/** Tests du mode Mainnet lecture seule (aucune remise a zero de chaine : rien n'est ecrit). */
export default defineConfig({
  testDir: "./e2e-readonly",
  timeout: 90_000,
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
