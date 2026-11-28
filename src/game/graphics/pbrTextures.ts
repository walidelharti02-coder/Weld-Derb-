// Procedural offscreen-canvas PBR textures (map / roughnessMap / bumpMap /
// emissiveMap / normalMap). Everything is generated at runtime on the client —
// zero texture downloads, crisp at any resolution, tuned for mobile GPUs.

import * as THREE from "three";
import { makeRng } from "../math";

export interface PbrSet {
  map: THREE.CanvasTexture;
  roughnessMap?: THREE.CanvasTexture;
  bumpMap?: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
  normalMap?: THREE.CanvasTexture;
}

type Ctx = CanvasRenderingContext2D;

function canvas(w: number, h: number): { c: HTMLCanvasElement; g: Ctx } {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (!g) throw new Error("2D canvas unavailable");
  return { c, g };
}

function tex(c: HTMLCanvasElement, color: boolean, anisotropy = 4): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = anisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

/** tileable value-noise canvas (grayscale), cheap to scale up */
function noiseCanvas(size: number, cells: number, seed: number, octaves = 4): HTMLCanvasElement {
  const rng = makeRng(seed);
  const lattices: Float32Array[] = [];
  for (let o = 0; o < octaves; o++) {
    const n = cells << o;
    const arr = new Float32Array(n * n);
    for (let i = 0; i < arr.length; i++) arr[i] = rng();
    lattices.push(arr);
  }
  const { c, g } = canvas(size, size);
  const img = g.createImageData(size, size);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let v = 0;
      let amp = 0.5;
      let norm = 0;
      for (let o = 0; o < octaves; o++) {
        const n = cells << o;
        const fx = (x / size) * n;
        const fy = (y / size) * n;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = smooth(fx - x0);
        const ty = smooth(fy - y0);
        const L = lattices[o];
        const at = (ix: number, iy: number) => L[((iy % n) * n + (ix % n)) | 0];
        const a = at(x0, y0);
        const b = at(x0 + 1, y0);
        const cc = at(x0, y0 + 1);
        const d = at(x0 + 1, y0 + 1);
        v += amp * (a + (b - a) * tx + (cc - a) * ty + (a - b - cc + d) * tx * ty);
        norm += amp;
        amp *= 0.5;
      }
      const g8 = Math.round((v / norm) * 255);
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = g8;
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  return c;
}

function overlayNoise(g: Ctx, w: number, h: number, noise: HTMLCanvasElement, alpha: number, mode: GlobalCompositeOperation) {
  g.save();
  g.globalAlpha = alpha;
  g.globalCompositeOperation = mode;
  g.drawImage(noise, 0, 0, w, h);
  g.restore();
}

function speckle(g: Ctx, w: number, h: number, count: number, rng: () => number, colors: string[], maxSize = 2) {
  for (let i = 0; i < count; i++) {
    g.fillStyle = colors[Math.floor(rng() * colors.length)];
    const s = 0.5 + rng() * maxSize;
    g.fillRect(rng() * w, rng() * h, s, s);
  }
}

// =========================================================== ASPHALT (wet)

/** road ribbon: u = across width, v = along 24 m */
export function createAsphalt(scale: number, marked: boolean, seed = 7): PbrSet {
  const W = Math.round(256 * scale);
  const H = Math.round(1024 * scale);
  const rng = makeRng(seed);
  const col = canvas(W, H);
  const rough = canvas(W, H);
  const bump = canvas(W, H);
  const n1 = noiseCanvas(128, 8, seed);
  const n2 = noiseCanvas(128, 4, seed + 1, 3);

  // base
  col.g.fillStyle = "#3b3b3e";
  col.g.fillRect(0, 0, W, H);
  overlayNoise(col.g, W, H, n1, 0.35, "overlay");
  speckle(col.g, W, H, 9000 * scale * scale, rng, ["#555558", "#2c2c2e", "#4a4744", "#616065"], 1.6);
  // tyre tracks (slightly polished & darker)
  const grd = col.g.createLinearGradient(0, 0, W, 0);
  grd.addColorStop(0, "rgba(0,0,0,0)");
  grd.addColorStop(0.28, "rgba(0,0,0,0.18)");
  grd.addColorStop(0.36, "rgba(0,0,0,0)");
  grd.addColorStop(0.64, "rgba(0,0,0,0)");
  grd.addColorStop(0.72, "rgba(0,0,0,0.18)");
  grd.addColorStop(1, "rgba(0,0,0,0)");
  col.g.fillStyle = grd;
  col.g.fillRect(0, 0, W, H);

  rough.g.fillStyle = "rgb(110,110,110)";
  rough.g.fillRect(0, 0, W, H);
  overlayNoise(rough.g, W, H, n2, 0.4, "overlay");
  bump.g.fillStyle = "rgb(128,128,128)";
  bump.g.fillRect(0, 0, W, H);
  overlayNoise(bump.g, W, H, n1, 0.6, "source-over");
  speckle(bump.g, W, H, 6000 * scale * scale, rng, ["#9a9a9a", "#5a5a5a"], 1.4);

  // cracks
  for (let k = 0; k < 9; k++) {
    let x = rng() * W;
    let y = rng() * H;
    let a = rng() * Math.PI * 2;
    col.g.strokeStyle = "rgba(20,20,20,0.75)";
    bump.g.strokeStyle = "rgba(30,30,30,1)";
    col.g.lineWidth = bump.g.lineWidth = 1 + rng() * 1.2;
    col.g.beginPath();
    bump.g.beginPath();
    col.g.moveTo(x, y);
    bump.g.moveTo(x, y);
    const steps = 10 + Math.floor(rng() * 20);
    for (let s = 0; s < steps; s++) {
      a += (rng() - 0.5) * 1.2;
      x += Math.cos(a) * 8 * scale;
      y += Math.sin(a) * 8 * scale;
      col.g.lineTo(x, y);
      bump.g.lineTo(x, y);
    }
    col.g.stroke();
    bump.g.stroke();
  }

  // markings
  const paint = (x: number, y: number, w: number, h: number) => {
    col.g.fillStyle = "rgba(232,230,220,0.92)";
    col.g.fillRect(x, y, w, h);
    rough.g.fillStyle = "rgb(150,150,150)";
    rough.g.fillRect(x, y, w, h);
    bump.g.fillStyle = "rgb(150,150,150)";
    bump.g.fillRect(x, y, w, h);
  };
  const lw = Math.max(2, 6 * scale);
  if (marked) {
    paint(W * 0.045, 0, lw, H);
    paint(W * 0.955 - lw, 0, lw, H);
    const dash = H / 8;
    for (let i = 0; i < 4; i++) paint(W / 2 - lw / 2, i * dash * 2, lw, dash);
  } else {
    // faded edge only
    col.g.fillStyle = "rgba(200,200,190,0.25)";
    col.g.fillRect(W * 0.04, 0, lw * 0.7, H);
    col.g.fillRect(W * 0.96 - lw, 0, lw * 0.7, H);
  }
  // worn paint
  speckle(col.g, W, H, 2500 * scale, rng, ["rgba(59,59,62,0.8)"], 3);

  return { map: tex(col.c, true, 8), roughnessMap: tex(rough.c, false, 8), bumpMap: tex(bump.c, false, 8) };
}

// =========================================================== SIDEWALK

/** sidewalk strip (u = 0 at the road edge) with the iconic red & white painted curb */
export function createSidewalk(scale: number): PbrSet {
  const W = Math.round(256 * scale);
  const H = Math.round(512 * scale);
  const rng = makeRng(11);
  const col = canvas(W, H);
  const bump = canvas(W, H);
  col.g.fillStyle = "#b9ab97";
  col.g.fillRect(0, 0, W, H);
  bump.g.fillStyle = "#909090";
  bump.g.fillRect(0, 0, W, H);
  const tile = 32 * scale;
  for (let y = 0; y < H; y += tile)
    for (let x = W * 0.14; x < W; x += tile) {
      const v = 160 + Math.floor(rng() * 40);
      col.g.fillStyle = `rgb(${v + 10},${v},${v - 18})`;
      col.g.fillRect(x + 1, y + 1, tile - 2, tile - 2);
      bump.g.fillStyle = "#a0a0a0";
      bump.g.fillRect(x + 1, y + 1, tile - 2, tile - 2);
    }
  overlayNoise(col.g, W, H, noiseCanvas(64, 4, 12, 3), 0.25, "multiply");
  // painted curb on the road side (u = 0) – red / white stripes every 1 m
  const stripe = H / 8;
  for (let i = 0; i < 8; i++) {
    col.g.fillStyle = i % 2 === 0 ? "#b8262b" : "#e9e4da";
    col.g.fillRect(0, i * stripe, W * 0.12, stripe);
  }
  bump.g.fillStyle = "#dcdcdc";
  bump.g.fillRect(0, 0, W * 0.12, H);
  return { map: tex(col.c, true, 8), bumpMap: tex(bump.c, false) };
}

// =========================================================== GROUND

export function createGround(scale: number): PbrSet {
  const S = Math.round(512 * scale);
  const rng = makeRng(21);
  const col = canvas(S, S);
  col.g.fillStyle = "#83936c";
  col.g.fillRect(0, 0, S, S);
  overlayNoise(col.g, S, S, noiseCanvas(128, 4, 22), 0.55, "overlay");
  // dry grass patches
  const grass = noiseCanvas(128, 3, 23, 3);
  col.g.save();
  col.g.globalCompositeOperation = "multiply";
  col.g.globalAlpha = 0.35;
  col.g.drawImage(grass, 0, 0, S, S);
  col.g.restore();
  speckle(col.g, S, S, 12000 * scale * scale, rng, ["#7d6b4f", "#c4ad88", "#6d7448", "#8a7a55"], 1.8);
  const bump = canvas(S, S);
  bump.g.drawImage(noiseCanvas(128, 8, 24), 0, 0, S, S);
  return { map: tex(col.c, true, 8), bumpMap: tex(bump.c, false) };
}

// =========================================================== FACADES

export const FACADE_PALETTES = [
  { wall: "#ece6da", stain: "#b9b1a2", trim: "#2f6f8f", shutter: "#2f7f8f", slab: "#d8d0c0" }, // whitewash
  { wall: "#d8b07a", stain: "#a8834f", trim: "#7a4b2a", shutter: "#6b3e22", slab: "#c99e66" }, // ochre / sand
  { wall: "#c8775c", stain: "#94523b", trim: "#e9d9bd", shutter: "#2c6b4f", slab: "#b5664c" }, // terracotta
];

/**
 * Facade tile = 4 bays (14 m) × 4 floors (12.8 m). Arched windows, iron
 * balconies, shutters, AC units, randomly lit windows in the emissive map.
 */
export function createFacade(palette: number, scale: number): PbrSet {
  const S = Math.round(1024 * scale);
  const p = FACADE_PALETTES[palette];
  const rng = makeRng(100 + palette * 17);
  const col = canvas(S, S);
  const emi = canvas(S, S);
  const bump = canvas(S, S);
  const rough = canvas(S, S);
  col.g.fillStyle = p.wall;
  col.g.fillRect(0, 0, S, S);
  overlayNoise(col.g, S, S, noiseCanvas(128, 6, 101 + palette), 0.28, "overlay");
  emi.g.fillStyle = "#000";
  emi.g.fillRect(0, 0, S, S);
  bump.g.fillStyle = "#808080";
  bump.g.fillRect(0, 0, S, S);
  overlayNoise(bump.g, S, S, noiseCanvas(128, 16, 102), 0.35, "source-over");
  rough.g.fillStyle = "rgb(225,225,225)";
  rough.g.fillRect(0, 0, S, S);

  const bay = S / 4;
  const floor = S / 4;
  for (let f = 0; f < 4; f++) {
    const y0 = f * floor;
    // floor slab band & rain stains
    col.g.fillStyle = p.slab;
    col.g.fillRect(0, y0 + floor - 10 * scale, S, 10 * scale);
    bump.g.fillStyle = "#b0b0b0";
    bump.g.fillRect(0, y0 + floor - 10 * scale, S, 10 * scale);
    const stain = col.g.createLinearGradient(0, y0 + floor, 0, y0 + floor - floor * 0.5);
    stain.addColorStop(0, `${p.stain}88`);
    stain.addColorStop(1, `${p.stain}00`);
    col.g.fillStyle = stain;
    col.g.fillRect(0, y0 + floor * 0.5, S, floor * 0.5 - 10 * scale);

    for (let b = 0; b < 4; b++) {
      const x0 = b * bay;
      const ww = bay * 0.42;
      const wh = floor * 0.56;
      const wx = x0 + (bay - ww) / 2;
      const wy = y0 + floor * 0.2;
      const arched = palette !== 0 || rng() < 0.5;
      const pathWindow = (g: Ctx, inset = 0) => {
        g.beginPath();
        if (arched) {
          const r = ww / 2 - inset;
          g.moveTo(wx + inset, wy + wh - inset);
          g.lineTo(wx + inset, wy + r + inset);
          g.arc(wx + ww / 2, wy + r + inset, r, Math.PI, 0);
          g.lineTo(wx + ww - inset, wy + wh - inset);
          g.closePath();
        } else g.rect(wx + inset, wy + inset, ww - inset * 2, wh - inset * 2);
      };
      // frame / reveal
      col.g.fillStyle = p.trim;
      pathWindow(col.g, -5 * scale);
      col.g.fill();
      bump.g.fillStyle = "#c8c8c8";
      pathWindow(bump.g, -5 * scale);
      bump.g.fill();
      // glass (dark, glossy)
      const glass = col.g.createLinearGradient(wx, wy, wx + ww, wy + wh);
      glass.addColorStop(0, "#1d2a33");
      glass.addColorStop(0.5, "#3b4e5c");
      glass.addColorStop(1, "#141d24");
      col.g.fillStyle = glass;
      pathWindow(col.g, 2 * scale);
      col.g.fill();
      bump.g.fillStyle = "#404040";
      pathWindow(bump.g, 2 * scale);
      bump.g.fill();
      rough.g.fillStyle = "rgb(30,30,30)";
      pathWindow(rough.g, 2 * scale);
      rough.g.fill();
      // lit windows
      const lit = rng();
      if (lit < 0.42) {
        const warm = lit < 0.32;
        const gr = emi.g.createRadialGradient(wx + ww / 2, wy + wh * 0.6, 2, wx + ww / 2, wy + wh * 0.6, ww);
        gr.addColorStop(0, warm ? "#ffd59a" : "#9fc4ff");
        gr.addColorStop(1, warm ? "#d07a2a" : "#3b5bbf");
        emi.g.fillStyle = gr;
        pathWindow(emi.g, 2 * scale);
        emi.g.fill();
      }
      // shutters (half closed)
      if (rng() < 0.45) {
        col.g.fillStyle = p.shutter;
        const sh = wh * (0.3 + rng() * 0.5);
        col.g.fillRect(wx + 2 * scale, wy + wh - sh, ww - 4 * scale, sh);
        emi.g.fillStyle = "#000";
        emi.g.fillRect(wx + 2 * scale, wy + wh - sh, ww - 4 * scale, sh);
        col.g.fillStyle = "rgba(0,0,0,0.25)";
        for (let s = 0; s < sh; s += 5 * scale) col.g.fillRect(wx + 2 * scale, wy + wh - sh + s, ww - 4 * scale, 1.2);
      }
      // window mullions
      col.g.strokeStyle = p.trim;
      col.g.lineWidth = 3 * scale;
      col.g.beginPath();
      col.g.moveTo(wx + ww / 2, wy + 4);
      col.g.lineTo(wx + ww / 2, wy + wh);
      col.g.stroke();
      // iron balcony
      if (f < 3 && rng() < 0.55) {
        const bx = wx - ww * 0.25;
        const bw = ww * 1.5;
        const by = wy + wh - floor * 0.17;
        const bh = floor * 0.19;
        col.g.fillStyle = "rgba(0,0,0,0.35)";
        col.g.fillRect(bx, by + bh, bw, 6 * scale); // shadow
        col.g.fillStyle = p.slab;
        col.g.fillRect(bx, by + bh - 4 * scale, bw, 6 * scale);
        col.g.strokeStyle = "#1c1c1f";
        col.g.lineWidth = 2 * scale;
        col.g.strokeRect(bx, by, bw, bh);
        for (let k = 0; k <= 10; k++) {
          col.g.beginPath();
          col.g.moveTo(bx + (bw * k) / 10, by);
          col.g.lineTo(bx + (bw * k) / 10, by + bh);
          col.g.stroke();
        }
        // decorative arabesque loop
        col.g.beginPath();
        col.g.arc(bx + bw / 2, by + bh / 2, bh * 0.3, 0, Math.PI * 2);
        col.g.stroke();
        emi.g.fillStyle = "#000";
        emi.g.fillRect(bx, by, bw, bh);
        bump.g.fillStyle = "#e0e0e0";
        bump.g.fillRect(bx, by, bw, 4 * scale);
      }
      // AC unit / satellite dish details
      if (rng() < 0.12) {
        const ax = x0 + bay * 0.78;
        const ay = wy + wh * 0.65;
        col.g.fillStyle = "#d9d9d6";
        col.g.fillRect(ax, ay, bay * 0.16, floor * 0.14);
        col.g.fillStyle = "#555";
        col.g.beginPath();
        col.g.arc(ax + bay * 0.08, ay + floor * 0.07, floor * 0.045, 0, Math.PI * 2);
        col.g.fill();
        bump.g.fillStyle = "#f0f0f0";
        bump.g.fillRect(ax, ay, bay * 0.16, floor * 0.14);
      }
    }
  }
  // top cornice stripe of zellige-like colour on whitewash
  if (palette === 0) {
    col.g.fillStyle = "#2f6f8f";
    col.g.fillRect(0, 0, S, 5 * scale);
  }
  return {
    map: tex(col.c, true, 8),
    emissiveMap: tex(emi.c, true, 8),
    bumpMap: tex(bump.c, false),
    roughnessMap: tex(rough.c, false),
  };
}

// =========================================================== SHOPFRONTS

const SHOPS = [
  { ar: "مقهى", fr: "CAFÉ", sign: "#1f6b3a", neon: "#5cff9a" },
  { ar: "حانوت", fr: "HANOUT", sign: "#b8262b", neon: "#ffcf4a" },
  { ar: "مخبزة", fr: "BOULANGERIE", sign: "#1d4f8f", neon: "#7fd0ff" },
  { ar: "صيدلية", fr: "PHARMACIE", sign: "#0f7a4a", neon: "#4dff7a" },
];

/** ground-floor atlas: 4 shops × 6 m wide, 3.6 m tall */
export function createShopfronts(scale: number): PbrSet {
  const W = Math.round(1024 * scale);
  const H = Math.round(256 * scale);
  const rng = makeRng(300);
  const col = canvas(W, H);
  const emi = canvas(W, H);
  col.g.fillStyle = "#8c8174";
  col.g.fillRect(0, 0, W, H);
  emi.g.fillStyle = "#000";
  emi.g.fillRect(0, 0, W, H);
  const sw = W / 4;
  SHOPS.forEach((s, i) => {
    const x0 = i * sw;
    // pillar
    col.g.fillStyle = "#cfc6b6";
    col.g.fillRect(x0, 0, sw * 0.06, H);
    // sign board
    const sy = H * 0.08;
    const sh = H * 0.24;
    col.g.fillStyle = s.sign;
    col.g.fillRect(x0 + sw * 0.08, sy, sw * 0.86, sh);
    col.g.fillStyle = "#fff";
    col.g.textAlign = "center";
    col.g.textBaseline = "middle";
    col.g.font = `bold ${Math.round(sh * 0.62)}px Tahoma, 'Segoe UI', sans-serif`;
    col.g.fillText(s.ar, x0 + sw * 0.33, sy + sh / 2);
    col.g.font = `bold ${Math.round(sh * 0.36)}px 'Segoe UI', Arial, sans-serif`;
    col.g.fillText(s.fr, x0 + sw * 0.72, sy + sh / 2);
    // neon glow of the sign
    emi.g.fillStyle = s.neon;
    emi.g.textAlign = "center";
    emi.g.textBaseline = "middle";
    emi.g.font = `bold ${Math.round(sh * 0.62)}px Tahoma, 'Segoe UI', sans-serif`;
    emi.g.fillText(s.ar, x0 + sw * 0.33, sy + sh / 2);
    emi.g.font = `bold ${Math.round(sh * 0.36)}px 'Segoe UI', Arial, sans-serif`;
    emi.g.fillText(s.fr, x0 + sw * 0.72, sy + sh / 2);
    emi.g.strokeStyle = s.neon;
    emi.g.lineWidth = 2 * scale;
    emi.g.strokeRect(x0 + sw * 0.09, sy + 2, sw * 0.84, sh - 4);
    if (i === 3) {
      // pharmacy green cross
      emi.g.fillStyle = s.neon;
      col.g.fillStyle = "#3dff6a";
      const cx = x0 + sw * 0.9;
      const cy = H * 0.55;
      const a = H * 0.06;
      for (const g of [emi.g, col.g]) {
        g.fillRect(cx - a / 2, cy - a * 1.5, a, a * 3);
        g.fillRect(cx - a * 1.5, cy - a / 2, a * 3, a);
      }
    }
    // striped awning
    const ay = sy + sh;
    for (let k = 0; k < 10; k++) {
      col.g.fillStyle = k % 2 ? "#e9e2d2" : s.sign;
      col.g.beginPath();
      col.g.moveTo(x0 + sw * 0.08 + (sw * 0.86 * k) / 10, ay);
      col.g.lineTo(x0 + sw * 0.08 + (sw * 0.86 * (k + 1)) / 10, ay);
      col.g.lineTo(x0 + sw * 0.08 + (sw * 0.86 * (k + 1)) / 10, ay + H * 0.08);
      col.g.lineTo(x0 + sw * 0.08 + (sw * 0.86 * k) / 10, ay + H * 0.12);
      col.g.fill();
    }
    // shop window (warm interior)
    const wy = ay + H * 0.14;
    const wh = H - wy - H * 0.04;
    const wx = x0 + sw * 0.12;
    const ww = sw * 0.8;
    const glass = col.g.createLinearGradient(0, wy, 0, wy + wh);
    glass.addColorStop(0, "#5b4a33");
    glass.addColorStop(1, "#2a2118");
    col.g.fillStyle = glass;
    col.g.fillRect(wx, wy, ww, wh);
    // goods silhouettes
    for (let k = 0; k < 14; k++) {
      col.g.fillStyle = ["#c9a23a", "#a8452f", "#e4d7b0", "#3f7a52"][Math.floor(rng() * 4)];
      col.g.fillRect(wx + rng() * ww * 0.95, wy + wh * (0.3 + rng() * 0.6), 6 * scale, 10 * scale);
    }
    const lit = emi.g.createLinearGradient(0, wy, 0, wy + wh);
    lit.addColorStop(0, "#ffe2a8");
    lit.addColorStop(1, "#b0661f");
    emi.g.fillStyle = lit;
    emi.g.globalAlpha = 0.75;
    emi.g.fillRect(wx, wy, ww, wh);
    emi.g.globalAlpha = 1;
    // half-open rolling shutter on some
    if (i % 2 === 1) {
      col.g.fillStyle = "#9da3a6";
      col.g.fillRect(wx, wy, ww * 0.45, wh);
      emi.g.fillStyle = "#000";
      emi.g.fillRect(wx, wy, ww * 0.45, wh);
      col.g.fillStyle = "rgba(0,0,0,0.25)";
      for (let k = 0; k < wh; k += 4 * scale) col.g.fillRect(wx, wy + k, ww * 0.45, 1);
    }
    // door frame
    col.g.strokeStyle = "#3a2d22";
    col.g.lineWidth = 3 * scale;
    col.g.strokeRect(wx, wy, ww, wh);
  });
  overlayNoise(col.g, W, H, noiseCanvas(64, 8, 301, 3), 0.18, "multiply");
  return { map: tex(col.c, true, 8), emissiveMap: tex(emi.c, true, 8) };
}

// =========================================================== ROOFS

export function createRoofFlat(scale: number): PbrSet {
  const S = Math.round(256 * scale);
  const rng = makeRng(400);
  const col = canvas(S, S);
  col.g.fillStyle = "#b9b0a2";
  col.g.fillRect(0, 0, S, S);
  const t = S / 8;
  for (let y = 0; y < S; y += t)
    for (let x = 0; x < S; x += t) {
      const v = 160 + Math.floor(rng() * 30);
      col.g.fillStyle = `rgb(${v + 12},${v + 4},${v - 8})`;
      col.g.fillRect(x + 1, y + 1, t - 2, t - 2);
    }
  overlayNoise(col.g, S, S, noiseCanvas(64, 4, 401, 3), 0.45, "multiply");
  return { map: tex(col.c, true) };
}

export function createRoofTiles(scale: number, color = "#b4573a"): PbrSet {
  const S = Math.round(256 * scale);
  const col = canvas(S, S);
  const bump = canvas(S, S);
  col.g.fillStyle = color;
  col.g.fillRect(0, 0, S, S);
  const row = S / 10;
  for (let r = 0; r < 10; r++) {
    const g = col.g.createLinearGradient(0, r * row, 0, (r + 1) * row);
    g.addColorStop(0, "rgba(255,255,255,0.15)");
    g.addColorStop(1, "rgba(0,0,0,0.35)");
    col.g.fillStyle = g;
    col.g.fillRect(0, r * row, S, row);
    const bg = bump.g.createLinearGradient(0, r * row, 0, (r + 1) * row);
    bg.addColorStop(0, "#fff");
    bg.addColorStop(1, "#222");
    bump.g.fillStyle = bg;
    bump.g.fillRect(0, r * row, S, row);
    for (let x = (r % 2) * (row / 2); x < S; x += row) {
      col.g.fillStyle = "rgba(0,0,0,0.25)";
      col.g.fillRect(x, r * row, 1.5, row);
    }
  }
  return { map: tex(col.c, true), bumpMap: tex(bump.c, false) };
}

// =========================================================== ZELLIGE & STONE

/** 8-point star zellige mosaic */
export function createZellige(scale: number, main = "#1f7a5a", accent = "#e8e2d0"): PbrSet {
  const S = Math.round(256 * scale);
  const col = canvas(S, S);
  const rough = canvas(S, S);
  col.g.fillStyle = accent;
  col.g.fillRect(0, 0, S, S);
  rough.g.fillStyle = "rgb(60,60,60)";
  rough.g.fillRect(0, 0, S, S);
  const cell = S / 4;
  const star = (cx: number, cy: number, r: number, fill: string) => {
    col.g.fillStyle = fill;
    col.g.beginPath();
    for (let k = 0; k < 16; k++) {
      const a = (k * Math.PI) / 8;
      const rr = k % 2 ? r * 0.55 : r;
      col.g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    col.g.closePath();
    col.g.fill();
  };
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 5; x++) {
      star(x * cell, y * cell, cell * 0.5, main);
      star(x * cell, y * cell, cell * 0.22, "#c9a23a");
      star(x * cell + cell / 2, y * cell + cell / 2, cell * 0.2, "#1d3f7a");
    }
  col.g.strokeStyle = "rgba(0,0,0,0.25)";
  col.g.lineWidth = 1;
  for (let i = 0; i <= S; i += cell / 4) {
    col.g.beginPath();
    col.g.moveTo(i, 0);
    col.g.lineTo(i, S);
    col.g.moveTo(0, i);
    col.g.lineTo(S, i);
    col.g.stroke();
  }
  return { map: tex(col.c, true), roughnessMap: tex(rough.c, false) };
}

export function createStone(scale: number, color = "#cfb48a", seed = 500): PbrSet {
  const S = Math.round(256 * scale);
  const rng = makeRng(seed);
  const col = canvas(S, S);
  const bump = canvas(S, S);
  col.g.fillStyle = color;
  col.g.fillRect(0, 0, S, S);
  bump.g.fillStyle = "#333";
  bump.g.fillRect(0, 0, S, S);
  const rh = S / 8;
  for (let r = 0; r < 8; r++) {
    const off = (r % 2) * (S / 8);
    for (let x = -S / 4; x < S; x += S / 4) {
      const shade = Math.floor((rng() - 0.5) * 30);
      col.g.fillStyle = `rgba(${shade > 0 ? 255 : 0},${shade > 0 ? 240 : 0},${shade > 0 ? 220 : 0},${Math.abs(shade) / 200})`;
      col.g.fillRect(x + off + 1.5, r * rh + 1.5, S / 4 - 3, rh - 3);
      bump.g.fillStyle = "#b0b0b0";
      bump.g.fillRect(x + off + 1.5, r * rh + 1.5, S / 4 - 3, rh - 3);
    }
  }
  overlayNoise(col.g, S, S, noiseCanvas(64, 8, seed + 1, 3), 0.35, "overlay");
  return { map: tex(col.c, true), bumpMap: tex(bump.c, false) };
}

export function createGlassTowers(scale: number): PbrSet {
  const W = Math.round(256 * scale);
  const H = Math.round(512 * scale);
  const rng = makeRng(600);
  const col = canvas(W, H);
  const emi = canvas(W, H);
  col.g.fillStyle = "#24323f";
  col.g.fillRect(0, 0, W, H);
  emi.g.fillStyle = "#000";
  emi.g.fillRect(0, 0, W, H);
  const cw = W / 8;
  const ch = H / 16;
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 8; x++) {
      const g = col.g.createLinearGradient(0, y * ch, 0, (y + 1) * ch);
      g.addColorStop(0, "#5f7d96");
      g.addColorStop(1, "#1d2a36");
      col.g.fillStyle = g;
      col.g.fillRect(x * cw + 1.5, y * ch + 2, cw - 3, ch - 4);
      if (rng() < 0.4) {
        emi.g.fillStyle = rng() < 0.7 ? "#ffe6b0" : "#bcd8ff";
        emi.g.fillRect(x * cw + 1.5, y * ch + 2, cw - 3, ch - 4);
      }
    }
  return { map: tex(col.c, true), emissiveMap: tex(emi.c, true) };
}

// =========================================================== NATURE / FX

export function createPalmFrond(): THREE.CanvasTexture {
  const W = 128;
  const H = 512;
  const { c, g } = canvas(W, H);
  g.clearRect(0, 0, W, H);
  g.strokeStyle = "#6b6a2a";
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(W / 2, H);
  g.lineTo(W / 2, 0);
  g.stroke();
  const rng = makeRng(700);
  for (let y = 8; y < H - 10; y += 7) {
    const len = (W / 2 - 4) * Math.sin((y / H) * Math.PI) ** 0.6;
    for (const side of [-1, 1]) {
      const green = 70 + Math.floor(rng() * 50);
      g.strokeStyle = `rgb(${40 + Math.floor(rng() * 30)},${green + 40},${30 + Math.floor(rng() * 20)})`;
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(W / 2, y);
      g.quadraticCurveTo(W / 2 + side * len * 0.5, y + 4, W / 2 + side * len, y + 18);
      g.stroke();
    }
  }
  const t = tex(c, true);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export function createBark(): PbrSet {
  const W = 128;
  const H = 256;
  const col = canvas(W, H);
  const bump = canvas(W, H);
  col.g.fillStyle = "#7a634a";
  col.g.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 10) {
    col.g.fillStyle = "rgba(40,28,18,0.6)";
    col.g.fillRect(0, y, W, 3);
    bump.g.fillStyle = "#fff";
    bump.g.fillRect(0, y + 3, W, 7);
  }
  overlayNoise(col.g, W, H, noiseCanvas(64, 8, 701, 3), 0.4, "overlay");
  return { map: tex(col.c, true), bumpMap: tex(bump.c, false) };
}

export function createGlowSprite(): THREE.CanvasTexture {
  const S = 128;
  const { c, g } = canvas(S, S);
  const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  gr.addColorStop(0, "rgba(255,255,255,1)");
  gr.addColorStop(0.15, "rgba(255,240,210,0.85)");
  gr.addColorStop(0.45, "rgba(255,190,120,0.25)");
  gr.addColorStop(1, "rgba(255,160,80,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, S, S);
  const t = tex(c, true);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export function createSmokeSprite(): THREE.CanvasTexture {
  const S = 64;
  const { c, g } = canvas(S, S);
  const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  gr.addColorStop(0, "rgba(255,255,255,0.9)");
  gr.addColorStop(0.5, "rgba(230,230,230,0.4)");
  gr.addColorStop(1, "rgba(220,220,220,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, S, S);
  const t = tex(c, true);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** tileable ocean normal map from summed sine waves */
export function createSeaNormal(): THREE.CanvasTexture {
  const S = 256;
  const { c, g } = canvas(S, S);
  const img = g.createImageData(S, S);
  const h = (x: number, y: number) => {
    const u = (x / S) * Math.PI * 2;
    const v = (y / S) * Math.PI * 2;
    return (
      Math.sin(u * 3 + v * 2) * 0.5 +
      Math.sin(u * 7 - v * 5) * 0.25 +
      Math.sin(u * 13 + v * 11) * 0.12 +
      Math.sin(-u * 5 + v * 17) * 0.1
    );
  };
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const dx = h(x + 1, y) - h(x - 1, y);
      const dy = h(x, y + 1) - h(x, y - 1);
      const nx = -dx * 2;
      const ny = -dy * 2;
      const nz = 1;
      const l = Math.hypot(nx, ny, nz);
      const i = (y * S + x) * 4;
      img.data[i] = ((nx / l) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((ny / l) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((nz / l) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  return tex(c, false);
}

export function createCrate(label: string, color: string): THREE.CanvasTexture {
  const S = 128;
  const { c, g } = canvas(S, S);
  g.fillStyle = "#a57b4a";
  g.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += S / 5) {
    g.fillStyle = "#c79a62";
    g.fillRect(4, y + 3, S - 8, S / 5 - 6);
  }
  g.fillStyle = color;
  g.font = "bold 30px Tahoma, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(label, S / 2, S / 2);
  return tex(c, true);
}

/** petit-taxi roof sign: "TAXI / طاكسي" */
export function createTaxiSign(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const W = 256;
  const H = 64;
  const col = canvas(W, H);
  const emi = canvas(W, H);
  col.g.fillStyle = "#f3eee0";
  col.g.fillRect(0, 0, W, H);
  emi.g.fillStyle = "#000";
  emi.g.fillRect(0, 0, W, H);
  for (const [g, c] of [
    [col.g, "#b8121f"],
    [emi.g, "#ffd27a"],
  ] as [Ctx, string][]) {
    g.fillStyle = c;
    g.textBaseline = "middle";
    g.textAlign = "center";
    g.font = "bold 34px 'Segoe UI', Arial, sans-serif";
    g.fillText("TAXI", W * 0.28, H / 2);
    g.font = "bold 34px Tahoma, sans-serif";
    g.fillText("طاكسي", W * 0.72, H / 2);
  }
  return { map: tex(col.c, true), emissive: tex(emi.c, true) };
}

export function createPoliceDecal(): THREE.CanvasTexture {
  const W = 256;
  const H = 64;
  const { c, g } = canvas(W, H);
  g.fillStyle = "#f2f2f2";
  g.fillRect(0, 0, W, H);
  g.fillStyle = "#1b4fa0";
  g.fillRect(0, H * 0.62, W, H * 0.38);
  g.fillStyle = "#1b4fa0";
  g.font = "bold 26px 'Segoe UI', Arial, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText("POLICE  الشرطة", W / 2, H * 0.32);
  return tex(c, true);
}

// =========================================================== LIBRARY

export interface TextureLibrary {
  asphaltMarked: PbrSet;
  asphaltPlain: PbrSet;
  sidewalk: PbrSet;
  ground: PbrSet;
  facades: PbrSet[];
  shopfronts: PbrSet;
  roofFlat: PbrSet;
  roofTiles: PbrSet;
  roofGreen: PbrSet;
  zellige: PbrSet;
  zelligeBlue: PbrSet;
  marble: PbrSet;
  glassTowers: PbrSet;
  palmFrond: THREE.CanvasTexture;
  bark: PbrSet;
  glow: THREE.CanvasTexture;
  smoke: THREE.CanvasTexture;
  seaNormal: THREE.CanvasTexture;
  stone: (color: string) => PbrSet;
  dispose: () => void;
}

export function createTextureLibrary(scale: number): TextureLibrary {
  const all: THREE.Texture[] = [];
  const track = <T extends PbrSet | THREE.CanvasTexture>(x: T): T => {
    if (x instanceof THREE.Texture) all.push(x);
    else
      for (const v of Object.values(x as PbrSet)) {
        if (v instanceof THREE.Texture) all.push(v);
      }
    return x;
  };
  const stoneCache = new Map<string, PbrSet>();
  return {
    asphaltMarked: track(createAsphalt(scale, true, 7)),
    asphaltPlain: track(createAsphalt(scale * 0.75, false, 9)),
    sidewalk: track(createSidewalk(scale)),
    ground: track(createGround(scale)),
    facades: [0, 1, 2].map((p) => track(createFacade(p, scale))),
    shopfronts: track(createShopfronts(scale)),
    roofFlat: track(createRoofFlat(scale)),
    roofTiles: track(createRoofTiles(scale)),
    roofGreen: track(createRoofTiles(scale, "#1f7a4e")),
    zellige: track(createZellige(scale)),
    zelligeBlue: track(createZellige(scale, "#2f6fbf", "#efe8d6")),
    marble: track(createStone(scale, "#e9e3d6", 510)),
    glassTowers: track(createGlassTowers(scale)),
    palmFrond: track(createPalmFrond()),
    bark: track(createBark()),
    glow: track(createGlowSprite()),
    smoke: track(createSmokeSprite()),
    seaNormal: track(createSeaNormal()),
    stone: (color: string) => {
      const hit = stoneCache.get(color);
      if (hit) return hit;
      const s = track(createStone(scale, color, 520 + stoneCache.size));
      stoneCache.set(color, s);
      return s;
    },
    dispose: () => all.forEach((t) => t.dispose()),
  };
}
