// "مهمة التوصيل - Livraison Derb": pickup → drop-off delivery runs across real
// landmarks with countdown timer, combo multiplier and DH cash rewards.

import type { Poi, Vec2, RoadGraph } from "./map/types";

export type MissionPhase = "idle" | "pickup" | "dropoff" | "success" | "failed";

const CARGO = [
  { ar: "خبز ساخن", fr: "Pain chaud" },
  { ar: "أتاي بالنعناع", fr: "Thé à la menthe" },
  { ar: "طاجين", fr: "Tajine" },
  { ar: "بوطة الغاز", fr: "Bouteille de gaz" },
  { ar: "سفنج", fr: "Sfenj" },
  { ar: "كاسكروط", fr: "Casse-croûte" },
  { ar: "حرشة و ملوي", fr: "Harcha & msemen" },
];

export interface MissionView {
  phase: MissionPhase;
  timeLeft: number;
  combo: number;
  targetName: string;
  targetNameAr: string;
  cargoAr: string;
  cargoFr: string;
  distance: number;
  lastReward: number;
  deliveries: number;
  target: Vec2 | null;
}

export interface MissionEvent {
  type: "picked" | "delivered" | "failed";
  reward?: number;
}

export class MissionSystem {
  phase: MissionPhase = "idle";
  private pois: Poi[] = [];
  private pickup: Poi | null = null;
  private dropoff: Poi | null = null;
  private cargo = CARGO[0];
  timeLeft = 0;
  combo = 1;
  lastReward = 0;
  deliveries = 0;
  private driftBonus = 0;
  private resultTimer = 0;

  setPois(pois: Poi[]) {
    this.pois = pois;
    this.cancel();
  }

  route: Vec2[] = [];
  private pickupRouteEnd = 0;

  cancel() {
    this.route = [];
    this.phase = "idle";
    this.pickup = this.dropoff = null;
  }

  start(player: Vec2, graph?: RoadGraph, yaw = 0) {
    this.route = [];
    if (this.pois.length < 2) return;
    // pickup: a nearby POI (prefer 150–1200 m) so the run starts quickly
    const near = this.pois.filter((p) => {
      const d = dist(p.p, player);
      return d > 150 && d < 1200;
    });
    const pickPool = near.length > 0 ? near : [...this.pois].sort((a, b) => dist(a.p, player) - dist(b.p, player)).slice(0, 3);
    const pickup = pickPool[Math.floor(Math.random() * pickPool.length)];
    // drop-off: a landmark/district 300–1800 m away when possible
    const others = this.pois.filter((p) => p !== pickup);
    const drops = others.filter((p) => {
      const d = dist(p.p, pickup.p);
      return d > 300 && d < 1800;
    });
    const dropPool = drops.length > 0 ? drops : others;
    this.pickup = pickup;
    this.dropoff = dropPool[Math.floor(Math.random() * dropPool.length)];
    // Give new drivers a connected first run, starting in their direction of travel.
    if (this.deliveries === 0 && graph?.nodes.length) {
      let node = graph.nodes.reduce((best,p,i) => dist(player,p)<dist(player,graph.nodes[best]) ? i : best,0);
      const visited = new Set([node]);
      const path = [graph.nodes[node]];
      let length = 0, heading = yaw, pickupIndex = 0;
      while (length < 500 && path.length < 100) {
        const a = graph.nodes[node];
        const bearing = (id:number) => Math.atan2(graph.nodes[id].x-a.x,graph.nodes[id].z-a.z);
        const next = graph.adj[node].filter(id=>!visited.has(id)).sort((a,b)=>Math.cos(bearing(b)-heading)-Math.cos(bearing(a)-heading))[0];
        if (next === undefined) break;
        heading = bearing(next); node = next; visited.add(node);
        const b = graph.nodes[node], segment = dist(a,b);
        // Interpolate along long boulevard segments so the pickup stays nearby.
        const steps = Math.max(1,Math.ceil(segment/45));
        for(let i=1;i<=steps && length<500;i++){
          path.push({x:a.x+(b.x-a.x)*i/steps,z:a.z+(b.z-a.z)*i/steps});
          length += segment/steps;
          if(!pickupIndex && length>=85) pickupIndex=path.length-1;
        }
      }
      if(pickupIndex && length>170){
        this.pickup={...pickup,p:path[pickupIndex],name:"Point de collecte",nameAr:"نقطة الاستلام"};
        this.dropoff={...this.dropoff,p:path[path.length-1],name:"Point de livraison",nameAr:"نقطة التسليم"};
        this.route=path; this.pickupRouteEnd=pickupIndex;
      }
    }
    this.cargo = CARGO[Math.floor(Math.random() * CARGO.length)];
    this.phase = "pickup";
    this.timeLeft = dist(player, this.pickup.p) / 6 + 70;
    this.driftBonus = 0;
  }

  /** drift chains during a run extend the clock and feed the bonus */
  addDrift(amount: number) {
    if (this.phase !== "pickup" && this.phase !== "dropoff") return;
    this.driftBonus += amount;
    this.timeLeft += amount * 0.04;
  }

  update(dt: number, player: Vec2): MissionEvent | null {
    if (this.phase === "success" || this.phase === "failed") {
      this.resultTimer -= dt;
      if (this.resultTimer <= 0) this.phase = "idle";
      return null;
    }
    if (this.phase !== "pickup" && this.phase !== "dropoff") return null;
    this.timeLeft -= dt;
    const target = this.phase === "pickup" ? this.pickup : this.dropoff;
    if (!target || !this.pickup || !this.dropoff) return null;
    if (dist(player, target.p) < 19) {
      if (this.phase === "pickup") {
        this.phase = "dropoff";
        this.route = this.route.slice(this.pickupRouteEnd);
        this.timeLeft = dist(this.pickup.p, this.dropoff.p) / 6 + 85;
        return { type: "picked" };
      }
      const reward = Math.round((150 + Math.max(0, this.timeLeft) * 6 + this.driftBonus * 0.5) * this.combo);
      this.lastReward = reward;
      this.deliveries++;
      this.combo = Math.min(5, this.combo + 0.5);
      this.route = [];
      this.phase = "success";
      this.resultTimer = 3.5;
      return { type: "delivered", reward };
    }
    if (this.timeLeft <= 0) {
      this.route = [];
      this.phase = "failed";
      this.combo = 1;
      this.resultTimer = 3.5;
      return { type: "failed" };
    }
    return null;
  }

  view(player: Vec2): MissionView {
    const target = this.phase === "pickup" ? this.pickup : this.phase === "dropoff" ? this.dropoff : null;
    return {
      phase: this.phase,
      timeLeft: Math.max(0, this.timeLeft),
      combo: this.combo,
      targetName: target?.name ?? "",
      targetNameAr: target?.nameAr ?? "",
      cargoAr: this.cargo.ar,
      cargoFr: this.cargo.fr,
      distance: target ? dist(player, target.p) : 0,
      lastReward: this.lastReward,
      deliveries: this.deliveries,
      target: target ? target.p : null,
    };
  }
}

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);

export type ArcadeMode = "free" | "delivery" | "drift" | "escape";
