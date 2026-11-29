// Weld Derb 2026 — main engine: renderer, requestAnimationFrame loop with
// fixed-timestep physics, camera controller (smooth chase + cinematic hood
// cam), wanted system, missions, live city loading and HUD state bridge.
// Client-only: never import this module during SSR.

import * as THREE from "three";
import type { SoundEngine } from "./audio/soundEngine";
import { CheckpointMarker, PostFX, SkidMarks, SmokeSystem } from "./graphics/effects";
import { createLighting, QUALITY, TOD, type LightingRig, type Quality, type QualityProfile, type TimeOfDay } from "./graphics/lighting";
import { createTextureLibrary, type TextureLibrary } from "./graphics/pbrTextures";
import { CITIES } from "./map/cities";
import { loadInstantMap, loadOsmMap, makeProjector, nearestNode, type OsmStatus } from "./map/moroccoMapLoader";
import type { CityId, GameMap, MapSource } from "./map/types";
import { clamp, damp, lerpAngle } from "./math";
import { MissionSystem, type MissionView } from "./mission";
import {
  createVehicleState,
  emptyInput,
  resolveVehicleCollisions,
  stepVehicle,
  VEHICLE_SPECS,
  HANDLING,
  type ControlInput,
  type PlayerVehicleType,
  type VehicleState,
} from "./vehicles/physics";
import { TrafficSystem } from "./vehicles/traffic";
import { createVehicleModel, disposeVehicleAssets, syncVehicleModel, type VehicleModel } from "./vehicles/vehicleFactory";
import { buildWorld, renderMinimapBase, type WorldBundle } from "./world/worldBuilder";

import { DriveEffects } from "./graphics/driveEffects";
import { CloudDome } from "./graphics/clouds";
import { VehicleFx, type FxCar } from "./graphics/vehicleFx";
import { Google3DTiles, type TilesStatus } from "./map/google3DTiles";
import { getGoogle3DTilesConfig } from "./map/moroccoMapLoader";
import { CollisionWorld } from "./vehicles/physics";
import { paints, loadGarage, type Paint, type Upgrade } from "./garage";
import type { ArcadeMode } from "./mission";

export type CameraMode = "chase" | "hood";

export interface HudState {
  fps: number;
  speedKmh: number;
  gear: number;
  rpm: number;
  rpmMax: number;
  cash: number;
  nitro: number;
  boosted: boolean;
  mode: ArcadeMode;
  challengeTime: number;
  challengeScore: number;
  wanted: number;
  heat: number;
  mission: MissionView;
  cityId: CityId;
  cityLabel: string;
  districtLabel: string;
  vehicle: PlayerVehicleType;
  quality: Quality;
  timeOfDay: TimeOfDay;
  camera: CameraMode;
  mapSource: MapSource;
  mapStatus: string;
  loading: boolean;
  toast: { id: number; text: string } | null;
  driftScore: number;
  drifting: boolean;
  bloom: boolean;
  muted: boolean;
  pixelScale: number;
  /** Google Photorealistic 3D Tiles state ("off" when no API key) */
  tiles: TilesStatus;
  tilesCredit: string;
}

export interface MinimapFrame {
  route: {x:number; z:number}[];
  base: { canvas: HTMLCanvasElement; scale: number; minX: number; minZ: number } | null;
  x: number;
  z: number;
  yaw: number;
  target: { x: number; z: number } | null;
  police: { x: number; z: number }[];
  traffic: { x: number; z: number }[];
}

export interface EngineOptions {
  cityId: CityId;
  vehicle: PlayerVehicleType;
  quality: Quality;
  timeOfDay: TimeOfDay;
  sound: SoundEngine;
  onHud: (s: HudState) => void;
}

const STEP = 1 / 60;
const MAX_STEPS = 5;

const OSM_STATUS_TEXT: Record<OsmStatus, string> = {
  cache: "OSM (cache) ✓",
  osm: "OSM réel ✓",
  timeout: "OSM timeout → carte locale",
  offline: "Hors-ligne → carte locale",
  error: "OSM indisponible → carte locale",
};

export class WeldDerbEngine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  /** touch controls write here (HUD) */
  readonly touch: ControlInput = emptyInput();

  private opts: EngineOptions;
  private profile: QualityProfile;
  private quality: Quality;
  private lib: TextureLibrary;
  private rig: LightingRig;
  private post?: PostFX;
  private bloom: boolean;
  private tod: TimeOfDay;

  private map: GameMap | null = null;
  private world: WorldBundle | null = null;
  private traffic: TrafficSystem | null = null;
  private minimap: MinimapFrame["base"] = null;
  private cityId: CityId;
  private osmAbort: AbortController | null = null;
  private mapStatus = "Carte instantanée";
  private loading = true;

  private vehicleType: PlayerVehicleType;
  private model: VehicleModel;
  private state: VehicleState;
  private headlight: THREE.SpotLight;
  private skids = new SkidMarks();
  private smoke: SmokeSystem;
  private checkpoint = new CheckpointMarker();
  private mission = new MissionSystem();

  private input: ControlInput = emptyInput();
  private keys = new Set<string>();
  private keySteer = 0;
  private cameraMode: CameraMode = "chase";
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camYaw = 0;
  private idleTime = 0;
  private orbit = 0;

  readonly garage = loadGarage();
  private cash = this.garage.cash;
  private nitro = 50;
  private boost = 0;
  private mode: ArcadeMode = "free";
  private challengeTime = 0;
  private challengeScore = 0;
  private readonly driveFx = new DriveEffects();
  private clouds: CloudDome;
  private vfx: VehicleFx;
  private fxCars: FxCar[] = [];
  private tiles3d: Google3DTiles | null = null;
  private tilesActive = false;
  private tilesErrorShown = false;
  /** flat driving plane: only the sea wall collides while real 3D tiles are shown */
  private tilesCollision = new CollisionWorld();
  private shadowCatcher: THREE.Mesh;
  private saveGarage() {
    this.garage.cash = this.cash;
    try { localStorage.setItem("weldderb:garage", JSON.stringify(this.garage)); } catch {}
  }
  enableTestFunds() {
    this.cash = 999_999;
    this.saveGarage();
  }

  buyUpgrade(key: Upgrade) {
    const level = this.garage.levels[key];
    const cost = 150 * (level + 1);
    if(level >= 3 || this.cash < cost) return;
    this.cash -= cost; this.garage.levels[key]++; this.saveGarage();
  }
  choosePaint(key: Paint) {
    if (!this.garage.unlocked.includes(key)) {
      if (this.cash < 120) return;
      this.cash -= 120;
      this.garage.unlocked.push(key);
    }
    this.garage.paint = key;
    this.saveGarage();
    this.setVehicle("taxi", true);
  }
  private playerModel(type: PlayerVehicleType) {
    return createVehicleModel(type, { asset: type === "sedan" ? "sedan-sports" : type, paintColor: type === "taxi" ? paints[this.garage.paint] : undefined });
  }
  activateNitro() {
    if (this.nitro < 25 || this.boost > 0) return;
    this.boost = this.nitro / 30 + this.garage.levels.Nitro * .4;
    this.nitro = 0;
    this.showToast("نيترو ناضي!");
  }
  startChallenge(mode: "drift" | "escape") {
    if(mode === "drift") {
      this.setCity("casablanca");
      this.respawn();
      if(this.map) Object.assign(this.state, createVehicleState(this.map.spawn.p.x,this.map.spawn.p.z,this.map.spawn.heading));
      this.snapCamera();
    }
    this.mission.cancel();
    this.mode = mode;
    this.challengeTime = mode === "drift" ? 60 : 0;
    this.challengeScore = 0;
    this.evade = this.bust = 0;
    this.heat = mode === "escape" ? 1 : 0;
  }
  private heat = 0;
  private evade = 0;
  private bust = 0;
  private driftChain = 0;
  private driftIdle = 0;
  private crashCooldown = 0;

  private raf = 0;
  private last = 0;
  private acc = 0;
  private time = 0;
  private fps = 60;
  private fpsFrames = 0;
  private fpsTime = 0;
  private lowFps = 0;
  private highFps = 0;
  private pixelScale = 1;
  private hudTimer = 0;
  private toast: { id: number; text: string } | null = null;
  private toastTimer = 0;
  private toastId = 0;
  private disposed = false;
  private width = 1;
  private height = 1;
  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement, opts: EngineOptions) {
    this.canvas = canvas;
    this.opts = opts;
    this.quality = opts.quality;
    this.profile = QUALITY[opts.quality];
    this.tod = opts.timeOfDay;
    this.cityId = opts.cityId;
    this.vehicleType = opts.vehicle;
    this.bloom = this.profile.bloomDefault;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.profile.pixelRatioCap));

    this.camera = new THREE.PerspectiveCamera(62, 1, 0.5, 9000);
    this.lib = createTextureLibrary(this.profile.textureScale);
    this.rig = createLighting(this.renderer, this.scene, this.profile);
    if (this.bloom) this.post = new PostFX(this.renderer, this.scene, this.camera, 2, 2);
    this.smoke = new SmokeSystem(this.lib.smoke);
    this.scene.add(this.skids.mesh, this.smoke.points, this.checkpoint.group);

    this.headlight = new THREE.SpotLight("#fff1d6", 0, 75, Math.PI / 5.5, 0.45, 1.4);
    this.state = createVehicleState(0, 0, 0);
    this.driveFx.setGlow(this.lib.glow);
    this.scene.add(this.driveFx.group);
    this.clouds = new CloudDome(this.cloudOctaves());
    this.scene.add(this.clouds.mesh);
    this.vfx = new VehicleFx(this.lib.glow);
    this.scene.add(this.vfx.group);
    // receives the car's sun shadow on top of streamed photogrammetry
    this.shadowCatcher = new THREE.Mesh(
      new THREE.PlaneGeometry(90, 90).rotateX(-Math.PI / 2),
      new THREE.ShadowMaterial({ opacity: 0.38, depthWrite: false }),
    );
    this.shadowCatcher.receiveShadow = true;
    this.shadowCatcher.visible = false;
    this.shadowCatcher.renderOrder = 1;
    this.scene.add(this.shadowCatcher);
    this.model = this.playerModel(this.vehicleType);
    this.attachPlayerModel();

    this.applyFar();
    this.setTimeOfDay(this.tod);
    this.loadCity(this.cityId);

    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    canvas.addEventListener("webglcontextlost", this.onContextLost);
  }

  // ======================================================== lifecycle

  start() {
    this.last = performance.now();
    const loop = (now: number) => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      this.frame(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  resize(w: number, h: number) {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    const pr = this.currentPixelRatio();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(this.width, this.height, false);
    this.post?.setSize(this.width, this.height, pr);
    this.camera.aspect = this.width / this.height;
    // keep horizontal FOV reasonable in portrait
    this.camera.updateProjectionMatrix();
    this.smoke.setViewportHeight(this.height * pr);
  }

  private currentPixelRatio() {
    return Math.max(0.5, Math.min(window.devicePixelRatio || 1, this.profile.pixelRatioCap) * this.pixelScale);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.osmAbort?.abort();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.opts.sound.hornStop();
    this.traffic?.dispose();
    this.world?.dispose();
    this.model.dispose();
    this.skids.dispose();
    this.smoke.dispose();
    this.checkpoint.dispose();
    this.headlight.dispose();
    this.post?.dispose();
    this.driveFx.dispose();
    this.clouds.dispose();
    this.vfx.dispose();
    this.tiles3d?.dispose();
    this.shadowCatcher.geometry.dispose();
    (this.shadowCatcher.material as THREE.Material).dispose();
    this.rig.dispose();
    this.lib.dispose();
    disposeVehicleAssets();
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.showToast("⚠️ WebGL context perdu — recharge la page");
  };

  // ======================================================== city loading

  setCity(cityId: CityId) {
    if (cityId === this.cityId && this.map) return;
    this.mode = "free";
    this.cityId = cityId;
    this.loadCity(cityId);
  }

  private pendingStreetMap: GameMap | null = null;

  private loadCity(cityId: CityId) {
    this.pendingStreetMap = null;
    this.osmAbort?.abort();
    this.loading = true;
    this.mapStatus = "Carte instantanée…";
    const t0 = performance.now();
    const map = loadInstantMap(cityId, { maxBuildings: this.profile.maxBuildings });
    this.installMap(map, true);
    const ms = Math.round(performance.now() - t0);
    this.mapStatus = `${map.source === "fallback" ? "Fallback GeoJSON" : "Carte procédurale"} (${ms} ms) · OSM…`;
    this.loading = false;
    this.showToast(`📍 ${CITIES[cityId].nameAr} - ${CITIES[cityId].name}`);

    this.startTiles(cityId);

    const abort = new AbortController();
    this.osmAbort = abort;
    void loadOsmMap(cityId, { maxBuildings: this.profile.maxBuildings }, abort.signal).then(({ map: osmMap, status }) => {
      if (abort.signal.aborted || this.disposed || this.cityId !== cityId) return;
      this.mapStatus = OSM_STATUS_TEXT[status];
      if (osmMap && (this.mission.phase === "pickup" || this.mission.phase === "dropoff")) {
        this.pendingStreetMap = osmMap;
      } else if (osmMap) {
        this.installMap(osmMap, false);
        this.showToast("🛰️ OSM: الزناقي الحقيقية تحملات — Rues réelles chargées");
      }
    });
  }

  private cloudOctaves() {
    return this.quality === "Ultra" ? 5 : this.quality === "High" ? 4 : 3;
  }

  /** (re)stream Google Photorealistic 3D Tiles around the city's GPS origin */
  private startTiles(cityId: CityId) {
    this.setTilesMode(false);
    if (this.tiles3d) {
      this.scene.remove(this.tiles3d.root);
      this.tiles3d.dispose();
      this.tiles3d = null;
    }
    const cfg = getGoogle3DTilesConfig();
    if (!cfg) return;
    try {
      const o = CITIES[cityId].origin;
      this.tiles3d = new Google3DTiles(cfg.apiKey, o.lat, o.lon, this.camera, this.renderer, this.quality);
      this.tiles3d.setTimeOfDay(this.tod);
      this.scene.add(this.tiles3d.root);
      this.tilesErrorShown = false;
    } catch (e) {
      console.warn("3D Tiles unavailable", e);
      this.tiles3d = null;
    }
  }

  private setTilesMode(on: boolean) {
    this.tilesActive = on;
    if (this.world) this.world.group.visible = !on;
    this.shadowCatcher.visible = on;
    this.traffic?.setCollision(this.collision());
  }

  /** static colliders for the current mode */
  private collision(): CollisionWorld {
    return this.tilesActive || !this.world ? this.tilesCollision : this.world.collision;
  }

  private installMap(map: GameMap, respawn: boolean) {
    if (this.world) {
      this.scene.remove(this.world.group);
      this.world.dispose();
    }
    this.driveFx.setMap(map);
    this.map = map;
    this.tilesCollision = new CollisionWorld();
    if (map.sea) for (let i = 0; i < map.sea.length; i++) {
      const p = map.sea[i];
      const q = map.sea[(i + 1) % map.sea.length];
      this.tilesCollision.addSegment(p.x, p.z, q.x, q.z);
    }
    this.world = buildWorld(map, this.lib, this.profile);
    this.world.applyTimeOfDay(this.tod);
    this.scene.add(this.world.group);
    this.world.group.visible = !this.tilesActive;
    this.minimap = renderMinimapBase(map);
    if (!this.traffic) this.traffic = new TrafficSystem(this.scene, map, this.collision(), this.profile.traffic);
    else this.traffic.setMap(map, this.collision());
    this.mission.setPois(map.pois);
    this.checkpoint.hide();
    this.skids.clear();

    if (respawn) {
      this.state = createVehicleState(map.spawn.p.x, map.spawn.p.z, map.spawn.heading);
      this.heat = 0;
      this.camYaw = map.spawn.heading;
      this.snapCamera();
    } else if (this.collision().overlaps(this.state.x, this.state.z, 1.2)) {
      // new geometry under the player → move to the nearest road node
      const n = map.graph.nodes[nearestNode(map.graph, { x: this.state.x, z: this.state.z })];
      if (n) {
        this.state.x = n.x;
        this.state.z = n.z;
        this.state.vx = this.state.vz = 0;
      }
    }
  }

  // ======================================================== settings

  setQuality(q: Quality) {
    this.quality = q;
    this.profile = QUALITY[q];
    this.bloom = this.profile.bloomDefault;
    this.setBloom(this.profile.bloomDefault);
    this.pixelScale = 1;
    this.rig.setShadowQuality(this.profile);
    this.clouds.setOctaves(this.cloudOctaves());
    this.tiles3d?.setQuality(q);
    this.traffic?.setCount(this.profile.traffic);
    this.world?.setDensity(this.profile.decorDensity);
    this.applyFar();
    this.resize(this.width, this.height);
    this.showToast(`🎛️ ${q} — textures & bâtiments au prochain chargement de ville`);
  }

  private applyFar() {
    this.camera.far = this.quality === "Ultra" ? 9000 : this.quality === "High" ? 6000 : 3500;
    this.camera.updateProjectionMatrix();
    this.rig.sky.scale.setScalar(this.camera.far * 0.55);
    this.rig.stars.scale.setScalar((this.camera.far * 0.45) / 3500);
  }

  setBloom(on: boolean) {
    this.bloom = this.quality === "Ultra" && on;
    if (this.bloom && !this.post) {
      this.post = new PostFX(this.renderer, this.scene, this.camera, this.width, this.height);
      this.post.setSize(this.width, this.height, this.currentPixelRatio());
      this.post.setNight(this.tod === "night");
    } else if (!this.bloom && this.post) {
      this.post.dispose();
      this.post = undefined;
    }
  }

  setTimeOfDay(tod: TimeOfDay) {
    this.tod = tod;
    this.rig.apply(tod);
    this.world?.applyTimeOfDay(tod);
    this.post?.setNight(tod === "night");
    this.clouds.apply(tod, (this.rig.sun.userData.dir as THREE.Vector3 | undefined) ?? this.rig.sunDir);
    this.vfx.setTimeOfDay(tod);
    this.tiles3d?.setTimeOfDay(tod);
    const p = TOD[tod];
    this.headlight.intensity = p.headlights * 420;
    this.model.headMat.emissiveIntensity = 1 + p.headlights * 3;
  }

  setVehicle(type: PlayerVehicleType, refresh = false) {
    if (!refresh && type === this.vehicleType) return;
    this.vehicleType = type;
    this.model.root.remove(this.headlight, this.headlight.target);
    this.scene.remove(this.model.root);
    this.model.dispose();
    this.model = this.playerModel(type);
    this.attachPlayerModel();
    this.model.headMat.emissiveIntensity = 1 + TOD[this.tod].headlights * 3;
    this.opts.sound.setVehicle(type);
    this.showToast(HANDLING[type].tip);
  }

  private attachPlayerModel() {
    this.scene.add(this.model.root);
    const a = this.model.headlightAnchor.position;
    this.headlight.position.set(0, a.y + 0.1, a.z);
    this.headlight.target.position.set(0, 0, a.z + 25);
    this.model.root.add(this.headlight, this.headlight.target);
    this.opts.sound.setVehicle(this.vehicleType);
  }

  toggleCamera() {
    this.cameraMode = this.cameraMode === "chase" ? "hood" : "chase";
    this.snapCamera();
  }

  setMuted(m: boolean) {
    this.opts.sound.setMuted(m);
  }

  hornDown() {
    this.opts.sound.hornStart();
  }

  hornUp() {
    this.opts.sound.hornStop();
  }

  startMission() {
    if (this.mission.phase === "pickup" || this.mission.phase === "dropoff") return;
    this.mode = "delivery";
    this.mission.start(this.state, this.map?.graph, this.state.yaw);
    this.opts.sound.chime("star");
    const v = this.mission.view({ x: this.state.x, z: this.state.z });
    this.showToast(`📦 مهمة التوصيل: ${v.cargoAr} — جيب من ${v.targetNameAr}`);
  }

  respawn() {
    if (!this.map) return;
    const n = this.map.graph.nodes[nearestNode(this.map.graph, { x: this.state.x, z: this.state.z })];
    if (n) {
      this.state.x = n.x;
      this.state.z = n.z;
    }
    this.state.vx = this.state.vz = this.state.yawRate = 0;
    this.snapCamera();
  }

  getMinimap(): MinimapFrame {
    const v = this.mission.view({ x: this.state.x, z: this.state.z });
    return {
      base: this.minimap,
      x: this.state.x,
      z: this.state.z,
      yaw: this.state.yaw,
      target: v.target,
      route: this.mission.route,
      police: this.traffic?.policePositions() ?? [],
      traffic: this.traffic?.trafficPositions() ?? [],
    };
  }

  /** for the GPS overlay: lat/lon of the player */
  getLonLat(): [number, number] {
    return makeProjector(CITIES[this.cityId].origin).toLonLat({ x: this.state.x, z: this.state.z });
  }

  // ======================================================== input

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLElement && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) e.preventDefault();
    if (e.repeat) return;
    this.keys.add(k);
    if (k === "shift" || k === "n") this.activateNitro();
    if (k === "c") this.toggleCamera();
    if (k === "h") this.hornDown();
    if (k === "m") this.startMission();
    if (k === "r") this.respawn();
    if (k === "1") this.setVehicle("c90");
    if (k === "2") this.setVehicle("taxi");
    if (k === "3") this.setVehicle("triporteur");
  };

  private onKeyUp = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    this.keys.delete(k);
    if (k === "h") this.hornUp();
  };

  private onBlur = () => {
    this.keys.clear();
    this.hornUp();
  };

  private readInput(dt: number) {
    const k = this.keys;
    const up = k.has("w") || k.has("z") || k.has("arrowup");
    const down = k.has("s") || k.has("arrowdown");
    const left = k.has("a") || k.has("q") || k.has("arrowleft");
    const right = k.has("d") || k.has("arrowright");
    const target = (right ? 1 : 0) - (left ? 1 : 0);
    const rate = target === 0 ? 6 : 3.2;
    this.keySteer += clamp(target - this.keySteer, -rate * dt, rate * dt);
    const t = this.touch;
    this.input.throttle = Math.max(up ? 1 : 0, t.throttle);
    this.input.brake = Math.max(down ? 1 : 0, t.brake);
    this.input.steer = Math.abs(t.steer) > 0.01 ? t.steer : this.keySteer;
    this.input.drift = k.has(" ") || t.drift;
    this.input.handbrake = k.has("b") || t.handbrake;
  }

  // ======================================================== frame

  private frame(now: number) {
    const elapsed = (now - this.last) / 1000;
    const dt = Math.min(0.1, elapsed);
    this.last = now;
    this.time += dt;
    if (!this.map || !this.world || !this.traffic) return;

    if (this.pendingStreetMap && this.mission.phase === "idle") {
      this.installMap(this.pendingStreetMap, false);
      this.pendingStreetMap = null;
    }
    this.readInput(dt);
    const spec = VEHICLE_SPECS[this.vehicleType];
    const tuned = { ...spec, accel: spec.accel * (1 + this.garage.levels.Turbo * .12),
      maxSpeed: spec.maxSpeed * (1 + this.garage.levels.Turbo * .06 + (this.boost > 0 ? .55 : 0)),
      driftGrip: spec.driftGrip * (1 + this.garage.levels["Drift Grip"] * .13) };
    this.boost = Math.max(0,this.boost - dt);
    this.acc += dt;
    let steps = 0;
    let wallImpact = 0;
    while (this.acc >= STEP && steps < MAX_STEPS) {
      if (this.boost > 0) {
        this.state.vx += Math.sin(this.state.yaw) * STEP * 16;
        this.state.vz += Math.cos(this.state.yaw) * STEP * 16;
      }
      stepVehicle(this.state, tuned, this.input, STEP);
      wallImpact = Math.max(wallImpact, resolveVehicleCollisions(this.state, spec, this.collision()));
      this.acc -= STEP;
      steps++;
    }
    if (steps === MAX_STEPS) this.acc = 0;
    const s = this.state;
    // keep inside the city bounds
    const b = this.map.bounds;
    s.x = clamp(s.x, b.minX - 200, b.maxX + 200);
    s.z = clamp(s.z, b.minZ - 200, b.maxZ + 200);

    // traffic & police
    const stars = Math.min(5, Math.floor(this.heat));
    const playerRadius = spec.circles.reduce((m, c) => Math.max(m, Math.abs(c.off) + c.r), 0) * 0.8;
    const ev = this.traffic.update(dt, { x: s.x, z: s.z, vx: s.vx, vz: s.vz, yaw: s.yaw, radius: playerRadius }, stars);
    s.x += ev.pushX;
    s.z += ev.pushZ;
    s.vx += ev.dvx;
    s.vz += ev.dvz;

    this.crashCooldown -= dt;
    const impact = Math.max(ev.crash, wallImpact * 0.7);
    if (impact > 4 && this.crashCooldown <= 0) {
      this.opts.sound.crash(impact);
      this.crashCooldown = 0.35;
      if (ev.crash > 7) this.addHeat(0.35 + ev.crash * 0.02, "💥 Accident! الشرطة جاية");
      else if (wallImpact > 12) this.addHeat(0.12);
    }
    if (ev.policeHit) this.addHeat(0.5, "🚔 Tu as percuté la police!");
    this.updateWanted(dt, ev.policeDist);

    if(this.input.drift && Math.abs(s.vLong)>3) this.nitro = Math.min(100,this.nitro + dt * (12 + 8*s.driftAmount));
    if(this.mode === "drift"){
      this.challengeTime -= elapsed;
      if(s.drifting) this.challengeScore += Math.abs(s.vLong)*s.driftAmount*dt;
      if(this.challengeTime <= 0){
        this.mode = "free";
        this.cash += Math.floor(this.challengeScore);
        this.showToast(`تحدي الدريفت +${Math.floor(this.challengeScore)} DH`);
      }
    }
    if(this.mode === "escape"){
      this.challengeTime += dt;
      if(this.evade === 0) this.heat = Math.max(this.heat,Math.min(5,1+Math.floor(this.challengeTime/12)));
    }
    const hits = this.driveFx.update(this.time,dt,s.x,s.z,s.yaw,Math.abs(s.vLong),this.tod==="rain",this.tod==="night",this.boost>0,this.traffic.policePositions());
    if(hits){this.cash += 25*hits;this.mission.addDrift(hits*25);this.showToast(`كومبو! +${25*hits} DH`);}
    // drift scoring
    if (s.drifting) {
      this.driftChain += s.driftAmount * Math.abs(s.vLong) * dt * 10;
      this.driftIdle = 0;
    } else if (this.driftChain > 0) {
      this.driftIdle += dt;
      if (this.driftIdle > 0.7) {
        const reward = Math.round(this.driftChain / 18);
        if (reward >= 5) {
          this.cash += reward;
          this.showToast(`${reward >= 30 ? "دريفت خيالي x3!" : "🔥 DRIFT"} +${reward} DH`);
        }
        this.mission.addDrift(this.driftChain);
        this.driftChain = 0;
      }
    }

    // missions
    const mev = this.mission.update(dt, { x: s.x, z: s.z });
    if (mev) {
      if (mev.type === "picked") {
        this.opts.sound.chime("pickup");
        const v = this.mission.view({ x: s.x, z: s.z });
        this.showToast(`✅ ${v.cargoAr} f l'auto — وصّل ل ${v.targetNameAr}`);
      } else if (mev.type === "delivered") {
        this.cash += mev.reward ?? 0;
        this.opts.sound.chime("success");
        this.showToast(`💰 Livraison réussie! +${mev.reward} DH — مبروك`);
      } else {
        this.opts.sound.chime("fail");
        this.showToast("⌛ Temps écoulé — المهمة فشلات");
      }
    }
    const mv = this.mission.view({ x: s.x, z: s.z });
    if (mv.target) this.checkpoint.show(mv.target.x, mv.target.z, mv.phase === "pickup" ? "#ffb02e" : "#3dff8a");
    else this.checkpoint.hide();

    // visuals
    syncVehicleModel(this.model, s.x, s.z, s.yaw, s.roll, s.pitch, s.steer, s.wheelSpin);
    this.model.brakeMat.emissiveIntensity = s.braking || this.input.brake > 0 ? 4 : TOD[this.tod].headlights > 0 ? 1.2 : 0.6;
    this.updateDriftFx(dt);
    this.updateCamera(dt);
    this.rig.follow(this.model.root.position, this.camera);
    this.clouds.update(this.time, this.camera, this.camera.far * 0.5);
    this.updateTiles(dt);
    // grounding / headlight pools / brake bloom for every car (3 draw calls)
    this.fxCars.length = 0;
    this.fxCars.push({ x: s.x, z: s.z, yaw: s.yaw, type: this.vehicleType, brake: s.braking || s.drifting || this.input.brake > 0 });
    this.traffic.collectFx(this.fxCars);
    this.vfx.update(this.fxCars);
    this.world.update(this.time, dt, s);
    this.checkpoint.update(this.time);
    this.smoke.update(dt);

    // audio
    this.opts.sound.update({
      rpm: s.rpm,
      throttle: this.input.throttle,
      speed: Math.abs(s.vLong),
      drift: s.drifting ? s.driftAmount : 0,
      sirenProximity: stars > 0 ? clamp(1 - ev.policeDist / 250, 0, 1) : 0,
    });

    // render
    if (this.bloom && this.post) this.post.render(dt);
    else this.renderer.render(this.scene, this.camera);

    this.updateFps(elapsed);
    if (this.cash !== this.garage.cash) this.saveGarage();
    this.toastTimer -= dt;
    if (this.toastTimer <= 0) this.toast = null;
    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.1;
      this.emitHud(mv);
    }
  }

  private updateTiles(dt: number) {
    const t = this.tiles3d;
    if (!t) return;
    t.update(dt, this.state.x, this.state.z);
    if (t.status === "active" && !this.tilesActive) {
      this.setTilesMode(true);
      this.showToast("🛰️ 3D Satellite ✓ — Google Photorealistic 3D Tiles");
    } else if (t.status === "error" && !this.tilesErrorShown) {
      this.tilesErrorShown = true;
      this.setTilesMode(false);
      this.showToast("3D Tiles indisponibles → Local Map");
    }
    if (this.tilesActive) this.shadowCatcher.position.set(this.state.x, 0.03, this.state.z);
  }

  private addHeat(amount: number, msg?: string) {
    const before = Math.floor(this.heat);
    this.heat = Math.min(5.99, this.heat + amount);
    this.evade = 0;
    if (Math.floor(this.heat) > before && Math.floor(this.heat) >= 1) {
      this.opts.sound.chime("star");
      this.showToast(msg ?? `⭐ Wanted ${"★".repeat(Math.min(5, Math.floor(this.heat)))}`);
    }
  }

  private updateWanted(dt: number, policeDist: number) {
    const s = this.state;
    const speed = Math.abs(s.vLong);
    if (speed > 33) this.addHeat(dt * 0.11, "🚨 Excès de vitesse! السرعة بزاف");
    const stars = Math.floor(this.heat);
    if (stars >= 1) {
      if (policeDist > 170 || (this.mode === "escape" && this.traffic && this.traffic.policePositions().every(p => {
        for(let t=.1;t<1;t+=.1) if(this.collision().overlaps(p.x+(s.x-p.x)*t,p.z+(s.z-p.z)*t,.2)) return true;
        return false;
      }))) {
        this.evade += dt;
        if (this.evade > 5) this.heat = Math.max(0, this.heat - dt * 0.22);
        if (Math.floor(this.heat) === 0 && stars === 1) {
          this.heat = 0;
          if(this.mode==="escape"){this.cash+=500;this.mode="free";this.showToast("هربتي من البوليس! +500 DH");}
          else this.showToast("😎 Semés! الشرطة ضيعاتك");
        }
      } else this.evade = 0;
      // busted
      if (policeDist < 7.5 && speed < 2.5) {
        this.bust += dt;
        if (this.bust > 2.2) {
          const fine = Math.max(50, Math.round(this.cash * 0.15));
          this.cash = Math.max(0, this.cash - fine);
          this.heat = 0;
          this.mode = "free";
          this.bust = 0;
          this.traffic?.clearPolice();
          this.mission.cancel();
          this.opts.sound.chime("fail");
          this.showToast(`🚔 تشدّيتي! BUSTED — amende -${fine} DH`);
        }
      } else this.bust = Math.max(0, this.bust - dt);
    } else {
      this.heat = Math.max(0, this.heat - dt * 0.04);
    }
  }

  private tmpV = new THREE.Vector3();

  private updateDriftFx(dt: number) {
    const s = this.state;
    const m = this.model;
    const sliding = (s.drifting || (this.input.handbrake && Math.abs(s.vLong) > 4)) && Math.abs(s.vLong) > 4;
    m.root.updateMatrixWorld();
    m.rearContacts.forEach((c, i) => {
      if (sliding) {
        this.tmpV.copy(c).applyMatrix4(m.root.matrixWorld);
        this.skids.track(i, this.tmpV, s.yaw, m.spec.bike ? 0.12 : 0.22);
        if (Math.random() < dt * 60 * (0.35 + s.driftAmount * 0.6)) {
          this.smoke.emit(this.tmpV.x, 0.3, this.tmpV.z, s.vx, s.vz, s.driftAmount);
        }
      } else {
        this.skids.track(i,null,s.yaw);
        if(this.tod==="rain" && Math.abs(s.vLong)>6 && Math.random()<dt*12){
          this.tmpV.copy(c).applyMatrix4(m.root.matrixWorld);
          this.smoke.emit(this.tmpV.x,.16,this.tmpV.z,s.vx,s.vz,.25);
        }
      }
    });
  }

  // ======================================================== camera

  private snapCamera() {
    this.camYaw = this.state.yaw;
    this.computeCamera(1, true);
  }

  private updateCamera(dt: number) {
    const moving = Math.abs(this.state.vLong) > 0.6 || this.input.throttle > 0 || this.input.brake > 0 || Math.abs(this.input.steer) > 0.05;
    this.idleTime = moving ? 0 : this.idleTime + dt;
    this.computeCamera(dt, false);
  }

  private computeCamera(dt: number, snap: boolean) {
    const s = this.state;
    const spec = VEHICLE_SPECS[this.vehicleType];
    const speed = Math.abs(s.vLong);
    const cam = this.camera;
    if (this.cameraMode === "hood") {
      const fx = Math.sin(s.yaw);
      const fz = Math.cos(s.yaw);
      const fwd = spec.bike ? 0.15 : this.vehicleType === "triporteur" ? 0.6 : 0.4;
      const h = spec.bike ? 1.7 : this.vehicleType === "triporteur" ? 1.85 : 1.28;
      cam.position.set(s.x + fx * fwd, h + s.pitch * 0.5, s.z + fz * fwd);
      cam.lookAt(s.x + fx * 30, h - 0.6, s.z + fz * 30);
      cam.rotateZ(-s.roll * (spec.bike ? 0.7 : 1.5));
      cam.fov = 70 + speed * 0.25;
      cam.updateProjectionMatrix();
      return;
    }
    // chase cam: follow velocity direction a bit while drifting (cinematic)
    let targetYaw = s.yaw;
    if (speed > 3) {
      const velYaw = Math.atan2(s.vx, s.vz);
      const fwdMotion = s.vLong >= 0 ? velYaw : velYaw + Math.PI;
      targetYaw = lerpAngle(s.yaw, fwdMotion, 0.55);
    }
    if (this.idleTime > 10) {
      this.orbit += dt * 0.18;
      targetYaw = s.yaw + this.orbit;
    } else this.orbit = 0;
    this.camYaw = snap ? targetYaw : lerpAngle(this.camYaw, targetYaw, damp(this.idleTime > 10 ? 1.2 : 5, dt));
    const dist = (spec.bike ? 4.6 : this.vehicleType === "triporteur" ? 6.2 : 6.8) + speed * 0.06 + (this.boost > 0 ? 1.5 : 0);
    const height = (spec.bike ? 2.0 : 2.5) + speed * 0.015;
    const cx = Math.sin(this.camYaw);
    const cz = Math.cos(this.camYaw);
    const desired = this.tmpV.set(s.x - cx * dist, height, s.z - cz * dist);
    // pull the camera in if it would clip into a building
    const coll = this.collision();
    if (coll) {
      let k = 1;
      for (let i = 0; i < 4 && coll.overlaps(desired.x, desired.z, 0.6); i++) {
        k *= 0.72;
        desired.set(s.x - cx * dist * k, height * (0.6 + k * 0.4), s.z - cz * dist * k);
      }
    }
    if (snap) this.camPos.copy(desired);
    else this.camPos.lerp(desired, damp(7, dt));
    const look = new THREE.Vector3(s.x + Math.sin(s.yaw) * 3.5, 1.1, s.z + Math.cos(s.yaw) * 3.5);
    if (snap) this.camLook.copy(look);
    else this.camLook.lerp(look, damp(10, dt));
    cam.position.copy(this.camPos);
    cam.lookAt(this.camLook);
    if(this.boost>0) cam.rotateZ(Math.sin(this.time*45)*.004);
    const fov = 60 + (this.boost>0?8:0) + clamp(speed * 0.38, 0, 20);
    cam.fov += (fov - cam.fov) * (snap ? 1 : damp(3, dt));
    cam.updateProjectionMatrix();
  }

  // ======================================================== HUD bridge

  private updateFps(dt: number) {
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsTime);
      this.fpsFrames = 0;
      this.fpsTime = 0;
      // Adjust resolution from wall-clock frame time.
      if (this.fps < 50) {
        this.lowFps += 0.5;
        this.highFps = 0;
      } else if (this.fps > 58) {
        this.highFps += 0.5;
        this.lowFps = 0;
      } else {
        this.lowFps = this.highFps = 0;
      }
      if (this.lowFps >= 3 && this.pixelScale > 0.6) {
        this.pixelScale = Math.max(0.6, this.pixelScale - 0.15);
        this.lowFps = 0;
        this.resize(this.width, this.height);
      } else if (this.highFps >= 6 && this.pixelScale < 1) {
        this.pixelScale = Math.min(1, this.pixelScale + 0.1);
        this.highFps = 0;
        this.resize(this.width, this.height);
      }
    }
  }

  private showToast(text: string) {
    this.toast = { id: ++this.toastId, text };
    this.toastTimer = 3.2;
  }

  private districtLabel(): string {
    const city = CITIES[this.cityId];
    const proj = makeProjector(city.origin);
    let best = city.districts[0];
    let bd = Infinity;
    for (const d of city.districts) {
      const p = proj.toLocal([d.lon, d.lat]);
      const dist = Math.hypot(p.x - this.state.x, p.z - this.state.z) / d.radius;
      if (dist < bd) {
        bd = dist;
        best = d;
      }
    }
    return `${best.nameAr} · ${best.name}`;
  }

  private emitHud(mission: MissionView) {
    const s = this.state;
    const spec = VEHICLE_SPECS[this.vehicleType];
    const city = CITIES[this.cityId];
    this.opts.onHud({
      fps: this.fps,
      speedKmh: Math.round(Math.abs(s.vLong) * 3.6),
      gear: s.gear,
      rpm: s.rpm,
      rpmMax: spec.rpmMax,
      cash: this.cash, nitro: this.nitro, boosted: this.boost>0, mode: this.mode, challengeScore: Math.floor(this.challengeScore), challengeTime: Math.ceil(this.challengeTime),
      wanted: Math.min(5, Math.floor(this.heat)),
      heat: this.heat,
      mission,
      cityId: this.cityId,
      cityLabel: `${city.nameAr} · ${city.name}`,
      districtLabel: this.districtLabel(),
      vehicle: this.vehicleType,
      quality: this.quality,
      timeOfDay: this.tod,
      camera: this.cameraMode,
      mapSource: this.map?.source ?? "fallback",
      mapStatus: this.mapStatus,
      loading: this.loading,
      toast: this.toast,
      driftScore: Math.round(this.driftChain / 18),
      drifting: s.drifting,
      bloom: this.bloom,
      muted: this.opts.sound.muted,
      pixelScale: this.pixelScale,
      tiles: this.tiles3d ? (this.tilesActive ? "active" : this.tiles3d.status === "error" ? "error" : "loading") : "off",
      tilesCredit: this.tilesActive && this.tiles3d ? this.tiles3d.attribution : "",
    });
  }
}
