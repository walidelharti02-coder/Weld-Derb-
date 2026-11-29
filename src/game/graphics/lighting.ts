// Moroccan golden-hour lighting rig: physical Sky shader, sun/moon shadows,
// sky-derived PMREM environment map, warm FogExp2 haze, night stars.

import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";

export type TimeOfDay = "golden" | "rain" | "night" | "midday";
export type Quality = "Ultra" | "High" | "Medium";

export interface QualityProfile {
  pixelRatioCap: number;
  shadowMapSize: number;
  shadows: boolean;
  bloomDefault: boolean;
  traffic: number;
  decorDensity: number;
  textureScale: number;
  maxBuildings: number;
  shadowRange: number;
}

export const QUALITY: Record<Quality, QualityProfile> = {
  Ultra: { pixelRatioCap: 2, shadowMapSize: 2048, shadows: true, bloomDefault: true, traffic: 26, decorDensity: 1, textureScale: 1, maxBuildings: 6000, shadowRange: 110 },
  High: { pixelRatioCap: 1.5, shadowMapSize: 1024, shadows: true, bloomDefault: false, traffic: 8, decorDensity: 0.7, textureScale: 1, maxBuildings: 4200, shadowRange: 40 },
  Medium: { pixelRatioCap: 1, shadowMapSize: 512, shadows: false, bloomDefault: false, traffic: 6, decorDensity: 0.4, textureScale: 0.5, maxBuildings: 2400, shadowRange: 60 },
};

interface TodPreset {
  elevation: number;
  azimuth: number;
  turbidity: number;
  rayleigh: number;
  mie: number;
  mieG: number;
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  fogColor: string;
  fogDensity: number;
  exposure: number;
  envIntensity: number;
  /** multiplier applied to emissive "night" materials (windows, signs, lamps) */
  emissive: number;
  lamps: number;
  headlights: number;
  stars: number;
}

export const TOD: Record<TimeOfDay, TodPreset> = {
  rain: {
    elevation: 25, azimuth: 230, turbidity: 14, rayleigh: 0.6, mie: 0.02, mieG: 0.8,
    sunColor: "#b7cbd9", sunIntensity: 0.8, hemiSky: "#b6c5d0", hemiGround: "#39434d", hemiIntensity: 1.3,
    fogColor: "#8599a7", fogDensity: 0.0025, exposure: 0.77, envIntensity: 1.2, emissive: 0.5, lamps: 0.7, headlights: 0.8, stars: 0,
  },
  golden: {
    elevation: 4.5, azimuth: 250, turbidity: 9, rayleigh: 2.6, mie: 0.012, mieG: 0.86,
    sunColor: "#ffb36b", sunIntensity: 3.2, hemiSky: "#ffd2a1", hemiGround: "#6b4a33", hemiIntensity: 0.9,
    fogColor: "#d9a47a", fogDensity: 0.0007, exposure: 0.62, envIntensity: 0.9, emissive: 0.55, lamps: 0.6, headlights: 0.4, stars: 0,
  },
  night: {
    elevation: -6, azimuth: 250, turbidity: 2, rayleigh: 0.4, mie: 0.004, mieG: 0.8,
    sunColor: "#8fa8ff", sunIntensity: 0.35, hemiSky: "#2a3b6b", hemiGround: "#120d12", hemiIntensity: 0.8,
    fogColor: "#141a2e", fogDensity: 0.0011, exposure: 0.95, envIntensity: 0.3, emissive: 1.6, lamps: 1.4, headlights: 1, stars: 1,
  },
  midday: {
    elevation: 62, azimuth: 180, turbidity: 4, rayleigh: 1.1, mie: 0.004, mieG: 0.8,
    sunColor: "#fff4e0", sunIntensity: 3.6, hemiSky: "#bcd7ff", hemiGround: "#8a7356", hemiIntensity: 1.1,
    fogColor: "#c9d6df", fogDensity: 0.0005, exposure: 0.5, envIntensity: 1, emissive: 0.08, lamps: 0, headlights: 0, stars: 0,
  },
};

export interface LightingRig {
  sky: Sky;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  stars: THREE.Points;
  sunDir: THREE.Vector3;
  current: TimeOfDay;
  preset: TodPreset;
  apply: (tod: TimeOfDay) => void;
  setShadowQuality: (q: QualityProfile) => void;
  follow: (target: THREE.Vector3, camera: THREE.Camera) => void;
  dispose: () => void;
}

export function createLighting(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  quality: QualityProfile,
): LightingRig {
  const sky = new Sky();
  sky.scale.setScalar(8000);
  sky.renderOrder = -10;
  const skyMat = sky.material as THREE.ShaderMaterial;
  skyMat.depthWrite = false;
  scene.add(sky);

  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.castShadow = quality.shadows;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  scene.add(hemi);

  // stars (visible at night)
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(1500 * 3);
  for (let i = 0; i < 1500; i++) {
    const u = Math.random() * Math.PI * 2;
    const v = Math.acos(Math.random() * 0.95);
    const r = 3500;
    starPos[i * 3] = Math.sin(v) * Math.cos(u) * r;
    starPos[i * 3 + 1] = Math.cos(v) * r;
    starPos[i * 3 + 2] = Math.sin(v) * Math.sin(u) * r;
  }
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.4, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
  const stars = new THREE.Points(starGeo, starMat);
  stars.renderOrder = -9;
  scene.add(stars);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(1000);
  envScene.add(envSky);
  let envRT: THREE.WebGLRenderTarget | null = null;
  const sunDir = new THREE.Vector3();

  const right = new THREE.Vector3(), up = new THREE.Vector3(), lightAxis = new THREE.Vector3();
  const rig: LightingRig = {
    sky,
    sun,
    hemi,
    stars,
    sunDir,
    current: "golden",
    preset: TOD.golden,
    apply: (tod) => {
      const p = TOD[tod];
      rig.current = tod;
      rig.preset = p;
      const phi = THREE.MathUtils.degToRad(90 - p.elevation);
      const theta = THREE.MathUtils.degToRad(p.azimuth);
      sunDir.setFromSphericalCoords(1, phi, theta);
      for (const s of [sky, envSky]) {
        const u = (s.material as THREE.ShaderMaterial).uniforms;
        u.turbidity.value = p.turbidity;
        u.rayleigh.value = p.rayleigh;
        u.mieCoefficient.value = p.mie;
        u.mieDirectionalG.value = p.mieG;
        (u.sunPosition.value as THREE.Vector3).copy(sunDir);
      }
      // directional light: sun, or a cool moon at night
      if (tod === "night") {
        const moon = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(50), THREE.MathUtils.degToRad(120));
        sun.userData.dir = moon;
      } else sun.userData.dir = sunDir.clone();
      sun.color.set(p.sunColor);
      sun.intensity = p.sunIntensity;
      hemi.color.set(p.hemiSky);
      hemi.groundColor.set(p.hemiGround);
      hemi.intensity = p.hemiIntensity;
      scene.fog = new THREE.FogExp2(new THREE.Color(p.fogColor).getHex(), p.fogDensity);
      scene.background = tod === "night" ? new THREE.Color("#070a16") : null;
      sky.visible = tod !== "night";
      starMat.opacity = p.stars;
      stars.visible = p.stars > 0;
      renderer.toneMappingExposure = p.exposure;

      // environment from the sky (reflections on paint, glass, wet asphalt)
      if (envRT) envRT.dispose();
      if (tod === "night") {
        const nightEnv = new THREE.Scene();
        nightEnv.background = new THREE.Color("#0b1022");
        const neon = new THREE.Mesh(
          new THREE.SphereGeometry(10, 16, 8),
          new THREE.MeshBasicMaterial({ color: "#4a2412", side: THREE.BackSide }),
        );
        neon.scale.set(1, 0.08, 1);
        neon.position.y = -0.4;
        nightEnv.add(neon);
        envRT = pmrem.fromScene(nightEnv, 0.04);
        neon.geometry.dispose();
        (neon.material as THREE.Material).dispose();
      } else {
        envRT = pmrem.fromScene(envScene);
      }
      scene.environment = envRT.texture;
      scene.environmentIntensity = p.envIntensity;
    },
    setShadowQuality: (q) => {
      sun.castShadow = q.shadows;
      sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
      const cam = sun.shadow.camera;
      cam.left = -q.shadowRange;
      cam.right = q.shadowRange;
      cam.top = q.shadowRange;
      cam.bottom = -q.shadowRange;
      cam.near = 1;
      cam.far = 900;
      cam.updateProjectionMatrix();
      if (sun.shadow.map) {
        sun.shadow.map.dispose();
        sun.shadow.map = null;
      }
    },
    follow: (target, camera) => {
      const dir = (sun.userData.dir as THREE.Vector3 | undefined) ?? sunDir;
      // snap to texel grid to avoid shimmering shadows
      const step = (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x;
      lightAxis.set(dir.x, Math.max(.1, dir.y), dir.z).normalize();
      right.set(lightAxis.z,0,-lightAxis.x).normalize();
      up.crossVectors(lightAxis,right);
      const h = target.dot(right), v = target.dot(up);
      sun.target.position.copy(target)
        .addScaledVector(right,Math.round(h/step)*step-h)
        .addScaledVector(up,Math.round(v/step)*step-v);
      sun.position.copy(sun.target.position).addScaledVector(lightAxis,400);
      sky.position.copy(camera.position);
      stars.position.copy(camera.position);
    },
    dispose: () => {
      envRT?.dispose();
      pmrem.dispose();
      starGeo.dispose();
      starMat.dispose();
      skyMat.dispose();
      sky.geometry.dispose();
      (envSky.material as THREE.Material).dispose();
      envSky.geometry.dispose();
    },
  };
  rig.setShadowQuality(quality);
  rig.apply("golden");
  return rig;
}
