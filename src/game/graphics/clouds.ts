// High-altitude layered procedural cloud dome. A single inside-out sphere that
// follows the camera; clouds are fbm noise projected onto a virtual plane,
// drift with the wind, catch golden/moon/midday light with a silver lining
// toward the sun, and fade into the horizon haze. One draw call, no textures.

import * as THREE from "three";
import type { TimeOfDay } from "./lighting";

interface CloudPreset {
  base: string;
  lit: string;
  rim: string;
  coverage: number;
  opacity: number;
  brightness: number;
}

const PRESETS: Record<TimeOfDay, CloudPreset> = {
  golden: { base: "#6e5866", lit: "#ffb066", rim: "#ffd59a", coverage: 0.5, opacity: 0.92, brightness: 2.4 },
  midday: { base: "#aebdd0", lit: "#ffffff", rim: "#ffffff", coverage: 0.56, opacity: 0.85, brightness: 3.4 },
  night: { base: "#0d1120", lit: "#56648c", rim: "#9fb2e0", coverage: 0.5, opacity: 0.75, brightness: 0.55 },
  rain: { base: "#4e5862", lit: "#a3adb5", rim: "#c7d0d6", coverage: 0.18, opacity: 0.97, brightness: 1.5 },
};

const vertexShader = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const fragmentShader = /* glsl */ `
  uniform float time;
  uniform vec3 sunDir;
  uniform vec3 baseColor;
  uniform vec3 litColor;
  uniform vec3 rimColor;
  uniform float coverage;
  uniform float opacity;
  uniform float brightness;
  uniform vec2 wind;
  varying vec3 vDir;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < OCTAVES; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
    return v;
  }

  void main() {
    vec3 dir = normalize(vDir);
    if (dir.y < 0.01) discard;
    // project onto a cloud deck: low elevations stretch toward the horizon
    vec2 uv = dir.xz / (dir.y + 0.16) * 1.6;
    vec2 drift = wind * time;
    // two layers: big cumulus + fast high cirrus
    float big = fbm(uv + drift);
    float high = fbm(uv * 2.7 - drift * 1.8 + 3.1);
    float n = big * 0.78 + high * 0.22;
    float density = smoothstep(coverage, coverage + 0.32, n);
    if (density < 0.004) discard;
    // self-shadowing: sample toward the sun, thinner = more lit
    float toward = fbm(uv + drift + normalize(sunDir.xz + 1e-4) * 0.09);
    float lightAmt = clamp(1.0 - (toward - n) * 3.2 - density * 0.35, 0.0, 1.0);
    vec3 col = mix(baseColor, litColor, lightAmt);
    // silver lining & forward scattering near the sun
    float sunAmt = pow(max(dot(dir, normalize(sunDir)), 0.0), 10.0);
    col += rimColor * sunAmt * (1.0 - density) * 1.6;
    col *= brightness;
    float horizonFade = smoothstep(0.01, 0.2, dir.y);
    gl_FragColor = vec4(col, density * opacity * horizonFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class CloudDome {
  readonly mesh: THREE.Mesh;
  private material: THREE.ShaderMaterial;
  private geometry: THREE.SphereGeometry;
  private sunDir = new THREE.Vector3(0, 1, 0);

  constructor(octaves: number) {
    this.geometry = new THREE.SphereGeometry(1, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      defines: { OCTAVES: octaves },
      uniforms: {
        time: { value: 0 },
        sunDir: { value: this.sunDir },
        baseColor: { value: new THREE.Color() },
        litColor: { value: new THREE.Color() },
        rimColor: { value: new THREE.Color() },
        coverage: { value: 0.5 },
        opacity: { value: 0.9 },
        brightness: { value: 1 },
        wind: { value: new THREE.Vector2(0.012, 0.004) },
      },
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.renderOrder = -8;
    this.mesh.frustumCulled = false;
    this.mesh.name = "cloud-dome";
  }

  setOctaves(octaves: number) {
    if (this.material.defines.OCTAVES === octaves) return;
    this.material.defines.OCTAVES = octaves;
    this.material.needsUpdate = true;
  }

  apply(tod: TimeOfDay, lightDir: THREE.Vector3) {
    const p = PRESETS[tod];
    const u = this.material.uniforms;
    (u.baseColor.value as THREE.Color).set(p.base);
    (u.litColor.value as THREE.Color).set(p.lit);
    (u.rimColor.value as THREE.Color).set(p.rim);
    u.coverage.value = p.coverage;
    u.opacity.value = p.opacity;
    u.brightness.value = p.brightness;
    this.sunDir.copy(lightDir).normalize();
    (u.wind.value as THREE.Vector2).set(tod === "rain" ? 0.03 : 0.012, tod === "rain" ? 0.012 : 0.004);
  }

  update(t: number, camera: THREE.Camera, radius: number) {
    this.material.uniforms.time.value = t;
    this.mesh.position.copy(camera.position);
    this.mesh.scale.setScalar(radius);
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
