// Wet-asphalt PBR upgrade (onBeforeCompile on the road MeshStandardMaterials).
//
//  • Procedural wetness mask in world space (puddles where it's drying, a full
//    film in the rain) — no texture decals.
//  • View-angle Fresnel: roughness collapses at grazing angles, so the low
//    golden-hour sun and the sky streak across the road like a mirror.
//  • Streetlight reflections: GGX lobes from the nearest lamp heads. At grazing
//    angles the half-vector lobe stretches into the long vertical streaks you
//    see on a wet Casablanca boulevard at night.

import * as THREE from "three";
import type { TimeOfDay } from "./lighting";

export const WET_LAMPS = 8;

export interface WetUniforms {
  wetness: { value: number };
  lampStrength: { value: number };
  lampColor: { value: THREE.Color };
  lampPos: { value: THREE.Vector3[] };
}

const WETNESS: Record<TimeOfDay, number> = { rain: 1, night: 0.55, golden: 0.4, midday: 0.08 };
const LAMP_STRENGTH: Record<TimeOfDay, number> = { rain: 0.7, night: 1, golden: 0.25, midday: 0 };

export function createWetUniforms(): WetUniforms {
  return {
    wetness: { value: 0.4 },
    lampStrength: { value: 0 },
    lampColor: { value: new THREE.Color("#ffc677") },
    lampPos: { value: Array.from({ length: WET_LAMPS }, () => new THREE.Vector3(0, -1e4, 0)) },
  };
}

export function setWetTimeOfDay(u: WetUniforms, tod: TimeOfDay) {
  u.wetness.value = WETNESS[tod];
  u.lampStrength.value = LAMP_STRENGTH[tod];
}

export function applyWetAsphalt(material: THREE.MeshStandardMaterial, u: WetUniforms) {
  material.customProgramCacheKey = () => "wet-asphalt-v1";
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWetWorld;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvWetWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
        varying vec3 vWetWorld;
        uniform float wetness;
        uniform float lampStrength;
        uniform vec3 lampColor;
        uniform vec3 lampPos[${WET_LAMPS}];
        float wetHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }
        float wetNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 s = f * f * (3.0 - 2.0 * f);
          return mix(mix(wetHash(i), wetHash(i + vec2(1.0, 0.0)), s.x), mix(wetHash(i + vec2(0.0, 1.0)), wetHash(i + vec2(1.0, 1.0)), s.x), s.y);
        }`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        /* glsl */ `#include <roughnessmap_fragment>
        float wetN = wetNoise(vWetWorld.xz * 0.07) * 0.62 + wetNoise(vWetWorld.xz * 0.29) * 0.38;
        float wetMask = clamp(wetness * 1.35 - (1.0 - wetN) * 0.95, 0.0, 1.0);
        vec3 wetV = normalize(cameraPosition - vWetWorld);
        float wetFres = pow(1.0 - clamp(wetV.y, 0.0, 1.0), 5.0);
        roughnessFactor = mix(roughnessFactor, mix(0.16, 0.035, wetFres), wetMask * (0.55 + 0.45 * wetFres));
        diffuseColor.rgb *= 1.0 - 0.5 * wetMask;`,
      )
      .replace(
        "#include <opaque_fragment>",
        /* glsl */ `
        if (lampStrength > 0.001 && wetMask > 0.001) {
          float a = max(0.04, roughnessFactor * roughnessFactor);
          float a2 = a * a;
          vec3 streaks = vec3(0.0);
          for (int i = 0; i < ${WET_LAMPS}; i++) {
            vec3 L = lampPos[i] - vWetWorld;
            float d2 = dot(L, L);
            vec3 h = normalize(L * inversesqrt(d2) + wetV);
            float nh = max(h.y, 0.0);
            float den = nh * nh * (a2 - 1.0) + 1.0;
            float D = a2 / (3.14159 * den * den);
            streaks += lampColor * D / (1.0 + d2 * 0.0035);
          }
          outgoingLight += streaks * lampStrength * wetMask * (0.12 + 0.88 * wetFres) * 0.035;
        }
        #include <opaque_fragment>`,
      );
  };
  material.needsUpdate = true;
}
