import * as THREE from "three";
import type { Vec2 } from "../map/types";

// Atlantic ocean: three independently travelling normal layers (long swell,
// cross-chop, fine shimmer) perturb the reflected PMREM sky; a grazing-angle
// blend melts the far water into the fog/horizon colour so the sea meets the
// sky without a seam. Standard lighting chunks keep time-of-day fog/exposure.
export function createOcean(normalMap: THREE.Texture) {
  const time = { value: 0 };
  const material = new THREE.MeshStandardMaterial({
    color: "#159db2", normalMap, roughness: 0.1, metalness: 0.24,
    normalScale: new THREE.Vector2(0.62, 0.62),
  });
  material.customProgramCacheKey = () => "ocean-v2";
  material.onBeforeCompile = shader => {
    shader.uniforms.waveTime = time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vOceanWorld;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvOceanWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = "uniform float waveTime;\nvarying vec3 vOceanWorld;\n" + shader.fragmentShader.replace(
      "#include <normal_fragment_maps>",
      `vec2 flow = vec2(waveTime * 0.019, waveTime * 0.012);
       vec3 swell = texture2D(normalMap, vNormalMapUv * 0.55 + flow * 0.6).xyz * 2.0 - 1.0;
       vec3 chop = texture2D(normalMap, vNormalMapUv.yx * 2.3 - flow * 1.4).xyz * 2.0 - 1.0;
       vec3 shimmer = texture2D(normalMap, vNormalMapUv * 6.1 + vec2(-flow.y, flow.x) * 3.0).xyz * 2.0 - 1.0;
       vec2 waves = swell.xy + chop.yx * 0.45 + shimmer.xy * 0.22;
       normal = normalize(tbn * vec3(waves * normalScale, 1.0));`
    ).replace("#include <opaque_fragment>", `
      // Teal subsurface scattering remains visible between sky highlights.
      float daylight = clamp(dot(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, vec3(0.25, 0.55, 0.20)), 0.0, 1.0);
      outgoingLight = outgoingLight * vec3(0.63, 0.93, 1.0) + vec3(0.0, 0.16, 0.20) * daylight;
      #ifdef USE_FOG
        // grazing angles → horizon haze, so far water dissolves into the sky
        vec3 oceanView = normalize(cameraPosition - vOceanWorld);
        float horizon = pow(1.0 - clamp(oceanView.y, 0.0, 1.0), 6.0);
        outgoingLight = mix(outgoingLight, fogColor, horizon * 0.65);
      #endif
      #include <opaque_fragment>
    `);
  };
  return { material, time };
}

// ---------------------------------------------------------------- shore foam

const foamVertex = /* glsl */ `
  #include <fog_pars_vertex>
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const foamFragment = /* glsl */ `
  #include <common>
  #include <fog_pars_fragment>
  uniform float time;
  uniform vec3 foamColor;
  uniform float intensity;
  varying vec2 vUv;
  float fh(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float fn(vec2 p) {
    vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(fh(i), fh(i + vec2(1.0, 0.0)), u.x), mix(fh(i + vec2(0.0, 1.0)), fh(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  void main() {
    // vUv.x: 0 at the waterline → 1 offshore; vUv.y: metres along the coast / 20
    float d = vUv.x;
    float broken = fn(vec2(vUv.y * 9.0, d * 5.0 - time * 0.6)) * 0.6 + fn(vec2(vUv.y * 31.0, d * 13.0 + time * 0.4)) * 0.4;
    // wash lines rolling toward the beach
    float wave = sin(d * 18.0 + time * 1.7 + broken * 3.0);
    float lines = smoothstep(0.6, 0.95, wave) * (1.0 - d);
    float edge = (1.0 - smoothstep(0.0, 0.28, d)) * (0.55 + 0.45 * broken);
    float a = clamp(edge + lines * broken, 0.0, 1.0) * intensity;
    if (a < 0.01) discard;
    gl_FragColor = vec4(foamColor, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

/** foam band along the waterline of the sea polygon (only edges inside the city) */
export function createShoreFoam(
  sea: Vec2[],
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
  isSea: (x: number, z: number) => boolean,
) {
  const time = { value: 0 };
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const pad = 400;
  const inside = (p: Vec2) => p.x > bounds.minX - pad && p.x < bounds.maxX + pad && p.z > bounds.minZ - pad && p.z < bounds.maxZ + pad;
  const width = 18;
  for (let i = 0; i < sea.length; i++) {
    const a = sea[i];
    const b = sea[(i + 1) % sea.length];
    if (!inside(a) || !inside(b)) continue;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1) continue;
    const tx = (b.x - a.x) / len;
    const tz = (b.z - a.z) / len;
    // seaward normal
    let nx = -tz;
    let nz = tx;
    if (!isSea((a.x + b.x) / 2 + nx * 8, (a.z + b.z) / 2 + nz * 8)) {
      nx = -nx;
      nz = -nz;
    }
    const steps = Math.max(1, Math.ceil(len / 12));
    const base = pos.length / 3;
    for (let k = 0; k <= steps; k++) {
      const f = k / steps;
      const x = a.x + (b.x - a.x) * f;
      const z = a.z + (b.z - a.z) * f;
      const v = (len * f) / 20;
      pos.push(x - nx * 1.5, 0.16, z - nz * 1.5, x + nx * width, 0.16, z + nz * width);
      uv.push(0, v, 1, v);
    }
    for (let k = 0; k < steps; k++) {
      const s = base + k * 2;
      idx.push(s, s + 1, s + 2, s + 1, s + 3, s + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(idx);
  geometry.computeBoundingSphere();
  const material = new THREE.ShaderMaterial({
    vertexShader: foamVertex,
    fragmentShader: foamFragment,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      { time: { value: 0 }, foamColor: { value: new THREE.Color("#f4f8f6") }, intensity: { value: 0.85 } },
    ]),
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  // keep the shared time object in sync with the merged (cloned) uniform
  material.uniforms.time = time;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 2;
  return { mesh, time, material, geometry, empty: idx.length === 0 };
}
