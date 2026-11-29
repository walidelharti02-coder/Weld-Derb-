import * as THREE from "three";
import { acquireModel } from "./models";
import type { GameMap } from "../map/types";

export class DriveEffects {
  readonly group = new THREE.Group();
  private readonly dummy = new THREE.Object3D();
  private readonly rain = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.025, 0.9, 0.025),
    new THREE.MeshBasicMaterial({
      color: 0xb8d5df,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    }),
    160,
  );
  private readonly flame = new THREE.Mesh(
    new THREE.ConeGeometry(0.14, 0.85, 8).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: 0xff992e,
      blending: THREE.AdditiveBlending,
    }),
  );
  private readonly lights = new THREE.Mesh(
    new THREE.ConeGeometry(1.5, 8, 12, 1, true).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: 0xffedb0,
      transparent: true,
      opacity: 0.07,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  private readonly spill = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(4, 6).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
    5,
  );
  private props: {
    x: number;
    z: number;
    age: number;
    angle: number;
    kind: number;
  }[] = [];
  private meshes: THREE.InstancedMesh[][] = [[], []];
  private releases: (() => void)[] = [];
  setGlow(texture: THREE.Texture) {
    this.spill.material.map = texture;
    this.spill.material.opacity = .58;
  }
  constructor() {
    this.group.add(this.rain, this.flame, this.lights, this.spill);
    this.rain.frustumCulled = this.spill.frustumCulled = false;
  }
  setMap(map: GameMap) {
    this.clearProps();
    const road =
      map.roads.find((r) => r.name === "Boulevard de la Corniche") ??
      map.roads.find((r) => r.kind === "primary");
    if (!road) return;
    road.pts.slice(1).forEach((b, i) => {
      const a = road.pts[i],
        dx = b.x - a.x,
        dz = b.z - a.z,
        len = Math.hypot(dx, dz);
      for (let d = 12; d < len && this.props.length < 120; d += 54) {
        const kind = this.props.length % 2,
          side = road.width / 2 + (kind ? 1.4 : -0.8);
        this.props.push({
          x: a.x + (dx * d - dz * side) / len,
          z: a.z + (dz * d + dx * side) / len,
          age: -1,
          angle: 0,
          kind,
        });
      }
    });
    [
      "/models/vehicles/cone.glb",
      "/models/buildings/detail-parasol-a.glb",
    ].forEach((path, kind) => {
      this.releases.push(
        acquireModel(path, (root, size) => {
          root.scale.setScalar((kind ? 2.8 : 0.75) / size.y);
          root.updateMatrixWorld(true);
          root.traverse((node) => {
            if (!(node instanceof THREE.Mesh)) return;
            const geo = node.geometry.clone().applyMatrix4(node.matrixWorld);
            const mesh = new THREE.InstancedMesh(
              geo,
              node.material,
              this.props.length,
            );
            mesh.count = 0;
            mesh.frustumCulled = false;
            this.meshes[kind].push(mesh);
            this.group.add(mesh);
          });
        }),
      );
    });
  }
  update(
    t: number,
    dt: number,
    x: number,
    z: number,
    yaw: number,
    speed: number,
    rain: boolean,
    night: boolean,
    boost: boolean,
    police: { x: number; z: number }[],
  ) {
    const d = this.dummy;
    this.rain.visible = rain;
    if (rain) {
      this.rain.position.set(x, 0, z);
      for (let i = 0; i < this.rain.count; i++) {
        d.position.set(
          ((i * 31.31 + t * 2) % 34) - 17,
          14 - ((i * 2.13 + t * 20) % 14),
          ((i * 13.71) % 34) - 17,
        );
        d.rotation.set(0, 0, 0.12);
        d.updateMatrix();
        this.rain.setMatrixAt(i, d.matrix);
      }
      this.rain.instanceMatrix.needsUpdate = true;
    }
    this.flame.visible = boost;
    this.flame.position.set(
      x - 2.25 * Math.sin(yaw),
      0.38,
      z - 2.25 * Math.cos(yaw),
    );
    this.flame.rotation.y = yaw;
    this.lights.visible = night;
    this.lights.position.set(
      x + 5 * Math.sin(yaw),
      0.57,
      z + 5 * Math.cos(yaw),
    );
    this.lights.rotation.y = yaw;
    this.spill.count = night ? Math.min(5, police.length) : 0;
    for (let i = 0; i < this.spill.count; i++) {
      d.position.set(police[i].x, 0.09, police[i].z);
      d.rotation.set(0, yaw, 0);
      d.updateMatrix();
      this.spill.setMatrixAt(i, d.matrix);
      this.spill.setColorAt(
        i,
        new THREE.Color((Math.floor(t * 8) + i) % 2 ? 0xff0022 : 0x164eff),
      );
    }
    this.spill.instanceMatrix.needsUpdate = true;
    if (this.spill.instanceColor) this.spill.instanceColor.needsUpdate = true;
    const counts = [0, 0];
    let hits = 0;
    for (const p of this.props) {
      if (Math.hypot(p.x - x, p.z - z) > 180) continue;
      if (
        p.age < 0 &&
        speed > 4 &&
        Math.hypot(p.x - x, p.z - z) < 1.8 &&
        this.meshes[p.kind].length
      ) {
        p.age = 0;
        p.angle = yaw;
        hits++;
      }
      if (p.age >= 0) p.age = Math.min(1, p.age + dt);
      const age = Math.max(0, p.age);
      d.position.set(
        p.x + Math.sin(p.angle) * age * 4,
        Math.sin(Math.PI * age) * 1.8 + 0.06,
        p.z + Math.cos(p.angle) * age * 4,
      );
      d.rotation.set(age * 1.48, p.angle, age * 0.3);
      d.updateMatrix();
      for (const mesh of this.meshes[p.kind])
        mesh.setMatrixAt(counts[p.kind], d.matrix);
      counts[p.kind]++;
    }
    this.meshes.forEach((batch, k) =>
      batch.forEach((m) => {
        m.count = counts[k];
        m.instanceMatrix.needsUpdate = true;
      }),
    );
    return hits;
  }
  private clearProps() {
    this.meshes.flat().forEach((m) => {
      this.group.remove(m);
      m.geometry.dispose();
      m.dispose();
    });
    this.releases.forEach((fn) => fn());
    this.meshes = [[], []];
    this.props = [];
    this.releases = [];
  }
  dispose() {
    this.clearProps();
    for (const mesh of [this.rain, this.flame, this.lights, this.spill]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.rain.dispose();
    this.spill.dispose();
  }
}
