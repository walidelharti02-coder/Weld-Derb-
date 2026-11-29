import * as THREE from "three";

/** The beach ribbon runs from shallow water (u=0) to the promenade (u=1). */
export function createBeach() {
  const time = { value: 0 };
  const material = new THREE.MeshStandardMaterial({ roughness: 0.8 });
  material.onBeforeCompile = shader => {
    shader.uniforms.tideTime = time;
    shader.vertexShader = "varying vec2 beachUv;\n" + shader.vertexShader.replace("#include <uv_vertex>",
      "#include <uv_vertex>\nbeachUv = uv;");
    shader.fragmentShader = "varying vec2 beachUv; uniform float tideTime;\n" + shader.fragmentShader.replace("#include <color_fragment>", `
      #include <color_fragment>
      float u = beachUv.x;
      float along = beachUv.y;
      float swash = 0.22 + 0.055*sin(along*2.1-tideTime*1.1) + 0.025*sin(along*5.7+tideTime);
      float sand = smoothstep(swash-0.02,swash+0.02,u);
      vec3 shallows = mix(vec3(0.025,0.32,0.38),vec3(0.16,0.55,0.48),smoothstep(0.0,0.28,u));
      vec3 dunes = mix(vec3(0.44,0.29,0.15),vec3(0.88,0.68,0.39),smoothstep(0.3,0.72,u));
      float ridges = sin(u*80.0 + 1.8*sin(along*2.7));
      dunes *= 1.0 + 0.035*ridges/(1.0+fwidth(u)*80.0);
      float foam = (1.0-smoothstep(0.002,0.022,abs(u-swash))) * (0.68+0.25*sin(along*9.0+tideTime));
      diffuseColor.rgb = mix(mix(shallows,dunes,sand),vec3(0.92,0.97,0.94),foam);
    `);
  };
  return { material, time };
}
