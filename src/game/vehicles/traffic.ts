// Ambient AI traffic following the planarized OSM road graph (right-hand
// lane offset, basic look-ahead collision avoidance) and wanted-level police
// chasers driven by the same physics as the player.

import * as THREE from "three";
import type { GameMap, RoadGraph } from "../map/types";
import { clamp, damp, lerpAngle, wrapAngle } from "../math";
import {
  createVehicleState,
  emptyInput,
  resolveVehicleCollisions,
  stepVehicle,
  VEHICLE_SPECS,
  type CollisionWorld,
  type VehicleState,
  type VehicleType,
} from "./physics";
import { createVehicleModel, syncVehicleModel, type VehicleModel } from "./vehicleFactory";
import type { FxCar } from "../graphics/vehicleFx";

interface AiCar {
  model: VehicleModel;
  from: number;
  to: number;
  t: number;
  len: number;
  speed: number;
  x: number;
  z: number;
  yaw: number;
  stun: number;
  spin: number;
  active: boolean;
}

interface PoliceCar {
  model: VehicleModel;
  s: VehicleState;
  stuck: number;
  reverse: number;
}

export interface PlayerProxy {
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  radius: number;
}

export interface TrafficEvents {
  /** impact speed of the hardest player ↔ traffic collision this frame */
  crash: number;
  policeHit: boolean;
  /** distance to the closest police car (Infinity when none) */
  policeDist: number;
  /** player pushed by collisions */
  pushX: number;
  pushZ: number;
  /** velocity change applied to the player */
  dvx: number;
  dvz: number;
}

const AI_TYPES: VehicleType[] = ["taxi", "sedan", "sedan", "sedan"];
const AI_RADIUS = 1.5;

export class TrafficSystem {
  private scene: THREE.Scene;
  private graph: RoadGraph;
  private collision: CollisionWorld;
  private cars: AiCar[] = [];
  private police: PoliceCar[] = [];
  private policeLight: THREE.PointLight;
  private target = 0;
  private time = 0;
  private events: TrafficEvents = { crash: 0, policeHit: false, policeDist: Infinity, pushX: 0, pushZ: 0, dvx: 0, dvz: 0 };
  private validNodes: number[];

  constructor(scene: THREE.Scene, map: GameMap, collision: CollisionWorld, count: number) {
    this.scene = scene;
    this.graph = map.graph;
    this.collision = collision;
    this.validNodes = this.computeValid();
    this.policeLight = new THREE.PointLight("#ff2030", 0, 45, 2);
    scene.add(this.policeLight);
    this.setCount(count);
  }

  private computeValid() {
    const out: number[] = [];
    this.graph.adj.forEach((a, i) => {
      if (a.length > 0 && this.graph.nodeWidth[i] >= 5) out.push(i);
    });
    return out;
  }

  setMap(map: GameMap, collision: CollisionWorld) {
    this.graph = map.graph;
    this.collision = collision;
    this.validNodes = this.computeValid();
    this.cars.forEach((c) => (c.active = false));
    this.clearPolice();
  }

  setCount(n: number) {
    this.target = n;
    while (this.cars.length < n) {
      const type = AI_TYPES[this.cars.length % AI_TYPES.length];
      const variants = ["sedan", "sedan-sports", "hatchback-sports", "suv", "van", "delivery"];
      const sedanIndex = this.cars.filter(car => car.model.type === "sedan").length;
      const model = createVehicleModel(type, { castShadow: false, asset: type === "sedan" ? variants[sedanIndex % variants.length] : type });
      model.root.visible = false;
      this.scene.add(model.root);
      this.cars.push({ model, from: 0, to: 0, t: 0, len: 1, speed: 0, x: 0, z: 0, yaw: 0, stun: 0, spin: 0, active: false });
    }
    while (this.cars.length > n) {
      const c = this.cars.pop();
      if (c) {
        this.scene.remove(c.model.root);
        c.model.dispose();
      }
    }
  }

  private randomNodeNear(px: number, pz: number, minD: number, maxD: number): number | null {
    const nodes = this.graph.nodes;
    for (let tries = 0; tries < 60; tries++) {
      const id = this.validNodes[Math.floor(Math.random() * this.validNodes.length)];
      if (id === undefined) return null;
      const n = nodes[id];
      const d = Math.hypot(n.x - px, n.z - pz);
      if (d >= minD && d <= maxD) return id;
    }
    return null;
  }

  private place(c: AiCar, node: number) {
    const adj = this.graph.adj[node];
    if (!adj || adj.length === 0) return false;
    c.from = node;
    c.to = adj[Math.floor(Math.random() * adj.length)];
    const a = this.graph.nodes[c.from];
    const b = this.graph.nodes[c.to];
    c.len = Math.max(0.5, Math.hypot(b.x - a.x, b.z - a.z));
    c.t = Math.random() * c.len;
    c.speed = 6;
    c.stun = 0;
    const f = c.t / c.len;
    c.x = a.x + (b.x - a.x) * f;
    c.z = a.z + (b.z - a.z) * f;
    c.yaw = Math.atan2(b.x - a.x, b.z - a.z);
    c.active = true;
    c.model.root.visible = true;
    return true;
  }

  private advance(c: AiCar) {
    const adj = this.graph.adj[c.to];
    const options = adj.filter((n) => n !== c.from);
    const next = options.length > 0 ? options[Math.floor(Math.random() * options.length)] : c.from;
    c.from = c.to;
    c.to = next;
    const a = this.graph.nodes[c.from];
    const b = this.graph.nodes[c.to];
    c.len = Math.max(0.5, Math.hypot(b.x - a.x, b.z - a.z));
  }

  // ---------------------------------------------------------------- police

  private spawnPolice(p: PlayerProxy) {
    const blockade = this.police.length === 2;
    const aimX = p.x + (blockade ? 100*Math.sin(p.yaw) : 0);
    const aimZ = p.z + (blockade ? 100*Math.cos(p.yaw) : 0);
    const node = this.randomNodeNear(aimX, aimZ, blockade ? 0 : 90, blockade ? 45 : 220) ?? this.randomNodeNear(p.x, p.z, 40, 400);
    if (node === null) return false;
    const n = this.graph.nodes[node];
    const model = createVehicleModel("police", { castShadow: false });
    this.scene.add(model.root);
    const s = createVehicleState(n.x, n.z, Math.atan2(p.x - n.x, p.z - n.z));
    if(blockade) s.yaw=p.yaw+Math.PI/2;
    this.police.push({ model, s, stuck: 0, reverse: 0 });
    return true;
  }

  clearPolice() {
    for (const pc of this.police) {
      this.scene.remove(pc.model.root);
      pc.model.dispose();
    }
    this.police = [];
    this.policeLight.intensity = 0;
  }

  get policeCount() {
    return this.police.length;
  }

  policePositions(): { x: number; z: number }[] {
    return this.police.map((p) => ({ x: p.s.x, z: p.s.z }));
  }

  /** swap the static collider set (e.g. flat plane while Google 3D Tiles are active) */
  setCollision(collision: CollisionWorld) {
    this.collision = collision;
  }

  /** grounding / headlight / brake-light FX data for every visible car */
  collectFx(out: FxCar[]) {
    for (const c of this.cars) {
      if (!c.active || !c.model.root.visible) continue;
      out.push({ x: c.x, z: c.z, yaw: c.yaw, type: c.model.type, brake: c.model.brakeMat.emissiveIntensity > 2 });
    }
    for (const pc of this.police) {
      out.push({ x: pc.s.x, z: pc.s.z, yaw: pc.s.yaw, type: "police", brake: pc.s.braking || pc.s.drifting });
    }
  }

  trafficPositions(): { x: number; z: number }[] {
    return this.cars.filter((c) => c.active).map((c) => ({ x: c.x, z: c.z }));
  }

  // ---------------------------------------------------------------- update

  update(dt: number, p: PlayerProxy, wantedStars: number): TrafficEvents {
    this.time += dt;
    const ev = this.events;
    ev.crash = 0;
    ev.policeHit = false;
    ev.policeDist = Infinity;
    ev.pushX = ev.pushZ = ev.dvx = ev.dvz = 0;
    const nodes = this.graph.nodes;

    // ---- ambient cars
    for (const c of this.cars) {
      if (!c.active || Math.hypot(c.x - p.x, c.z - p.z) > 430) {
        c.model.root.visible = false;
        c.active = false;
        const node = this.randomNodeNear(p.x, p.z, 110, 360);
        if (node !== null) this.place(c, node);
        continue;
      }
      const w = Math.min(this.graph.nodeWidth[c.from], this.graph.nodeWidth[c.to]);
      const maxSpeed = w >= 15 ? 15 : w >= 11 ? 12 : w >= 8 ? 9 : 6;
      // look-ahead avoidance
      let gap = Infinity;
      const fx = Math.sin(c.yaw);
      const fz = Math.cos(c.yaw);
      const check = (ox: number, oz: number) => {
        const ex = ox - c.x;
        const ez = oz - c.z;
        const d = Math.hypot(ex, ez);
        if (d < 0.1 || d > 22) return;
        const fwd = (ex * fx + ez * fz) / d;
        const lat = Math.abs(ex * -fz + ez * fx);
        if (fwd > 0.7 && lat < 2.6) gap = Math.min(gap, d);
      };
      check(p.x, p.z);
      for (const o of this.cars) if (o !== c && o.active) check(o.x, o.z);
      for (const pc of this.police) check(pc.s.x, pc.s.z);
      let target = gap < 22 ? maxSpeed * clamp((gap - 6) / 14, 0, 1) : maxSpeed;
      // slow down at sharp turns: peek at the next node
      const remaining = c.len - c.t;
      if (remaining < 10) target = Math.min(target, maxSpeed * 0.65);
      if (c.stun > 0) {
        c.stun -= dt;
        target = 0;
      }
      const acc = target > c.speed ? 3.2 : 9;
      c.speed += clamp(target - c.speed, -acc * dt, acc * dt);
      c.t += c.speed * dt;
      let guard = 0;
      while (c.t >= c.len && guard++ < 8) {
        c.t -= c.len;
        this.advance(c);
      }
      const A = nodes[c.from];
      const B = nodes[c.to];
      const ddx = (B.x - A.x) / c.len;
      const ddz = (B.z - A.z) / c.len;
      const f = clamp(c.t / c.len, 0, 1);
      const lane = Math.min(w * 0.25, 2.4);
      // right-hand traffic: right = (-dz, dx)
      const tx = A.x + (B.x - A.x) * f - ddz * lane;
      const tz = A.z + (B.z - A.z) * f + ddx * lane;
      const k = damp(9, dt);
      c.x += (tx - c.x) * k;
      c.z += (tz - c.z) * k;
      c.yaw = lerpAngle(c.yaw, Math.atan2(ddx, ddz), damp(7, dt));
      c.spin += c.speed * dt;

      // player collision
      const ex = p.x - c.x;
      const ez = p.z - c.z;
      const d = Math.hypot(ex, ez);
      const rr = AI_RADIUS + p.radius;
      if (d < rr && d > 1e-3) {
        const nx = ex / d;
        const nz = ez / d;
        const push = rr - d;
        ev.pushX += nx * push;
        ev.pushZ += nz * push;
        const cvx = Math.sin(c.yaw) * c.speed;
        const cvz = Math.cos(c.yaw) * c.speed;
        const rel = (p.vx - cvx) * nx + (p.vz - cvz) * nz;
        if (rel < 0) {
          ev.dvx -= 1.3 * rel * nx;
          ev.dvz -= 1.3 * rel * nz;
          ev.crash = Math.max(ev.crash, -rel);
          c.stun = 1.8;
          c.speed *= 0.3;
        }
      }
      syncVehicleModel(c.model, c.x, c.z, c.yaw, 0, c.stun > 0 ? 0.03 : 0, 0, c.spin);
      c.model.brakeMat.emissiveIntensity = target < c.speed - 0.5 || c.stun > 0 ? 3 : 0.7;
    }

    // ---- police
    while (this.police.length < wantedStars) {
      if (!this.spawnPolice(p)) break;
    }
    while (this.police.length > wantedStars) {
      const pc = this.police.pop();
      if (pc) {
        this.scene.remove(pc.model.root);
        pc.model.dispose();
      }
    }
    const spec = VEHICLE_SPECS.police;
    const input = emptyInput();
    let nearest: PoliceCar | null = null;
    for (const pc of this.police) {
      const s = pc.s;
      const lead = 0.6;
      const tx = p.x + p.vx * lead;
      const tz = p.z + p.vz * lead;
      const dist = Math.hypot(p.x - s.x, p.z - s.z);
      if (dist < ev.policeDist) {
        ev.policeDist = dist;
        nearest = pc;
      }
      const desired = Math.atan2(tx - s.x, tz - s.z);
      const diff = wrapAngle(desired - s.yaw);
      input.steer = clamp(-diff * 2.2, -1, 1);
      input.throttle = dist > 9 ? 1 : 0.35;
      input.brake = Math.abs(diff) > 1.4 && Math.abs(s.vLong) > 14 ? 1 : 0;
      input.drift = Math.abs(diff) > 0.7 && Math.abs(s.vLong) > 12;
      input.handbrake = false;
      if (pc.reverse > 0) {
        pc.reverse -= dt;
        input.throttle = 0;
        input.brake = 1;
        input.steer = -input.steer;
      } else if (Math.abs(s.vLong) < 1.2 && dist > 12) {
        pc.stuck += dt;
        if (pc.stuck > 1.4) {
          pc.reverse = 1.1;
          pc.stuck = 0;
        }
      } else pc.stuck = 0;
      // too far → teleport closer behind the player
      if (dist > 380) {
        const node = this.randomNodeNear(p.x, p.z, 100, 220);
        if (node !== null) {
          s.x = nodes[node].x;
          s.z = nodes[node].z;
          s.vx = s.vz = 0;
        }
      }
      if (wantedStars >= 3 && pc === this.police[2]) {
        s.vx = s.vz = s.vLong = 0;

      } else stepVehicle(s, spec, input, dt);
      resolveVehicleCollisions(s, spec, this.collision);
      // police ↔ player
      const ex = p.x - s.x;
      const ez = p.z - s.z;
      const d = Math.hypot(ex, ez);
      const rr = 1.8 + p.radius;
      if (d < rr && d > 1e-3) {
        const nx = ex / d;
        const nz = ez / d;
        const push = (rr - d) * 0.6;
        ev.pushX += nx * push;
        ev.pushZ += nz * push;
        s.x -= nx * (rr - d) * 0.4;
        s.z -= nz * (rr - d) * 0.4;
        const rel = (p.vx - s.vx) * nx + (p.vz - s.vz) * nz;
        if (rel < 0) {
          ev.dvx -= 0.9 * rel * nx;
          ev.dvz -= 0.9 * rel * nz;
          s.vx += 0.6 * rel * nx;
          s.vz += 0.6 * rel * nz;
          if (-rel > 4) ev.policeHit = true;
        }
      }
      syncVehicleModel(pc.model, s.x, s.z, s.yaw, s.roll, s.pitch, s.steer, s.wheelSpin);
      pc.model.brakeMat.emissiveIntensity = s.braking ? 3 : 0.7;
      // flashing beacons
      const phase = Math.floor(this.time * 7) % 2;
      if (pc.model.beaconMats) {
        pc.model.beaconMats[0].emissiveIntensity = phase === 0 ? 6 : 0.2;
        pc.model.beaconMats[1].emissiveIntensity = phase === 1 ? 6 : 0.2;
      }
    }
    if (nearest) {
      const phase = Math.floor(this.time * 7) % 2;
      this.policeLight.color.set(phase === 0 ? "#ff1a2a" : "#1a4dff");
      this.policeLight.intensity = 140;
      this.policeLight.position.set(nearest.s.x, 2.6, nearest.s.z);
    } else this.policeLight.intensity = 0;
    return ev;
  }

  dispose() {
    for (const c of this.cars) {
      this.scene.remove(c.model.root);
      c.model.dispose();
    }
    this.cars = [];
    this.clearPolice();
    this.scene.remove(this.policeLight);
    this.policeLight.dispose();
  }

  get count() {
    return this.target;
  }
}
