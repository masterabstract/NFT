import { defineConfig } from "@playwright/test";

/**
 * Tests de bout en bout dans un vrai navigateur, sur l'ENVIRONNEMENT DE DEMONSTRATION LOCAL.
 * Prerequis : `anvil` lance, site construit avec la config locale (`npm run local:up` puis `npm run build`).
 * Lancement : `npm run test:e2e`
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: "http://localhost:3000",
    viewport: { width: 1280, height: 1000 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
  webServer: {
    command: "npm run start",
    url: "http://localhost:3000",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
