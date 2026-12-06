const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
  testDir:'./e2e', timeout:60000, retries:0,
  use:{baseURL:process.env.TEST_UI_URL || 'http://localhost:3100',
    launchOptions:{executablePath:process.env.CHROMIUM_PATH || undefined}},
});
