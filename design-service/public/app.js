/**
 * verdeprints sticker configurator (runs in the customer's browser).
 *
 * Flow (brief IDs): F01 upload → F02 type check → F04 shape (+ F04A corners) → F06 size
 * → F18 white border → F11/F12 zoom and move, with live effective DPI (F07/F08/F10/F13/F14)
 * → quantity and price → proof (customer confirms) → add to the shop's cart.
 * Mockups (F19) update live after every change.
 *
 * The sticker preview and the proof use the same geometry code as the print PDF (/shared).
 */
import { normaliseOptions, dpiStatus, layout, MM_PER_IN, sizeLabel } from "../shared/geometry.js";
import { findCut, workingSize, floodFromBorder, blurF, edt } from "../shared/imageops.js";
import { renderSticker } from "../shared/render.js";
import { tracePath } from "../shared/contour.js";

const PX = 7;              // preview resolution, px per mm
const SCENES = [
  { id: "laptop", label: "Laptop lid", photo: "scenes/laptop.jpg", shade: "scenes/laptop-shade.png",
    surface: { quad: [[234, 983], [1243, 1071], [1257, 1873], [323, 1714]], w: 30.4, h: 23.9 }, place: "center",
    maxCm: [26, 19], shadow: { off: [0.02, 0.05], blur: 0.06, k: 0.25 }, tone: [0.88, 0.86, 0.83] },
  { id: "bottle", label: "Water bottle", photo: "scenes/bottle-crop.jpg", shade: "scenes/bottle-shade.png",
    ref: { quad: [[355.4, 730.4], [599.6, 730.4], [599.6, 974.6], [355.4, 974.6]], cm: 5 }, R: 4.7, tilt: 4.5, tiltPer: 0.48, place: "center",
    maxCm: [13.5, 15], shadow: { off: [-0.04, 0.05], blur: 0.07, k: 0.3 } },
  { id: "van", label: "Van window", photo: "scenes/car4-crop.jpg", shade: "scenes/car-window-shade.png",
    surface: { quad: [[180, 235], [760, 235], [760, 1058], [180, 1058]], w: 29, h: 41.15 }, place: "lowerLeft",
    lowerLeft: { bottomPx: 1058, leftX0: 221.2, leftSlope: -0.12, marginCm: 2.5 },
    maxCm: [24, 34], shadow: null, tone: [0.72, 0.68, 0.6] },
];
const SHAPE_LABELS = { round: "Round / oval", rect: "Square / rect.", diecut: "Die-cut" };
const embedded = window.parent !== window;
if (embedded) document.body.classList.add("embedded");

let CFG = null;           // /api/config
let art = null;           // { canvas (working copy), srcW, srcH, name, file (Blob), cut }
let current = null;       // last renderSticker() result
let pannable = false;
const outputs = {};
const state = { shape: "diecut", size: "3x3", rotate: false, border: true, corners: "rounded", pack: 100 };
const view = { zoom: 1, tx: 0, ty: 0 };

const $ = (id) => document.getElementById(id);
const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; };
const ctx2d = (c) => c.getContext("2d", { willReadFrequently: true });
const tick = () => new Promise((r) => setTimeout(r, 0));
const money = (v) => `${CFG.currencySymbol}${v.toFixed(2)}`;
const smooth = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function strSeed(s) { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }
function valueNoise(w, h, cell, rand) {
  cell = Math.max(2, cell);
  const gw = Math.ceil(w / cell) + 2, g = new Float32Array(gw * (Math.ceil(h / cell) + 2));
  for (let i = 0; i < g.length; i++) g[i] = rand();
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = y / cell, iy = fy | 0, ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < w; x++) {
      const fx = x / cell, ix = fx | 0, tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
      const a = g[iy * gw + ix], b = g[iy * gw + ix + 1], c = g[(iy + 1) * gw + ix], d = g[(iy + 1) * gw + ix + 1];
      out[y * w + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    }
  }
  return out;
}

/* ---------- options from the server ---------- */
function opts() {
  return normaliseOptions({ ...state, zoom: view.zoom, tx: view.tx, ty: view.ty }, CFG);
}
function priceFor(size, pack) {
  const [w, h] = size.split("x");
  const row = CFG.prices[`${w}x${h}`] || CFG.prices[`${h}x${w}`];
  return row ? row[String(pack)] : null;
}

/* ---------- F01/F02: load the artwork ---------- */
function showUploadError(msg) { const e = $("uploadError"); e.textContent = msg || ""; e.hidden = !msg; }
async function setArt(blob, name) {
  showUploadError("");
  const okTypes = CFG.upload.accepted;
  if (blob.type && !okTypes.includes(blob.type)) { showUploadError("This file type isn't accepted. Please upload a PNG, JPG or WebP file."); return; }
  if (blob.size > CFG.upload.maxMegabytes * 1024 * 1024) { showUploadError(`The file is larger than ${CFG.upload.maxMegabytes} MB.`); return; }
  let bmp;
  try { bmp = await createImageBitmap(blob, { imageOrientation: "from-image" }); }
  catch (e) { showUploadError("This file could not be read as an image. Please upload a PNG, JPG or WebP file."); return; }
  const [ww, wh] = workingSize(bmp.width, bmp.height);
  const c = canvas(ww, wh), cx = ctx2d(c);
  cx.imageSmoothingQuality = "high"; cx.drawImage(bmp, 0, 0, ww, wh);
  setStatus("Finding the outline…"); await tick();
  const cut = findCut(cx.getImageData(0, 0, ww, wh));
  art = { canvas: c, srcW: bmp.width, srcH: bmp.height, name, file: blob, cut };
  view.zoom = 1; view.tx = 0; view.ty = 0; $("zoom").value = "1";
  $("thumb").src = c.toDataURL("image/jpeg", 0.8);
  $("artName").textContent = name;
  $("dropHint").textContent = `${bmp.width} × ${bmp.height} px · click to change`;
  buttons(); render();
}

/* ---------- sticker (same code as the print file) ---------- */
function buildSticker(light) {
  const o = opts();
  const r = renderSticker({ makeCanvas: canvas, image: art.canvas, imgW: art.srcW, imgH: art.srcH, cut: art.cut, opts: o, settings: CFG, pxPerMm: PX, bleedMm: 0, smoothing: light ? "low" : "high" });
  pannable = r.lay.shape !== "diecut";
  let mock = r.canvas;
  if (!light) {
    mock = canvas(r.canvas.width, r.canvas.height); mock.getContext("2d").drawImage(r.canvas, 0, 0);
    addWear(mock, strSeed(`${art.name}|${JSON.stringify(state)}`));
  }
  return { ...r, mock, wCm: r.lay.wMm / 10, hCm: r.lay.hMm / 10 };
}

/** Subtle realism for the mockups only: worn rim at the cut edge, faint scratches, specks, two tiny nicks. */
function addWear(c, seed) {
  const W = c.width, H = c.height, n = W * H, x = ctx2d(c), id = x.getImageData(0, 0, W, H), d = id.data, rand = rng(seed);
  const outside = floodFromBorder(W, H, (i) => d[i * 4 + 3] <= 128);
  const dist = edt(outside, W, H);
  const cm = PX * 10;
  const noise = valueNoise(W, H, Math.round(0.35 * cm), rand), noise2 = valueNoise(W, H, Math.round(0.12 * cm), rand);
  const band = 0.03 * cm + 0.6, edgePts = [];
  for (let i = 0; i < n; i++) {
    if (outside[i]) continue;
    const t = (dist[i] - 0.5) / band; if (t >= 1) continue;
    if (dist[i] > 1 && dist[i] < 2.5 && (i % 3 === 0)) edgePts.push(i);
    const w = (1 - smooth(t)) * Math.max(0, (noise[i] - 0.12) / 0.6), a = Math.min(1, 1.1 * w);
    if (a <= 0) continue;
    const col = noise2[i] > 0.45 ? [238, 236, 230] : [120, 118, 114];
    for (let k = 0; k < 3; k++) d[i * 4 + k] = d[i * 4 + k] * (1 - a) + col[k] * a;
  }
  x.putImageData(id, 0, 0);
  const L = canvas(W, H), lx = L.getContext("2d");
  lx.filter = "blur(0.35px)";
  const theta0 = rand() * Math.PI, nS = Math.round(4 + (W * H) / (cm * cm) / 12);
  lx.lineCap = "round"; lx.strokeStyle = "#fff";
  for (let s = 0; s < nS; s++) {
    const px = rand() * W, py = rand() * H, len = (0.35 + rand() ** 2 * 2.2) * cm;
    const th = theta0 + (rand() - 0.5) * (rand() < 0.75 ? 0.5 : 3), dx = Math.cos(th) * len, dy = Math.sin(th) * len, bend = (rand() - 0.5) * 0.18 * len;
    lx.globalAlpha = 0.03 + rand() * 0.06; lx.lineWidth = (0.022 + rand() * 0.035) * cm;
    lx.beginPath(); lx.moveTo(px, py); lx.quadraticCurveTo(px + dx / 2 - Math.sin(th) * bend, py + dy / 2 + Math.cos(th) * bend, px + dx, py + dy); lx.stroke();
  }
  for (let s = 0; s < 16; s++) {
    const r = (0.01 + rand() * 0.022) * cm;
    lx.globalAlpha = 0.2 + rand() * 0.25; lx.fillStyle = rand() < 0.6 ? "#fff" : "#5a5248";
    lx.beginPath(); lx.arc(rand() * W, rand() * H, r, 0, Math.PI * 2); lx.fill();
  }
  x.save(); x.globalCompositeOperation = "source-atop"; x.drawImage(L, 0, 0); x.restore();
  x.save(); x.globalCompositeOperation = "destination-out"; x.fillStyle = "#000";
  for (let k = 0; k < 2 && edgePts.length; k++) {
    const i = edgePts[Math.floor(rand() * edgePts.length)], cx = i % W, cy = (i / W) | 0, r = (0.025 + rand() * 0.015) * cm;
    x.beginPath();
    for (let a = 0; a < 6; a++) { const ang = rand() * 0.6 + a * 1.05, rr = r * (0.6 + rand() * 0.6); x[a ? "lineTo" : "moveTo"](cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr); }
    x.closePath(); x.fill();
  }
  x.restore();
}

/* ---------- mockups: perspective / cylinder compositing ---------- */
function solveH(src, dst) {
  const A = [];
  for (let i = 0; i < 4; i++) { const [x, y] = src[i], [X, Y] = dst[i]; A.push([x, y, 1, 0, 0, 0, -X * x, -X * y, X]); A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y, Y]); }
  for (let c = 0; c < 8; c++) {
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) { if (r === c) continue; const f = A[r][c] / A[c][c]; for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k]; }
  }
  return [...A.map((row, i) => row[8] / row[i]), 1];
}
const applyH = (H, x, y) => { const d = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d]; };
function invertH(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}
function compose(sc, st) {
  const IW = sc.W, IH = sc.H, bg = sc.pixels, shade = sc.shadeR;
  const sw = st.mock.width, sh = st.mock.height, sd = ctx2d(st.mock).getImageData(0, 0, sw, sh).data;
  let H;
  if (sc.surface) { const { quad, w, h } = sc.surface; H = solveH([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], quad); }
  else { const r = sc.ref.cm / 2; H = solveH([[-r, -r], [r, -r], [r, r], [-r, r]], sc.ref.quad); }
  const Hi = invertH(H), R = sc.R || null, W = st.wCm, Hh = st.hCm;
  let ox = 0, oy = 0;
  if (sc.place === "lowerLeft") {
    const q = sc.surface.quad, k = (q[1][0] - q[0][0]) / sc.surface.w, p = sc.lowerLeft;
    const cx = (q[0][0] + q[1][0]) / 2, cy = (q[0][1] + q[3][1]) / 2;
    const bottom = p.bottomPx - p.marginCm * k, top = bottom - Hh * k;
    const left = Math.max(p.leftX0 + p.leftSlope * top, p.leftX0 + p.leftSlope * bottom) + p.marginCm * k;
    ox = (left + W * k / 2 - cx) / k; oy = (bottom - Hh * k / 2 - cy) / k;
  }
  const D2R = Math.PI / 180, tiltC = (R && sc.tilt || 0) * D2R, tiltS = (R && sc.tiltPer || 0) * D2R, tilt = tiltC || tiltS;
  const eAt = (v) => Math.max(0, tiltC + tiltS * v);
  const clampA = (u) => Math.max(-Math.PI / 2, Math.min(Math.PI / 2, u / R));
  const flat = (u) => (R ? R * Math.sin(clampA(u)) : u);
  const tiltV = (u, v) => (R && tilt ? v - R * Math.sin(eAt(v)) * (1 - Math.cos(clampA(u))) : v);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i <= 16; i++) for (const [u, v] of [[-W / 2 + W * i / 16, -Hh / 2], [-W / 2 + W * i / 16, Hh / 2], [-W / 2, -Hh / 2 + Hh * i / 16], [W / 2, -Hh / 2 + Hh * i / 16]]) {
    const [px, py] = applyH(H, flat(u + ox), tiltV(u + ox, v + oy));
    minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py);
  }
  const pad = 30;
  const x0 = Math.max(0, Math.floor(minX) - pad), x1 = Math.min(IW - 1, Math.ceil(maxX) + pad);
  const y0 = Math.max(0, Math.floor(minY) - pad), y1 = Math.min(IH - 1, Math.ceil(maxY) + pad);
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const col = new Float32Array(bw * bh * 3), cover = new Float32Array(bw * bh);
  const hash = (x, y) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 - 0.5; };
  const SS = 2;
  const mottle = valueNoise(bw, bh, 7, rng(strSeed(sc.id))), tone = sc.tone || [1, 1, 1];
  for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
    let rr = 0, gg = 0, bb = 0, aa = 0;
    for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) {
      const [fx, vp] = applyH(Hi, px + (i + 0.5) / SS, py + (j + 0.5) / SS);
      let u = fx, v = vp;
      if (R) {
        if (Math.abs(fx) >= R) continue;
        u = R * Math.asin(fx / R);
        if (tilt) { const bow = 1 - Math.sqrt(1 - (fx / R) ** 2); for (let k = 0; k < 4; k++) v = vp + R * Math.sin(eAt(v)) * bow; }
      }
      const sx = ((u - ox + W / 2) / W) * sw - 0.5, sy = ((v - oy + Hh / 2) / Hh) * sh - 0.5;
      if (sx < -0.5 || sy < -0.5 || sx > sw - 0.5 || sy > sh - 0.5) continue;
      const ix = Math.floor(sx), iy = Math.floor(sy), fxw = sx - ix, fyw = sy - iy;
      for (let t = 0; t < 4; t++) {
        const dx = t & 1, dy = t >> 1, wgt = (dx ? fxw : 1 - fxw) * (dy ? fyw : 1 - fyw);
        const cx = Math.min(sw - 1, Math.max(0, ix + dx)), cy = Math.min(sh - 1, Math.max(0, iy + dy)), o = (cy * sw + cx) * 4;
        const a = (sd[o + 3] / 255) * wgt;
        rr += sd[o] * a; gg += sd[o + 1] * a; bb += sd[o + 2] * a; aa += a;
      }
    }
    if (aa <= 0) continue;
    const q = (py - y0) * bw + (px - x0), a = aa / (SS * SS);
    let cr = rr / aa, cg = gg / aa, cb = bb / aa;
    if (shade) { const s = shade[py * IW + px] / 128; cr *= s; cg *= s; cb *= s; }
    const g = (1 + 0.08 * hash(px, py)) * (1 + 0.05 * (mottle[q] - 0.5));
    cr *= g * tone[0]; cg *= g * tone[1]; cb *= g * tone[2];
    col[q * 3] = Math.min(255, cr); col[q * 3 + 1] = Math.min(255, cg); col[q * 3 + 2] = Math.min(255, cb); cover[q] = a;
  }
  const out = new Uint8ClampedArray(bg);
  if (sc.shadow && sc.shadow.k > 0) {
    const p0 = applyH(H, 0, 0), p1 = applyH(H, 1, 0), pxPerCm = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const blur = blurF(Float32Array.from(cover), bw, bh, Math.max(1, sc.shadow.blur * pxPerCm * 0.9));
    const dx = Math.round(sc.shadow.off[0] * pxPerCm), dy = Math.round(sc.shadow.off[1] * pxPerCm);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const sx = x - dx, sy = y - dy; if (sx < 0 || sy < 0 || sx >= bw || sy >= bh) continue;
      const k = 1 - sc.shadow.k * blur[sy * bw + sx], o = ((y + y0) * IW + x + x0) * 4;
      out[o] *= k; out[o + 1] *= k; out[o + 2] *= k;
    }
  }
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const q = y * bw + x, a = cover[q]; if (a <= 0) continue;
    const o = ((y + y0) * IW + x + x0) * 4;
    out[o] = col[q * 3] * a + out[o] * (1 - a); out[o + 1] = col[q * 3 + 1] * a + out[o + 1] * (1 - a); out[o + 2] = col[q * 3 + 2] * a + out[o + 2] * (1 - a);
  }
  const c = canvas(IW, IH); ctx2d(c).putImageData(new ImageData(out, IW, IH), 0, 0);
  return c;
}

/* ---------- UI ---------- */
function setStatus(t, warn) { const s = $("status"); s.textContent = t; s.style.color = warn ? "var(--warn)" : ""; }
function optButton(id, html, pressed, onclick) {
  const b = document.createElement("button"); b.type = "button"; b.className = "opt"; b.id = id; b.innerHTML = html;
  b.setAttribute("aria-pressed", String(pressed)); b.onclick = onclick; return b;
}
/** What a die-cut gets for a size button (inches): it keeps the design's proportions. */
function dieFit(key) {
  if (!art || !art.cut) return null;
  const l = layout({ ...opts(), size: key }, { w: art.srcW, h: art.srcH, cut: art.cut.box }, CFG);
  return [l.wMm / MM_PER_IN, l.hMm / MM_PER_IN];
}

function buttons() {
  const sh = $("shapes"); sh.innerHTML = "";
  for (const id of CFG.shapes) sh.append(optButton("shape-" + id, SHAPE_LABELS[id] || id, state.shape === id, () => { state.shape = id; changed(); }));
  const co = $("corners"); co.innerHTML = ""; co.hidden = state.shape !== "rect";
  for (const id of CFG.corners) co.append(optButton("corners-" + id, id === "rounded" ? "Rounded corners" : "Sharp corners", state.corners === id, () => { state.corners = id; changed(); }));
  const sz = $("sizes"); sz.innerHTML = "";
  for (const [w, h] of CFG.sizesInches) {
    const key = `${w}x${h}`;
    const fit = state.shape === "diecut" ? dieFit(key) : null;
    const sub = fit ? `→ ${fit[0].toFixed(1)} × ${fit[1].toFixed(1)}` : `${(w * 2.54).toFixed(1)} × ${(h * 2.54).toFixed(1)} cm`;
    sz.append(optButton("size-" + key, `<span class="in">${w} × ${h}</span><span class="cm">${sub}</span>`, state.size === key, () => { state.size = key; changed(); }));
  }
  $("sizeHint").hidden = !(state.shape === "diecut" && art && art.cut);
  const [w, h] = state.size.split("x").map(Number);
  const rot = $("rotate"); rot.disabled = w === h; rot.setAttribute("aria-pressed", String(state.rotate && w !== h));
  const bo = $("borders"); bo.innerHTML = "";
  for (const [val, lab] of [[true, "Yes"], [false, "No"]]) bo.append(optButton("border-" + lab.toLowerCase(), lab, state.border === val, () => { state.border = val; changed(); }));
  const pk = $("packs"); pk.innerHTML = "";
  for (const p of CFG.packs) {
    const price = priceFor(state.size, p);
    pk.append(optButton("pack-" + p, `<span class="in">${p}</span><span class="cm">${price != null ? money(price) : "–"}</span>`, state.pack === p, () => { state.pack = p; changed(true); }));
  }
  const price = priceFor(state.size, state.pack);
  $("price").textContent = price != null ? money(price) : "–";
  $("unitPrice").textContent = price != null ? `${state.pack} stickers · ${money(price / state.pack)} each` : "";
}
function changed(priceOnly) { saveOptions(); buttons(); if (!priceOnly) render(); else updateReview(); }
function saveOptions() { try { localStorage.setItem("vp-options", JSON.stringify(state)); } catch { /* ignore */ } }
function loadOptions() {
  try {
    const s = JSON.parse(localStorage.getItem("vp-options") || "null");
    if (!s) return;
    if (CFG.shapes.includes(s.shape)) state.shape = s.shape;
    if (CFG.sizesInches.some(([w, h]) => `${w}x${h}` === s.size)) state.size = s.size;
    if (typeof s.rotate === "boolean") state.rotate = s.rotate;
    if (typeof s.border === "boolean") state.border = s.border;
    if (CFG.corners.includes(s.corners)) state.corners = s.corners;
    if (CFG.packs.includes(s.pack)) state.pack = s.pack;
  } catch { /* ignore */ }
}

function cards() {
  const r = $("results"); r.innerHTML = "";
  for (const sc of SCENES) {
    const card = document.createElement("article"); card.className = "card";
    card.innerHTML = `<div class="cardhead"><h2>${sc.label}</h2><span class="meta" id="meta-${sc.id}"></span></div>
      <div class="shot" style="aspect-ratio:${sc.W} / ${sc.H}"><img id="img-${sc.id}" alt="${sc.label} with the sticker" width="${sc.W}" height="${sc.H}"><div class="veil" id="veil-${sc.id}" hidden></div></div>`;
    r.append(card);
  }
}

/* F07/F08/F10/F13/F14: effective DPI and its warning */
function showQuality(lay) {
  const q = dpiStatus(lay.dpi, CFG), el = $("quality");
  el.hidden = false;
  if (q.blocked) {
    el.className = "notice error";
    el.textContent = `Resolution too low for this size: ${q.dpi} DPI. Choose a smaller size or upload a larger image.`;
  } else if (q.low) {
    el.className = "notice warn";
    el.textContent = `Print quality may be at risk: your image gives ${q.dpi} DPI at this size (${CFG.minDpi} recommended). You can still order. For a sharper print, upload a larger image, choose a smaller size or zoom out.`;
  } else {
    el.className = "notice ok";
    el.textContent = `Print quality: good (${q.dpi} DPI at this size).`;
  }
  return q;
}

function drawFlat(st) {
  const f = $("flat");
  const pad = 8;
  if (f.width !== st.canvas.width + 2 * pad || f.height !== st.canvas.height + 2 * pad) { f.width = st.canvas.width + 2 * pad; f.height = st.canvas.height + 2 * pad; }
  const fx = f.getContext("2d"); fx.clearRect(0, 0, f.width, f.height); fx.drawImage(st.canvas, pad, pad);
  fx.save(); fx.strokeStyle = "#d4148c"; fx.lineWidth = 1.5; fx.setLineDash([6, 4]); tracePath(fx, st.cutPath, PX, pad, pad); fx.stroke(); fx.restore();
  $("framing").hidden = !pannable; $("noFraming").hidden = pannable; $("previewBox").classList.toggle("pan", pannable);
}
let lastPan = null;
let rafPending = false, settleTimer = 0;
function framingChanged() {
  if (!rafPending) {
    rafPending = true;
    requestAnimationFrame(() => { rafPending = false; if (art) { const st = buildSticker(true); lastPan = st.lay; drawFlat(st); showQuality(st.lay); } });
  }
  clearTimeout(settleTimer); settleTimer = setTimeout(render, 350);
}

let renderToken = 0;
async function render() {
  if (!art || !SCENES.every((s) => s.pixels)) return;
  const my = ++renderToken;
  document.body.classList.add("busy"); setStatus("Rendering…");
  await tick();
  const st = buildSticker(false);
  if (my !== renderToken) return;
  current = st; lastPan = st.lay;
  drawFlat(st);
  let note = "";
  if (st.lay.fallback) note = "We couldn't find a clear outline: the image has no transparent or plain background. Upload a PNG with a transparent background, or choose Square or Round.";
  else if (st.lay.shape === "diecut") note = `${art.cut.how === "alpha" ? "The cut follows your image's transparency." : "The cut follows your design after removing the plain background."} Finished size ${sizeLabel(st.lay.wMm, st.lay.hMm)}.`;
  if (st.pieces > 1) note += " Your design falls apart into separate pieces: choose a white border so it is cut as one sticker.";
  $("cutNote").textContent = note; $("cutNote").className = "hint" + (st.lay.fallback || st.pieces > 1 ? " warn" : "");
  showQuality(st.lay);
  updateReview();
  const inch = `${(st.wCm / 2.54).toFixed(1)} × ${(st.hCm / 2.54).toFixed(1)} in`;
  for (const sc of SCENES) {
    await tick(); if (my !== renderToken) return;
    const tooBig = st.wCm > sc.maxCm[0] || st.hCm > sc.maxCm[1];
    const veil = $("veil-" + sc.id), img = $("img-" + sc.id);
    let c;
    if (tooBig) {
      c = canvas(sc.W, sc.H); ctx2d(c).putImageData(new ImageData(new Uint8ClampedArray(sc.pixels), sc.W, sc.H), 0, 0);
      veil.textContent = `Too large for this ${sc.id === "bottle" ? "bottle" : "surface"}: it fits up to about ${(sc.maxCm[0] / 2.54).toFixed(1)} in wide and ${(sc.maxCm[1] / 2.54).toFixed(1)} in tall.`;
      veil.hidden = false;
    } else { c = compose(sc, st); veil.hidden = true; }
    const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.9));
    if (my !== renderToken) return;
    if (outputs[sc.id]) URL.revokeObjectURL(outputs[sc.id]);
    outputs[sc.id] = URL.createObjectURL(blob);
    img.src = outputs[sc.id];
    $("meta-" + sc.id).textContent = tooBig ? "not shown" : inch;
  }
  document.body.classList.remove("busy");
  setStatus(`Sticker ${sizeLabel(st.lay.wMm, st.lay.hMm)}${st.lay.borderMm ? `, incl. ${st.lay.borderMm.toFixed(1)} mm white border` : ""}.`);
}

/* ---------- proof and cart ---------- */
function blockReason() {
  if (!art) return "Upload your design first.";
  if (art.sample) return "This is a sample. Upload your own design to order.";
  if (!current) return "";
  if (current.lay.fallback) return "Die-cut needs a design with a clear outline. Choose Square or Round, or upload a PNG with a transparent background.";
  if (dpiStatus(current.lay.dpi, CFG).blocked) return "The resolution is too low for this size.";
  if (priceFor(state.size, state.pack) == null) return "No price is set for this size and quantity.";
  return "";
}
function updateReview() {
  const why = blockReason();
  $("review").disabled = !!why || !art;
  const bn = $("blockNote"); bn.textContent = art ? why : ""; bn.hidden = !art || !why;
}

let saved = null;
async function review() {
  const btn = $("review");
  btn.disabled = true; btn.textContent = "Preparing your proof…";
  try {
    const fd = new FormData();
    fd.append("options", JSON.stringify(opts()));
    fd.append("artwork", art.file, art.name);
    const res = await fetch("../api/designs", { method: "POST", body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Your design could not be saved. Please try again.");
    saved = data;
    showProof(data);
  } catch (e) {
    const bn = $("blockNote"); bn.textContent = e.message; bn.hidden = false;
  } finally {
    btn.textContent = "Review proof"; updateReview();
  }
}
function showProof(d) {
  $("proofImg").src = d.proofUrl;
  const s = d.summary, o = d.options;
  const facts = [
    ["Shape", `${SHAPE_LABELS[s.shape]}${s.shape === "rect" ? `, ${o.corners} corners` : ""}`],
    ["Finished size", s.sizeLabel],
    ["White border", s.borderMm ? `${s.borderMm.toFixed(1)} mm` : "none"],
    ["Quantity", `${o.pack} stickers`],
    ["Price", `${money(d.price)} (${money(d.price / o.pack)} each)`],
    ["Print quality", `${s.dpi} DPI`],
  ];
  $("proofFacts").innerHTML = facts.map(([k, v]) => `<dt>${k}</dt><dd>${v.replace(/</g, "&lt;")}</dd>`).join("");
  const w = $("proofWarn");
  w.hidden = !s.lowDpi;   // F14A: repeat the warning before payment
  w.textContent = s.lowDpi ? `Print quality may be at risk: ${s.dpi} DPI at this size (${CFG.minDpi} recommended). If you continue, we print your file as it is.` : "";
  $("proofOk").checked = false; $("addToCart").disabled = true;
  $("proofSaved").hidden = true; $("proofSaved").className = "notice ok";
  $("proofActions").hidden = false; $("addedActions").hidden = true;
  $("proofOk").disabled = false; $("addToCart").textContent = "Add to cart";
  $("proofDialog").showModal();
}
$("proofOk").onchange = (e) => { $("addToCart").disabled = !e.target.checked; };
$("addToCart").onclick = () => {
  if (!saved) return;
  if (embedded) {
    // the WordPress plugin listens for this and adds the design to the WooCommerce cart
    window.parent.postMessage({ type: "vp:add-to-cart", designId: saved.id, token: saved.token }, "*");
    $("addToCart").disabled = true; $("addToCart").textContent = "Adding…";
  } else {
    const n = $("proofSaved");
    n.hidden = false;
    n.textContent = `Design saved (reference ${saved.id}). This page is not inside the shop, so nothing was added to a cart.`;
  }
};
window.addEventListener("message", (e) => {
  if (e.source !== window.parent || !e.data || typeof e.data !== "object") return;
  if (e.data.type === "vp:cart-added") {
    // stay on the page: the shopper can design another sticker or go to the cart
    const n = $("proofSaved"); n.hidden = false; n.className = "notice ok";
    n.textContent = `Added to your cart${e.data.count ? ` (${e.data.count} ${e.data.count === 1 ? "item" : "items"} in the cart)` : ""}.`;
    $("proofOk").disabled = true;
    $("proofActions").hidden = true; $("addedActions").hidden = false;
    $("goToCart").focus();
  }
  if (e.data.type === "vp:cart-error") {
    $("addToCart").textContent = "Add to cart"; $("addToCart").disabled = false;
    const n = $("proofSaved"); n.hidden = false; n.className = "notice error"; n.textContent = e.data.message || "The design could not be added to the cart.";
  }
});

$("goToCart").onclick = () => window.parent.postMessage({ type: "vp:go-to-cart" }, "*");
$("designAnother").onclick = () => {
  // keeps the current image and options, so a second size or shape is one click away
  saved = null;
  $("proofDialog").close();
  window.scrollTo({ top: 0, behavior: "smooth" });
};

/* keep the iframe as tall as the page */
if (embedded) {
  const post = () => window.parent.postMessage({ type: "vp:height", height: document.documentElement.scrollHeight }, "*");
  new ResizeObserver(post).observe(document.body);
  window.addEventListener("load", post);
}

/* ---------- wiring ---------- */
async function loadScene(sc) {
  const [p, s] = await Promise.all([fetch(sc.photo).then((r) => r.blob()).then(createImageBitmap), fetch(sc.shade).then((r) => r.blob()).then(createImageBitmap)]);
  sc.W = p.width; sc.H = p.height;
  const c = canvas(sc.W, sc.H), x = ctx2d(c); x.drawImage(p, 0, 0); sc.pixels = x.getImageData(0, 0, sc.W, sc.H).data;
  x.clearRect(0, 0, sc.W, sc.H); x.drawImage(s, 0, 0, sc.W, sc.H);
  const sd = x.getImageData(0, 0, sc.W, sc.H).data, r = new Uint8Array(sc.W * sc.H);
  for (let i = 0; i < r.length; i++) r[i] = sd[i * 4];
  sc.shadeR = r;
}
async function loadSample(path, name) {
  const b = await (await fetch(path)).blob();
  await setArt(new File([b], name, { type: b.type || "image/jpeg" }), `${name} (sample)`);
  if (art) { art.sample = true; updateReview(); }
}

const clampV = (v, a, b) => Math.max(a, Math.min(b, v));
const flat = $("flat"), pointers = new Map();
let pinchDist = 0;
function moveBy(dxCss, dyCss) {
  if (!lastPan) return;
  const k = flat.width / flat.getBoundingClientRect().width / PX;   // css px -> mm
  if (lastPan.panX > 0.05) view.tx = clampV(view.tx + (dxCss * k) / lastPan.panX, -1, 1);
  if (lastPan.panY > 0.05) view.ty = clampV(view.ty + (dyCss * k) / lastPan.panY, -1, 1);
  framingChanged();
}
function zoomTo(z) { view.zoom = clampV(z, 1, 4); $("zoom").value = String(view.zoom); framingChanged(); }
flat.addEventListener("pointerdown", (e) => { if (!pannable) return; flat.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); pinchDist = 0; });
flat.addEventListener("pointermove", (e) => {
  if (!pannable || !pointers.has(e.pointerId)) return;
  const prev = pointers.get(e.pointerId), cur = { x: e.clientX, y: e.clientY };
  pointers.set(e.pointerId, cur);
  if (pointers.size === 1) moveBy(cur.x - prev.x, cur.y - prev.y);
  else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchDist) zoomTo(view.zoom * d / pinchDist);
    pinchDist = d;
  }
});
const endPointer = (e) => { pointers.delete(e.pointerId); pinchDist = 0; };
flat.addEventListener("pointerup", endPointer); flat.addEventListener("pointercancel", endPointer);
flat.addEventListener("wheel", (e) => { if (!pannable) return; e.preventDefault(); zoomTo(view.zoom * Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
flat.addEventListener("keydown", (e) => {
  if (!pannable) return;
  const step = 0.08, map = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (map[e.key]) { e.preventDefault(); view.tx = clampV(view.tx + map[e.key][0] * step, -1, 1); view.ty = clampV(view.ty + map[e.key][1] * step, -1, 1); framingChanged(); }
  else if (e.key === "+" || e.key === "=") zoomTo(view.zoom * 1.1);
  else if (e.key === "-") zoomTo(view.zoom / 1.1);
});
$("zoom").addEventListener("input", (e) => zoomTo(Number(e.target.value)));
$("resetView").onclick = () => { view.zoom = 1; view.tx = 0; view.ty = 0; $("zoom").value = "1"; framingChanged(); };
$("rotate").onclick = () => { state.rotate = !state.rotate; changed(); };
$("file").onchange = (e) => { const f = e.target.files[0]; if (f) setArt(f, f.name); e.target.value = ""; };
const drop = $("drop");
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); const f = e.dataTransfer.files[0]; if (f) setArt(f, f.name); });
$("sample1").onclick = () => loadSample("samples/explore-more.jpg", "explore-more.jpg");
$("sample2").onclick = () => loadSample("samples/mountains.jpg", "mountains.jpg");
$("review").onclick = review;

(async () => {
  try {
    CFG = await (await fetch("../api/config")).json();
    loadOptions(); buttons();
    await Promise.all(SCENES.map(loadScene)); cards();
  } catch (e) { setStatus("The configurator could not load. Please reload the page.", true); return; }
  setStatus("Upload your design to see it on the mockups.");
  await loadSample("samples/explore-more.jpg", "explore-more.jpg");
})();
