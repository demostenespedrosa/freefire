import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export const SUN_DIRECTION = new THREE.Vector3(120, 155, 88).normalize();

// 1. Procedural HDR Sky + Sun + Ocean PMREM Environment Map (Fast once-at-startup IBL!)
export function createHDRSkyEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(50, 24, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        sunDir: { value: SUN_DIRECTION.clone() },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 sunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float y = d.y;
          vec3 zenith = vec3(0.14, 0.44, 0.95);
          vec3 horizon = vec3(0.82, 0.94, 1.08);
          vec3 warmH = vec3(1.35, 1.02, 0.72);
          vec3 ground = vec3(0.28, 0.42, 0.32);
          vec3 ocean = vec3(0.12, 0.36, 0.54);

          vec3 col;
          if (y >= 0.0) {
            col = mix(horizon, zenith, pow(clamp(y, 0.0, 1.0), 0.52));
            float sunH = pow(max(dot(d, sunDir), 0.0), 5.0);
            col = mix(col, warmH, sunH * 0.52 * (1.0 - smoothstep(0.0, 0.5, y)));
          } else {
            col = mix(ocean, ground, smoothstep(-0.05, -0.5, y));
          }

          float sDot = max(dot(d, sunDir), 0.0);
          col += vec3(1.6, 1.3, 0.95) * pow(sDot, 20.0);
          col += vec3(15.0, 13.0, 10.2) * smoothstep(0.993, 0.999, sDot);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    })
  );
  envScene.add(skyDome);

  const envRT = pmrem.fromScene(envScene, 0.015);
  pmrem.dispose();
  return envRT.texture;
}

// 2. Fast Raytraced-Look Fresnel Ocean Shader (3 analytical wave octaves)
export function createRaytracedOcean() {
  const geo = new THREE.PlaneGeometry(1600, 1600, 1, 1);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIRECTION.clone() },
      uFogColor: { value: new THREE.Color(0x9fd4f5) },
      uFogDensity: { value: 0.0018 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorldPos;

      vec2 waveSlope(vec2 p, float t) {
        vec2 slope = vec2(0.0);
        float a1 = dot(p, vec2(0.14, 0.09)) + t * 1.15;
        slope += vec2(0.14, 0.09) * cos(a1) * 0.14;

        float a2 = dot(p, vec2(-0.11, 0.18)) + t * 1.55;
        slope += vec2(-0.11, 0.18) * cos(a2) * 0.10;

        float a3 = dot(p, vec2(0.36, -0.28)) + t * 2.25;
        slope += vec2(0.36, -0.28) * cos(a3) * 0.05;
        return slope;
      }

      vec3 sampleSkyReflection(vec3 R) {
        float h = clamp(R.y, 0.0, 1.0);
        vec3 sky = mix(vec3(0.64, 0.86, 0.99), vec3(0.11, 0.38, 0.80), pow(h, 0.55));
        float sunGlow = pow(max(dot(R, uSunDir), 0.0), 16.0);
        return sky + vec3(1.0, 0.86, 0.62) * sunGlow * 0.55;
      }

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        float camDist = length(cameraPosition - vWorldPos);

        float detailFade = 1.0 / (1.0 + camDist * 0.005);
        vec2 sl = waveSlope(vWorldPos.xz, uTime) * detailFade;
        vec3 N = normalize(vec3(-sl.x, 1.0, -sl.y));

        float NdotV = max(dot(N, V), 0.001);
        float fresnel = 0.04 + 0.96 * pow(1.0 - NdotV, 4.4);

        float islandDist = length(vWorldPos.xz);
        float shallowFactor = 1.0 - smoothstep(182.0, 260.0, islandDist);
        vec3 waterCol = mix(vec3(0.018, 0.14, 0.28), vec3(0.04, 0.44, 0.51), shallowFactor);

        vec3 R = reflect(-V, N);
        vec3 skyRefl = sampleSkyReflection(R);

        vec3 H = normalize(uSunDir + V);
        float NdotH = max(dot(N, H), 0.0);
        float spec = pow(NdotH, 320.0) * 4.2 + pow(NdotH, 32.0) * 0.32;
        vec3 color = mix(waterCol, skyRefl, clamp(fresnel * 0.86, 0.08, 0.92)) + vec3(1.0, 0.94, 0.82) * spec;

        float shoreWave = sin(islandDist * 0.55 - uTime * 2.4 + sl.x * 5.0) * 0.5 + 0.5;
        float shoreBand = (1.0 - smoothstep(186.0, 208.0, islandDist)) * smoothstep(172.0, 188.0, islandDist);
        float foam = smoothstep(0.45, 0.88, shoreWave * shoreBand * 1.65);
        color = mix(color, vec3(0.92, 0.97, 1.0), foam * 0.72);

        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * camDist * camDist);
        color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = -0.52;
  return { mesh, material: mat };
}

const CinematicRTFinishShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
    uSharpness: { value: 0.24 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uSharpness;
    varying vec2 vUv;

    void main() {
      vec2 texel = 1.0 / uResolution;
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb;
      vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb;
      vec3 e = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb;
      vec3 w = texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb;

      vec3 blur = (n + s + e + w) * 0.25;
      vec3 col = c + (c - blur) * uSharpness;
      vec2 dist = vUv - 0.5;
      col *= 1.0 - dot(dist, dist) * 0.18;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

// 3. Adaptive Pipeline: Lightweight 60 FPS on ANY PC by default ('medium'), with 'high' & 'ultra' options
export function createRaytracingComposer(renderer, scene, camera, onQualityChange = null) {
  let quality = 'medium';
  let composer = null;
  let gtaoPass = null;
  let bloomPass = null;
  let finishPass = null;

  function ensureComposer() {
    if (composer) return;
    const width = window.innerWidth;
    const height = window.innerHeight;
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));

    gtaoPass = new GTAOPass(
      scene,
      camera,
      Math.max(320, Math.floor(width * 0.5)),
      Math.max(180, Math.floor(height * 0.5))
    );
    gtaoPass.output = GTAOPass.OUTPUT.Default;
    gtaoPass.blendIntensity = 0.58;
    gtaoPass.updateGtaoMaterial({
      radius: 0.42,
      distanceExponent: 1.7,
      thickness: 1.0,
      scale: 1.1,
      samples: 6,
      distanceFallOff: 0.9,
    });
    gtaoPass.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 3,
      radiusExponent: 1,
      rings: 2,
      samples: 6,
    });
    composer.addPass(gtaoPass);

    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.floor(width * 0.5), Math.floor(height * 0.5)),
      0.32,
      0.45,
      0.92
    );
    composer.addPass(bloomPass);

    finishPass = new ShaderPass(CinematicRTFinishShader);
    composer.addPass(finishPass);
    composer.addPass(new OutputPass());
  }

  function setSize(w, h) {
    if (!composer) return;
    composer.setSize(w, h);
    gtaoPass.setSize(Math.max(320, Math.floor(w * 0.5)), Math.max(180, Math.floor(h * 0.5)));
    bloomPass.setSize(Math.floor(w * 0.5), Math.floor(h * 0.5));
    finishPass.uniforms.uResolution.value.set(w, h);
  }

  function setQuality(level) {
    quality = level;
    if (level === 'ultra') {
      ensureComposer();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.35));
      renderer.shadowMap.enabled = true;
      gtaoPass.enabled = true;
      bloomPass.enabled = true;
      finishPass.enabled = true;
      setSize(window.innerWidth, window.innerHeight);
    } else if (level === 'high') {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.15));
      renderer.shadowMap.enabled = true;
    } else {
      renderer.setPixelRatio(1);
      renderer.shadowMap.enabled = false;
    }
    renderer.setSize(window.innerWidth, window.innerHeight);
    if (onQualityChange) onQualityChange(level);
  }

  function render() {
    if (quality === 'ultra') {
      ensureComposer();
      gtaoPass.gtaoMaterial.uniforms.cameraProjectionMatrix.value.copy(camera.projectionMatrix);
      gtaoPass.gtaoMaterial.uniforms.cameraProjectionMatrixInverse.value.copy(camera.projectionMatrixInverse);
      gtaoPass.pdMaterial.uniforms.cameraProjectionMatrixInverse.value.copy(camera.projectionMatrixInverse);
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  }

  setQuality('medium');

  return {
    setSize,
    setQuality,
    render,
    syncCamera: () => {},
  };
}
