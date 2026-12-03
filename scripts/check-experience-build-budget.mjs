import { access, readFile, readdir, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDirectory = path.join(repositoryRoot, 'apps/platform-web/dist');
const assetsDirectory = path.join(distDirectory, 'assets');
const indexPath = path.join(distDirectory, 'index.html');
const budgets = Object.freeze({
  initialJavascriptBytes: 250_000,
  initialCssBytes: 50_000,
  // Main 05e851a already shipped 590057 JS / 109820 CSS bytes.
  // Basic V1 retains those workflows and adds management reads/navigation.
  // Keep the initial guard and additionally cap actual per-route dependency transfer.
  // A separate lazy public marketing route adds bilingual copy and scoped styles.
  // Preserve initial/management limits; additionally cap the public route closure.
  totalJavascriptBytes: 650_000,
  totalCssBytes: 140_000,
  publicRouteJavascriptBytes: 240_000,
  publicRouteCssBytes: 40_000,
  publicRouteGzipJavascriptBytes: 80_000,
  publicRouteGzipCssBytes: 12_000,
  basicRouteJavascriptBytes: 310_000,
  basicRouteCssBytes: 45_000,
  basicRouteGzipJavascriptBytes: 95_000,
  basicRouteGzipCssBytes: 12_000,
});
const requiredPwaFiles = [
  'manifest.webmanifest',
  'offline.html',
  'sw.js',
  'icons/school-platform-192.svg',
  'icons/school-platform-512.svg',
];

async function assetEntries() {
  const entries = await readdir(assetsDirectory, { withFileTypes: true });
  return entries.filter((entry) => entry.isFile());
}

async function totalBytesForExtension(entries, extension) {
  let total = 0;
  for (const entry of entries) {
    if (path.extname(entry.name) !== extension) continue;
    total += (await stat(path.join(assetsDirectory, entry.name))).size;
  }
  return total;
}

function initialAssetNames(indexHtml, extension) {
  const matches = indexHtml.matchAll(/(?:src|href)=["']\/?(assets\/[^"']+)["']/gu);
  return [...matches]
    .map((match) => match[1])
    .filter((assetPath) => path.extname(assetPath) === extension)
    .map((assetPath) => path.basename(assetPath));
}

async function bytesForAssetNames(names) {
  let total = 0;
  for (const name of new Set(names)) {
    total += (await stat(path.join(assetsDirectory, name))).size;
  }
  return total;
}

const [entries, indexHtml] = await Promise.all([
  assetEntries(),
  readFile(indexPath, 'utf8'),
  ...requiredPwaFiles.map((file) => access(path.join(distDirectory, file))),
]);

const [totalJavascriptBytes, totalCssBytes, initialJavascriptBytes, initialCssBytes] =
  await Promise.all([
    totalBytesForExtension(entries, '.js'),
    totalBytesForExtension(entries, '.css'),
    bytesForAssetNames(initialAssetNames(indexHtml, '.js')),
    bytesForAssetNames(initialAssetNames(indexHtml, '.css')),
  ]);

const manifest = JSON.parse(
  await readFile(path.join(distDirectory, '.vite/manifest.json'), 'utf8'),
);
const expectedBasicRoutes = [
  'basic-staff-attendance',
  'basic-expenses',
  'basic-student-lifecycle',
  'basic-timetable',
  'basic-exam-marks',
  'basic-staff',
  'basic-daily-attendance',
  'basic-exams',
  'basic-school-setup',
  'basic-finance-setup',
  'basic-fee-demands',
  'basic-cash-counter',
  'basic-office-students',
];
const entryKey = Object.keys(manifest).find(
  (key) => manifest[key].isEntry && key.endsWith('index.html'),
);
const portalKey = Object.keys(manifest).find((key) => key.endsWith('/production-basic-portal.tsx'));
if (!entryKey || !portalKey) throw Error('Missing manifest entry or Basic portal');
function closure(keys) {
  const visited = new Set(),
    files = new Set();
  function visit(key) {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    if (!chunk) throw Error('Missing manifest chunk ' + key);
    files.add(chunk.file);
    for (const css of chunk.css ?? []) files.add(css);
    for (const dependency of chunk.imports ?? []) visit(dependency);
  }
  for (const key of keys) visit(key);
  return files;
}
async function routeMetrics(keys) {
  const result = { javascriptBytes: 0, cssBytes: 0, gzipJavascriptBytes: 0, gzipCssBytes: 0 };
  for (const file of closure(keys)) {
    if (!file.endsWith('.js') && !file.endsWith('.css')) continue;
    const contents = await readFile(path.join(distDirectory, file));
    const gzipBytes = gzipSync(contents).length;
    if (file.endsWith('.js')) {
      result.javascriptBytes += contents.length;
      result.gzipJavascriptBytes += gzipBytes;
    } else {
      result.cssBytes += contents.length;
      result.gzipCssBytes += gzipBytes;
    }
  }
  return result;
}
const basicRoutes = {};
basicRoutes.dashboard = await routeMetrics([entryKey, portalKey]);
for (const name of expectedBasicRoutes) {
  const key = Object.keys(manifest).find((k) => k.endsWith('/' + name + '.tsx'));
  // The shell's finance snapshot currently shares the expense module; static
  // imports of that module are included in the portal closure already.
  if (!key && name !== 'basic-expenses') throw Error('Missing lazy route ' + name);
  basicRoutes[name] = await routeMetrics([entryKey, portalKey, ...(key ? [key] : [])]);
}
const marketingKey = Object.keys(manifest).find((key) => key.endsWith('/marketing-landing.tsx'));
if (!marketingKey) throw Error('Missing public marketing route');
const publicRoute = await routeMetrics([entryKey, marketingKey]);
// Basic V1 owner decision: performance budgets are advisory until optimization resumes.
// Missing build artifacts and invalid manifests still fail the command.
const enforceBudgets = process.argv.includes('--strict');
const violations = [];
for (const [field, limit] of [
  ['javascriptBytes', budgets.publicRouteJavascriptBytes],
  ['cssBytes', budgets.publicRouteCssBytes],
  ['gzipJavascriptBytes', budgets.publicRouteGzipJavascriptBytes],
  ['gzipCssBytes', budgets.publicRouteGzipCssBytes],
])
  if (publicRoute[field] > limit) violations.push('Public route ' + field + ' exceeds ' + limit);
for (const [route, metrics] of Object.entries(basicRoutes)) {
  for (const [field, limit] of [
    ['javascriptBytes', budgets.basicRouteJavascriptBytes],
    ['cssBytes', budgets.basicRouteCssBytes],
    ['gzipJavascriptBytes', budgets.basicRouteGzipJavascriptBytes],
    ['gzipCssBytes', budgets.basicRouteGzipCssBytes],
  ])
    if (metrics[field] > limit)
      violations.push(route + ' ' + field + ' ' + metrics[field] + ' exceeds ' + limit);
}
if (initialJavascriptBytes > budgets.initialJavascriptBytes) {
  violations.push(
    `Platform web initial JavaScript is ${initialJavascriptBytes} bytes; budget is ${budgets.initialJavascriptBytes} bytes.`,
  );
}
if (initialCssBytes > budgets.initialCssBytes) {
  violations.push(
    `Platform web initial CSS is ${initialCssBytes} bytes; budget is ${budgets.initialCssBytes} bytes.`,
  );
}
if (totalJavascriptBytes > budgets.totalJavascriptBytes) {
  violations.push(
    `Platform web total JavaScript is ${totalJavascriptBytes} bytes; budget is ${budgets.totalJavascriptBytes} bytes.`,
  );
}
if (totalCssBytes > budgets.totalCssBytes) {
  violations.push(
    `Platform web total CSS is ${totalCssBytes} bytes; budget is ${budgets.totalCssBytes} bytes.`,
  );
}

console.log(
  JSON.stringify(
    {
      platformWeb: {
        initialJavascriptBytes,
        initialCssBytes,
        totalJavascriptBytes,
        totalCssBytes,
        requiredPwaFiles,
      },
      basicRoutes,
      publicRoute,
      budgets,
      mode: enforceBudgets ? 'strict' : 'advisory',
      violations,
    },
    null,
    2,
  ),
);

if (violations.length > 0) {
  if (enforceBudgets) process.exitCode = 1;
  else console.warn('Performance budget exceeded (advisory only for Basic V1).');
}
