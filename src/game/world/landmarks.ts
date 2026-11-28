// Stylised landmark builders: Hassan II Mosque (210 m minaret + laser to
// Mecca), El Hank lighthouse, Twin Center, clock tower, Moroccan gates (bab),
// minarets (Koutoubia…), Hassan Tower with its column field, kasbah walls and
// souk markets.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { TextureLibrary } from "../graphics/pbrTextures";
import type { Landmark, OBB } from "../map/types";

export interface NightMat {
  mat: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial | THREE.PointsMaterial;
  base: number;
  /** "emissive" materials scale with window glow, "lamp" with street lights, "opacity" fades additive fx */
  channel: "emissive" | "lamp" | "opacity";
}

export class Tracker {
  geos: THREE.BufferGeometry[] = [];
  mats: THREE.Material[] = [];
  g<T extends THREE.BufferGeometry>(x: T): T {
    this.geos.push(x);
    return x;
  }
  m<T extends THREE.Material>(x: T): T {
    this.mats.push(x);
    return x;
  }
  dispose() {
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.geos = [];
    this.mats = [];
  }
}

export interface LandmarkBuild {
  group: THREE.Group;
  boxes: OBB[];
  night: NightMat[];
  animate?: (t: number) => void;
}

/** box geometry whose UVs repeat every `tile` metres on every face */
export function boxUV(w: number, h: number, d: number, tile: number | [number, number]): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const dims: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  const [tu, tv] = Array.isArray(tile) ? tile : [tile, tile];
  for (let f = 0; f < 6; f++)
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, (uv.getX(i) * dims[f][0]) / tu, (uv.getY(i) * dims[f][1]) / tv);
    }
  return g;
}

function std(lib: { map: THREE.Texture; bumpMap?: THREE.Texture; roughnessMap?: THREE.Texture; emissiveMap?: THREE.Texture }, extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({
    map: lib.map,
    bumpMap: lib.bumpMap ?? null,
    bumpScale: 0.5,
    roughnessMap: lib.roughnessMap ?? null,
    emissiveMap: lib.emissiveMap ?? null,
    roughness: 0.8,
    ...extra,
  });
}

export function buildLandmark(l: Landmark, lib: TextureLibrary, tr: Tracker): LandmarkBuild {
  const group = new THREE.Group();
  const theta = -THREE.MathUtils.degToRad(l.rotation ?? 0);
  group.position.set(l.p.x, 0, l.p.z);
  group.rotation.y = theta;
  const boxes: OBB[] = [];
  const night: NightMat[] = [];
  let animate: ((t: number) => void) | undefined;
  const cs = Math.cos(theta);
  const sn = Math.sin(theta);
  /** register a local-space collision box */
  const collide = (lx: number, lz: number, hx: number, hz: number) => {
    boxes.push({ cx: l.p.x + lx * cs + lz * sn, cz: l.p.z - lx * sn + lz * cs, hx, hz, angle: -theta });
  };
  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, shadow = true) => {
    const m = new THREE.Mesh(tr.g(geo), mat);
    m.position.set(x, y, z);
    m.castShadow = shadow;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };
  const sc = l.scale ?? 1;

  switch (l.kind) {
    case "hassan2": {
      const marble = tr.m(std(lib.marble, { roughness: 0.45, fog: false }));
      const zel = tr.m(std(lib.zellige, { roughness: 0.25, metalness: 0.1, fog: false }));
      const roof = tr.m(std(lib.roofGreen, { roughness: 0.35 }));
      const plaza = tr.m(std(lib.marble, { roughness: 0.3 }));
      const gold = tr.m(new THREE.MeshStandardMaterial({ color: "#d9a93a", metalness: 1, roughness: 0.25, fog: false }));
      const lantern = tr.m(new THREE.MeshStandardMaterial({ color: "#2a7a5a", emissive: "#bfffe0", emissiveIntensity: 0.2, fog: false }));
      night.push({ mat: lantern, base: 1.6, channel: "lamp" });
      // esplanade
      const esp = new THREE.Mesh(tr.g(new THREE.PlaneGeometry(300, 270).rotateX(-Math.PI / 2)), plaza);
      esp.position.set(-30, 0.07, 115);
      esp.receiveShadow = true;
      const uv = esp.geometry.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 40, uv.getY(i) * 36);
      group.add(esp);
      // minaret (≈210 m)
      mesh(boxUV(25, 130, 25, 8), marble, 0, 65, 0);
      mesh(boxUV(25.6, 50, 25.6, [6, 6]), zel, 0, 155, 0);
      mesh(boxUV(26.5, 4, 26.5, 4), gold, 0, 131, 0);
      mesh(boxUV(27, 3, 27, 4), marble, 0, 181.5, 0);
      mesh(boxUV(23, 18, 23, 6), marble, 0, 192, 0);
      mesh(boxUV(12, 22, 12, [4, 4]), lantern, 0, 212, 0);
      mesh(tr.g(new THREE.SphereGeometry(5.5, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2)), lantern, 0, 223, 0);
      for (let k = 0; k < 3; k++) mesh(tr.g(new THREE.SphereGeometry(1.6 - k * 0.35, 12, 8)), gold, 0, 230 + k * 3.2, 0);
      collide(0, 0, 13, 13);
      // prayer hall (towards the ocean / north)
      mesh(boxUV(100, 32, 180, 8), marble, -40, 16, -100);
      mesh(boxUV(101, 3, 181, 4), zel, -40, 30, -100);
      const roofGeo = tr.g(new THREE.ConeGeometry(70, 22, 4, 1));
      roofGeo.rotateY(Math.PI / 4);
      roofGeo.scale(0.72, 1, 1.28);
      mesh(roofGeo, roof, -40, 43, -100);
      collide(-40, -100, 50, 90);
      // arcades along the esplanade
      for (let k = 0; k < 9; k++) {
        mesh(boxUV(4, 14, 4, 4), marble, -170 + k * 0.5, 7, 20 + k * 22);
        mesh(boxUV(4, 14, 4, 4), marble, 110, 7, 20 + k * 22);
        collide(-170 + k * 0.5, 20 + k * 22, 2, 2);
        collide(110, 20 + k * 22, 2, 2);
      }
      // laser pointing towards Mecca (east-south-east), night only
      const laserMat = tr.m(new THREE.MeshBasicMaterial({ color: "#5dffb0", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      night.push({ mat: laserMat, base: 0.85, channel: "opacity" });
      const laserGeo = tr.g(new THREE.CylinderGeometry(0.8, 0.8, 3000, 8, 1, true));
      laserGeo.rotateZ(Math.PI / 2);
      laserGeo.translate(1500, 0, 0);
      const laser = new THREE.Mesh(laserGeo, laserMat);
      laser.position.set(0, 226, 0);
      laser.rotation.set(0, -0.32, 0.03);
      laser.frustumCulled = false;
      group.add(laser);
      break;
    }
    case "lighthouse": {
      const white = tr.m(new THREE.MeshStandardMaterial({ color: "#f1eee6", roughness: 0.6, fog: false }));
      const dark = tr.m(new THREE.MeshStandardMaterial({ color: "#2b2b2b", roughness: 0.5 }));
      const lamp = tr.m(new THREE.MeshStandardMaterial({ color: "#fff6d0", emissive: "#fff2b0", emissiveIntensity: 0.3, fog: false }));
      night.push({ mat: lamp, base: 4, channel: "lamp" });
      mesh(tr.g(new THREE.CylinderGeometry(3.4, 4.8, 48, 8)), white, 0, 24, 0);
      mesh(tr.g(new THREE.CylinderGeometry(5.2, 5.2, 1.2, 8)), dark, 0, 48.6, 0);
      mesh(tr.g(new THREE.CylinderGeometry(2.4, 2.4, 4, 10)), lamp, 0, 51, 0);
      mesh(tr.g(new THREE.ConeGeometry(2.8, 2.5, 10)), dark, 0, 54.2, 0);
      mesh(boxUV(10, 6, 8, 4), white, 7, 3, 0);
      collide(0, 0, 5, 5);
      collide(7, 0, 5, 4);
      const beamMat = tr.m(new THREE.MeshBasicMaterial({ color: "#fff3c0", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      night.push({ mat: beamMat, base: 0.22, channel: "opacity" });
      const beamGeo = tr.g(new THREE.ConeGeometry(14, 260, 16, 1, true));
      beamGeo.rotateZ(Math.PI / 2);
      beamGeo.translate(-130, 0, 0);
      const beams = new THREE.Group();
      beams.position.set(0, 51, 0);
      const b1 = new THREE.Mesh(beamGeo, beamMat);
      const b2 = new THREE.Mesh(beamGeo, beamMat);
      b2.rotation.y = Math.PI;
      b1.frustumCulled = b2.frustumCulled = false;
      beams.add(b1, b2);
      group.add(beams);
      animate = (t) => {
        beams.rotation.y = t * 0.9;
      };
      break;
    }
    case "twin": {
      const glass = tr.m(std(lib.glassTowers, { roughness: 0.12, metalness: 0.6, emissive: "#ffffff", emissiveIntensity: 0.1, fog: false }));
      night.push({ mat: glass, base: 1.2, channel: "emissive" });
      const crown = tr.m(new THREE.MeshStandardMaterial({ color: "#9aa7b2", metalness: 0.8, roughness: 0.3, fog: false }));
      for (const dx of [-28, 28]) {
        mesh(boxUV(28, 115, 28, [14, 18]), glass, dx, 57.5, 0);
        const top = tr.g(new THREE.ConeGeometry(17, 12, 4));
        top.rotateY(Math.PI / 4);
        mesh(top, crown, dx, 121, 0);
        collide(dx, 0, 14, 14);
      }
      mesh(boxUV(40, 18, 30, 8), tr.m(std(lib.stone("#d8d0c2"))), 0, 9, 0);
      collide(0, 0, 20, 15);
      break;
    }
    case "clocktower": {
      const stone = tr.m(std(lib.stone("#e2d6bd")));
      const clockFace = tr.m(new THREE.MeshStandardMaterial({ color: "#fbf6e8", emissive: "#fff6da", emissiveIntensity: 0.1 }));
      night.push({ mat: clockFace, base: 1.6, channel: "lamp" });
      mesh(boxUV(8, 24, 8, 4), stone, 0, 12, 0);
      mesh(boxUV(9, 2, 9, 4), stone, 0, 24, 0);
      for (const [x, z, ry] of [[0, 4.05, 0], [0, -4.05, Math.PI], [4.05, 0, Math.PI / 2], [-4.05, 0, -Math.PI / 2]] as [number, number, number][]) {
        const f = mesh(tr.g(new THREE.CircleGeometry(2.4, 24)), clockFace, x, 20, z, false);
        f.rotation.y = ry;
      }
      const capGeo = tr.g(new THREE.ConeGeometry(6.2, 5, 4));
      capGeo.rotateY(Math.PI / 4);
      mesh(capGeo, tr.m(std(lib.roofGreen)), 0, 27.5, 0);
      collide(0, 0, 4.2, 4.2);
      break;
    }
    case "gate": {
      const tint = l.tint ?? "#c98a52";
      const stone = tr.m(std(lib.stone(tint)));
      const tiles = tr.m(std(tint.startsWith("#2f") ? lib.zelligeBlue : lib.zellige, { roughness: 0.3 }));
      // two pillars + lintel, drive through the 8 m arch
      mesh(boxUV(7, 15, 6, 4), stone, -7.5, 7.5, 0);
      mesh(boxUV(7, 15, 6, 4), stone, 7.5, 7.5, 0);
      mesh(boxUV(8, 6, 6, 4), stone, 0, 12, 0);
      mesh(boxUV(21, 5.5, 0.4, [3, 3]), tiles, 0, 11.6, 3.15, false);
      mesh(boxUV(21, 5.5, 0.4, [3, 3]), tiles, 0, 11.6, -3.15, false);
      const arch = tr.g(new THREE.CylinderGeometry(4, 4, 6.05, 18, 1, false, 0, Math.PI));
      arch.rotateX(Math.PI / 2);
      arch.rotateZ(Math.PI / 2);
      mesh(arch, stone, 0, 9, 0);
      for (let k = -4; k <= 4; k++) mesh(boxUV(1.4, 1.6, 6, 2), stone, k * 2.4, 15.8, 0);
      collide(-7.5, 0, 3.5, 3);
      collide(7.5, 0, 3.5, 3);
      break;
    }
    case "minaret": {
      const tint = l.tint ?? "#c58b5f";
      const stone = tr.m(std(lib.stone(tint)));
      const tiles = tr.m(std(lib.zellige, { roughness: 0.3 }));
      const gold = tr.m(new THREE.MeshStandardMaterial({ color: "#d9a93a", metalness: 1, roughness: 0.25 }));
      const w = 12.5 * sc;
      const h = 62 * sc;
      mesh(boxUV(w, h, w, 4), stone, 0, h / 2, 0);
      mesh(boxUV(w + 0.4, 2.2 * sc, w + 0.4, [2, 2]), tiles, 0, h * 0.82, 0);
      mesh(boxUV(w + 1, 1.2, w + 1, 3), stone, 0, h + 0.6, 0);
      mesh(boxUV(w * 0.45, 9 * sc, w * 0.45, 3), stone, 0, h + 1.2 + 4.5 * sc, 0);
      mesh(tr.g(new THREE.SphereGeometry(w * 0.2, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2)), tiles, 0, h + 1.2 + 9 * sc, 0);
      for (let k = 0; k < 3; k++) mesh(tr.g(new THREE.SphereGeometry((0.9 - k * 0.2) * sc + 0.2, 10, 8)), gold, 0, h + 12 * sc + k * 1.8 * sc, 0);
      // mosque hall next to the minaret
      mesh(boxUV(34 * sc, 10, 26 * sc, 4), tr.m(std(lib.stone("#e8dcc4"))), -(w / 2 + 17 * sc), 5, 0);
      const r = tr.g(new THREE.ConeGeometry(24 * sc, 6, 4));
      r.rotateY(Math.PI / 4);
      r.scale(1, 1, 0.75);
      mesh(r, tr.m(std(lib.roofGreen)), -(w / 2 + 17 * sc), 13, 0);
      collide(0, 0, w / 2, w / 2);
      collide(-(w / 2 + 17 * sc), 0, 17 * sc, 13 * sc);
      break;
    }
    case "tower": {
      // Hassan Tower (unfinished, 44 m) + column field
      const stone = tr.m(std(lib.stone("#c99a62")));
      mesh(boxUV(16, 44, 16, 4), stone, 0, 22, 0);
      collide(0, 0, 8, 8);
      const col = tr.m(std(lib.marble, { roughness: 0.5 }));
      const colGeo = tr.g(new THREE.CylinderGeometry(0.7, 0.8, 3.2, 10));
      const count = 13 * 9;
      const inst = new THREE.InstancedMesh(colGeo, col, count);
      const m4 = new THREE.Matrix4();
      let i = 0;
      for (let a = 0; a < 13; a++)
        for (let b = 0; b < 9; b++) {
          const h = 0.6 + ((a * 7 + b * 13) % 10) / 10;
          m4.makeScale(1, h, 1);
          m4.setPosition(-60 + a * 10, 1.6 * h, 25 + b * 9);
          inst.setMatrixAt(i++, m4);
        }
      inst.castShadow = true;
      inst.receiveShadow = true;
      group.add(inst);
      const plazaGeo = tr.g(new THREE.PlaneGeometry(150, 110).rotateX(-Math.PI / 2));
      const plaza = new THREE.Mesh(plazaGeo, tr.m(std(lib.marble, { roughness: 0.4 })));
      const uv = plazaGeo.attributes.uv as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 20, uv.getY(k) * 15);
      plaza.position.set(0, 0.07, 55);
      plaza.receiveShadow = true;
      group.add(plaza);
      break;
    }
    case "kasbah": {
      const stone = tr.m(std(lib.stone("#c98f5c")));
      const W = 80;
      const D = 60;
      const H = 10;
      const t = 3;
      mesh(boxUV(W, H, t, 4), stone, 0, H / 2, -D / 2);
      mesh(boxUV(t, H, D, 4), stone, -W / 2, H / 2, 0);
      mesh(boxUV(t, H, D, 4), stone, W / 2, H / 2, 0);
      mesh(boxUV(W / 2 - 6, H, t, 4), stone, -W / 4 - 3, H / 2, D / 2);
      mesh(boxUV(W / 2 - 6, H, t, 4), stone, W / 4 + 3, H / 2, D / 2);
      mesh(boxUV(12, 4, t + 1, 4), stone, 0, H + 1, D / 2);
      collide(0, -D / 2, W / 2, t / 2);
      collide(-W / 2, 0, t / 2, D / 2);
      collide(W / 2, 0, t / 2, D / 2);
      collide(-W / 4 - 3, D / 2, W / 4 - 3, t / 2);
      collide(W / 4 + 3, D / 2, W / 4 - 3, t / 2);
      for (const [x, z] of [[-W / 2, -D / 2], [W / 2, -D / 2], [-W / 2, D / 2], [W / 2, D / 2]] as [number, number][]) {
        mesh(boxUV(7, 15, 7, 4), stone, x, 7.5, z);
        collide(x, z, 3.5, 3.5);
      }
      const merlon = tr.g(boxUV(1.2, 1.4, t, 2));
      const n = Math.floor(W / 2.4) * 2 + Math.floor(D / 2.4) * 2;
      const inst = new THREE.InstancedMesh(merlon, stone, n);
      const m4 = new THREE.Matrix4();
      let i = 0;
      for (let k = 0; k < Math.floor(W / 2.4); k++) {
        m4.makeTranslation(-W / 2 + 1.2 + k * 2.4, H + 0.7, -D / 2);
        inst.setMatrixAt(i++, m4);
        m4.makeTranslation(-W / 2 + 1.2 + k * 2.4, H + 0.7, D / 2);
        inst.setMatrixAt(i++, m4);
      }
      for (let k = 0; k < Math.floor(D / 2.4); k++) {
        m4.makeRotationY(Math.PI / 2).setPosition(-W / 2, H + 0.7, -D / 2 + 1.2 + k * 2.4);
        inst.setMatrixAt(i++, m4);
        m4.makeRotationY(Math.PI / 2).setPosition(W / 2, H + 0.7, -D / 2 + 1.2 + k * 2.4);
        inst.setMatrixAt(i++, m4);
      }
      inst.count = i;
      inst.castShadow = true;
      group.add(inst);
      // white houses inside
      const white = tr.m(std(lib.facades[0]));
      for (let k = 0; k < 6; k++) {
        const hx = -28 + (k % 3) * 26;
        const hz = -14 + Math.floor(k / 3) * 22;
        mesh(boxUV(14, 7 + (k % 2) * 3, 12, [14, 12.8]), white, hx, (7 + (k % 2) * 3) / 2, hz);
        collide(hx, hz, 7, 6);
      }
      break;
    }
    case "market": {
      const stone = tr.m(std(lib.stone("#e4d8c0")));
      const shops = tr.m(std(lib.shopfronts, { emissive: "#ffffff", emissiveIntensity: 0.1 }));
      night.push({ mat: shops, base: 1.4, channel: "emissive" });
      const hallGeo = tr.g(new THREE.BoxGeometry(44, 7, 20));
      const uv = hallGeo.attributes.uv as THREE.BufferAttribute;
      const dims: [number, number][] = [[20, 7], [20, 7], [44, 20], [44, 20], [44, 7], [44, 7]];
      for (let f = 0; f < 6; f++)
        for (let k = 0; k < 4; k++) {
          const ii = f * 4 + k;
          uv.setXY(ii, (uv.getX(ii) * dims[f][0]) / 24, uv.getY(ii));
        }
      mesh(hallGeo, shops, 0, 3.5, 0);
      mesh(boxUV(46, 1.2, 22, 4), stone, 0, 7.6, 0);
      collide(0, 0, 22, 10);
      // colourful awnings & stalls in front
      const colors = ["#c8102e", "#f2b705", "#1f7a4e", "#2f6fbf", "#e86a1c"];
      const cloth = tr.m(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }));
      const wood = tr.m(std(lib.stone("#8a6239")));
      for (let k = 0; k < 10; k++) {
        const x = -20 + k * 4.5;
        const canopy = new THREE.PlaneGeometry(4, 3);
        const color = new THREE.Color(colors[k % colors.length]);
        canopy.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: 4 }, () => color.toArray()).flat(), 3));
        const aw = mesh(canopy, cloth, x, 3.2, 13.5);
        aw.rotation.x = -Math.PI / 2 + 0.35;
        mesh(boxUV(3, 1, 1.6, 2), wood, x, 0.5, 12.5);
        collide(x, 12.5, 1.5, 0.8);
      }
      break;
    }
  }
  const batches = new Map<THREE.Material, THREE.Mesh[]>();
  for (const node of group.children) {
    if (!(node instanceof THREE.Mesh) || node instanceof THREE.InstancedMesh || Array.isArray(node.material) || node.material.transparent) continue;
    const parts = batches.get(node.material) ?? [];
    parts.push(node);
    batches.set(node.material, parts);
  }
  for (const [material, parts] of batches) {
    if (parts.length < 2) continue;
    const geometries = parts.map(part => {
      part.updateMatrix();
      const geometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
      return geometry.applyMatrix4(part.matrix);
    });
    const merged = mergeGeometries(geometries);
    geometries.forEach(geometry => geometry.dispose());
    if (!merged) continue;
    group.remove(...parts);
    const mesh = new THREE.Mesh(tr.g(merged), material);
    mesh.castShadow = parts.some(part => part.castShadow);
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return { group, boxes, night, animate };
}
