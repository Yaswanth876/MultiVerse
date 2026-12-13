import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://localhost:5173",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          args: ["--autoplay-policy=no-user-gesture-required"],
        },
      },
    },
  ],
  webServer: [
    {
      command: "npx tsx e2e/start-server.ts",
      url: "http://127.0.0.1:5000/health",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command:
        "npm run build -w client && npx vite preview client --config client/vite.config.ts --host 127.0.0.1 --port 5173 --strictPort",
      url: "http://localhost:5173",
      reuseExistingServer: false,
      env: {
        ...process.env,
        VITE_API_URL: "http://localhost:5000",
        VITE_SOCKET_URL: "http://localhost:5000",
        VITE_STORAGE_DRIVER: "local",
        VITE_MAX_UPLOAD_MB: "50",
      },
      timeout: 60_000,
    },
  ],
});
