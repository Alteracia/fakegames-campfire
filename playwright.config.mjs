import { defineConfig } from '@playwright/test'

const baseURL = process.env.CAMPFIRE_URL || 'http://127.0.0.1:5182'
export default defineConfig({
  testDir: 'tests',
  timeout: 120000,
  workers: 1,
  use: { baseURL, viewport: { width: 720, height: 450 } },
  webServer: process.env.CAMPFIRE_URL
    ? undefined
    : {
        command: 'npm run dev -- --host 127.0.0.1 --port 5182 --strictPort',
        url: baseURL,
      },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium', launchOptions: { args: ['--enable-unsafe-swiftshader'] } },
    },
    {
      name: 'firefox',
      use: {
        browserName: 'firefox',
        launchOptions: { firefoxUserPrefs: { 'webgl.force-enabled': true } },
      },
    },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
})
