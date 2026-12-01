import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const root = resolve(process.argv[2] || 'dist');
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const assets = [
  ...new Set(
    [...html.matchAll(/(?:src|href)="(\/assets\/[^"?]+\.js)"/g)].map(
      (match) => match[1]
    )
  ),
];
if (!assets.length) throw new Error('No initial JavaScript assets found');
let bytes = 0,
  gzip = 0;
for (const asset of assets) {
  if (asset.includes('recharts'))
    throw new Error('Charts must not preload on the sign-in screen');
  const contents = readFileSync(resolve(root, asset.slice(1)));
  bytes += contents.length;
  gzip += gzipSync(contents, { level: 9 }).length;
}
console.log(`Initial JavaScript: ${bytes} bytes; gzip estimate: ${gzip} bytes`);
if (bytes > 1300000 || gzip > 400000)
  throw new Error('Initial JavaScript budget exceeded');
