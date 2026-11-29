// Google Photorealistic 3D Tiles streaming (3d-tiles-renderer), aligned to the
// game's local frame: +X = east, +Y = up, -Z = north, origin = city GPS origin.
//
// Mobile guard-rails: quality-based errorTarget, LRU cache capped at 250 tiles
// / 120 MB, GPU unloading of off-screen tiles, compressed vertex attributes,
// throttled `update()` calls and a small download/parse job budget.
//
// The physics world stays a flat plane at y = 0: we ray-probe the streamed
// photogrammetry under the player and shift the tileset vertically so the real
// road surface sits on that plane. Client-only module (imported by engine.ts).

import * as THREE from "three";
import { TilesRenderer } from "3d-tiles-renderer";
import { GLTFExtensionsPlugin, GoogleCloudAuthPlugin, TileCompressionPlugin, UnloadTilesPlugin } from "3d-tiles-renderer/plugins";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import type { Quality, TimeOfDay } from "../graphics/lighting";

export type TilesStatus = "off" | "loading" | "active" | "error";

interface TilesBudget {
  errorTarget: number;
  /** call tiles.update() every N frames */
  updateEvery: number;
  downloads: number;
}

export const TILES_BUDGET: Record<Quality, TilesBudget> = {
  Ultra: { errorTarget: 8, updateEvery: 1, downloads: 8 },
  High: { errorTarget: 12, updateEvery: 2, downloads: 6 },
  Medium: { errorTarget: 20, updateEvery: 3, downloads: 4 },
};

/** photogrammetry is captured in daylight: tint it to match the time of day */
const TOD_TINT: Record<TimeOfDay, string> = {
  golden: "#ffd9b0",
  rain: "#9aa4ad",
  night: "#2a3150",
  midday: "#ffffff",
};

const DRACO_DECODER = "https://www.gstatic.com/draco/versioned/decoders/1.5.7/";
const LRU_MAX_TILES = 250;
const LRU_MAX_BYTES = 120 * 1024 * 1024;

export class Google3DTiles {
  /** parent of the tileset; its y offset glues real roads onto y = 0 */
  readonly root = new THREE.Group();
  status: TilesStatus = "loading";
  private tiles: TilesRenderer;
  private draco: DRACOLoader;
  private frame = 0;
  private budget: TilesBudget;
  private tint = new THREE.Color("#ffffff");
  private groundOffset: number | null = null;
  private probeTimer = 0;
  private raycaster = new THREE.Raycaster();
  private readonly down = new THREE.Vector3(0, -1, 0);
  private readonly origin = new THREE.Vector3();
  private attributions = "";
  private onLoadModel = (e: { scene?: THREE.Object3D }) => {
    e.scene?.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = false;
      node.receiveShadow = false;
      this.tintMaterial(node.material as THREE.Material | THREE.Material[]);
    });
  };
  private onLoadError = (e: { url?: string | URL }) => {
    // a failed root tileset (bad key, quota, network) → stay on the local map
    if (this.status !== "active" && String(e.url ?? "").includes("root.json")) this.status = "error";
  };

  constructor(
    apiKey: string,
    lat: number,
    lon: number,
    private camera: THREE.PerspectiveCamera,
    private renderer: THREE.WebGLRenderer,
    quality: Quality,
  ) {
    this.budget = TILES_BUDGET[quality];
    this.root.name = "google-3d-tiles";
    this.draco = new DRACOLoader().setDecoderPath(DRACO_DECODER);
    // `firstHitOnly` is honoured by TilesRenderer's raycast for fast ground probes
    Object.assign(this.raycaster, { firstHitOnly: true });

    const tiles = new TilesRenderer();
    tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: apiKey, autoRefreshToken: true, useRecommendedSettings: true }));
    tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: this.draco }));
    tiles.registerPlugin(new TileCompressionPlugin());
    tiles.registerPlugin(new UnloadTilesPlugin({ delay: 2000 }));
    // strict mobile memory caps (minimums first so min <= max always holds)
    tiles.lruCache.minSize = 120;
    tiles.lruCache.maxSize = LRU_MAX_TILES;
    tiles.lruCache.minBytesSize = 80 * 1024 * 1024;
    tiles.lruCache.maxBytesSize = LRU_MAX_BYTES;
    tiles.parseQueue.maxJobs = 1;
    tiles.addEventListener("load-model", this.onLoadModel as (e: unknown) => void);
    tiles.addEventListener("load-error", this.onLoadError as (e: unknown) => void);
    this.tiles = tiles;
    this.applyBudget();
    this.alignToOrigin(lat, lon);
    tiles.setCamera(camera);
    tiles.setResolutionFromRenderer(camera, renderer);
    this.root.add(tiles.group);
  }

  /**
   * ECEF → local ENU (east, up, south) so 1 unit = 1 m and the city origin
   * sits at (0, 0, 0). group.matrix = (ENU · B)⁻¹ with B: local → ENU axes.
   */
  private alignToOrigin(lat: number, lon: number) {
    const enu = new THREE.Matrix4();
    this.tiles.ellipsoid.getEastNorthUpFrame(THREE.MathUtils.degToRad(lat), THREE.MathUtils.degToRad(lon), 0, enu);
    // columns: local +X → east, local +Y → up, local +Z → south (-north)
    const localToEnu = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
    const group = this.tiles.group;
    group.matrix.copy(enu.multiply(localToEnu)).invert();
    group.matrix.decompose(group.position, group.quaternion, group.scale);
    group.updateMatrixWorld(true);
  }

  private applyBudget() {
    this.tiles.errorTarget = this.budget.errorTarget;
    this.tiles.downloadQueue.maxJobsPerOrigin = this.budget.downloads;
  }

  setQuality(q: Quality) {
    this.budget = TILES_BUDGET[q];
    this.applyBudget();
  }

  private tintMaterial(mat: THREE.Material | THREE.Material[]) {
    for (const m of Array.isArray(mat) ? mat : [mat]) {
      const basic = m as THREE.MeshBasicMaterial;
      if (basic.color) basic.color.copy(this.tint);
      if ("fog" in basic) basic.fog = true;
    }
  }

  setTimeOfDay(tod: TimeOfDay) {
    this.tint.set(TOD_TINT[tod]);
    this.tiles.group.traverse((node) => {
      if (node instanceof THREE.Mesh) this.tintMaterial(node.material as THREE.Material | THREE.Material[]);
    });
  }

  /** lowest of a few downward probes ≈ road surface (ignores roofs & trees) */
  private probeGround(x: number, z: number): number | null {
    let best: number | null = null;
    for (const [ox, oz] of [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]] as const) {
      this.origin.set(x + ox, 2500, z + oz);
      this.raycaster.set(this.origin, this.down);
      this.raycaster.far = 6000;
      const hit = this.raycaster.intersectObject(this.tiles.group, true)[0];
      if (!hit) continue;
      // undo the current offset: measure in tileset space
      const y = hit.point.y - this.root.position.y;
      if (best === null || y < best) best = y;
    }
    return best;
  }

  /** call once per rendered frame with the player position */
  update(dt: number, focusX: number, focusZ: number) {
    if (this.status === "error") return;
    this.frame++;
    if (this.frame % this.budget.updateEvery === 0) {
      this.camera.updateMatrixWorld();
      this.tiles.setResolutionFromRenderer(this.camera, this.renderer);
      this.tiles.update();
    }
    this.probeTimer -= dt;
    if (this.probeTimer <= 0) {
      this.probeTimer = 0.4;
      const g = this.probeGround(focusX, focusZ);
      if (g !== null) {
        // first hit snaps; later hits glide so hills never pop
        this.groundOffset = this.groundOffset === null ? g : this.groundOffset + THREE.MathUtils.clamp(g - this.groundOffset, -1.5, 1.5);
        this.root.position.y = -this.groundOffset + 0.02;
        this.root.updateMatrixWorld(true);
        this.status = "active";
      }
      const list = this.tiles.getAttributions();
      this.attributions = list
        .filter((a) => a.type === "string")
        .map((a) => String(a.value))
        .join(" · ");
    }
  }

  get attribution(): string {
    return this.attributions || "Google";
  }

  dispose() {
    this.root.remove(this.tiles.group);
    this.tiles.dispose();
    this.draco.dispose();
  }
}
