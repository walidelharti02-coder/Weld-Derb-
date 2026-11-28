import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";

const loader = new GLTFLoader();
const cache = new Map<string, { source: Promise<THREE.Group>; refs: number }>();

// Each instance owns its transforms. Geometry, materials and the palette atlas
// stay shared until the last owner (including an in-flight load) releases them.
export function acquireModel(path: string, ready: (scene: THREE.Group, size: THREE.Vector3) => void) {
  let entry = cache.get(path);
  if (!entry) {
    const source = loader.loadAsync(path).then(({ scene }) => {
      const materials = new Map<THREE.Material, THREE.MeshPhysicalMaterial>();
      scene.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        const original = node.material as THREE.MeshStandardMaterial;
        let material = materials.get(original);
        if (!material) {
          material = new THREE.MeshPhysicalMaterial({ map: original.map, color: original.color,
            roughness: 0.46, clearcoat: path.includes("/vehicles/") ? 0.85 : 0.1, clearcoatRoughness: 0.24 });
          const building = path.match(/building-([a-n])\.glb$/);
          if (building) {
            const plaster = ["#e2a05c", "#d57c60", "#eed4aa", "#fff3de"];
            material.color.set(plaster[(building[1].charCodeAt(0) - 97) % plaster.length]);
          }
          if (path.includes("/vehicles/")) {
            const taxi = path.endsWith("/taxi.glb");
            material.customProgramCacheKey = () => taxi ? "taxi-palette" : "traffic-palette";
            material.onBeforeCompile = shader => {
              // Glass occupies the blue-white strip in the Kenney vehicle atlas.
              shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
                #include <map_fragment>
                bool glass = diffuseColor.b > 0.98 && diffuseColor.b > diffuseColor.g && diffuseColor.g > diffuseColor.r;
                if (glass) diffuseColor.rgb = vec3(0.008, 0.015, 0.021);
                ${taxi ? "if (diffuseColor.r > 0.3 && diffuseColor.g > diffuseColor.b * 1.6 && diffuseColor.r > diffuseColor.g) diffuseColor.rgb = vec3(0.578,0.013,0.013);" : ""}
              `).replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nif (glass) roughnessFactor = 0.08;");
            };
          }
          materials.set(original, material);
        }
        node.material = material;
      });
      materials.forEach((_, original) => original.dispose());
      return scene;
    });
    entry = { source, refs: 0 };
    cache.set(path, entry);
  }
  entry.refs++;
  let active = true;
  entry.source.then(source => {
    if (!active) return;
    const model = clone(source) as THREE.Group;
    const bounds = new THREE.Box3().setFromObject(model);
    const center = bounds.getCenter(new THREE.Vector3());
    model.position.set(-center.x, -bounds.min.y, -center.z);
    const group = new THREE.Group();
    group.add(model);
    ready(group, bounds.getSize(new THREE.Vector3()));
  }).catch(() => { /* The procedural mesh remains visible when an asset is unavailable. */ });
  return () => {
    if (!active) return;
    active = false;
    if (--entry.refs) return;
    cache.delete(path);
    entry.source.then(scene => {
      const resources = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture>();
      scene.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        resources.add(node.geometry);
        resources.add(node.material);
        if (node.material.map) resources.add(node.material.map);
      });
      resources.forEach(resource => resource.dispose());
    }).catch(() => {});
  };
}
