// Modular real-world map loader for Moroccan cities.
//
//  1. Instant base map: Casablanca → pre-baked GeoJSON (casablancaFallback.ts),
//     other cities → real arterials/landmarks from cities.ts.
//     Both are densified with deterministic district street grids & blocks.
//  2. Real OSM upgrade: roads + building footprints from the Overpass API for
//     the city's focus area (5 s hard timeout, localStorage cache). When it
//     arrives it is merged into the base map and the world is rebuilt live.
//  3. Optional Google Photorealistic 3D Tiles hook (NEXT_PUBLIC_GOOGLE_MAPS_API_KEY).
//
// All functions here are pure data (no DOM besides fetch/localStorage) and are
// only ever called client-side.

import { CASABLANCA_FALLBACK } from "./casablancaFallback";
import { CITIES, type CityDef, type District } from "./cities";
import type {
  Bounds,
  Building,
  BuildingUse,
  CityId,
  GameMap,
  Landmark,
  LandmarkDef,
  LonLat,
  OBB,
  Poi,
  RawBuilding,
  RawMapData,
  RawRoad,
  Road,
  RoadGraph,
  RoadKind,
  Vec2,
} from "./types";
import { clamp, distToSegment, hashString, makeRng, pointInPolygon } from "../math";

// ---------------------------------------------------------------- constants

export const OVERPASS_URL =
  process.env.NEXT_PUBLIC_OVERPASS_URL || "https://overpass-api.de/api/interpreter";
export const OVERPASS_TIMEOUT_MS = 5000;
const CACHE_PREFIX = "weldderb:osm:v2:";
const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;

export const ROAD_WIDTH: Record<RoadKind, number> = {
  primary: 15,
  secondary: 11,
  tertiary: 9,
  residential: 7,
  service: 5,
  pedestrian: 5,
};

const FLOOR_H = 3.2;

// --------------------------------------------------------------- projection

export interface Projector {
  toLocal: (ll: LonLat) => Vec2;
  toLonLat: (p: Vec2) => LonLat;
}

export function makeProjector(origin: { lat: number; lon: number }): Projector {
  // WGS84 metres per degree at the origin latitude: keeps the local frame
  // aligned with the ECEF/ENU frame used by Google 3D Tiles (< 1 m over 5 km).
  const phi = (origin.lat * Math.PI) / 180;
  const kx = 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi) + 0.118 * Math.cos(5 * phi);
  const kz = 111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi) - 0.0023 * Math.cos(6 * phi);
  return {
    toLocal: ([lon, lat]) => ({ x: (lon - origin.lon) * kx, z: -(lat - origin.lat) * kz }),
    toLonLat: (p) => [origin.lon + p.x / kx, origin.lat - p.z / kz],
  };
}

// ------------------------------------------------------- Google 3D Tiles hook

export interface Google3DTilesConfig {
  rootUrl: string;
  apiKey: string;
  attribution: string;
}

/**
 * Architecture hook for Google Photorealistic 3D Tiles. Returns null when no
 * key is configured (default OSM + procedural PBR mode is never blocked).
 * A 3D Tiles renderer (e.g. `3d-tiles-renderer`) can stream `rootUrl` and be
 * positioned with `makeProjector(city.origin)`.
 */
export function getGoogle3DTilesConfig(): Google3DTilesConfig | null {
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!apiKey) return null;
  return {
    apiKey,
    rootUrl: `https://tile.googleapis.com/v1/3dtiles/root.json?key=${encodeURIComponent(apiKey)}`,
    attribution: "Map data ©Google",
  };
}

// ------------------------------------------------------------ base raw data

function casablancaBase(): RawMapData {
  const roads: RawRoad[] = [];
  const landmarks: LandmarkDef[] = [];
  let sea: LonLat[] | undefined;
  CASABLANCA_FALLBACK.features.forEach((f, i) => {
    if (f.geometry.type === "LineString" && "highway" in f.properties) {
      roads.push({ id: `casa-${i}`, kind: f.properties.highway, name: f.properties.name, pts: f.geometry.coordinates });
    } else if (f.geometry.type === "Point" && "landmark" in f.properties) {
      const p = f.properties;
      landmarks.push({
        id: p.id,
        kind: p.landmark,
        name: p.name,
        nameAr: p.nameAr,
        pos: f.geometry.coordinates,
        rotation: p.rotation,
        exclusion: p.exclusion,
        tint: p.tint,
      });
    } else if (f.geometry.type === "Polygon") {
      sea = f.geometry.coordinates[0];
    }
  });
  return { cityId: "casablanca", source: "fallback", roads, buildings: [], landmarks, sea };
}

export function getBaseRawData(cityId: CityId): RawMapData {
  if (cityId === "casablanca") return casablancaBase();
  const city = CITIES[cityId];
  return {
    cityId,
    source: "procedural",
    roads: city.arterials.map((a, i) => ({ id: `${cityId}-art-${i}`, kind: a.kind, name: a.name, pts: a.pts })),
    buildings: [],
    landmarks: city.landmarks,
    sea: city.sea,
  };
}

// ------------------------------------------------------------ spatial hash

class SegmentHash {
  private cells = new Map<string, number[]>();
  readonly segs: { a: Vec2; b: Vec2; road: number; idx: number; halfW: number }[] = [];
  constructor(private cell: number) {}
  private key(cx: number, cz: number) {
    return `${cx},${cz}`;
  }
  add(a: Vec2, b: Vec2, road: number, idx: number, halfW: number) {
    const id = this.segs.length;
    this.segs.push({ a, b, road, idx, halfW });
    const x0 = Math.floor(Math.min(a.x, b.x) / this.cell);
    const x1 = Math.floor(Math.max(a.x, b.x) / this.cell);
    const z0 = Math.floor(Math.min(a.z, b.z) / this.cell);
    const z1 = Math.floor(Math.max(a.z, b.z) / this.cell);
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++) {
        const k = this.key(x, z);
        const list = this.cells.get(k);
        if (list) list.push(id);
        else this.cells.set(k, [id]);
      }
  }
  query(minX: number, minZ: number, maxX: number, maxZ: number, out: Set<number>) {
    out.clear();
    const x0 = Math.floor(minX / this.cell);
    const x1 = Math.floor(maxX / this.cell);
    const z0 = Math.floor(minZ / this.cell);
    const z1 = Math.floor(maxZ / this.cell);
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++) {
        const list = this.cells.get(this.key(x, z));
        if (list) for (const id of list) out.add(id);
      }
    return out;
  }
  forEachCell(fn: (ids: number[]) => void) {
    this.cells.forEach(fn);
  }
}

// ---------------------------------------------------------- geometry utils

const polyLength = (pts: Vec2[]) => {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return l;
};

export function computeOBB(pts: Vec2[]): OBB {
  let best = 0;
  let angle = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    if (l > best) {
      best = l;
      angle = Math.atan2(b.z - a.z, b.x - a.x);
    }
  }
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const p of pts) {
    const u = p.x * c + p.z * s;
    const v = -p.x * s + p.z * c;
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  const cu = (minU + maxU) / 2;
  const cv = (minV + maxV) / 2;
  return { cx: cu * c - cv * s, cz: cu * s + cv * c, hx: (maxU - minU) / 2, hz: (maxV - minV) / 2, angle };
}

function rectPts(cx: number, cz: number, hx: number, hz: number, angle: number): Vec2[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const corners: [number, number][] = [
    [-hx, -hz],
    [hx, -hz],
    [hx, hz],
    [-hx, hz],
  ];
  return corners.map(([u, v]) => ({ x: cx + u * c - v * s, z: cz + u * s + v * c }));
}

/** ensure counter-clockwise winding in (x, -z) map space → outward wall normals */
function ensureWinding(pts: Vec2[]): Vec2[] {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.z - b.x * a.z;
  }
  return area > 0 ? pts : [...pts].reverse();
}

/** Liang–Barsky: does segment a→b intersect the OBB expanded by margin? */
function segmentHitsOBB(a: Vec2, b: Vec2, o: OBB, margin: number): boolean {
  const c = Math.cos(o.angle);
  const s = Math.sin(o.angle);
  const toLocal = (p: Vec2) => {
    const dx = p.x - o.cx;
    const dz = p.z - o.cz;
    return { u: dx * c + dz * s, v: -dx * s + dz * c };
  };
  const p0 = toLocal(a);
  const p1 = toLocal(b);
  const du = p1.u - p0.u;
  const dv = p1.v - p0.v;
  const hx = o.hx + margin;
  const hz = o.hz + margin;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number) => {
    if (Math.abs(p) < 1e-9) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  return clip(-du, p0.u + hx) && clip(du, hx - p0.u) && clip(-dv, p0.v + hz) && clip(dv, hz - p0.v);
}

// ------------------------------------------------- procedural densification

interface ProcContext {
  rng: () => number;
  sea: Vec2[] | null;
  exclusions: { p: Vec2; r: number }[];
  palette: [number, number, number];
}

const blocked = (ctx: ProcContext, p: Vec2, pad = 0, coast = 0) => {
  if (ctx.sea && pointInPolygon(p.x, p.z, ctx.sea)) return true;
  if (ctx.sea && coast > 0) {
    // keep the seafront open (corniche views)
    for (let i = 0; i < ctx.sea.length; i++) {
      const a = ctx.sea[i];
      const b = ctx.sea[(i + 1) % ctx.sea.length];
      if (distToSegment(p.x, p.z, a.x, a.z, b.x, b.z).d < coast) return true;
    }
  }
  for (const e of ctx.exclusions) if (Math.hypot(p.x - e.p.x, p.z - e.p.z) < e.r + pad) return true;
  return false;
};

function pickPalette(ctx: ProcContext): number {
  const r = ctx.rng();
  const [a, b] = ctx.palette;
  return r < a ? 0 : r < a + b ? 1 : 2;
}

function densifyDistrict(
  d: District,
  proj: Projector,
  ctx: ProcContext,
  roads: Road[],
  buildings: Building[],
) {
  const c = proj.toLocal([d.lon, d.lat]);
  const a = (d.gridAngle * Math.PI) / 180;
  const ux = Math.cos(a);
  const uz = Math.sin(a);
  const vx = -Math.sin(a);
  const vz = Math.cos(a);
  const s = d.spacing;
  const n = Math.ceil(d.radius / s);
  const gp = (i: number, j: number): Vec2 => ({ x: c.x + (ux * i + vx * j) * s, z: c.z + (uz * i + vz * j) * s });
  const inside = (p: Vec2) => Math.hypot(p.x - c.x, p.z - c.z) <= d.radius && !blocked(ctx, p, 4);

  const narrow = d.style === "medina";
  const baseKind: RoadKind = narrow ? "service" : "residential";
  const baseW = narrow ? 5 : d.style === "popular" ? 7 : 8;

  const emitLine = (pointAt: (k: number) => Vec2, idx: number, axis: string) => {
    const major = !narrow && idx % 4 === 0;
    let run: Vec2[] = [];
    const flush = () => {
      if (run.length >= 2) {
        roads.push({
          id: `${d.id}-${axis}${idx}-${roads.length}`,
          kind: major ? "tertiary" : baseKind,
          name: undefined,
          width: major ? ROAD_WIDTH.tertiary : baseW,
          pts: run,
          length: polyLength(run),
        });
      }
      run = [];
    };
    for (let k = -n; k <= n; k++) {
      const p = pointAt(k);
      if (inside(p)) run.push(p);
      else flush();
    }
    flush();
  };
  for (let j = -n; j <= n; j++) emitLine((k) => gp(k, j), j, "u");
  for (let i = -n; i <= n; i++) emitLine((k) => gp(i, k), i, "v");

  // building lots per block
  const streetW = narrow ? 5 : baseW;
  const sidewalk = narrow ? 0.6 : 2.6;
  const inner = s - streetW - sidewalk * 2;
  if (inner < 6) return;
  const lotsU = d.style === "villa" ? 2 : d.style === "medina" ? 2 : d.style === "popular" ? 3 : 2;
  const lotsV = d.style === "villa" ? 2 : d.style === "medina" ? 2 : 2;
  const gap = d.style === "villa" ? 7 : d.style === "medina" ? 0.25 : 0.8;
  const [lmin, lmax] = d.levels;
  for (let i = -n; i < n; i++)
    for (let j = -n; j < n; j++) {
      const bc = gp(i + 0.5, j + 0.5);
      if (Math.hypot(bc.x - c.x, bc.z - c.z) > d.radius - s * 0.45) continue;
      // all four street corners must exist (block surrounded by streets)
      const corners = [gp(i, j), gp(i + 1, j), gp(i, j + 1), gp(i + 1, j + 1)];
      if (!corners.every(inside)) continue;
      if (d.style === "villa" && ctx.rng() < 0.22) continue; // gardens
      const lw = inner / lotsU;
      const lh = inner / lotsV;
      for (let li = 0; li < lotsU; li++)
        for (let lj = 0; lj < lotsV; lj++) {
          if (d.style === "villa" && ctx.rng() < 0.25) continue;
          const ou = -inner / 2 + lw * (li + 0.5);
          const ov = -inner / 2 + lh * (lj + 0.5);
          const cx = bc.x + ux * ou + vx * ov;
          const cz = bc.z + uz * ou + vz * ov;
          if (blocked(ctx, { x: cx, z: cz }, 6, 150)) continue;
          const shrink = d.style === "villa" ? 0.62 + ctx.rng() * 0.12 : 1;
          const hx = Math.max(2, (lw - gap) / 2) * shrink;
          const hz = Math.max(2, (lh - gap) / 2) * shrink;
          const levels = Math.round(lmin + ctx.rng() * (lmax - lmin));
          const r = ctx.rng();
          let use: BuildingUse = "residential";
          if (d.style !== "villa") {
            if (r < 0.12) use = "cafe";
            else if (r < 0.2) use = "bakery";
            else if (r < (d.style === "popular" || d.style === "medina" ? 0.62 : 0.45)) use = "shop";
          }
          const pts = ensureWinding(rectPts(cx, cz, hx, hz, a));
          buildings.push({
            pts,
            height: levels * FLOOR_H + 0.6 + ctx.rng() * 0.8,
            use,
            roof: d.style === "villa" && ctx.rng() < 0.6 ? "tiles" : "flat",
            palette: pickPalette(ctx),
            obb: { cx, cz, hx, hz, angle: a },
          });
        }
    }
}

/** add facades along authored arterials (outside districts) so boulevards feel urban */
function lineArterials(roads: Road[], proj: Projector, city: CityDef, ctx: ProcContext, buildings: Building[]) {
  const districtCenters = city.districts.map((d) => ({ p: proj.toLocal([d.lon, d.lat]), r: d.radius }));
  for (const road of roads) {
    if (road.kind !== "primary" && road.kind !== "secondary") continue;
    for (let i = 1; i < road.pts.length; i++) {
      const a = road.pts[i - 1];
      const b = road.pts[i];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const dirx = (b.x - a.x) / len;
      const dirz = (b.z - a.z) / len;
      const ang = Math.atan2(dirz, dirx);
      const step = 22;
      for (let t = step / 2; t < len - step / 2; t += step) {
        for (const side of [-1, 1]) {
          const depth = 9 + ctx.rng() * 6;
          const off = road.width / 2 + 3 + depth / 2;
          const cx = a.x + dirx * t - dirz * off * side;
          const cz = a.z + dirz * t + dirx * off * side;
          const p = { x: cx, z: cz };
          const corniche = road.name === "Boulevard de la Corniche";
          if (corniche && side < 0) continue;
          if (!corniche && districtCenters.some((d) => Math.hypot(d.p.x - cx, d.p.z - cz) < d.r)) continue;
          if (blocked(ctx, p, 8, corniche ? 8 : 150) || ctx.rng() < 0.18) continue;
          const levels = 2 + Math.floor(ctx.rng() * 5);
          const hx = step / 2 - 0.6;
          const hz = depth / 2;
          buildings.push({
            pts: ensureWinding(rectPts(cx, cz, hx, hz, ang)),
            height: levels * FLOOR_H + 0.8,
            use: ctx.rng() < 0.5 ? "shop" : ctx.rng() < 0.4 ? "cafe" : "residential",
            roof: "flat",
            palette: pickPalette(ctx),
            obb: { cx, cz, hx, hz, angle: ang },
          });
        }
      }
    }
  }
}

// ------------------------------------------------------------- planarize

function planarize(roads: Road[]): Road[] {
  const hash = new SegmentHash(40);
  roads.forEach((r, ri) => {
    for (let i = 1; i < r.pts.length; i++) hash.add(r.pts[i - 1], r.pts[i], ri, i - 1, r.width / 2);
  });
  const inserts = new Map<number, { seg: number; t: number; p: Vec2 }[]>();
  const pushInsert = (road: number, seg: number, t: number, p: Vec2) => {
    const list = inserts.get(road);
    if (list) list.push({ seg, t, p });
    else inserts.set(road, [{ seg, t, p }]);
  };

  // T-junction snapping of dangling endpoints onto nearby roads
  const tmp = new Set<number>();
  roads.forEach((r, ri) => {
    const ends = [0, r.pts.length - 1];
    for (const ei of ends) {
      const p = r.pts[ei];
      hash.query(p.x - 9, p.z - 9, p.x + 9, p.z + 9, tmp);
      let best: { d: number; t: number; x: number; z: number; id: number } | null = null;
      tmp.forEach((id) => {
        const sg = hash.segs[id];
        if (sg.road === ri) return;
        const res = distToSegment(p.x, p.z, sg.a.x, sg.a.z, sg.b.x, sg.b.z);
        if (res.d < 9 && (!best || res.d < best.d)) best = { ...res, id };
      });
      const b = best as { d: number; t: number; x: number; z: number; id: number } | null;
      if (b && b.d > 0.01) {
        const sg = hash.segs[b.id];
        const np = { x: b.x, z: b.z };
        r.pts[ei] = np;
        if (b.t > 0.001 && b.t < 0.999) pushInsert(sg.road, sg.idx, b.t, np);
      }
    }
  });

  // proper crossings
  const seen = new Set<string>();
  hash.forEachCell((ids) => {
    for (let x = 0; x < ids.length; x++)
      for (let y = x + 1; y < ids.length; y++) {
        const i = ids[x];
        const j = ids[y];
        const key = i < j ? `${i}|${j}` : `${j}|${i}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const s1 = hash.segs[i];
        const s2 = hash.segs[j];
        if (s1.road === s2.road && Math.abs(s1.idx - s2.idx) <= 1) continue;
        const d1x = s1.b.x - s1.a.x;
        const d1z = s1.b.z - s1.a.z;
        const d2x = s2.b.x - s2.a.x;
        const d2z = s2.b.z - s2.a.z;
        const den = d1x * d2z - d1z * d2x;
        if (Math.abs(den) < 1e-9) continue;
        const ex = s2.a.x - s1.a.x;
        const ez = s2.a.z - s1.a.z;
        const t = (ex * d2z - ez * d2x) / den;
        const u = (ex * d1z - ez * d1x) / den;
        const eps = 0.002;
        if (t <= -eps || t >= 1 + eps || u <= -eps || u >= 1 + eps) continue;
        const p = { x: s1.a.x + d1x * t, z: s1.a.z + d1z * t };
        if (t > eps && t < 1 - eps) pushInsert(s1.road, s1.idx, t, p);
        if (u > eps && u < 1 - eps) pushInsert(s2.road, s2.idx, u, p);
      }
  });

  return roads.map((r, ri) => {
    const list = inserts.get(ri);
    if (!list) return r;
    list.sort((a, b) => a.seg - b.seg || a.t - b.t);
    const pts: Vec2[] = [];
    let k = 0;
    for (let i = 0; i < r.pts.length; i++) {
      pts.push(r.pts[i]);
      while (k < list.length && list[k].seg === i) {
        const last = pts[pts.length - 1];
        const p = list[k].p;
        if (Math.hypot(p.x - last.x, p.z - last.z) > 0.05) pts.push(p);
        k++;
      }
    }
    return { ...r, pts, length: polyLength(pts) };
  });
}

function buildGraph(roads: Road[]): RoadGraph {
  const nodes: Vec2[] = [];
  const adjSets: Set<number>[] = [];
  const nodeWidth: number[] = [];
  const index = new Map<string, number>();
  const nodeOf = (p: Vec2, w: number) => {
    const key = `${Math.round(p.x * 2)},${Math.round(p.z * 2)}`;
    let id = index.get(key);
    if (id === undefined) {
      id = nodes.length;
      index.set(key, id);
      nodes.push({ x: p.x, z: p.z });
      adjSets.push(new Set());
      nodeWidth.push(w);
    } else nodeWidth[id] = Math.max(nodeWidth[id], w);
    return id;
  };
  for (const r of roads) {
    if (r.kind === "pedestrian") continue;
    let prev = nodeOf(r.pts[0], r.width);
    for (let i = 1; i < r.pts.length; i++) {
      const cur = nodeOf(r.pts[i], r.width);
      if (cur !== prev) {
        adjSets[prev].add(cur);
        adjSets[cur].add(prev);
      }
      prev = cur;
    }
  }
  return { nodes, adj: adjSets.map((s) => [...s]), nodeWidth };
}

export function nearestNode(graph: RoadGraph, p: Vec2): number {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < graph.nodes.length; i++) {
    if (graph.adj[i].length === 0) continue;
    const n = graph.nodes[i];
    const d = (n.x - p.x) ** 2 + (n.z - p.z) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

// ---------------------------------------------------------- map assembly

export interface ProcessOptions {
  maxBuildings: number;
}

const SHOP_NAMES: { name: string; nameAr: string }[] = [
  { name: "Hanout Si Mohammed", nameAr: "حانوت سي محمد" },
  { name: "Café Chabab", nameAr: "مقهى الشباب" },
  { name: "Boulangerie Al Amal", nameAr: "مخبزة الأمل" },
  { name: "Snack Lmima", nameAr: "سناك لميمة" },
  { name: "Souk Lkhodra", nameAr: "سوق الخضرة" },
  { name: "Hanout Ba Larbi", nameAr: "حانوت با العربي" },
  { name: "Pâtisserie Derb", nameAr: "حلويات الدرب" },
  { name: "Café Nour", nameAr: "مقهى النور" },
];

export function processMap(cityId: CityId, base: RawMapData, osm: RawMapData | null, opts: ProcessOptions): GameMap {
  const city = CITIES[cityId];
  const proj = makeProjector(city.origin);
  const rng = makeRng(hashString(cityId));

  let sea = base.sea ? base.sea.map(proj.toLocal) : null;
  // Follow the Atlantic side of the westbound Corniche. Use the same
  // shoreline for rendering, exclusions, collisions and the minimap.
  const boulevard = cityId === "casablanca" && base.roads.find(r => r.name === "Boulevard de la Corniche");
  const cornicheShore: Vec2[] = [];
  if (boulevard && sea) {
    const line = boulevard.pts.map(proj.toLocal).reverse();
    const offset = ROAD_WIDTH[boulevard.kind] / 2 + 18;
    line.forEach((p, i) => {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(i + 1, line.length - 1)];
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      cornicheShore.push({ x: p.x - dz * offset / len, z: p.z + dx * offset / len });
    });
    const eastEnd = sea.findIndex(p => p.x <= cornicheShore[0].x);
    const west = cornicheShore[cornicheShore.length - 1];
    const offshoreZ = west.z - 12000;
    sea = [...sea.slice(0, eastEnd), ...cornicheShore,
      { x: west.x - 10000, z: west.z }, { x: west.x - 10000, z: offshoreZ },
      { x: sea[0].x, z: offshoreZ }, sea[0]];

  }
  const landmarks: Landmark[] = base.landmarks.map((l) => ({ ...l, p: proj.toLocal(l.pos) }));
  const mosque = landmarks.find(l => l.kind === "hassan2");
  if (mosque && cornicheShore.length) {
    const headland = proj.toLocal([-7.6685, 33.6015]);
    mosque.p = { x: headland.x - 115, z: headland.z - 110 };
  }
  const ctx: ProcContext = {
    rng,
    sea,
    exclusions: landmarks.map((l) => ({ p: l.p, r: l.exclusion ?? 30 })),
    palette: city.palette,
  };

  const toRoad = (r: RawRoad): Road => {
    const pts = r.pts.map(proj.toLocal);
    return { id: r.id, kind: r.kind, name: r.name, width: ROAD_WIDTH[r.kind], pts, length: polyLength(pts) };
  };

  let roads: Road[] = base.roads.map(toRoad);
  let buildings: Building[] = [];
  for (const d of city.districts) densifyDistrict(d, proj, ctx, roads, buildings);
  lineArterials(roads, proj, city, ctx, buildings);

  let source = base.source;
  if (osm && (osm.roads.length > 0 || osm.buildings.length > 0)) {
    source = osm.source;
    const f = city.osmFocus;
    const a = proj.toLocal([f.w, f.n]);
    const b = proj.toLocal([f.e, f.s]);
    const inFocus = (p: Vec2) => p.x > a.x && p.x < b.x && p.z > a.z && p.z < b.z;
    // cut base roads at the focus border
    const cut: Road[] = [];
    for (const r of roads) {
      let run: Vec2[] = [];
      const flush = () => {
        if (run.length >= 2) cut.push({ ...r, id: `${r.id}-c${cut.length}`, pts: run, length: polyLength(run) });
        run = [];
      };
      for (const p of r.pts) {
        if (inFocus(p)) flush();
        else run.push(p);
      }
      flush();
    }
    roads = cut;
    buildings = buildings.filter((bd) => !inFocus({ x: bd.obb.cx, z: bd.obb.cz }));
    for (const r of osm.roads) {
      const road = toRoad(r);
      if (road.pts.length >= 2) roads.push(road);
    }
    const osmBuildings: Building[] = [];
    for (const rb of osm.buildings) {
      const pts = ensureWinding(rb.pts.map(proj.toLocal));
      if (pts.length < 3) continue;
      const obb = computeOBB(pts);
      if (obb.hx < 1 || obb.hz < 1 || obb.hx > 120 || obb.hz > 120) continue;
      if ((sea && pointInPolygon(obb.cx, obb.cz, sea)) || ctx.exclusions.some((e) => Math.hypot(e.p.x - obb.cx, e.p.z - obb.cz) < e.r * 0.8)) continue;
      osmBuildings.push({
        pts,
        height: rb.levels * FLOOR_H + 0.6,
        use: rb.use,
        roof: rb.roof,
        palette: pickPalette(ctx),
        obb,
      });
    }
    buildings = buildings.concat(osmBuildings);
  }

  // drop procedural buildings that overlap any road
  const roadHash = new SegmentHash(50);
  roads.forEach((r, ri) => {
    for (let i = 1; i < r.pts.length; i++) roadHash.add(r.pts[i - 1], r.pts[i], ri, i - 1, r.width / 2);
  });
  const tmp = new Set<number>();
  buildings = buildings.filter((bd) => {
    const o = bd.obb;
    const R = Math.hypot(o.hx, o.hz) + 10;
    roadHash.query(o.cx - R, o.cz - R, o.cx + R, o.cz + R, tmp);
    for (const id of tmp) {
      const sg = roadHash.segs[id];
      if (segmentHitsOBB(sg.a, sg.b, o, sg.halfW + 1.2)) return false;
    }
    return true;
  });

  // keep closest buildings to spawn if over budget
  const spawnP = proj.toLocal(city.spawn.pos);
  if (buildings.length > opts.maxBuildings) {
    buildings.sort(
      (p, q) =>
        Math.hypot(p.obb.cx - spawnP.x, p.obb.cz - spawnP.z) - Math.hypot(q.obb.cx - spawnP.x, q.obb.cz - spawnP.z),
    );
    buildings.length = opts.maxBuildings;
  }

  roads = planarize(roads.filter((r) => r.pts.length >= 2 && r.length > 1));
  const graph = buildGraph(roads);

  // spawn on nearest road node, heading towards lookAt
  const look = proj.toLocal(city.spawn.lookAt);
  const sn = graph.nodes[nearestNode(graph, spawnP)] ?? spawnP;
  const spawn = { p: { x: sn.x, z: sn.z }, heading: Math.atan2(look.x - spawnP.x, look.z - spawnP.z) };

  // points of interest for missions
  const pois: Poi[] = [];
  for (const l of landmarks) {
    const n = graph.nodes[nearestNode(graph, l.p)];
    if (n) pois.push({ id: l.id, name: l.name, nameAr: l.nameAr, p: { ...n }, kind: "landmark" });
  }
  for (const d of city.districts) {
    const n = graph.nodes[nearestNode(graph, proj.toLocal([d.lon, d.lat]))];
    if (n) pois.push({ id: `d-${d.id}`, name: d.name, nameAr: d.nameAr, p: { ...n }, kind: "district" });
  }
  const shops = buildings.filter((b) => b.use !== "residential");
  for (let i = 0; i < Math.min(SHOP_NAMES.length, shops.length); i++) {
    const b = shops[Math.floor(rng() * shops.length)];
    const n = graph.nodes[nearestNode(graph, { x: b.obb.cx, z: b.obb.cz })];
    if (n) pois.push({ id: `shop-${i}`, ...SHOP_NAMES[i], p: { ...n }, kind: "shop" });
  }

  const bb = city.bbox;
  const c1 = proj.toLocal([bb.w, bb.n]);
  const c2 = proj.toLocal([bb.e, bb.s]);
  const bounds: Bounds = { minX: c1.x, maxX: c2.x, minZ: c1.z, maxZ: c2.z };

  return { cityId, source, roads, buildings, landmarks, sea, cornicheShore, bounds, spawn, graph, pois };
}

// ------------------------------------------------------------ Overpass OSM

const KIND_MAP: Record<string, RoadKind> = {
  motorway: "primary",
  trunk: "primary",
  primary: "primary",
  secondary: "secondary",
  tertiary: "tertiary",
  residential: "residential",
  unclassified: "residential",
  living_street: "residential",
  service: "service",
  pedestrian: "pedestrian",
};
const KINDS = Object.keys(ROAD_WIDTH) as RoadKind[];
const USES: BuildingUse[] = ["residential", "shop", "cafe", "bakery", "civic"];

interface OverpassElement {
  type: string;
  id: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}

export function buildOverpassQuery(city: CityDef): string {
  const f = city.osmFocus;
  const bbox = `${f.s.toFixed(5)},${f.w.toFixed(5)},${f.n.toFixed(5)},${f.e.toFixed(5)}`;
  return `[out:json][timeout:5];(way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|service|pedestrian)$"](${bbox});way["building"](${bbox}););out geom qt 6000;`;
}

export function parseOverpass(cityId: CityId, json: { elements?: OverpassElement[] }): RawMapData {
  const roads: RawRoad[] = [];
  const buildings: RawBuilding[] = [];
  const rng = makeRng(hashString(`${cityId}-osm`));
  for (const el of json.elements ?? []) {
    if (el.type !== "way" || !el.geometry || el.geometry.length < 2) continue;
    const pts: LonLat[] = el.geometry.map((g) => [g.lon, g.lat]);
    const tags = el.tags ?? {};
    if (tags.highway) {
      const kind = KIND_MAP[tags.highway];
      if (kind) roads.push({ id: `osm-${el.id}`, kind, name: tags["name:fr"] ?? tags.name, pts });
    } else if (tags.building) {
      if (pts.length > 3) {
        const first = pts[0];
        const last = pts[pts.length - 1];
        if (first[0] === last[0] && first[1] === last[1]) pts.pop();
      }
      if (pts.length < 3) continue;
      const lv = Number.parseFloat(tags["building:levels"] ?? "");
      const h = Number.parseFloat(tags.height ?? "");
      const levels = Number.isFinite(lv)
        ? clamp(Math.round(lv), 1, 40)
        : Number.isFinite(h)
          ? clamp(Math.round(h / FLOOR_H), 1, 60)
          : 2 + Math.floor(rng() * 4);
      let use: BuildingUse = "residential";
      if (tags.amenity === "cafe" || tags.amenity === "restaurant") use = "cafe";
      else if (tags.shop === "bakery") use = "bakery";
      else if (tags.shop || tags.building === "retail" || tags.building === "commercial") use = "shop";
      else if (tags.amenity || tags.building === "public" || tags.building === "mosque") use = "civic";
      else if (rng() < 0.3) use = "shop";
      buildings.push({ id: `osm-${el.id}`, pts, levels, use, roof: "flat" });
    }
  }
  return { cityId, source: "osm", roads, buildings, landmarks: [] };
}

// compact cache encoding (1e-5° ≈ 1 m)
interface CachePayload {
  v: 2;
  t: number;
  r: [number, string, number[]][];
  b: [number, number, number[]][];
}

const enc = (pts: LonLat[]) => pts.flatMap(([lon, lat]) => [Math.round(lon * 1e5), Math.round(lat * 1e5)]);
const dec = (arr: number[]): LonLat[] => {
  const out: LonLat[] = [];
  for (let i = 0; i + 1 < arr.length; i += 2) out.push([arr[i] / 1e5, arr[i + 1] / 1e5]);
  return out;
};

function readCache(cityId: CityId): RawMapData | null {
  try {
    const raw = window.localStorage.getItem(CACHE_PREFIX + cityId);
    if (!raw) return null;
    const c = JSON.parse(raw) as CachePayload;
    if (c.v !== 2 || Date.now() - c.t > CACHE_TTL_MS) return null;
    return {
      cityId,
      source: "cache",
      roads: c.r.map(([k, name, p], i) => ({ id: `c-${i}`, kind: KINDS[k] ?? "residential", name: name || undefined, pts: dec(p) })),
      buildings: c.b.map(([levels, u, p], i) => ({ id: `cb-${i}`, levels, use: USES[u] ?? "residential", roof: "flat", pts: dec(p) })),
      landmarks: [],
    };
  } catch {
    return null;
  }
}

function writeCache(cityId: CityId, data: RawMapData) {
  const payload: CachePayload = {
    v: 2,
    t: Date.now(),
    r: data.roads.map((r) => [KINDS.indexOf(r.kind), r.name ?? "", enc(r.pts)]),
    b: data.buildings.map((b) => [b.levels, USES.indexOf(b.use), enc(b.pts)]),
  };
  try {
    window.localStorage.setItem(CACHE_PREFIX + cityId, JSON.stringify(payload));
  } catch {
    // quota exceeded → drop the building payload and keep roads only
    try {
      payload.b = [];
      window.localStorage.setItem(CACHE_PREFIX + cityId, JSON.stringify(payload));
    } catch {
      /* storage unavailable (private mode) — ignore */
    }
  }
}

export type OsmStatus = "cache" | "osm" | "timeout" | "offline" | "error";

/** Fetch real OSM data with strict timeout + cache. Never throws. */
export async function fetchOsmData(
  cityId: CityId,
  signal?: AbortSignal,
): Promise<{ data: RawMapData | null; status: OsmStatus }> {
  const cached = readCache(cityId);
  if (cached) return { data: cached, status: "cache" };
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { data: null, status: "offline" };

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort);
  try {
    const res = await fetch(OVERPASS_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `data=${encodeURIComponent(buildOverpassQuery(CITIES[cityId]))}`,
      signal: controller.signal,
    });
    if (!res.ok) return { data: null, status: "error" };
    const json = (await res.json()) as { elements?: OverpassElement[] };
    const data = parseOverpass(cityId, json);
    if (data.roads.length < 5) return { data: null, status: "error" };
    writeCache(cityId, data);
    return { data, status: "osm" };
  } catch {
    return { data: null, status: controller.signal.aborted ? "timeout" : "error" };
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/** Instant base map (fallback / procedural) — synchronous, no network. */
export function loadInstantMap(cityId: CityId, opts: ProcessOptions): GameMap {
  return processMap(cityId, getBaseRawData(cityId), null, opts);
}

/** Upgraded map with real OSM data merged in, or null when unavailable. */
export async function loadOsmMap(
  cityId: CityId,
  opts: ProcessOptions,
  signal?: AbortSignal,
): Promise<{ map: GameMap | null; status: OsmStatus }> {
  const { data, status } = await fetchOsmData(cityId, signal);
  if (!data || signal?.aborted) return { map: null, status };
  return { map: processMap(cityId, getBaseRawData(cityId), data, opts), status };
}
