import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const assetsDir = path.join(rootDir, 'app', 'src', 'main', 'assets');
const webDir = path.join(rootDir, 'web');
const outDir = path.join(rootDir, '_site');
const appIconSrc = path.join(rootDir, 'ios', 'MovieFinder', 'Assets.xcassets', 'AppIcon.appiconset', 'AppIcon-1024.png');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

for (const entry of fs.readdirSync(assetsDir)) {
  const src = path.join(assetsDir, entry);
  if (fs.statSync(src).isFile()) {
    fs.copyFileSync(src, path.join(outDir, entry));
  }
}

for (const file of ['kinogo_parser.js', 'web_config.js', 'web_bridge.js', 'web_player.css', 'manifest.webmanifest']) {
  fs.copyFileSync(path.join(webDir, file), path.join(outDir, file));
}

if (fs.existsSync(appIconSrc)) {
  fs.copyFileSync(appIconSrc, path.join(outDir, 'apple-touch-icon.png'));
  fs.copyFileSync(appIconSrc, path.join(outDir, 'icon-512.png'));
  fs.copyFileSync(appIconSrc, path.join(outDir, 'icon-1024.png'));
}

// The installed apps read this file once a day to pick up the weekly IMDb charts.
const chartsJs = fs.readFileSync(path.join(assetsDir, 'imdb_charts.js'), 'utf8');
const charts = JSON.parse(chartsJs.slice(chartsJs.indexOf('= {') + 2, chartsJs.lastIndexOf(';')));
fs.writeFileSync(path.join(outDir, 'imdb_charts.json'), JSON.stringify(charts), 'utf8');

const pwaHead = [
  '  <meta name="mobile-web-app-capable" content="yes">',
  '  <meta name="apple-mobile-web-app-capable" content="yes">',
  '  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
  '  <meta name="apple-mobile-web-app-title" content="Movie Finder">',
  '  <link rel="icon" type="image/png" href="logo-m.png">',
  '  <link rel="manifest" href="manifest.webmanifest">',
  '  <link rel="apple-touch-icon" href="apple-touch-icon.png">',
  '  <link rel="stylesheet" href="web_player.css">',
  '  <script src="kinogo_parser.js"></script>',
  '  <script src="web_config.js"></script>',
  '  <script src="web_bridge.js"></script>'
].join('\n');

const indexPath = path.join(outDir, 'index.html');
let html = fs.readFileSync(indexPath, 'utf8');
if (!html.includes('web_bridge.js')) {
  const target = '  <script defer src="app.js"></script>';
  if (!html.includes(target)) {
    throw new Error('Failed to inject web_bridge.js: anchor script tag not found in index.html');
  }
  html = html.replace(target, pwaHead + '\n' + target);
}
fs.writeFileSync(indexPath, html, 'utf8');

console.log(`Built Safari Web App bundle into ${outDir}`);
