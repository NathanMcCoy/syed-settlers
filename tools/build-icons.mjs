// Draws site/favicon.ico (32 px) and site/apple-touch-icon.png (180 px, on the sea: iOS fills
// transparency with black) from site/favicon.svg. Run it after changing the SVG: node tools/build-icons.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const site = new URL('../site/', import.meta.url);
const svg = readFileSync(new URL('favicon.svg', site), 'utf8');
const browser = await chromium.launch();
async function png(size, pad, background) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0;background:${background}}svg{display:block;box-sizing:border-box;width:${size}px;height:${size}px;padding:${pad}px}</style>${svg}`);
  return page.screenshot({ omitBackground: true });
}
const small = await png(32, 0, 'transparent');
const header = Buffer.alloc(22);   // an .ico holding one PNG
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header.set([32, 32], 6);
header.writeUInt16LE(1, 10);
header.writeUInt16LE(32, 12);
header.writeUInt32LE(small.length, 14);
header.writeUInt32LE(22, 18);
writeFileSync(new URL('favicon.ico', site), Buffer.concat([header, small]));
writeFileSync(new URL('apple-touch-icon.png', site), await png(180, 16, '#9cc7e8'));
await browser.close();
