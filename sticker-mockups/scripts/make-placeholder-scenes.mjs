// Draws simple PLACEHOLDER scenes so the pipeline can be tested before real stock photos exist.
// Replace scenes/*.png (and the numbers in scenes.json) with real photos later.
import fs from "node:fs/promises";
import sharp from "sharp";

const dir = new URL("../scenes/_placeholders/", import.meta.url).pathname;
await fs.mkdir(dir, { recursive: true });
const svg = (body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">${body}</svg>`);
const label = (t) => `<text x="24" y="880" font-family="sans-serif" font-size="22" fill="#fff" fill-opacity=".7">PLACEHOLDER: ${t}</text>`;
const write = (name, body) => sharp(svg(body)).png().toFile(dir + name);

// 1) Laptop lid on a desk
await write("laptop.png", `
  <defs><linearGradient id="d" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8a6a50"/><stop offset="1" stop-color="#5b4130"/></linearGradient>
  <linearGradient id="l" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d5d8dd"/><stop offset="1" stop-color="#b7bbc2"/></linearGradient></defs>
  <rect width="1200" height="900" fill="url(#d)"/>
  <polygon points="215,150 975,125 1015,715 175,745" fill="url(#l)" stroke="#9a9ea6" stroke-width="4"/>
  ${label("laptop lid")}`);
await write("laptop-shade.png", `
  <defs><linearGradient id="s" x1="0" y1="0" x2="1" y2="1"><stop offset=".15" stop-color="#808080"/><stop offset=".4" stop-color="#b4b4b4"/><stop offset=".6" stop-color="#808080"/><stop offset="1" stop-color="#6a6a6a"/></linearGradient></defs>
  <rect width="1200" height="900" fill="url(#s)"/>`);

// 2) Water bottle (cylinder, 7 cm diameter -> 360 px)
await write("bottle.png", `
  <defs><linearGradient id="b" x1="420" y1="0" x2="780" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#1f5a46"/><stop offset=".3" stop-color="#3f8f73"/><stop offset=".5" stop-color="#357d64"/><stop offset="1" stop-color="#173f33"/></linearGradient>
  <linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e9e4da"/><stop offset="1" stop-color="#cfc8ba"/></linearGradient></defs>
  <rect width="1200" height="900" fill="url(#w)"/>
  <rect x="540" y="60" width="120" height="110" rx="20" fill="#2b2b2b"/>
  <path d="M420 270 Q420 170 540 170 L660 170 Q780 170 780 270 L780 780 Q780 810 750 810 L450 810 Q420 810 420 780 Z" fill="url(#b)"/>
  ${label("water bottle")}`);
await write("bottle-shade.png", `
  <defs><linearGradient id="s" x1="420" y1="0" x2="780" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#4a4a4a"/><stop offset=".3" stop-color="#b0b0b0"/><stop offset=".5" stop-color="#8c8c8c"/><stop offset=".85" stop-color="#6a6a6a"/><stop offset="1" stop-color="#3c3c3c"/></linearGradient></defs>
  <rect width="1200" height="900" fill="#808080"/><rect x="420" y="170" width="360" height="640" fill="url(#s)"/>`);

// 3) Car window (glass, seen at an angle)
await write("car-window.png", `
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b5560"/><stop offset="1" stop-color="#16242b"/></linearGradient></defs>
  <rect width="1200" height="900" fill="#4a4d52"/>
  <polygon points="150,170 1050,250 1020,730 190,660" fill="#111" />
  <polygon points="175,195 1030,268 1002,708 212,640" fill="url(#g)"/>
  ${label("car window")}`);
await write("car-window-shade.png", `
  <defs><linearGradient id="s" x1="0" y1="0" x2="1" y2="0"><stop offset=".3" stop-color="#787878"/><stop offset=".5" stop-color="#a8a8a8"/><stop offset=".62" stop-color="#787878"/></linearGradient></defs>
  <rect width="1200" height="900" fill="url(#s)"/>`);

// Sample customer artwork (transparent PNG, so "diecut" works too)
await fs.mkdir(new URL("../samples/", import.meta.url).pathname, { recursive: true });
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800">
  <circle cx="400" cy="400" r="390" fill="#2f7d4f"/>
  <path d="M400 150 C560 250 600 420 400 650 C200 420 240 250 400 150Z" fill="#cfe9b8"/>
  <path d="M400 190 L400 620" stroke="#2f7d4f" stroke-width="14"/>
  <text x="400" y="740" font-family="sans-serif" font-weight="700" font-size="84" text-anchor="middle" fill="#fff">verde</text></svg>`))
  .png().toFile(new URL("../samples/artwork.png", import.meta.url).pathname);
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800">
  <rect width="800" height="800" fill="#2f7d4f"/>
  <path d="M400 130 C560 230 600 400 400 630 C200 400 240 230 400 130Z" fill="#cfe9b8"/>
  <path d="M400 170 L400 600" stroke="#2f7d4f" stroke-width="14"/>
  <text x="400" y="740" font-family="sans-serif" font-weight="700" font-size="84" text-anchor="middle" fill="#fff">verde</text></svg>`))
  .png().toFile(new URL("../samples/artwork-opaque.png", import.meta.url).pathname);
console.log("placeholder scenes + sample artwork written");
