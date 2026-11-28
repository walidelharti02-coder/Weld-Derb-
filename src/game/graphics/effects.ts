// Drift FX: ring-buffered skid marks & GPU smoke particles; mission
// checkpoint beacons; bloom post-processing composer.

import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

// ------------------------------------------------------------ skid marks

export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private readonly max: number;
  private readonly pos: Float32Array;
  private cursor = 0;
  private last: (THREE.Vector3 | null)[] = [];
  private geo: THREE.BufferGeometry;
  private mat: THREE.MeshBasicMaterial;

  constructor(max = 900) {
    this.max = max;
    this.pos = new Float32Array(max * 4 * 3);
    const idx: number[] = [];
    for (let i = 0; i < max; i++) {
      const k = i * 4;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setIndex(idx);
    this.mat = new THREE.MeshBasicMaterial({
      color: 0x0c0c0c,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -8,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /** add a mark segment for tyre `i`; pass null to lift the tyre */
  track(i: number, p: THREE.Vector3 | null, yaw: number, width = 0.22) {
    if (!p) {
      this.last[i] = null;
      return;
    }
    const prev = this.last[i];
    if (!prev) {
      this.last[i] = p.clone();
      return;
    }
    if (prev.distanceToSquared(p) < 0.16) return;
    const rx = -Math.cos(yaw) * width * 0.5;
    const rz = Math.sin(yaw) * width * 0.5;
    const k = this.cursor * 12;
    const y = 0.08;
    const a = this.pos;
    a[k] = prev.x - rx; a[k + 1] = y; a[k + 2] = prev.z - rz;
    a[k + 3] = prev.x + rx; a[k + 4] = y; a[k + 5] = prev.z + rz;
    a[k + 6] = p.x - rx; a[k + 7] = y; a[k + 8] = p.z - rz;
    a[k + 9] = p.x + rx; a[k + 10] = y; a[k + 11] = p.z + rz;
    this.cursor = (this.cursor + 1) % this.max;
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    prev.copy(p);
  }

  clear() {
    this.pos.fill(0);
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.last = [];
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

// ------------------------------------------------------------ smoke

export class SmokeSystem {
  readonly points: THREE.Points;
  private readonly max: number;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private cursor = 0;
  private geo: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;

  constructor(tex: THREE.Texture, max = 320) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aSize", new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aAlpha", new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, color: { value: new THREE.Color("#d8d4cc") }, scale: { value: 400 } },
      vertexShader: /* glsl */ `
        attribute float aSize; attribute float aAlpha; varying float vAlpha; uniform float scale;
        void main(){ vAlpha = aAlpha; vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_PointSize = aSize * scale / max(1.0, -mv.z); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map; uniform vec3 color; varying float vAlpha;
        void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(color, t.a * vAlpha); }`,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 7;
  }

  setViewportHeight(h: number) {
    this.mat.uniforms.scale.value = h * 0.6;
  }

  setColor(c: string) {
    (this.mat.uniforms.color.value as THREE.Color).set(c);
  }

  emit(x: number, y: number, z: number, vx: number, vz: number, strength: number) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    this.pos[i * 3] = x + (Math.random() - 0.5) * 0.4;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.4;
    this.vel[i * 3] = vx * 0.15 + (Math.random() - 0.5) * 1.2;
    this.vel[i * 3 + 1] = 0.6 + Math.random() * 0.8;
    this.vel[i * 3 + 2] = vz * 0.15 + (Math.random() - 0.5) * 1.2;
    this.life[i] = 1;
    this.size[i] = 0.8 + strength * 0.8;
    this.alpha[i] = 0.35 + strength * 0.3;
  }

  update(dt: number) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      this.life[i] -= dt * 0.55;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.vel[i * 3] *= 0.97;
      this.vel[i * 3 + 2] *= 0.97;
      this.size[i] += dt * 2.6;
      this.alpha[i] = Math.max(0, this.life[i]) * 0.5;
    }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

// ------------------------------------------------------------ checkpoint

export class CheckpointMarker {
  readonly group = new THREE.Group();
  private beamMat: THREE.MeshBasicMaterial;
  private ringMat: THREE.MeshBasicMaterial;
  private ring: THREE.Mesh;
  private geos: THREE.BufferGeometry[] = [];
  private tex: THREE.CanvasTexture;

  constructor() {
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 128;
    const g = c.getContext("2d");
    if (g) {
      const gr = g.createLinearGradient(0, 0, 0, 128);
      gr.addColorStop(0, "rgba(255,255,255,0)");
      gr.addColorStop(0.6, "rgba(255,255,255,0.45)");
      gr.addColorStop(1, "rgba(255,255,255,0.9)");
      g.fillStyle = gr;
      g.fillRect(0, 0, 4, 128);
    }
    this.tex = new THREE.CanvasTexture(c);
    this.beamMat = new THREE.MeshBasicMaterial({ map: this.tex, color: "#ffb02e", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.ringMat = new THREE.MeshBasicMaterial({ color: "#ffb02e", transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const beamGeo = new THREE.CylinderGeometry(6, 6, 70, 32, 1, true).translate(0, 35, 0);
    const ringGeo = new THREE.RingGeometry(5.2, 6.4, 48).rotateX(-Math.PI / 2);
    this.geos.push(beamGeo, ringGeo);
    const beam = new THREE.Mesh(beamGeo, this.beamMat);
    this.ring = new THREE.Mesh(ringGeo, this.ringMat);
    this.ring.position.y = 0.2;
    beam.renderOrder = 8;
    this.group.add(beam, this.ring);
    this.group.visible = false;
  }

  show(x: number, z: number, color: string) {
    this.group.position.set(x, 0, z);
    this.beamMat.color.set(color);
    this.ringMat.color.set(color);
    this.group.visible = true;
  }

  hide() {
    this.group.visible = false;
  }

  update(t: number) {
    if (!this.group.visible) return;
    this.ring.rotation.y = t * 1.5;
    const s = 1 + Math.sin(t * 4) * 0.06;
    this.ring.scale.set(s, 1, s);
  }

  dispose() {
    this.geos.forEach((g) => g.dispose());
    this.beamMat.dispose();
    this.ringMat.dispose();
    this.tex.dispose();
  }
}

// ------------------------------------------------------------ post FX

export class PostFX {
  composer: EffectComposer;
  bloom: UnrealBloomPass;
  enabled = true;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, w: number, h: number) {
    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.55, 0.45, 0.92);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  setSize(w: number, h: number, pr: number) {
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
  }

  setNight(night: boolean) {
    // day: only the sun disk & hot emissives bloom; night: neon signs, lamps, lights
    this.bloom.strength = night ? 0.8 : 0.22;
    this.bloom.threshold = night ? 0.75 : 1.6;
    this.bloom.radius = night ? 0.55 : 0.3;
  }

  render(dt: number) {
    this.composer.render(dt);
  }

  dispose() {
    this.bloom.dispose();
    this.composer.dispose();
  }
}
