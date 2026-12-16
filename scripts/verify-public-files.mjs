import { readdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';

const root = resolve(process.argv[2] ?? 'public');
const specialPaths = new Set([
  '_headers',
  'forgot-password.html',
  'landing.html',
  'loaderio-dc7ff6be6b10badf67efa58133ec05fc.txt',
  'robots.txt',
  'sitemap.xml',
]);
const publicMedia = new Set(['.jpg', '.jpeg', '.png', '.webp', '.svg', '.ico', '.gif', '.mp4', '.webm', '.woff2']);
const unexpected = [];

function visit(directory, prefix = '') {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) unexpected.push(path);
    else if (entry.isDirectory()) visit(resolve(directory, entry.name), path + '/');
    else if (!entry.isFile() || !(specialPaths.has(path) || publicMedia.has(extname(entry.name).toLowerCase()))) unexpected.push(path);
  }
}

visit(root);
if (unexpected.length) {
  console.error('Unapproved public files. Move internal files outside public/:\n' + unexpected.sort().join('\n'));
  process.exitCode = 1;
} else {
  console.log('Public file inventory checks passed');
}
