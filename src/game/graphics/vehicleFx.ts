// Grounding & lighting FX shared by every vehicle (player, traffic, police),
// batched into 3 draw calls total regardless of car count:
//   1. soft contact-shadow quads under each car (works on Medium, no shadow map)
//   2. warm / cool headlight ground-projection pools (additive)
//   3. red brake-light bloom sprites when braking or drifting

import * as THREE from "three";
import type { TimeOfDay } from "./lighting";
import type { VehicleType } from "../vehicles/physics";

export interface FxCar {
  x: number;
  z: number;
  yaw: number;
  type: VehicleType;
  brake: boolean;
}

const MAX = 48;

const DIMS: Record<VehicleType, { len: number; wid: number }> = {
  c90: { len: 1.9, wid: 0.75 },
  triporteur: { len: 3.0, wid: 1.45 },
  taxi: { len: 3.95, wid: 1.7 },
  sedan: { len: 4.65, wid: 1.82 },
  police: { len: 4.65, wid: 1.82 },
};

const POOL_OPACITY: Record<TimeOfDay, number> = { night: 0.95, rain: 0.6, golden: 0.2, midday: 0 };

function shadowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 128;
  const g = c.getContext("2d");
  if (g) {
    g.save();
    g.scale(1, 2);
    const gr = g.createRadialGradient(32, 32, 4, 32, 32, 32);
    gr.addColorStop(0, "rgba(0,0,0,0.95)");
    gr.addColorStop(0.55, "rgba(0,0,0,0.7)");
    gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** trapezoid beam that widens and fades with distance (v = forward) */
function poolTexture(): THREE.DataTexture {
  const W = 64;
  const H = 128;
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1);
    const half = 0.22 + 0.78 * v;
    const fall = Math.pow(1 - v, 1.6) * Math.min(1, v / 0.06);
    for (let x = 0; x < W; x++) {
      const u = Math.abs((x / (W - 1)) * 2 - 1) / half;
      const edge = u >= 1 ? 0 : 1 - Math.max(0, (u - 0.55) / 0.45) ** 2;
      const a = Math.max(0, Math.min(1, edge * fall));
      const i = (y * W + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export class VehicleFx {
  readonly group = new THREE.Group();
  private shadows: THREE.InstancedMesh;
  private pools: THREE.InstancedMesh;
  private brake: THREE.Points;
  private brakePos = new Float32Array(MAX * 2 * 3);
  private textures: THREE.Texture[];
  private poolMat: THREE.MeshBasicMaterial;
  private dummy = new THREE.Object3D();
  private warm = new THREE.Color("#ffd9a0");
  private cool = new THREE.Color("#cfe2ff");

  constructor(glow: THREE.Texture) {
    const sTex = shadowTexture();
    const pTex = poolTexture();
    this.textures = [sTex, pTex];
    const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.shadows = new THREE.InstancedMesh(
      flat,
      new THREE.MeshBasicMaterial({
        map: sTex,
        color: 0x000000,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -8,
        polygonOffsetUnits: -10,
      }),
      MAX,
    );
    this.poolMat = new THREE.MeshBasicMaterial({
      map: pTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -10,
    });
    this.pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5), this.poolMat, MAX);
    for (let i = 0; i < MAX; i++) this.pools.setColorAt(i, this.warm);
    const bGeo = new THREE.BufferGeometry();
    bGeo.setAttribute("position", new THREE.BufferAttribute(this.brakePos, 3).setUsage(THREE.DynamicDrawUsage));
    this.brake = new THREE.Points(
      bGeo,
      new THREE.PointsMaterial({ map: glow, color: "#ff2a1a", size: 1.5, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    for (const o of [this.shadows, this.pools, this.brake]) {
      o.frustumCulled = false;
      this.group.add(o);
    }
    this.shadows.renderOrder = 1;
    this.pools.renderOrder = 3;
    this.brake.renderOrder = 9;
  }

  setTimeOfDay(tod: TimeOfDay) {
    this.poolMat.opacity = POOL_OPACITY[tod];
    this.pools.visible = this.poolMat.opacity > 0.01;
    (this.brake.material as THREE.PointsMaterial).size = tod === "night" || tod === "rain" ? 1.9 : 1.2;
  }

  update(cars: FxCar[]) {
    const d = this.dummy;
    const n = Math.min(MAX, cars.length);
    let b = 0;
    for (let i = 0; i < n; i++) {
      const c = cars[i];
      const { len, wid } = DIMS[c.type];
      const fx = Math.sin(c.yaw);
      const fz = Math.cos(c.yaw);
      d.position.set(c.x, 0.075, c.z);
      d.rotation.set(0, c.yaw, 0);
      d.scale.set(wid * 1.3, 1, len * 1.12);
      d.updateMatrix();
      this.shadows.setMatrixAt(i, d.matrix);
      // headlight pool starts at the bumper
      d.position.set(c.x + fx * len * 0.45, 0.08, c.z + fz * len * 0.45);
      const bike = c.type === "c90";
      d.scale.set(bike ? 3.2 : wid * 2.6, 1, bike ? 11 : 15);
      d.updateMatrix();
      this.pools.setMatrixAt(i, d.matrix);
      this.pools.setColorAt(i, c.type === "police" || c.type === "sedan" ? this.cool : this.warm);
      if (c.brake) {
        const rx = -fz;
        const rz = fx;
        const back = -len * 0.5;
        const sides = bike ? [0] : [-wid * 0.36, wid * 0.36];
        for (const s of sides) {
          if (b >= MAX * 2) break;
          this.brakePos[b * 3] = c.x + fx * back + rx * s;
          this.brakePos[b * 3 + 1] = bike ? 0.75 : 0.82;
          this.brakePos[b * 3 + 2] = c.z + fz * back + rz * s;
          b++;
        }
      }
    }
    this.shadows.count = n;
    this.pools.count = n;
    this.shadows.instanceMatrix.needsUpdate = true;
    this.pools.instanceMatrix.needsUpdate = true;
    if (this.pools.instanceColor) this.pools.instanceColor.needsUpdate = true;
    const g = this.brake.geometry;
    (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    g.setDrawRange(0, b);
    this.brake.visible = b > 0;
  }

  dispose() {
    this.shadows.geometry.dispose();
    (this.shadows.material as THREE.Material).dispose();
    this.pools.geometry.dispose();
    this.poolMat.dispose();
    this.brake.geometry.dispose();
    (this.brake.material as THREE.Material).dispose();
    this.textures.forEach((t) => t.dispose());
  }
}
