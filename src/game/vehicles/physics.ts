// Arcade-sim vehicle physics (bicycle model with lateral grip & drift),
// suspension tilt springs, and a spatial-hash collision world.
//
// Conventions: forward = (sin yaw, cos yaw) in the XZ plane,
// right = (-cos yaw, sin yaw). steer > 0 = turn right (yaw decreases).

import type { OBB } from "../map/types";
import { clamp, distToSegment } from "../math";

export type VehicleType = "c90" | "taxi" | "triporteur" | "sedan" | "police";
export type PlayerVehicleType = VehicleType;

export interface VehicleSpec {
  type: VehicleType;
  label: string;
  labelAr: string;
  maxSpeed: number;
  accel: number;
  brake: number;
  reverseMax: number;
  maxSteer: number;
  wheelBase: number;
  grip: number;
  driftGrip: number;
  yawResponse: number;
  drag: number;
  /** collision circles along the forward axis */
  circles: { off: number; r: number }[];
  bike: boolean;
  rpmIdle: number;
  rpmMax: number;
  gears: number;
  rollFactor: number;
  pitchFactor: number;
  mass: number;
}

export const VEHICLE_SPECS: Record<VehicleType, VehicleSpec> = {
  c90: {
    type: "c90", label: "C90", labelAr: "سي 90 الحمرا", maxSpeed: 31, accel: 8.5, brake: 14, reverseMax: 2.5,
    maxSteer: 0.62, wheelBase: 1.2, grip: 11, driftGrip: 3.4, yawResponse: 11, drag: 0.0016,
    circles: [{ off: 0, r: 0.75 }], bike: true, rpmIdle: 1400, rpmMax: 9500, gears: 4,
    rollFactor: 1, pitchFactor: 0.012, mass: 0.4,
  },
  taxi: {
    type: "taxi", label: "Petit Taxi", labelAr: "طاكسي صغير", maxSpeed: 44, accel: 7.6, brake: 16, reverseMax: 8,
    maxSteer: 0.56, wheelBase: 2.45, grip: 8.5, driftGrip: 1.35, yawResponse: 7.5, drag: 0.0011,
    circles: [{ off: 1.15, r: 0.95 }, { off: -1.15, r: 0.95 }], bike: false, rpmIdle: 850, rpmMax: 6200, gears: 5,
    rollFactor: 0.012, pitchFactor: 0.008, mass: 1,
  },
  triporteur: {
    type: "triporteur", label: "Triporteur", labelAr: "طريبورتور", maxSpeed: 24, accel: 5.2, brake: 10, reverseMax: 4,
    maxSteer: 0.52, wheelBase: 1.95, grip: 8.2, driftGrip: 2.7, yawResponse: 6.5, drag: 0.0026,
    circles: [{ off: 0.9, r: 0.7 }, { off: -0.7, r: 0.85 }], bike: false, rpmIdle: 1100, rpmMax: 7200, gears: 4,
    rollFactor: 0.028, pitchFactor: 0.016, mass: 0.8,
  },
  sedan: {
    type: "sedan", label: "Sports Sedan", labelAr: "طوموبيل سبور", maxSpeed: 49, accel: 9.5, brake: 14, reverseMax: 6,
    maxSteer: 0.5, wheelBase: 2.8, grip: 9, driftGrip: 0.85, yawResponse: 6.5, drag: 0.0012,
    circles: [{ off: 1.35, r: 1.0 }, { off: -1.35, r: 1.0 }], bike: false, rpmIdle: 750, rpmMax: 5200, gears: 4,
    rollFactor: 0.014, pitchFactor: 0.009, mass: 1.2,
  },
  police: {
    type: "police", label: "Police", labelAr: "البوليس", maxSpeed: 46, accel: 8.4, brake: 17, reverseMax: 8,
    maxSteer: 0.55, wheelBase: 2.6, grip: 13, driftGrip: 2.8, yawResponse: 8, drag: 0.0011,
    circles: [{ off: 1.25, r: 1.0 }, { off: -1.25, r: 1.0 }], bike: false, rpmIdle: 800, rpmMax: 6400, gears: 5,
    rollFactor: 0.012, pitchFactor: 0.008, mass: 1.3,
  },
};

export interface ControlInput {
  throttle: number;
  brake: number;
  /** -1 (left) … 1 (right) */
  steer: number;
  drift: boolean;
  handbrake: boolean;
}

export const emptyInput = (): ControlInput => ({ throttle: 0, brake: 0, steer: 0, drift: false, handbrake: false });

export interface VehicleState {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  yawRate: number;
  steer: number;
  vLong: number;
  vLat: number;
  accel: number;
  rpm: number;
  gear: number;
  roll: number;
  rollVel: number;
  pitch: number;
  pitchVel: number;
  wheelSpin: number;
  drifting: boolean;
  driftAmount: number;
  braking: boolean;
}

export function createVehicleState(x: number, z: number, yaw: number): VehicleState {
  return {
    x, z, yaw, vx: 0, vz: 0, yawRate: 0, steer: 0, vLong: 0, vLat: 0, accel: 0, rpm: 800, gear: 1,
    roll: 0, rollVel: 0, pitch: 0, pitchVel: 0, wheelSpin: 0, drifting: false, driftAmount: 0, braking: false,
  };
}

// Cornering budgets in m/s² bound yaw at speed while preserving tight parking turns.
export const HANDLING = {
  c90: { turn: 13, steerRate: 13, drift: 1.10, tip: "الموطور خفيف، دور بلمسة قصيرة." },
  taxi: { turn: 9, steerRate: 7, drift: 1.18, tip: "الطاكسي ثابت، نقص الغاز قبل الدورة." },
  triporteur: { turn: 6.4, steerRate: 5, drift: 1.06, tip: "التريبورتور تقيل، دخل للدورة بشوية ووسّعها." },
  sedan: { turn: 11.5, steerRate: 9, drift: 1.78, tip: "السبور كتزلق بسهولة، شدّ دريفت فالدورة." },
  police: { turn: 13.8, steerRate: 10, drift: 1.28, tip: "البوليس كيشدّ الطريق، فريني متأخر وعاود سرّع." },
};

export function stepVehicle(s: VehicleState, spec: VehicleSpec, input: ControlInput, dt: number): void {
  let fx = Math.sin(s.yaw);
  let fz = Math.cos(s.yaw);
  let rx = -fz;
  let rz = fx;
  let vLong = s.vx * fx + s.vz * fz;
  let vLat = s.vx * rx + s.vz * rz;

  // --- steering (speed sensitive)
  const speedAbs = Math.abs(vLong);
  const steerLimit = spec.maxSteer / (1 + speedAbs / (spec.bike ? 20 : 26));
  const handling = HANDLING[spec.type];
  const steerInput = clamp(input.steer, -1, 1);
  const steerTarget = steerInput * (0.55 + 0.45 * Math.abs(steerInput)) * steerLimit;
  s.steer += (steerTarget - s.steer) * Math.min(1, dt * handling.steerRate);

  // --- longitudinal
  let a = 0;
  s.braking = false;
  if (input.throttle > 0) {
    if (vLong < -0.5) {
      a += spec.brake * input.throttle;
      s.braking = true;
    } else {
      const pf = clamp(1 - (vLong / spec.maxSpeed) ** 2, 0.04, 1);
      a += input.throttle * spec.accel * pf;
    }
  }
  if (input.brake > 0) {
    if (vLong > 0.5) {
      a -= input.brake * spec.brake;
      s.braking = true;
    } else if (vLong > -spec.reverseMax) a -= input.brake * spec.accel * 0.55;
  }
  if (input.handbrake) {
    a -= Math.sign(vLong) * spec.brake * 0.45;
    s.braking = true;
  }
  // aero drag + rolling resistance
  a -= spec.drag * vLong * Math.abs(vLong);
  if (input.throttle === 0 && input.brake === 0) a -= Math.sign(vLong) * Math.min(Math.abs(vLong) / dt, 0.9);
  const prevLong = vLong;
  vLong += a * dt;
  if (input.handbrake && Math.sign(prevLong) !== Math.sign(vLong)) vLong = 0;
  vLong = clamp(vLong, -spec.reverseMax, spec.maxSpeed * 1.08);
  s.accel = (vLong - prevLong) / dt;

  // --- yaw
  const sliding = input.drift || input.handbrake;
  let yawTarget = (-vLong * Math.tan(s.steer)) / spec.wheelBase;
  const turnBudget = handling.turn * (sliding ? handling.drift : 1);
  const yawLimit = turnBudget / Math.max(5, speedAbs);
  yawTarget = clamp(yawTarget, -yawLimit, yawLimit);
  const resp = sliding ? spec.yawResponse * 1.4 : spec.yawResponse;
  s.yawRate += (yawTarget - s.yawRate) * Math.min(1, resp * dt);
  if (speedAbs < 0.3) s.yawRate *= 0.8;

  // world velocity from old frame, then rotate the chassis
  const wvx = fx * vLong + rx * vLat;
  const wvz = fz * vLong + rz * vLat;
  s.yaw += s.yawRate * dt;
  fx = Math.sin(s.yaw);
  fz = Math.cos(s.yaw);
  rx = -fz;
  rz = fx;
  vLong = wvx * fx + wvz * fz;
  vLat = wvx * rx + wvz * rz;

  // --- lateral grip (drift = low grip, velocity keeps sliding)
  let grip = spec.grip;
  if (input.drift) grip = spec.driftGrip;
  if (input.handbrake) grip = spec.driftGrip * 0.7;
  if (speedAbs < 3) grip = Math.max(grip, spec.grip);
  vLat *= Math.exp(-grip * dt);
  // sliding scrubs speed
  vLong -= Math.sign(vLong) * Math.min(Math.abs(vLong), Math.abs(vLat) * 0.35 * dt);

  s.vx = fx * vLong + rx * vLat;
  s.vz = fz * vLong + rz * vLat;
  s.x += s.vx * dt;
  s.z += s.vz * dt;
  s.vLong = vLong;
  s.vLat = vLat;

  s.driftAmount = clamp((Math.abs(vLat) - 1.5) / 6, 0, 1);
  s.drifting = s.driftAmount > 0.05 && speedAbs > 6;

  // --- gearbox / rpm for audio + HUD
  const ratio = clamp(Math.abs(vLong) / spec.maxSpeed, 0, 1);
  const g = Math.min(spec.gears, 1 + Math.floor(ratio * spec.gears));
  s.gear = vLong < -0.5 ? 0 : g;
  const inGear = ratio * spec.gears - (g - 1);
  const targetRpm =
    spec.rpmIdle + (spec.rpmMax - spec.rpmIdle) * clamp(0.25 + inGear * 0.75, 0, 1) * (ratio < 0.02 ? 0 : 1) +
    input.throttle * 600 + s.driftAmount * 900;
  s.rpm += (clamp(targetRpm, spec.rpmIdle, spec.rpmMax) - s.rpm) * Math.min(1, dt * 8);

  // --- suspension tilt springs
  const aLat = vLong * -s.yawRate; // towards the right
  const rollTarget = spec.bike ? clamp(Math.atan2(aLat, 9.81), -0.8, 0.8) : clamp(-aLat * spec.rollFactor, -0.12, 0.12);
  const pitchTarget = clamp(-s.accel * spec.pitchFactor, -0.1, 0.1);
  const k = spec.bike ? 60 : 120;
  const c = spec.bike ? 14 : 12;
  s.rollVel += ((rollTarget - s.roll) * k - s.rollVel * c) * dt;
  s.roll += s.rollVel * dt;
  s.pitchVel += ((pitchTarget - s.pitch) * 140 - s.pitchVel * 14) * dt;
  s.pitch += s.pitchVel * dt;

  s.wheelSpin += vLong * dt;
}

// ============================================================ collisions

interface BoxC {
  t: 0;
  o: OBB;
  c: number;
  s: number;
}
interface SegC {
  t: 1;
  ax: number;
  az: number;
  bx: number;
  bz: number;
}
interface CircC {
  t: 2;
  x: number;
  z: number;
  r: number;
}
type Collider = BoxC | SegC | CircC;

export interface Contact {
  hit: boolean;
  px: number;
  pz: number;
  nx: number;
  nz: number;
}

export class CollisionWorld {
  private readonly cell = 16;
  private cells = new Map<number, number[]>();
  private items: Collider[] = [];
  private stamp: Uint32Array = new Uint32Array(0);
  private query = 1;

  private key(cx: number, cz: number) {
    return (cx + 32768) * 65536 + (cz + 32768);
  }

  private insert(id: number, minX: number, minZ: number, maxX: number, maxZ: number) {
    const x0 = Math.floor(minX / this.cell);
    const x1 = Math.floor(maxX / this.cell);
    const z0 = Math.floor(minZ / this.cell);
    const z1 = Math.floor(maxZ / this.cell);
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++) {
        const k = this.key(x, z);
        const list = this.cells.get(k);
        if (list) list.push(id);
        else this.cells.set(k, [id]);
      }
  }

  addBox(o: OBB) {
    const id = this.items.length;
    this.items.push({ t: 0, o, c: Math.cos(o.angle), s: Math.sin(o.angle) });
    const r = Math.hypot(o.hx, o.hz);
    this.insert(id, o.cx - r, o.cz - r, o.cx + r, o.cz + r);
  }

  addSegment(ax: number, az: number, bx: number, bz: number) {
    const id = this.items.length;
    this.items.push({ t: 1, ax, az, bx, bz });
    this.insert(id, Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz));
  }

  addCircle(x: number, z: number, r: number) {
    const id = this.items.length;
    this.items.push({ t: 2, x, z, r });
    this.insert(id, x - r, z - r, x + r, z + r);
  }

  /** true if a circle at (x,z) overlaps anything */
  overlaps(x: number, z: number, r: number): boolean {
    const c = this.resolve(x, z, r, { hit: false, px: 0, pz: 0, nx: 0, nz: 0 });
    return c.hit;
  }

  /** accumulate push-out vector for a circle */
  resolve(x: number, z: number, r: number, out: Contact): Contact {
    out.hit = false;
    out.px = 0;
    out.pz = 0;
    if (this.stamp.length < this.items.length) this.stamp = new Uint32Array(this.items.length + 256);
    this.query++;
    const q = this.query;
    let cx = x;
    let cz = z;
    const x0 = Math.floor((x - r) / this.cell);
    const x1 = Math.floor((x + r) / this.cell);
    const z0 = Math.floor((z - r) / this.cell);
    const z1 = Math.floor((z + r) / this.cell);
    for (let gx = x0; gx <= x1; gx++)
      for (let gz = z0; gz <= z1; gz++) {
        const list = this.cells.get(this.key(gx, gz));
        if (!list) continue;
        for (const id of list) {
          if (this.stamp[id] === q) continue;
          this.stamp[id] = q;
          const it = this.items[id];
          let dx = 0;
          let dz = 0;
          if (it.t === 0) {
            const o = it.o;
            const lx = (cx - o.cx) * it.c + (cz - o.cz) * it.s;
            const lz = -(cx - o.cx) * it.s + (cz - o.cz) * it.c;
            const qx = clamp(lx, -o.hx, o.hx);
            const qz = clamp(lz, -o.hz, o.hz);
            let ex = lx - qx;
            let ez = lz - qz;
            const d = Math.hypot(ex, ez);
            if (d >= r) continue;
            if (d < 1e-6) {
              // centre inside the box → exit along the shallowest axis
              const px = o.hx - Math.abs(lx);
              const pz = o.hz - Math.abs(lz);
              if (px < pz) {
                ex = Math.sign(lx) * (px + r);
                ez = 0;
              } else {
                ex = 0;
                ez = Math.sign(lz) * (pz + r);
              }
            } else {
              ex *= (r - d) / d;
              ez *= (r - d) / d;
            }
            dx = ex * it.c - ez * it.s;
            dz = ex * it.s + ez * it.c;
          } else if (it.t === 1) {
            const res = distToSegment(cx, cz, it.ax, it.az, it.bx, it.bz);
            if (res.d >= r) continue;
            const d = Math.max(res.d, 1e-4);
            dx = ((cx - res.x) / d) * (r - d);
            dz = ((cz - res.z) / d) * (r - d);
          } else {
            const ex = cx - it.x;
            const ez = cz - it.z;
            const d = Math.hypot(ex, ez);
            const rr = r + it.r;
            if (d >= rr) continue;
            const dd = Math.max(d, 1e-4);
            dx = (ex / dd) * (rr - d);
            dz = (ez / dd) * (rr - d);
          }
          cx += dx;
          cz += dz;
          out.hit = true;
        }
      }
    if (out.hit) {
      out.px = cx - x;
      out.pz = cz - z;
      const l = Math.hypot(out.px, out.pz) || 1;
      out.nx = out.px / l;
      out.nz = out.pz / l;
    }
    return out;
  }
}

const tmpContact: Contact = { hit: false, px: 0, pz: 0, nx: 0, nz: 0 };

/** resolve a vehicle against static colliders; returns impact speed (m/s) */
export function resolveVehicleCollisions(s: VehicleState, spec: VehicleSpec, world: CollisionWorld): number {
  let impact = 0;
  const fx = Math.sin(s.yaw);
  const fz = Math.cos(s.yaw);
  for (const circ of spec.circles) {
    const px = s.x + fx * circ.off;
    const pz = s.z + fz * circ.off;
    const c = world.resolve(px, pz, circ.r, tmpContact);
    if (!c.hit) continue;
    s.x += c.px;
    s.z += c.pz;
    const vn = s.vx * c.nx + s.vz * c.nz;
    if (vn < 0) {
      const e = 0.25;
      s.vx -= (1 + e) * vn * c.nx;
      s.vz -= (1 + e) * vn * c.nz;
      s.vx *= 0.92;
      s.vz *= 0.92;
      s.yawRate *= 0.6;
      impact = Math.max(impact, -vn);
    }
  }
  return impact;
}
