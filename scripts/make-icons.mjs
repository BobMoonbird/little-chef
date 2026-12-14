// Renders the app icons from one SVG. Run: node scripts/make-icons.mjs
import { createRequire } from "node:module";
const sharp = createRequire(new URL("../apps/server/package.json", import.meta.url))("sharp");
import fs from "node:fs";

const hat = (fg) => `
  <path d="M178 300c-38 0-68-30-68-68s30-68 68-68c6 0 12 1 18 2 14-34 46-58 84-58s70 24 84 58c6-1 12-2 18-2 38 0 68 30 68 68s-30 68-68 68v74H178z" fill="${fg}"/>
  <rect x="178" y="388" width="226" height="40" rx="12" fill="${fg}"/>`;

const icon = (pad, bg, fg) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${bg}"/>
  <g transform="translate(${pad} ${pad}) scale(${(512 - 2 * pad) / 512}) translate(-35 -10)">${hat(fg)}</g></svg>`;

const out = "apps/web/public";
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(`${out}/icon.svg`, icon(40, "#EADFFB", "#65558F"));
for (const [name, size, pad] of [["icon-192.png", 192, 40], ["icon-512.png", 512, 40], ["icon-maskable-512.png", 512, 110], ["apple-touch-icon.png", 180, 40]]) {
  await sharp(Buffer.from(icon(pad, "#EADFFB", "#65558F"))).resize(size, size).png().toFile(`${out}/${name}`);
}
// Groceries: a basket, same colours inverted so the two icons tell apart at a glance.
const basket = (fg) => `
  <path d="M176 214c0-70 36-104 80-104s80 34 80 104" fill="none" stroke="${fg}" stroke-width="28" stroke-linecap="round"/>
  <path d="M110 200h292l-30 180c-3 16-16 26-32 26H172c-16 0-29-10-32-26z" fill="${fg}"/>`;
const shopIcon = (pad, bg, fg) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${bg}"/>
  <g transform="translate(${pad} ${pad}) scale(${(512 - 2 * pad) / 512})">${basket(fg)}</g></svg>`;
fs.writeFileSync(`${out}/shop-icon.svg`, shopIcon(40, "#65558F", "#EADFFB"));
for (const [name, size, pad] of [["shop-icon-192.png", 192, 40], ["shop-icon-512.png", 512, 40], ["shop-icon-maskable-512.png", 512, 110], ["shop-apple-touch-icon.png", 180, 40]]) {
  await sharp(Buffer.from(shopIcon(pad, "#65558F", "#EADFFB"))).resize(size, size).png().toFile(`${out}/${name}`);
}
console.log("icons written");
