import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: /.*\.e2e\.test\.ts/,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:5510",
    viewport: { width: 1280, height: 900 },
    locale: "en-US",
    timezoneId: "UTC",
    colorScheme: "light",
    reducedMotion: "reduce",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  expect: { toHaveScreenshot: { animations: "disabled" } },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm start -- --env=e2e",
    env: {
      FIREBASE_COMPILER_CONFIG: JSON.stringify({
        apiKey: "e2e-test-key",
        authDomain: "easyeyes-e2e.firebaseapp.com",
        databaseURL: "https://easyeyes-e2e.firebaseio.com",
        projectId: "easyeyes-e2e",
        appId: "e2e-test-app",
      }),
    },
    url: "http://127.0.0.1:5510/compiler/",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
