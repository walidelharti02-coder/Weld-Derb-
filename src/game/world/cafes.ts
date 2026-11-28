import * as THREE from "three";
import type { Road, Vec2 } from "../map/types";
import { Tracker } from "./landmarks";

/** Sidewalk furniture shares four instanced draws across a district. */
export function addSidewalkCafes(group: THREE.Group, tr: Tracker, roads: Road[], spawn: Vec2) {
  const stands: THREE.Matrix4[] = [];
  const transform = new THREE.Object3D();
  const occupied: Vec2[] = [];
  for (const road of roads) {
    if (road.kind !== "primary" && road.kind !== "secondary") continue;
    for (let i = 1; i < road.pts.length && stands.length < 48; i++) {
      const a = road.pts[i - 1], b = road.pts[i];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 30) continue;
      const dx = (b.x - a.x) / length, dz = (b.z - a.z) / length;
      const offset = road.width / 2 + 2;
      for (let along = 20; along < length - 8 && stands.length < 48; along += 78) {
        const x = a.x + dx * along - dz * offset, z = a.z + dz * along + dx * offset;
        if (Math.hypot(x - spawn.x, z - spawn.z) > 1000 || occupied.some(p => Math.hypot(x - p.x, z - p.z) < 38)) continue;
        occupied.push({ x, z });
        transform.position.set(x, 0.04, z);
        transform.rotation.y = -Math.atan2(dz, dx);
        transform.updateMatrix();
        stands.push(transform.matrix.clone());
      }
    }
  }
  if (!stands.length) return;
  const batch = (geometry: THREE.BufferGeometry, material: THREE.Material, placements: THREE.Matrix4[]) => {
    const mesh = new THREE.InstancedMesh(tr.g(geometry), tr.m(material), placements.length);
    placements.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    group.add(mesh);
  };
  batch(new THREE.CylinderGeometry(0.055, 0.065, 2.8, 6).translate(0, 1.4, 0),
    new THREE.MeshStandardMaterial({ color: "#694224" }), stands);
  batch(new THREE.ConeGeometry(1.55, 0.68, 8).translate(0, 2.62, 0),
    new THREE.MeshStandardMaterial({ color: "#d66538", emissive: "#ff963d", emissiveIntensity: 0.32 }), stands);
  ["مقهى - CAFÉ", "حانوت"].forEach((label, index) => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = index ? "#254846" : "#63352b";
    ctx.fillRect(0, 0, 512, 128);
    ctx.direction = "rtl";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "bold 66px Tahoma, sans-serif";
    ctx.fillStyle = "#ffe6a6";
    ctx.fillText(label, 256, 66, 470);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshStandardMaterial({ map: texture, emissiveMap: texture, emissive: "#ffc779", emissiveIntensity: 0.75 });
    material.userData.tex = texture;
    batch(new THREE.BoxGeometry(1.55, 0.40, 0.08).translate(0, 2.05, 0), material, stands.filter((_, i) => i % 2 === index));
  });
}
