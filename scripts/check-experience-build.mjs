import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDirectory = path.join(repositoryRoot, 'apps/platform-web/dist');
const requiredPwaFiles = [
  'manifest.webmanifest',
  'offline.html',
  'sw.js',
  'icons/school-platform-192.svg',
  'icons/school-platform-512.svg',
];

await Promise.all(requiredPwaFiles.map((file) => access(path.join(distDirectory, file))));
const html = await readFile(path.join(distDirectory, 'index.html'), 'utf8');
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
  'school-setup-wizard',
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

const publicKey = Object.keys(manifest).find((key) => key.endsWith('/marketing-landing.tsx'));
if (!publicKey) throw Error('Missing public marketing route');
const routes = [entryKey, portalKey, publicKey];
for (const name of expectedBasicRoutes) {
  const key = Object.keys(manifest).find((candidate) => candidate.endsWith('/' + name + '.tsx'));
  if (!key) throw Error('Missing lazy route ' + name);
  routes.push(key);
}
const files = closure(routes);
for (const [, asset] of html.matchAll(/(?:src|href)=["']\/?(assets\/[^"']+)["']/gu))
  files.add(asset);
for (const file of files) await access(path.join(distDirectory, file));
console.log('Experience build integrity: PASS (required PWA assets and route dependencies).');
