import * as THREE from "three";

// Two independently travelling normal fields perturb the reflected PMREM sky.
// Keeping the standard lighting chunks also preserves time-of-day fog and exposure.
export function createOcean(normalMap: THREE.Texture) {
  const time = { value: 0 };
  const material = new THREE.MeshStandardMaterial({
    color: "#17647a", normalMap, roughness: 0.16, metalness: 0.32,
    normalScale: new THREE.Vector2(0.48, 0.48),
  });
  material.onBeforeCompile = shader => {
    shader.uniforms.waveTime = time;
    shader.fragmentShader = "uniform float waveTime;\n" + shader.fragmentShader.replace(
      "#include <normal_fragment_maps>",
      `vec2 flow = vec2(waveTime * 0.019, waveTime * 0.012);
       vec3 swell = texture2D(normalMap, vNormalMapUv + flow).xyz * 2.0 - 1.0;
       vec3 ripple = texture2D(normalMap, vNormalMapUv.yx * 2.3 - flow).xyz * 2.0 - 1.0;
       normal = normalize(tbn * vec3((swell.xy + ripple.yx * 0.42) * normalScale, 1.0));`
    );
  };
  return { material, time };
}
