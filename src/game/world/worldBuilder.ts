// Turns a GameMap into renderable, chunked, mobile-friendly three.js meshes:
// ground, ocean, wet asphalt road ribbons, painted curbs, extruded Moroccan
// buildings (shopfront ground floors, facades, terraces, tiled roofs),
// instanced palms & streetlamps with fake volumetric halos, and landmarks.

import * as THREE from "three";
import type { QualityProfile, TimeOfDay } from "../graphics/lighting";
import { addSidewalkCafes } from "./cafes";
import { createOcean, createShoreFoam } from "../graphics/ocean";
import { applyWetAsphalt, createWetUniforms, setWetTimeOfDay, WET_LAMPS } from "../graphics/wetAsphalt";
import { pointInPolygon } from "../math";
import { createBeach } from "../graphics/beach";
import { acquireModel } from "../graphics/models";
import { TOD } from "../graphics/lighting";
import type { TextureLibrary } from "../graphics/pbrTextures";
import type { Building, GameMap, Road, Vec2 } from "../map/types";
import { makeRng } from "../math";
import { CollisionWorld } from "../vehicles/physics";
import { buildLandmark, Tracker, type NightMat } from "./landmarks";

export interface DecorSet {
  meshes: THREE.InstancedMesh[];
  total: number;
}

export interface WorldBundle {
  group: THREE.Group;
  collision: CollisionWorld;
  night: NightMat[];
  decor: DecorSet[];
  halos: THREE.Points;
  haloTotal: number;
  update: (t: number, dt: number, focus: Vec2) => void;
  setDensity: (d: number) => void;
  applyTimeOfDay: (tod: TimeOfDay) => void;
  dispose: () => void;
}


const FLOOR_TILE_V = 12.8;
const FACADE_TILE_U = 14;
const SHOP_TILE_U = 24;
const GROUND_FLOOR = 3.6;

// ------------------------------------------------------------ geometry

class GroupedGeometry {
  pos: number[][];
  nor: number[][];
  uv: number[][];
  constructor(groups: number) {
    this.pos = Array.from({ length: groups }, () => []);
    this.nor = Array.from({ length: groups }, () => []);
    this.uv = Array.from({ length: groups }, () => []);
  }
  tri(g: number, a: number[], b: number[], c: number[], ua: number[], ub: number[], uc: number[], n?: number[]) {
    let nx: number;
    let ny: number;
    let nz: number;
    if (n) [nx, ny, nz] = n;
    else {
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      nx = e1[1] * e2[2] - e1[2] * e2[1];
      ny = e1[2] * e2[0] - e1[0] * e2[2];
      nz = e1[0] * e2[1] - e1[1] * e2[0];
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
    }
    this.pos[g].push(...a, ...b, ...c);
    this.nor[g].push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.uv[g].push(...ua, ...ub, ...uc);
  }
  /** wall quad: bottom a→b, viewed from outside */
  wall(g: number, ax: number, az: number, bx: number, bz: number, y0: number, y1: number, u0: number, u1: number, v0: number, v1: number, n: number[]) {
    const A0 = [ax, y0, az];
    const B0 = [bx, y0, bz];
    const A1 = [ax, y1, az];
    const B1 = [bx, y1, bz];
    // seen from outside, A is on the right → u runs B→A so text reads correctly
    this.tri(g, A0, B1, B0, [u1, v0], [u0, v1], [u0, v0], n);
    this.tri(g, A0, A1, B1, [u1, v0], [u1, v1], [u0, v1], n);
  }
  empty() {
    return this.pos.every((p) => p.length === 0);
  }
  toGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    const P: number[] = [];
    const N: number[] = [];
    const U: number[] = [];
    let start = 0;
    for (let g = 0; g < this.pos.length; g++) {
      const count = this.pos[g].length / 3;
      if (count > 0) geo.addGroup(start, count, g);
      start += count;
      for (const v of this.pos[g]) P.push(v);
      for (const v of this.nor[g]) N.push(v);
      for (const v of this.uv[g]) U.push(v);
    }
    geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }
}

// material group indices for buildings
const G_SHOP = 0;
const G_FACADE = 1; // +palette (1..3)
const G_ROOF = 4;
const G_TILES = 5;

function addBuilding(gg: GroupedGeometry, b: Building, rng: () => number) {
  const pts = b.pts;
  const h = b.height;
  const shop = b.use !== "residential" && b.use !== "civic" && h > GROUND_FLOOR + 1;
  const shopOffset = Math.floor(rng() * 4) * 0.25;
  const facadeOffset = Math.floor(rng() * 4) * 0.25;
  const fg = G_FACADE + b.palette;
  let cum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const c = pts[(i + 1) % pts.length];
    const len = Math.hypot(c.x - a.x, c.z - a.z);
    if (len < 0.05) continue;
    const n = [(c.z - a.z) / len, 0, -(c.x - a.x) / len];
    const yBase = shop ? GROUND_FLOOR : 0;
    if (shop) gg.wall(G_SHOP, a.x, a.z, c.x, c.z, 0, GROUND_FLOOR, cum / SHOP_TILE_U + shopOffset, (cum + len) / SHOP_TILE_U + shopOffset, 0, 1, n);
    gg.wall(fg, a.x, a.z, c.x, c.z, yBase, h, cum / FACADE_TILE_U + facadeOffset, (cum + len) / FACADE_TILE_U + facadeOffset, yBase / FLOOR_TILE_V, h / FLOOR_TILE_V, n);
    // Tiled canopies break up the street silhouette and shade commercial doors.
    if (shop && len > 6 && len < 40) {
      const awning = (fraction: number, depth: number) => [
        a.x+(c.x-a.x)*fraction+n[0]*depth, GROUND_FLOOR-.32*depth, a.z+(c.z-a.z)*fraction+n[2]*depth
      ];
      const l=awning(.08,0), r=awning(.92,0), lf=awning(.08,1.45), rf=awning(.92,1.45);
      gg.tri(G_TILES,l,r,rf,[0,0],[len/4,0],[len/4,1]);
      gg.tri(G_TILES,l,rf,lf,[0,0],[len/4,1],[0,1]);
      gg.wall(G_TILES,lf[0],lf[2],rf[0],rf[2],lf[1]-.15,lf[1],0,len/4,0,0.15,n);
    }
    cum += len;
  }
  // roof
  if (b.roof === "tiles" && pts.length === 4) {
    const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
    const cz = (pts[0].z + pts[1].z + pts[2].z + pts[3].z) / 4;
    const apex = [cx, h + Math.min(b.obb.hx, b.obb.hz) * 0.65, cz];
    for (let i = 0; i < 4; i++) {
      const a = pts[i];
      const c = pts[(i + 1) % 4];
      const len = Math.hypot(c.x - a.x, c.z - a.z) / 4;
      gg.tri(G_TILES, [a.x, h, a.z], apex, [c.x, h, c.z], [0, 0], [len / 2, 1.6], [len, 0]);
    }
    // eave cap so the underside never shows
    gg.tri(G_ROOF, [pts[0].x, h, pts[0].z], [pts[2].x, h, pts[2].z], [pts[1].x, h, pts[1].z], [0, 0], [1, 1], [1, 0], [0, -1, 0]);
    gg.tri(G_ROOF, [pts[0].x, h, pts[0].z], [pts[3].x, h, pts[3].z], [pts[2].x, h, pts[2].z], [0, 0], [0, 1], [1, 1], [0, -1, 0]);
    return;
  }
  const contour = pts.map((p) => new THREE.Vector2(p.x, p.z));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  for (const [i0, i1, i2] of tris) {
    const A = pts[i0];
    const B = pts[i1];
    const C = pts[i2];
    // make the triangle face upwards
    const cross = (B.x - A.x) * (C.z - A.z) - (B.z - A.z) * (C.x - A.x);
    const [P, Q] = cross < 0 ? [B, C] : [C, B];
    gg.tri(G_ROOF, [A.x, h, A.z], [P.x, h, P.z], [Q.x, h, Q.z], [A.x / 8, A.z / 8], [P.x / 8, P.z / 8], [Q.x / 8, Q.z / 8], [0, 1, 0]);
  }
  // parapet lip on flat terraces
  if (h > 5) {
    let c2 = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const c = pts[(i + 1) % pts.length];
      const len = Math.hypot(c.x - a.x, c.z - a.z);
      if (len < 0.05) continue;
      const n = [(c.z - a.z) / len, 0, -(c.x - a.x) / len];
      gg.wall(fg, a.x, a.z, c.x, c.z, h, h + 0.9, c2 / FACADE_TILE_U, (c2 + len) / FACADE_TILE_U, 0.97, 0.99, n);
      c2 += len;
    }
  }
}

/** flat ribbon along a polyline, offsets measured from the centre line */
function ribbon(
  out: { pos: number[]; uv: number[]; idx: number[] },
  pts: Vec2[],
  left: number,
  right: number,
  y: number,
  vScale: number,
  uFlip = false,
) {
  if (pts.length < 2) return;
  const base = out.pos.length / 3;
  let cum = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b.x - a.x;
    let tz = b.z - a.z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    // left normal
    const nx = -tz;
    const nz = tx;
    if (i > 0) cum += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
    out.pos.push(p.x + nx * left, y, p.z + nz * left, p.x + nx * right, y, p.z + nz * right);
    const v = cum / vScale;
    out.uv.push(uFlip ? 1 : 0, v, uFlip ? 0 : 1, v);
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const k = base + i * 2;
    // (left_i, right_i, left_i+1, right_i+1) → upward-facing triangles
    out.idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
  }
}

function ribbonGeometry(r: { pos: number[]; uv: number[]; idx: number[] }): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(r.pos, 3));
  const nor = new Float32Array(r.pos.length);
  for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(r.uv, 2));
  g.setIndex(r.idx);
  g.computeBoundingSphere();
  return g;
}

/** palm frond crown: drooping strips arranged radially */
function palmCrownGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const n = 9;
  for (let k = 0; k < n; k++) {
    const g = new THREE.PlaneGeometry(1.1, 4.4, 1, 6);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) + 2.2; // 0..4.4 along the frond
      const t = y / 4.4;
      pos.setXYZ(i, pos.getX(i), Math.sin(t * Math.PI * 0.55) * 1.6 - t * t * 2.2, y);
    }
    g.rotateY((k / n) * Math.PI * 2 + (k % 2) * 0.2);
    parts.push(g);
  }
  const merged = mergeSimple(parts);
  merged.computeVertexNormals();
  return merged;
}

function mergeSimple(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const P: number[] = [];
  const U: number[] = [];
  const I: number[] = [];
  let off = 0;
  for (const g of list) {
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      P.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      U.push(uv.getX(i), uv.getY(i));
    }
    const idx = g.index;
    if (idx) for (let i = 0; i < idx.count; i++) I.push(idx.getX(i) + off);
    off += pos.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  out.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
  out.setIndex(I);
  return out;
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ------------------------------------------------------------ builder

export function buildWorld(map: GameMap, lib: TextureLibrary, quality: QualityProfile): WorldBundle {
  const tr = new Tracker();
  const group = new THREE.Group();
  group.name = "world";
  const collision = new CollisionWorld();
  const night: NightMat[] = [];
  const rng = makeRng(1234);
  const animated: ((t: number, dt: number) => void)[] = [];
  const b = map.bounds;
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;

  // ---------------------------------------------------------- ground
  const gw = b.maxX - b.minX + 4000;
  const gh = b.maxZ - b.minZ + 4000;
  const groundMat = tr.m(
    new THREE.MeshStandardMaterial({ map: lib.ground.map, bumpMap: lib.ground.bumpMap ?? null, bumpScale: 0.6, roughness: 0.96 }),
  );
  const groundGeo = tr.g(new THREE.PlaneGeometry(gw, gh).rotateX(-Math.PI / 2));
  const guv = groundGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < guv.count; i++) guv.setXY(i, (guv.getX(i) * gw) / 16, (guv.getY(i) * gh) / 16);
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.position.set(cx, 0, cz);
  ground.receiveShadow = true;
  group.add(ground);

  // ---------------------------------------------------------- sea
  if (map.sea && map.sea.length > 2) {
    const shape = new THREE.Shape(map.sea.map((p) => new THREE.Vector2(p.x, -p.z)));
    const seaGeo = tr.g(new THREE.ShapeGeometry(shape));
    seaGeo.rotateX(-Math.PI / 2);
    const suv = seaGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < suv.count; i++) suv.setXY(i, suv.getX(i) / 45, suv.getY(i) / 45);
    const ocean = createOcean(lib.seaNormal);
    const seaMat = tr.m(ocean.material);
    const sea = new THREE.Mesh(seaGeo, seaMat);
    sea.position.y = 0.12;
    sea.receiveShadow = true;
    group.add(sea);
    // beach strip & sea wall collision along the coast
    for (let i = 0; i < map.sea.length; i++) {
      const p = map.sea[i];
      const q = map.sea[(i + 1) % map.sea.length];
      collision.addSegment(p.x, p.z, q.x, q.z);
    }
    const seaPoly = map.sea;
    const foam = createShoreFoam(seaPoly, map.bounds, (x, z) => pointInPolygon(x, z, seaPoly));
    if (!foam.empty) {
      tr.g(foam.geometry);
      tr.m(foam.material);
      group.add(foam.mesh);
    }
    animated.push((t) => {
      ocean.time.value = t;
      foam.time.value = t;
    });
  }

  if (map.cornicheShore.length > 1) {
    const shore = map.cornicheShore;
    const sand = { pos: [] as number[], uv: [] as number[], idx: [] as number[] };
    ribbon(sand, shore, 6, -15, 0.15, 12);
    const beach = createBeach();
    group.add(new THREE.Mesh(tr.g(ribbonGeometry(sand)), tr.m(beach.material)));
    animated.push(t => { beach.time.value = t; });
    const wall = new THREE.InstancedMesh(tr.g(new THREE.BoxGeometry()), tr.m(new THREE.MeshStandardMaterial({ color: "#e2dbc7" })), shore.length - 1);
    const transform = new THREE.Object3D();
    shore.slice(1).forEach((end, index) => {
      const start = shore[index];
      const dx = end.x - start.x, dz = end.z - start.z;
      const len = Math.hypot(dx, dz);
      transform.position.set((start.x + end.x) / 2 + 15 * dz / len, 0.6, (start.z + end.z) / 2 - 15 * dx / len);
      transform.rotation.y = -Math.atan2(dz, dx);
      transform.scale.set(len, 1.2, 0.8);
      transform.updateMatrix();
      wall.setMatrixAt(index, transform.matrix);
    });
    group.add(wall);
  }

  // ---------------------------------------------------------- roads
  const marked = { pos: [] as number[], uv: [] as number[], idx: [] as number[] };
  const plain = { pos: [] as number[], uv: [] as number[], idx: [] as number[] };
  const walks = { pos: [] as number[], uv: [] as number[], idx: [] as number[] };
  const paved = { pos: [] as number[], uv: [] as number[], idx: [] as number[] };
  const sortedRoads: Road[] = [...map.roads].sort((p, q) => p.width - q.width);
  for (const r of sortedRoads) {
    const hw = r.width / 2;
    if (r.kind === "pedestrian") {
      ribbon(paved, r.pts, hw, -hw, 0.045, 6);
      continue;
    }
    const isMarked = r.kind === "primary" || r.kind === "secondary" || r.kind === "tertiary";
    ribbon(isMarked ? marked : plain, r.pts, hw, -hw, isMarked ? 0.065 : 0.055, 24);
    if (r.kind !== "service") {
      ribbon(walks, r.pts, hw + 2.6, hw, 0.035, 8, true);
      ribbon(walks, r.pts, -hw, -hw - 2.6, 0.035, 8);
    }
  }
  const roadMat = (set: typeof lib.asphaltMarked, offset: number) =>
    tr.m(
      new THREE.MeshStandardMaterial({
        map: set.map,
        roughnessMap: set.roughnessMap ?? null,
        bumpMap: set.bumpMap ?? null,
        bumpScale: 0.35,
        roughness: 1,
        metalness: 0.05,
        polygonOffset: true,
        polygonOffsetFactor: -offset,
        polygonOffsetUnits: -offset * 2,
      }),
    );
  const addRibbon = (data: typeof marked, mat: THREE.Material) => {
    if (data.idx.length === 0) return;
    const m = new THREE.Mesh(tr.g(ribbonGeometry(data)), mat);
    m.receiveShadow = true;
    group.add(m);
  };
  addRibbon(walks, tr.m(new THREE.MeshStandardMaterial({ map: lib.sidewalk.map, bumpMap: lib.sidewalk.bumpMap ?? null, bumpScale: 0.4, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 })));
  addRibbon(paved, tr.m(new THREE.MeshStandardMaterial({ map: lib.marble.map, bumpMap: lib.marble.bumpMap ?? null, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })));
  const asphalt = [roadMat(lib.asphaltPlain, 3), roadMat(lib.asphaltMarked, 4)];
  const wet = createWetUniforms();
  asphalt.forEach((m) => applyWetAsphalt(m, wet));
  addRibbon(plain, asphalt[0]);
  addRibbon(marked, asphalt[1]);

  // ---------------------------------------------------------- buildings
  const facadeMats = lib.facades.map((f) =>
    tr.m(
      new THREE.MeshStandardMaterial({
        map: f.map,
        emissiveMap: f.emissiveMap ?? null,
        emissive: "#ffffff",
        emissiveIntensity: 0.1,
        bumpMap: f.bumpMap ?? null,
        bumpScale: 0.8,
        roughnessMap: f.roughnessMap ?? null,
        roughness: 0.95,
      }),
    ),
  );
  facadeMats.forEach((m) => night.push({ mat: m, base: 1.0, channel: "emissive" }));
  const shopMat = tr.m(
    new THREE.MeshStandardMaterial({ map: lib.shopfronts.map, emissiveMap: lib.shopfronts.emissiveMap ?? null, emissive: "#ffffff", emissiveIntensity: 0.2, roughness: 0.7 }),
  );
  night.push({ mat: shopMat, base: 1.5, channel: "emissive" });
  const roofMat = tr.m(new THREE.MeshStandardMaterial({ map: lib.roofFlat.map, roughness: 0.92 }));
  const tilesMat = tr.m(new THREE.MeshStandardMaterial({ map: lib.roofTiles.map, bumpMap: lib.roofTiles.bumpMap ?? null, bumpScale: 0.8, roughness: 0.6 }));
  const bMats = [shopMat, facadeMats[0], facadeMats[1], facadeMats[2], roofMat, tilesMat];

  const blocks = new GroupedGeometry(6);
  const releases: (() => void)[] = [];
  let showcase = 0;
  for (const bd of map.buildings) {
    const { cx, cz, hx, hz, angle } = bd.obb;
    if (showcase < (quality.pixelRatioCap === 2 ? 14 : 5) && Math.hypot(cx - map.spawn.p.x, cz - map.spawn.p.z) < 700 && hx > 3 && hz > 3) {
      const letter = String.fromCharCode(97 + showcase++);
      const fallback = new GroupedGeometry(6);
      addBuilding(fallback, bd, rng);
      const block = new THREE.Mesh(tr.g(fallback.toGeometry()), bMats);
      group.add(block);
      releases.push(acquireModel(`/models/buildings/building-${letter}.glb`, (model, size) => {
        model.scale.set(2 * hx / size.x, bd.height / size.y, 2 * hz / size.z);
        model.rotation.y = -angle;
        model.position.set(cx, 0, cz);
        block.visible = false;
        group.add(model);
      }));
      collision.addBox(bd.obb);
      continue;
    }
    addBuilding(blocks, bd, rng);
    collision.addBox(bd.obb);
  }
  if (!blocks.empty()) {
    const mesh = new THREE.Mesh(tr.g(blocks.toGeometry()), bMats);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  addSidewalkCafes(group, tr, map.roads, map.spawn.p);

  // ---------------------------------------------------------- landmarks
  const landmarkDetails: { group: THREE.Group; radius: number }[] = [];
  for (const l of map.landmarks) {
    const lb = buildLandmark(l, lib, tr);
    if (l.kind === "hassan2") {
      lb.group.scale.y = 1.4;
      lb.group.position.y = 0.4;
      // Raise the marble esplanade above the water on its coastal promontory.
      const terrace = new THREE.Mesh(tr.g(new THREE.BoxGeometry(315, 2, 390)), tr.m(new THREE.MeshStandardMaterial({ color: "#d8bd90" })));
      terrace.position.set(-25, -1.04, 25);
      lb.group.add(terrace);
    }
    group.add(lb.group);
    landmarkDetails.push({ group: lb.group, radius: l.kind === "hassan2" || l.kind === "twin" ? 5500 : l.kind === "market" ? 750 : 1800 });
    lb.boxes.forEach((o) => collision.addBox(o));
    night.push(...lb.night);
    if (lb.animate) {
      const fn = lb.animate;
      animated.push((t) => fn(t));
    }
  }

  // ---------------------------------------------------------- palms & lamps
  const palmSpots: { x: number; z: number; s: number; r: number }[] = [];
  const lampSpots: { x: number; z: number; yaw: number }[] = [];
  const tooClose = (x: number, z: number, list: { x: number; z: number }[], d: number) =>
    list.some((p) => Math.abs(p.x - x) < d && Math.abs(p.z - z) < d);
  const palmHash = new Map<string, { x: number; z: number }[]>();
  const hashNear = (x: number, z: number, d: number) => {
    const k = `${Math.floor(x / 20)},${Math.floor(z / 20)}`;
    const res: { x: number; z: number }[] = [];
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const l = palmHash.get(`${Math.floor(x / 20) + i},${Math.floor(z / 20) + j}`);
        if (l) res.push(...l);
      }
    if (tooClose(x, z, res, d)) return true;
    const l = palmHash.get(k);
    if (l) l.push({ x, z });
    else palmHash.set(k, [{ x, z }]);
    return false;
  };
  for (const r of map.roads) {
    if (r.kind !== "primary" && r.kind !== "secondary" && r.kind !== "tertiary") continue;
    const palms = r.kind === "primary" || r.kind === "secondary";
    let acc = 0;
    let lampAcc = 18;
    let side = 1;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1];
      const c = r.pts[i];
      const len = Math.hypot(c.x - a.x, c.z - a.z);
      if (len < 1) continue;
      const dx = (c.x - a.x) / len;
      const dz = (c.z - a.z) / len;
      for (let t = 0; t < len; t += 2) {
        acc += 2;
        lampAcc += 2;
        const px = a.x + dx * t;
        const pz = a.z + dz * t;
        if (palms && acc >= 24) {
          acc = 0;
          for (const sd of [-1, 1]) {
            const off = r.width / 2 + 1.6;
            const x = px - dz * off * sd;
            const z = pz + dx * off * sd;
            if (!collision.overlaps(x, z, 1.6) && !hashNear(x, z, 8)) palmSpots.push({ x, z, s: 0.8 + rng() * 0.45, r: rng() * Math.PI * 2 });
          }
        }
        if (lampAcc >= 34) {
          lampAcc = 0;
          side = -side;
          const off = r.width / 2 + 0.8;
          const x = px - dz * off * side;
          const z = pz + dx * off * side;
          if (!collision.overlaps(x, z, 0.8) && !tooClose(x, z, lampSpots, 6)) lampSpots.push({ x, z, yaw: Math.atan2(dz * side, -dx * side) });
        }
      }
    }
  }
  shuffle(palmSpots, rng);
  shuffle(lampSpots, rng);
  const maxPalms = Math.min(palmSpots.length, 2600);
  const maxLamps = Math.min(lampSpots.length, 1800);

  const decor: DecorSet[] = [];
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();

  if (maxPalms > 0) {
    const trunkGeo = tr.g(new THREE.CylinderGeometry(0.17, 0.3, 8, 7, 4));
    trunkGeo.translate(0, 4, 0);
    const tuv = trunkGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < tuv.count; i++) tuv.setXY(i, tuv.getX(i), tuv.getY(i) * 6);
    const trunkMat = tr.m(new THREE.MeshStandardMaterial({ map: lib.bark.map, bumpMap: lib.bark.bumpMap ?? null, bumpScale: 1, roughness: 0.95 }));
    const crownGeo = tr.g(palmCrownGeometry());
    const crownMat = tr.m(new THREE.MeshStandardMaterial({ map: lib.palmFrond, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.75 }));
    const crownDepth = tr.m(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: lib.palmFrond, alphaTest: 0.45 }));
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxPalms);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, maxPalms);
    crowns.customDepthMaterial = crownDepth;
    for (let i = 0; i < maxPalms; i++) {
      const p = palmSpots[i];
      const lean = (rng() - 0.5) * 0.12;
      e.set(lean, p.r, lean * 0.7);
      q.setFromEuler(e);
      sc.set(p.s, p.s * (0.9 + rng() * 0.35), p.s);
      v.set(p.x, 0, p.z);
      m4.compose(v, q, sc);
      trunks.setMatrixAt(i, m4);
      const top = new THREE.Vector3(0, 8, 0).applyQuaternion(q).multiply(sc);
      v.set(p.x + top.x, top.y, p.z + top.z);
      e.set(0, p.r, 0);
      q.setFromEuler(e);
      sc.setScalar(p.s);
      m4.compose(v, q, sc);
      crowns.setMatrixAt(i, m4);
    }
    trunks.castShadow = crowns.castShadow = true;
    trunks.receiveShadow = crowns.receiveShadow = true;
    group.add(trunks, crowns);
    decor.push({ meshes: [trunks, crowns], total: maxPalms });
  }

  const halosGeo = tr.g(new THREE.BufferGeometry());
  const haloPos = new Float32Array(Math.max(1, maxLamps) * 3);
  if (maxLamps > 0) {
    const poleGeo = mergeSimple([
      new THREE.CylinderGeometry(0.08, 0.13, 7.5, 6).translate(0, 3.75, 0),
      new THREE.BoxGeometry(0.08, 0.08, 1.6).translate(0, 7.4, 0.75),
    ]);
    poleGeo.computeVertexNormals();
    tr.g(poleGeo);
    const headGeo = tr.g(new THREE.BoxGeometry(0.34, 0.16, 0.7).translate(0, 7.3, 1.5));
    const coneGeo = tr.g(new THREE.ConeGeometry(2.6, 7.1, 16, 1, true).translate(0, 3.55, 1.5));
    const poleMat = tr.m(new THREE.MeshStandardMaterial({ color: "#2c3a35", roughness: 0.6, metalness: 0.6 }));
    const headMat = tr.m(new THREE.MeshStandardMaterial({ color: "#fff2cf", emissive: "#ffcf8a", emissiveIntensity: 0.5 }));
    night.push({ mat: headMat, base: 2.4, channel: "lamp" });
    const coneTex = (() => {
      const c = document.createElement("canvas");
      c.width = 4;
      c.height = 64;
      const g = c.getContext("2d");
      if (g) {
        const gr = g.createLinearGradient(0, 0, 0, 64);
        gr.addColorStop(0, "rgba(255,210,150,0.55)");
        gr.addColorStop(1, "rgba(255,210,150,0)");
        g.fillStyle = gr;
        g.fillRect(0, 0, 4, 64);
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    const coneMat = tr.m(new THREE.MeshBasicMaterial({ map: coneTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    night.push({ mat: coneMat, base: 0.16, channel: "opacity" });
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, maxLamps);
    const heads = new THREE.InstancedMesh(headGeo, headMat, maxLamps);
    const cones = new THREE.InstancedMesh(coneGeo, coneMat, maxLamps);
    for (let i = 0; i < maxLamps; i++) {
      const p = lampSpots[i];
      e.set(0, p.yaw, 0);
      q.setFromEuler(e);
      v.set(p.x, 0, p.z);
      sc.setScalar(1);
      m4.compose(v, q, sc);
      poles.setMatrixAt(i, m4);
      heads.setMatrixAt(i, m4);
      cones.setMatrixAt(i, m4);
      const hp = new THREE.Vector3(0, 7.2, 1.5).applyQuaternion(q);
      haloPos[i * 3] = p.x + hp.x;
      haloPos[i * 3 + 1] = hp.y;
      haloPos[i * 3 + 2] = p.z + hp.z;
    }
    poles.castShadow = true;
    cones.renderOrder = 5;
    group.add(poles, heads, cones);
    decor.push({ meshes: [poles, heads, cones], total: maxLamps });
    tr.mats.push(coneMat);
    coneMat.userData.tex = coneTex;
  }
  halosGeo.setAttribute("position", new THREE.BufferAttribute(haloPos, 3));
  const haloMat = tr.m(
    new THREE.PointsMaterial({ map: lib.glow, color: "#ffd59a", size: 6, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  night.push({ mat: haloMat, base: 0.6, channel: "opacity" });
  const halos = new THREE.Points(halosGeo, haloMat);
  halos.renderOrder = 6;
  halos.frustumCulled = false;
  group.add(halos);

  const nearbyLamps = lampSpots.slice().sort((a, b) =>
    Math.hypot(a.x - map.spawn.p.x, a.z - map.spawn.p.z) - Math.hypot(b.x - map.spawn.p.x, b.z - map.spawn.p.z));
  nearbyLamps.slice(0, quality.pixelRatioCap === 2 ? 4 : 2).forEach((spot, i) => {
    const file = i % 2 ? "male" : "female";
    releases.push(acquireModel(`/models/characters/character-${file}-a.glb`, (model, size) => {
      model.scale.setScalar(1.72 / size.y);
      model.position.set(spot.x + 0.8, 0.04, spot.z);
      model.rotation.y = spot.yaw;
      group.add(model);
    }));
  });
  const sources = decor.map(set => set.meshes.map(mesh => mesh.instanceMatrix.array.slice()));
  let lastX = Infinity, lastZ = Infinity;
  let density = quality.decorDensity;
  const selectNearby = (focus: Vec2) => {
    if (Math.hypot(focus.x - lastX, focus.z - lastZ) < 35) return;
    lastX = focus.x;
    lastZ = focus.z;
    // nearest lamp heads feed the wet-asphalt streak reflections
    const lampOrder: { i: number; d: number }[] = [];
    for (let i = 0; i < maxLamps; i++) {
      const d = (haloPos[i * 3] - focus.x) ** 2 + (haloPos[i * 3 + 2] - focus.z) ** 2;
      if (d < 220 * 220) lampOrder.push({ i, d });
    }
    lampOrder.sort((a, b) => a.d - b.d);
    for (let k = 0; k < WET_LAMPS; k++) {
      const e = lampOrder[k];
      if (e) wet.lampPos.value[k].set(haloPos[e.i * 3], haloPos[e.i * 3 + 1], haloPos[e.i * 3 + 2]);
      else wet.lampPos.value[k].set(0, -1e4, 0);
    }
    for (const landmark of landmarkDetails) {
      const p = landmark.group.position;
      landmark.group.visible = Math.hypot(p.x - focus.x, p.z - focus.z) < landmark.radius;
    }
    decor.forEach((set, batch) => {
      const transforms = sources[batch];
      let count = 0;
      for (let i = 0; i < Math.floor(set.total * density); i++) {
        const index = i * 16;
        const dx = transforms[0][index + 12] - focus.x;
        const dz = transforms[0][index + 14] - focus.z;
        if (dx * dx + dz * dz > 650 * 650) continue;
        set.meshes.forEach((mesh, part) => {
          m4.fromArray(transforms[part], index);
          mesh.setMatrixAt(count, m4);
        });
        count++;
      }
      set.meshes.forEach(mesh => {
        mesh.count = count;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
      });
    });
  };
  const setDensity = (d: number) => {
    density = d;
    lastX = Infinity;
    halosGeo.setDrawRange(0, Math.floor(maxLamps * d));
  };
  setDensity(density);
  selectNearby(map.spawn.p);

  const applyTimeOfDay = (tod: TimeOfDay) => {
    // wetness, Fresnel & lamp streaks are handled in the wet-asphalt shader
    asphalt.forEach((m) => m.color.set(tod === "rain" ? "#9aa6ad" : "#ffffff"));
    setWetTimeOfDay(wet, tod);
    const p = TOD[tod];
    for (const n of night) {
      if (n.channel === "opacity") {
        const k = n.mat === haloMat ? p.lamps : tod === "night" ? 1 : 0;
        n.mat.opacity = n.base * k;
        n.mat.visible = n.mat.opacity > 0.001;
      } else if (n.mat instanceof THREE.MeshStandardMaterial) {
        n.mat.emissiveIntensity = n.base * (n.channel === "lamp" ? Math.max(0.08, p.lamps) : p.emissive);
      }
    }
  };

  return {
    group,
    collision,
    night,
    decor,
    halos,
    haloTotal: maxLamps,
    update: (t, dt, focus) => {
      selectNearby(focus);
      animated.forEach(fn => fn(t, dt));
    },
    setDensity,
    applyTimeOfDay,
    dispose: () => {
      releases.forEach(release => release());
      tr.mats.forEach((m) => {
        const t = m.userData.tex as THREE.Texture | undefined;
        t?.dispose();
      });
      tr.dispose();
    },
  };
}

/** pre-rendered top-down minimap of roads, buildings and sea */
export function renderMinimapBase(map: GameMap): { canvas: HTMLCanvasElement; scale: number; minX: number; minZ: number } {
  const b = map.bounds;
  const w = b.maxX - b.minX;
  const h = b.maxZ - b.minZ;
  const scale = Math.min(0.42, 2400 / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.ceil(w * scale);
  c.height = Math.ceil(h * scale);
  const g = c.getContext("2d");
  if (!g) return { canvas: c, scale, minX: b.minX, minZ: b.minZ };
  g.fillStyle = "#2a241d";
  g.fillRect(0, 0, c.width, c.height);
  const X = (x: number) => (x - b.minX) * scale;
  const Z = (z: number) => (z - b.minZ) * scale;
  if (map.sea) {
    g.fillStyle = "#123d52";
    g.beginPath();
    map.sea.forEach((p, i) => (i ? g.lineTo(X(p.x), Z(p.z)) : g.moveTo(X(p.x), Z(p.z))));
    g.closePath();
    g.fill();
  }
  g.fillStyle = "#4a3f33";
  for (const bd of map.buildings) {
    g.beginPath();
    bd.pts.forEach((p, i) => (i ? g.lineTo(X(p.x), Z(p.z)) : g.moveTo(X(p.x), Z(p.z))));
    g.closePath();
    g.fill();
  }
  g.lineCap = "round";
  g.lineJoin = "round";
  const colors: Record<string, string> = {
    primary: "#f2c46d",
    secondary: "#e8dcc2",
    tertiary: "#cfc3ab",
    residential: "#a89a86",
    service: "#8d8070",
    pedestrian: "#b9a27a",
  };
  const order = ["pedestrian", "service", "residential", "tertiary", "secondary", "primary"];
  for (const kind of order)
    for (const r of map.roads) {
      if (r.kind !== kind) continue;
      g.strokeStyle = colors[kind];
      g.lineWidth = Math.max(1.2, r.width * scale * 1.1);
      g.beginPath();
      r.pts.forEach((p, i) => (i ? g.lineTo(X(p.x), Z(p.z)) : g.moveTo(X(p.x), Z(p.z))));
      g.stroke();
    }
  g.fillStyle = "#5dffb0";
  for (const l of map.landmarks) {
    g.beginPath();
    g.arc(X(l.p.x), Z(l.p.z), 4, 0, Math.PI * 2);
    g.fill();
  }
  return { canvas: c, scale, minX: b.minX, minZ: b.minZ };
}
