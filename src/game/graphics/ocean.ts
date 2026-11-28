import * as THREE from "three";

// Two independently travelling normal fields perturb the reflected PMREM sky.
// Keeping the standard lighting chunks also preserves time-of-day fog and exposure.
export function createOcean(normalMap: THREE.Texture) {
  const time = { value: 0 };
  const material = new THREE.MeshStandardMaterial({
    color: "#159db2", normalMap, roughness: 0.12, metalness: 0.24,
    normalScale: new THREE.Vector2(0.62, 0.62),
  });
  material.onBeforeCompile = shader => {
    shader.uniforms.waveTime = time;
    shader.fragmentShader = "uniform float waveTime;\n" + shader.fragmentShader.replace(
      "#include <normal_fragment_maps>",
      `vec2 flow = vec2(waveTime * 0.019, waveTime * 0.012);
       vec3 swell = texture2D(normalMap, vNormalMapUv + flow).xyz * 2.0 - 1.0;
       vec3 ripple = texture2D(normalMap, vNormalMapUv.yx * 2.3 - flow).xyz * 2.0 - 1.0;
       normal = normalize(tbn * vec3((swell.xy + ripple.yx * 0.42) * normalScale, 1.0));`
    ).replace("#include <opaque_fragment>", `
      // Teal subsurface scattering remains visible between sky highlights.
      float daylight = clamp(dot(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, vec3(0.25, 0.55, 0.20)), 0.0, 1.0);
      outgoingLight = outgoingLight * vec3(0.63, 0.93, 1.0) + vec3(0.0, 0.16, 0.20) * daylight;
      #include <opaque_fragment>
    `);
  };
  return { material, time };
}
