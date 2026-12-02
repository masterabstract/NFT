import { defineConfig } from "vitest/config";

// Vitest ne lance que les tests unitaires. Les tests navigateur (e2e/) sont lances par Playwright.
export default defineConfig({
  test: { include: ["src/**/*.test.ts"] },
});
