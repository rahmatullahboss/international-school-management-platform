import { defineConfig } from '@playwright/test';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';

// Every invocation owns its loopback servers. Do not reuse a preview from
// another worktree or a timed-out run on a shared development workstation.
async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = address.port;
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

const portKeys = [
  'SCHOOL_BROWSER_API_PORT',
  'SCHOOL_BROWSER_WEB_PORT',
  'SCHOOL_BROWSER_INSPECTOR_PORT',
];
const ports = [];
for (const key of portKeys) {
  let port = process.env[key] === undefined ? undefined : Number(process.env[key]);
  if (port === undefined) {
    do {
      port = await freePort();
    } while (ports.includes(port));
  }
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || ports.includes(port)) {
    throw new Error('Invalid or duplicate platform browser fixture port: ' + key);
  }
  ports.push(port);
  process.env[key] = String(port);
}
const [apiPort, webPort, inspectorPort] = ports;
const apiUrl = 'http://127.0.0.1:' + apiPort;
const webUrl = 'http://127.0.0.1:' + webPort;
// Synthetic local-only signing material, never a production credential.
const fixtureSecret = randomBytes(32).toString('hex');

export default defineConfig({
  tsconfig: './tsconfig.playwright.json',
  testDir: './tests/browser',
  fullyParallel: false,
  retries: process.env.CI ? 2 : 0,
  use: {
    baseURL: webUrl,
    trace: 'on-first-retry',
  },
  webServer: [
    {
      command:
        'node node_modules/wrangler/bin/wrangler.js dev tests/browser/platform-api-e2e-worker.ts --config apps/platform-api/wrangler.jsonc --ip 127.0.0.1 --port ' +
        apiPort +
        ' --inspector-port ' +
        inspectorPort +
        ' --var PILOT_SESSION_SECRET:' +
        fixtureSecret,
      url: apiUrl + '/health',
      reuseExistingServer: false,
    },
    {
      command:
        'node node_modules/vite/bin/vite.js preview apps/platform-web --host 127.0.0.1 --port ' +
        webPort +
        ' --strictPort',
      url: webUrl,
      reuseExistingServer: false,
    },
  ],
});
