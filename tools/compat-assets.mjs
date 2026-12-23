// Write tiny compatibility modules for hashed asset URLs from recent builds.
// A browser holding a cached index.html from an older deploy can still load
// the current app instead of getting a 404 HTML page as JavaScript.
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const assets = resolve(root, 'dist/assets');

if (!existsSync(resolve(assets, 'app.js')) || !existsSync(resolve(assets, 'app.css'))) {
  throw new Error('Expected stable dist/assets/app.js and app.css after vite build');
}

const legacyJs = [
  'index-ClstK34l.js', // x1.2 Golden Nectar deploy
  'index-DKYfhXZC.js', // hardened live transport deploy
  'index-HfqW5yqO.js', // 1.2% + TURN deploy
  'index-DIB97vOe.js', // initial Meadow Visits deploy
];
for (const name of legacyJs) {
  writeFileSync(resolve(assets, name), "import './app.js';\n");
}

const legacyCss = [
  'index-C-w78VKF.css',
  'index-DA_CmyX6.css',
];
for (const name of legacyCss) {
  writeFileSync(resolve(assets, name), "@import url('./app.css');\n");
}

console.log(`Wrote ${legacyJs.length} legacy JS and ${legacyCss.length} legacy CSS compatibility aliases.`);
