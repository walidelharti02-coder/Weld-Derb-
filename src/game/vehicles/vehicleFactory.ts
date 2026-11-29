// Detailed multi-part procedural vehicles: Red C90 moto, Casablanca red petit
// taxi, blue triporteur, white vintage grand-taxi sedan and police car.
// Static parts are merged per material to keep draw calls low on mobile.

import * as THREE from "three";
import { acquireModel } from "../graphics/models";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { createCrate, createPoliceDecal, createTaxiSign } from "../graphics/pbrTextures";
import { VEHICLE_SPECS, type VehicleSpec, type VehicleType } from "./physics";

export interface WheelRef {
  pivot: THREE.Group;
  spin: THREE.Object3D;
  front: boolean;
  radius: number;
}

export interface VehicleModel {
  type: VehicleType;
  spec: VehicleSpec;
  root: THREE.Group;
  body: THREE.Group;
  wheels: WheelRef[];
  brakeMat: THREE.MeshStandardMaterial;
  headMat: THREE.MeshStandardMaterial;
  beaconMats: [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial] | null;
  /** local positions (root space) of rear tyre contact points for skid marks */
  rearContacts: THREE.Vector3[];
  exhaust: THREE.Vector3;
  headlightAnchor: THREE.Object3D;
  dispose: () => void;
}

// ------------------------------------------------------------- materials

interface SharedMats {
  tire: THREE.MeshStandardMaterial;
  rim: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  black: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  seat: THREE.MeshStandardMaterial;
  head: THREE.MeshStandardMaterial;
  tail: THREE.MeshStandardMaterial;
  skin: THREE.MeshStandardMaterial;
  shirt: THREE.MeshStandardMaterial;
  jeans: THREE.MeshStandardMaterial;
  helmet: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  crateVeg: THREE.MeshStandardMaterial;
  crateMint: THREE.MeshStandardMaterial;
  melon: THREE.MeshStandardMaterial;
  taxiSign: THREE.MeshStandardMaterial;
  policeDecal: THREE.MeshStandardMaterial;
  beaconRed: THREE.MeshStandardMaterial;
  beaconBlue: THREE.MeshStandardMaterial;
  paints: Map<string, THREE.MeshPhysicalMaterial>;
  textures: THREE.Texture[];
}

let shared: SharedMats | null = null;

function rimTexture(): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d");
  if (!g) throw new Error("2D canvas unavailable");
  g.fillStyle = "#1a1a1a";
  g.fillRect(0, 0, S, S);
  g.fillStyle = "#b9bcc0";
  g.beginPath();
  g.arc(S / 2, S / 2, S * 0.36, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = "#3a3c40";
  g.lineWidth = 7;
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    g.beginPath();
    g.moveTo(S / 2, S / 2);
    g.lineTo(S / 2 + Math.cos(a) * S * 0.34, S / 2 + Math.sin(a) * S * 0.34);
    g.stroke();
  }
  g.fillStyle = "#e6e6e6";
  g.beginPath();
  g.arc(S / 2, S / 2, S * 0.08, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function getShared(): SharedMats {
  if (shared) return shared;
  const sign = createTaxiSign();
  const decal = createPoliceDecal();
  const rim = rimTexture();
  const veg = createCrate("خضرة", "#2b6b2b");
  const mint = createCrate("نعناع", "#1f7a3a");
  shared = {
    tire: new THREE.MeshStandardMaterial({ color: "#151515", roughness: 0.9 }),
    rim: new THREE.MeshStandardMaterial({ map: rim, roughness: 0.35, metalness: 0.8 }),
    glass: new THREE.MeshPhysicalMaterial({ color: "#0d1418", roughness: 0.05, metalness: 0.1, transmission: 0, clearcoat: 1, opacity: 0.92, transparent: true }),
    black: new THREE.MeshStandardMaterial({ color: "#1b1b1d", roughness: 0.7 }),
    chrome: new THREE.MeshStandardMaterial({ color: "#d9dce0", roughness: 0.15, metalness: 1 }),
    seat: new THREE.MeshStandardMaterial({ color: "#2a1f1a", roughness: 0.8 }),
    head: new THREE.MeshStandardMaterial({ color: "#fffbe8", emissive: "#fff3cf", emissiveIntensity: 1.2 }),
    tail: new THREE.MeshStandardMaterial({ color: "#7a0a0a", emissive: "#ff1a1a", emissiveIntensity: 0.7 }),
    skin: new THREE.MeshStandardMaterial({ color: "#b07a52", roughness: 0.7 }),
    shirt: new THREE.MeshStandardMaterial({ color: "#2f6fbf", roughness: 0.85 }),
    jeans: new THREE.MeshStandardMaterial({ color: "#2b3446", roughness: 0.9 }),
    helmet: new THREE.MeshStandardMaterial({ color: "#f2f2f2", roughness: 0.25, metalness: 0.2 }),
    wood: new THREE.MeshStandardMaterial({ color: "#8a6239", roughness: 0.85 }),
    crateVeg: new THREE.MeshStandardMaterial({ map: veg, roughness: 0.85 }),
    crateMint: new THREE.MeshStandardMaterial({ map: mint, roughness: 0.85 }),
    melon: new THREE.MeshStandardMaterial({ color: "#2f6b2a", roughness: 0.5 }),
    taxiSign: new THREE.MeshStandardMaterial({ map: sign.map, emissiveMap: sign.emissive, emissive: "#ffffff", emissiveIntensity: 0.8 }),
    policeDecal: new THREE.MeshStandardMaterial({ map: decal, roughness: 0.35, metalness: 0.2 }),
    beaconRed: new THREE.MeshStandardMaterial({ color: "#550000", emissive: "#ff1020", emissiveIntensity: 0 }),
    beaconBlue: new THREE.MeshStandardMaterial({ color: "#000a55", emissive: "#1040ff", emissiveIntensity: 0 }),
    paints: new Map(),
    textures: [sign.map, sign.emissive, decal, rim, veg, mint],
  };
  return shared;
}

function paint(color: string): THREE.MeshPhysicalMaterial {
  const s = getShared();
  const hit = s.paints.get(color);
  if (hit) return hit;
  const m = new THREE.MeshPhysicalMaterial({ color, metalness: 0.35, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.08 });
  s.paints.set(color, m);
  return m;
}

export function disposeVehicleAssets() {
  if (!shared) return;
  for (const v of Object.values(shared)) if (v instanceof THREE.Material) v.dispose();
  shared.paints.forEach((m) => m.dispose());
  shared.textures.forEach((t) => t.dispose());
  shared = null;
}

// ------------------------------------------------------------- builders

type Part = { geo: THREE.BufferGeometry; mat: THREE.Material };

class PartBuilder {
  parts: Part[] = [];
  box(mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    const g = new THREE.BoxGeometry(w, h, d);
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
    g.translate(x, y, z);
    this.parts.push({ geo: g, mat });
  }
  cyl(mat: THREE.Material, rt: number, rb: number, h: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, seg = 12) {
    const g = new THREE.CylinderGeometry(rt, rb, h, seg);
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
    g.translate(x, y, z);
    this.parts.push({ geo: g, mat });
  }
  sphere(mat: THREE.Material, r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) {
    const g = new THREE.SphereGeometry(r, 14, 10);
    g.scale(sx, sy, sz);
    g.translate(x, y, z);
    this.parts.push({ geo: g, mat });
  }
  /** merge parts sharing a material into single meshes */
  build(target: THREE.Group, castShadow: boolean) {
    const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
    for (const p of this.parts) {
      const list = byMat.get(p.mat);
      if (list) list.push(p.geo);
      else byMat.set(p.mat, [p.geo]);
    }
    const geos: THREE.BufferGeometry[] = [];
    byMat.forEach((list, mat) => {
      const nonIndexed = list.map((g) => (g.index ? g.toNonIndexed() : g));
      const merged = mergeGeometries(nonIndexed, false);
      list.forEach((g) => g.dispose());
      nonIndexed.forEach((g) => g.dispose());
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = false;
      target.add(mesh);
      geos.push(merged);
    });
    this.parts = [];
    return geos;
  }
}

function makeWheel(radius: number, width: number, front: boolean, x: number, y: number, z: number, castShadow: boolean): { ref: WheelRef; geo: THREE.BufferGeometry } {
  const s = getShared();
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  const geo = new THREE.CylinderGeometry(radius, radius, width, 16);
  geo.rotateZ(Math.PI / 2);
  const spin = new THREE.Mesh(geo, [s.tire, s.rim, s.rim]);
  spin.castShadow = castShadow;
  pivot.add(spin);
  return { ref: { pivot, spin, front, radius }, geo };
}

export interface BuildOptions {
  castShadow?: boolean;
  paintColor?: string;
  asset?: string;
}

export function createVehicleModel(type: VehicleType, opts: BuildOptions = {}): VehicleModel {
  const s = getShared();
  const spec = VEHICLE_SPECS[type];
  const castShadow = opts.castShadow ?? true;
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const pb = new PartBuilder();
  const wheels: WheelRef[] = [];
  const geos: THREE.BufferGeometry[] = [];
  // per-vehicle brake material so each car can light up independently
  const brakeMat = s.tail.clone();
  const headMat = s.head.clone();
  let beaconMats: VehicleModel["beaconMats"] = null;
  const rearContacts: THREE.Vector3[] = [];
  let exhaust = new THREE.Vector3(0, 0.3, -2);
  const headlightAnchor = new THREE.Object3D();

  const addWheel = (r: number, w: number, front: boolean, x: number, y: number, z: number) => {
    const { ref, geo } = makeWheel(r, w, front, x, y, z, castShadow);
    (spec.bike ? body : root).add(ref.pivot);
    wheels.push(ref);
    geos.push(geo);
    if (!front) rearContacts.push(new THREE.Vector3(x, 0.05, z));
  };

  if (type === "c90") {
    const red = paint(opts.paintColor ?? "#c4141c");
    const wr = 0.29;
    addWheel(wr, 0.09, true, 0, wr, 0.62);
    addWheel(wr, 0.1, false, 0, wr, -0.58);
    // step-through frame & leg shield
    pb.box(red, 0.34, 0.75, 0.1, 0, 0.72, 0.42, -0.28);
    pb.box(s.black, 0.2, 0.08, 0.6, 0, 0.42, 0.05);
    pb.box(red, 0.36, 0.38, 0.7, 0, 0.62, -0.38);
    pb.sphere(red, 0.22, 0, 0.66, -0.55, 0.85, 0.8, 1.3);
    pb.box(s.seat, 0.3, 0.1, 0.62, 0, 0.88, -0.36);
    // front fork, fender & handlebar
    pb.cyl(s.chrome, 0.025, 0.025, 0.75, 0.07, 0.62, 0.6, -0.32);
    pb.cyl(s.chrome, 0.025, 0.025, 0.75, -0.07, 0.62, 0.6, -0.32);
    pb.box(red, 0.14, 0.05, 0.42, 0, wr * 2 + 0.03, 0.62);
    pb.box(red, 0.22, 0.16, 0.16, 0, 1.05, 0.5);
    pb.cyl(s.black, 0.018, 0.018, 0.7, 0, 1.1, 0.48, 0, 0, Math.PI / 2);
    pb.box(red, 0.16, 0.05, 0.4, 0, wr * 2 + 0.02, -0.6);
    pb.cyl(s.chrome, 0.035, 0.03, 0.55, 0.13, 0.32, -0.45, Math.PI / 2 - 0.15);
    // rider in tracksuit with helmet
    pb.box(s.jeans, 0.34, 0.16, 0.46, 0, 0.98, -0.25);
    pb.box(s.jeans, 0.12, 0.42, 0.13, 0.13, 0.72, 0.06, 0.4);
    pb.box(s.jeans, 0.12, 0.42, 0.13, -0.13, 0.72, 0.06, 0.4);
    pb.box(s.shirt, 0.4, 0.55, 0.24, 0, 1.3, -0.18, 0.28);
    pb.box(s.shirt, 0.1, 0.42, 0.1, 0.22, 1.28, 0.1, -1.0);
    pb.box(s.shirt, 0.1, 0.42, 0.1, -0.22, 1.28, 0.1, -1.0);
    pb.sphere(s.skin, 0.11, 0, 1.68, -0.06);
    pb.sphere(s.helmet, 0.15, 0, 1.72, -0.07, 1, 0.95, 1.1);
    pb.box(s.glass, 0.22, 0.07, 0.05, 0, 1.7, 0.07);
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.06, 12).rotateX(Math.PI / 2).translate(0, 1.05, 0.6), headMat);
    body.add(head);
    geos.push(head.geometry);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.03).translate(0, 0.74, -0.92), brakeMat);
    body.add(tail);
    geos.push(tail.geometry);
    headlightAnchor.position.set(0, 1.05, 0.7);
    exhaust = new THREE.Vector3(0.13, 0.28, -0.75);
  } else if (type === "triporteur") {
    const blue = paint(opts.paintColor ?? "#1f5fb8");
    const wr = 0.27;
    addWheel(wr, 0.12, true, 0, wr, 1.25);
    addWheel(wr, 0.14, false, 0.62, wr, -0.75);
    addWheel(wr, 0.14, false, -0.62, wr, -0.75);
    // front moto section
    pb.box(blue, 0.42, 0.6, 0.12, 0, 0.72, 1.05, -0.25);
    pb.cyl(s.chrome, 0.03, 0.03, 0.8, 0, 0.72, 1.2, -0.3);
    pb.box(blue, 0.18, 0.06, 0.4, 0, wr * 2 + 0.04, 1.25);
    pb.cyl(s.black, 0.02, 0.02, 0.75, 0, 1.18, 1.0, 0, 0, Math.PI / 2);
    pb.box(blue, 0.5, 0.45, 0.9, 0, 0.62, 0.45);
    pb.box(s.seat, 0.42, 0.12, 0.5, 0, 0.92, 0.38);
    // rear cargo bed
    pb.box(s.black, 1.15, 0.12, 1.55, 0, 0.6, -0.65);
    pb.box(blue, 1.4, 0.08, 1.7, 0, 0.7, -0.65);
    pb.box(blue, 0.06, 0.45, 1.7, 0.7, 0.95, -0.65);
    pb.box(blue, 0.06, 0.45, 1.7, -0.7, 0.95, -0.65);
    pb.box(blue, 1.4, 0.45, 0.06, 0, 0.95, -1.5);
    pb.box(blue, 1.4, 0.45, 0.06, 0, 0.95, 0.2);
    // market crates, mint & watermelons
    pb.box(s.crateVeg, 0.6, 0.42, 0.6, 0.33, 0.95, -0.35);
    pb.box(s.crateMint, 0.6, 0.42, 0.6, -0.33, 0.95, -0.35);
    pb.box(s.crateVeg, 0.6, 0.42, 0.6, -0.33, 0.95, -1.05, 0, 0.1);
    pb.box(s.crateMint, 0.55, 0.4, 0.55, 0.0, 1.37, -0.7, 0, -0.2);
    pb.sphere(s.melon, 0.2, 0.35, 0.95, -1.1, 1, 0.85, 1.25);
    pb.sphere(s.melon, 0.2, 0.32, 1.25, -1.0, 1, 0.85, 1.25);
    pb.box(s.wood, 1.3, 0.04, 0.08, 0, 1.2, -1.5);
    // driver
    pb.box(s.jeans, 0.36, 0.16, 0.4, 0, 1.03, 0.36);
    pb.box(s.shirt, 0.42, 0.55, 0.26, 0, 1.36, 0.32, 0.12);
    pb.box(s.shirt, 0.1, 0.45, 0.1, 0.24, 1.32, 0.62, -1.1);
    pb.box(s.shirt, 0.1, 0.45, 0.1, -0.24, 1.32, 0.62, -1.1);
    pb.sphere(s.skin, 0.12, 0, 1.76, 0.36);
    pb.cyl(paint("#efe7d5"), 0.13, 0.13, 0.1, 0, 1.87, 0.36);
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.06, 12).rotateX(Math.PI / 2).translate(0, 1.12, 1.12), headMat);
    body.add(head);
    geos.push(head.geometry);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.06, 0.03).translate(0, 0.82, -1.54), brakeMat);
    body.add(tail);
    geos.push(tail.geometry);
    headlightAnchor.position.set(0, 1.12, 1.2);
    exhaust = new THREE.Vector3(0.3, 0.35, -0.1);
  } else {
    // ---------------------------------------------------- 4-wheel cars
    const isTaxi = type === "taxi";
    const isPolice = type === "police";
    const L = isTaxi ? 3.85 : 4.6;
    const W = isTaxi ? 1.62 : 1.76;
    const color = opts.paintColor ?? (isTaxi ? "#C81E1E" : isPolice ? "#f2f2f2" : "#ece6d6");
    const p = paint(color);
    const wr = isTaxi ? 0.3 : 0.33;
    const wz = L / 2 - 0.68;
    addWheel(wr, 0.2, true, W / 2 - 0.12, wr, wz);
    addWheel(wr, 0.2, true, -W / 2 + 0.12, wr, wz);
    addWheel(wr, 0.2, false, W / 2 - 0.12, wr, -wz);
    addWheel(wr, 0.2, false, -W / 2 + 0.12, wr, -wz);
    const sill = 0.36;
    const lowerH = isTaxi ? 0.58 : 0.55;
    const cabL = L * 0.5;
    const cabZ = -0.14;
    const cabH = 0.56;
    const cy = sill + lowerH + cabH / 2;
    // Profiles use longitudinal distance as x. Bevels soften the shoulder.
    const profile = (shape: THREE.Shape, width: number, mat: THREE.Material) => {
      const geo = new THREE.ExtrudeGeometry(shape, { depth: width, bevelSize: 0.045, bevelThickness: 0.04, bevelSegments: 2, curveSegments: 8 });
      geo.translate(0, 0, -width / 2);
      geo.rotateY(-Math.PI / 2);
      pb.parts.push({ geo, mat });
    };
    const hull = new THREE.Shape();
    hull.moveTo(-L / 2, sill);
    for (const axle of [-wz, wz]) {
      hull.lineTo(axle - wr - 0.07, sill);
      hull.absarc(axle, sill, wr + 0.07, Math.PI, 0, true);
    }
    hull.lineTo(L / 2, sill);
    hull.quadraticCurveTo(L / 2 + 0.02, 0.77, L / 2 - 0.15, 0.81);
    hull.lineTo(cabL / 2, sill + lowerH);
    hull.lineTo(-L / 2 + 0.12, sill + lowerH);
    hull.closePath();
    profile(hull, W, p);
    const glass = new THREE.Shape();
    glass.moveTo(cabZ - cabL / 2, sill + lowerH);
    glass.lineTo(cabZ - cabL * 0.34, cy + cabH / 2);
    glass.lineTo(cabZ + cabL * 0.22, cy + cabH / 2);
    glass.lineTo(cabZ + cabL / 2, sill + lowerH);
    glass.closePath();
    profile(glass, W - 0.16, s.glass);
    pb.box(p, W - 0.16, 0.06, cabL * 0.57, 0, cy + cabH / 2 + 0.035, cabZ - cabL * 0.06);
    // bumpers, grille, mirrors
    const bumper = type === "sedan" ? s.chrome : s.black;
    pb.box(bumper, W + 0.04, 0.16, 0.14, 0, sill + 0.08, L / 2 + 0.02);
    pb.box(bumper, W + 0.04, 0.16, 0.14, 0, sill + 0.08, -L / 2 - 0.02);
    pb.box(type === "sedan" ? s.chrome : s.black, W * 0.45, 0.2, 0.04, 0, sill + 0.32, L / 2 + 0.01);
    pb.box(s.black, 0.14, 0.09, 0.06, W / 2 + 0.05, cy - 0.1, cabZ + cabL / 2 - 0.05);
    pb.box(s.black, 0.14, 0.09, 0.06, -W / 2 - 0.05, cy - 0.1, cabZ + cabL / 2 - 0.05);
    pb.box(s.black, W + 0.01, 0.06, L * 0.98, 0, sill + 0.06, 0);
    // door seams
    pb.box(s.black, W + 0.012, lowerH * 0.8, 0.015, 0, sill + lowerH / 2, cabZ + 0.05);
    if (isTaxi) {
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.31, 0.34), s.taxiSign);
      sign.name = "roof-sign";
      sign.position.set(0, cy + cabH / 2 + 0.17, cabZ);
      sign.castShadow = castShadow;
      body.add(sign);
      geos.push(sign.geometry);
    }
    if (isPolice) {
      // blue band decal along the doors + light bar
      pb.box(s.policeDecal, W + 0.01, 0.24, L * 0.62, 0, sill + lowerH * 0.55, -0.05);
      pb.box(s.black, 1.0, 0.06, 0.26, 0, cy + cabH / 2 + 0.09, cabZ);
      const red = s.beaconRed.clone();
      const blue = s.beaconBlue.clone();
      beaconMats = [red, blue];
      const bR = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.22).translate(0.24, cy + cabH / 2 + 0.18, cabZ), red);
      const bB = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.22).translate(-0.24, cy + cabH / 2 + 0.18, cabZ), blue);
      body.add(bR, bB);
      geos.push(bR.geometry, bB.geometry);
    }
    const head = new THREE.Mesh(
      mergeGeometries([
        new THREE.BoxGeometry(0.32, 0.14, 0.05).translate(W / 2 - 0.28, sill + 0.36, L / 2 + 0.005),
        new THREE.BoxGeometry(0.32, 0.14, 0.05).translate(-W / 2 + 0.28, sill + 0.36, L / 2 + 0.005),
      ]) ?? new THREE.BufferGeometry(),
      headMat,
    );
    const tail = new THREE.Mesh(
      mergeGeometries([
        new THREE.BoxGeometry(0.3, 0.14, 0.05).translate(W / 2 - 0.24, sill + 0.38, -L / 2 - 0.005),
        new THREE.BoxGeometry(0.3, 0.14, 0.05).translate(-W / 2 + 0.24, sill + 0.38, -L / 2 - 0.005),
      ]) ?? new THREE.BufferGeometry(),
      brakeMat,
    );
    body.add(head, tail);
    geos.push(head.geometry, tail.geometry);
    headlightAnchor.position.set(0, sill + 0.4, L / 2 + 0.1);
    exhaust = new THREE.Vector3(W / 2 - 0.35, 0.3, -L / 2 - 0.1);
  }

  geos.push(...pb.build(body, castShadow));
  body.add(headlightAnchor);

  // Traffic uses a single vertex-coloured silhouette during streaming or offline.
  // Keep the detailed articulated fallback for the player's close-up camera.
  let trafficFallback: THREE.Mesh | undefined;
  let trafficPaint: THREE.MeshStandardMaterial | undefined;
  if (opts.castShadow === false) {
    const parts: THREE.BufferGeometry[] = [];
    root.updateMatrixWorld(true);
    root.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      const geo = node.geometry.index ? node.geometry.toNonIndexed() : node.geometry.clone();
      geo.applyMatrix4(node.matrixWorld);
      const count = geo.getAttribute("position").count;
      const colors = new Float32Array(count * 3);
      const color = (Array.isArray(node.material) ? node.material[0] : node.material).color;
      for(let v=0;v<count;v++) color.toArray(colors,v*3);
      geo.setAttribute("color",new THREE.BufferAttribute(colors,3));
      parts.push(geo);
      node.visible = false;
    });
    const merged = mergeGeometries(parts);
    parts.forEach(g=>g.dispose());
    if(merged){
      trafficPaint = new THREE.MeshStandardMaterial({vertexColors:true, roughness:.48});
      trafficFallback = new THREE.Mesh(merged,trafficPaint);
      geos.push(merged);
      root.add(trafficFallback);
    }
  }
  let customPaint: THREE.MeshPhysicalMaterial | undefined;
  let release: (() => void) | undefined;
  if (type === "taxi" || type === "police" || type === "sedan") {
    release = acquireModel(`/models/vehicles/${opts.asset ?? type}.glb`, (model, size) => {
      if(trafficFallback) trafficFallback.visible=false;
      model.scale.setScalar((type === "taxi" ? 3.85 : 4.6) / size.z);
      body.children.forEach(child => { child.visible = child === headlightAnchor || (child instanceof THREE.Mesh && castShadow && beaconMats?.includes(child.material)) === true; });
      const sign = body.getObjectByName("roof-sign");
      if (sign) {
        // Cover the imported, quarter-turned lightbox with its lettered faces.
        sign.visible = castShadow;
        sign.position.set(0, 1.40 * model.scale.y, -0.18 * model.scale.z);
      }
      wheels.forEach(wheel => { wheel.pivot.visible = false; });
      wheels.length = 0;
      const nodes: THREE.Object3D[] = [];
      model.traverse(node => nodes.push(node));
      nodes.forEach(node => {
        if (!(node instanceof THREE.Mesh)) return;
        node.castShadow = castShadow;
        if(type==="taxi" && opts.paintColor && node.name==="body"){
          const original=node.material as THREE.MeshPhysicalMaterial;
          customPaint=original.clone();
          const color=new THREE.Color(opts.paintColor);
          customPaint.customProgramCacheKey=()=>"player-taxi-paint";
          customPaint.onBeforeCompile=(shader,renderer)=>{
            original.onBeforeCompile(shader,renderer);
            shader.uniforms.paintColor={value:color};
            shader.fragmentShader="uniform vec3 paintColor;\n"+shader.fragmentShader.replace("vec3(0.578,0.013,0.013)","paintColor");
          };
          node.material=customPaint;
        }
        if (node.name.startsWith("wheel")) {
          const pivot = new THREE.Group();
          pivot.position.copy(node.position);
          node.parent?.add(pivot);
          pivot.add(node);
          node.position.set(0, 0, 0);
          wheels.push({ pivot, spin: node, front: node.name.includes("front"), radius: 0.32 });
        }
      });
      if (opts.castShadow === false) {
        // At traffic distances the wheels occupy a few pixels. Bake their
        // transforms into the palette mesh to submit each car in one draw.
        model.updateMatrixWorld(true);
        const geometries: THREE.BufferGeometry[] = [];
        let palette: THREE.Material | undefined;
        model.traverse(node => {
          if (!(node instanceof THREE.Mesh)) return;
          palette ??= node.material;
          const geometry = node.geometry.index ? node.geometry.toNonIndexed() : node.geometry.clone();
          geometries.push(geometry.applyMatrix4(node.matrixWorld));
        });
        const merged = mergeGeometries(geometries);
        geometries.forEach(geometry => geometry.dispose());
        if (merged && palette) {
          geos.push(merged);
          wheels.length = 0;
          body.add(new THREE.Mesh(merged, palette));
          return;
        }
      }
      body.add(model);
    });
  }

  return {
    type,
    spec,
    root,
    body,
    wheels,
    brakeMat,
    headMat,
    beaconMats,
    rearContacts,
    exhaust,
    headlightAnchor,
    dispose: () => {
      trafficPaint?.dispose();
      customPaint?.dispose();
      release?.();

      geos.forEach((g) => g.dispose());
      brakeMat.dispose();
      headMat.dispose();
      beaconMats?.forEach((m) => m.dispose());
    },
  };
}

/** sync a model to physics state (position, yaw, tilt, wheels) */
export function syncVehicleModel(m: VehicleModel, x: number, z: number, yaw: number, roll: number, pitch: number, steer: number, wheelSpin: number) {
  m.root.position.set(x, 0, z);
  m.root.rotation.y = yaw;
  // bikes carry their wheels inside the body group, so they lean with it
  m.body.rotation.set(pitch, 0, roll);
  for (const w of m.wheels) {
    if (w.front) w.pivot.rotation.y = -steer;
    w.spin.rotation.x = wheelSpin / w.radius;
  }
}
