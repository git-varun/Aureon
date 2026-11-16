import {defineConfig} from '@playwright/test';
import {existsSync} from 'node:fs';
const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
export default defineConfig({
    testDir: './tests', testMatch: 'asset-ai.spec.js', fullyParallel: false,
    timeout: 30000, reporter: 'list',
    use: {baseURL: 'http://127.0.0.1:3109', headless: true, launchOptions: {executablePath: chrome}},
    webServer: {command: 'bun --bun node_modules/vite/bin/vite.js --host 127.0.0.1 --port 3109', url: 'http://127.0.0.1:3109', reuseExistingServer: false},
});
