import * as THREE from 'three';
import { SeededRNG } from '../rng.ts';

export interface DustFieldOptions {
  /** Number of macro volumetric dust wisps (default 44 — low overdraw for potato GPUs). */
  wispCount?: number;
  /** Number of fine sunlit micro-motes for close-up parallax (default 900). */
  moteCount?: number;
  /** Radius of the dust cloud volume in world units (default 340). */
  radius?: number;
  /** Base shadow tint of dust clouds (default '#1a2d36'). */
  shadowColor?: THREE.ColorRepresentation;
  /** Warm backlit / rim-scattered dust color (default '#d89b5c'). */
  litColor?: THREE.ColorRepresentation;
  /** Unit vector pointing toward the sector's primary star. */
  sunDir?: THREE.Vector3;
  /** Overall opacity multiplier (default 1.0). */
  density?: number;
}

export interface DustFieldHandle {
  group: THREE.Group;
  wispMaterial: THREE.ShaderMaterial;
  moteMaterial: THREE.ShaderMaterial;
  update: (timeSec: number, sunDir?: THREE.Vector3) => void;
  setDensity: (density: number) => void;
  dispose: () => void;
}

/**
 * Pre-bakes a 2x2 atlas of 4 distinct, fibrous procedural dust wisps ONCE on CPU
 * so runtime rendering is a single texture fetch per pixel (15x faster than live FBM).
 */
function createDustWispAtlas(seed: string): THREE.CanvasTexture {
  const size = 512;
  const cell = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(`DUST_ATLAS::${seed}`);

  ctx.clearRect(0, 0, size, size);

  for (let cy = 0; cy < 2; cy++) {
    for (let cx = 0; cx < 2; cx++) {
      const ox = cx * cell;
      const oy = cy * cell;
      const half = cell * 0.5;

      ctx.save();
      ctx.beginPath();
      ctx.rect(ox, oy, cell, cell);
      ctx.clip();

      // Layered off-center soft puffs to create organic fibrous cloud silhouettes
      for (let i = 0; i < 34; i++) {
        const ang = rng.range(0, Math.PI * 2);
        const dist = rng.range(0, half * 0.54);
        const px = ox + half + Math.cos(ang) * dist;
        const py = oy + half + Math.sin(ang) * dist;
        const r = rng.range(half * 0.22, half * 0.58) * (1 - dist / (half * 0.95));
        const a = rng.range(0.05, 0.14);

        const g = ctx.createRadialGradient(px, py, 0, px, py, Math.max(4, r));
        g.addColorStop(0, `rgba(255,255,255,${a.toFixed(3)})`);
        g.addColorStop(0.55, `rgba(215,215,215,${(a * 0.45).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(4, r), 0, Math.PI * 2);
        ctx.fill();
      }

      // Soft circular mask fade at cell edges so zero square borders ever appear
      ctx.globalCompositeOperation = 'destination-in';
      const mask = ctx.createRadialGradient(
        ox + half,
        oy + half,
        half * 0.15,
        ox + half,
        oy + half,
        half * 0.98,
      );
      mask.addColorStop(0, 'rgba(255,255,255,1)');
      mask.addColorStop(0.65, 'rgba(255,255,255,0.72)');
      mask.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = mask;
      ctx.fillRect(ox, oy, cell, cell);
      ctx.restore();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  return tex;
}

const WISP_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  attribute vec3 aOffset;
  attribute float aScale;
  attribute float aSeed;
  attribute float aSpin;

  varying vec2 vAtlasUv;
  varying float vViewDist;
  varying float vForwardScatter;

  uniform float uTime;
  uniform vec3 uSunDir;

  void main() {
    // Pick one of the 4 cells in the 2x2 pre-baked atlas
    float idx = floor(fract(aSeed * 7.13) * 4.0);
    vec2 cellOff = vec2(mod(idx, 2.0), floor(idx * 0.5)) * 0.5;
    vAtlasUv = cellOff + uv * 0.5;

    float angle = aSeed * 6.28318 + uTime * aSpin;
    float c = cos(angle);
    float s = sin(angle);
    vec2 rotPos = vec2(
      position.x * c - position.y * s,
      position.x * s + position.y * c
    ) * aScale;

    vec4 mvCenter = modelViewMatrix * vec4(aOffset, 1.0);
    mvCenter.xy += rotPos;

    vViewDist = -mvCenter.z;

    // Stronger forward-scattering rim toward the star vs. deep shadowed dust away from it!
    vec3 worldPos = (modelMatrix * vec4(aOffset, 1.0)).xyz;
    vec3 viewDir = normalize(worldPos - cameraPosition);
    float cosTheta = max(0.0, dot(viewDir, normalize(uSunDir)));
    vForwardScatter = pow(cosTheta, 4.0) * 1.35 + 0.10;

    gl_Position = projectionMatrix * mvCenter;
    #include <logdepthbuf_vertex>
  }
`;

const WISP_FRAG = /* glsl */ `
  precision mediump float;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  varying vec2 vAtlasUv;
  varying float vViewDist;
  varying float vForwardScatter;

  uniform sampler2D uAtlas;
  uniform vec3 uShadowColor;
  uniform vec3 uLitColor;
  uniform float uDensity;

  void main() {
    float cloud = texture2D(uAtlas, vAtlasUv).a;
    if (cloud < 0.01) discard;

    float nearFade = smoothstep(16.0, 68.0, vViewDist);
    float farFade = 1.0 - smoothstep(650.0, 1400.0, vViewDist);
    float alpha = cloud * nearFade * farFade * 0.50 * uDensity;
    if (alpha < 0.004) discard;

    // Deep dark silhouette when shadowed; blazing warm rim when backlit by the star!
    float rim = smoothstep(0.16, 0.82, cloud) * vForwardScatter;
    vec3 deepShadow = uShadowColor * 0.42;
    vec3 col = mix(deepShadow, uLitColor * 1.25, clamp(rim, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
    #include <logdepthbuf_fragment>
  }
`;

const MOTE_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  attribute float aSize;
  attribute float aSeed;

  varying float vAlpha;
  varying float vWarmth;

  uniform float uTime;
  uniform float uDensity;

  void main() {
    vec3 pos = position;
    pos.x += sin(uTime * 0.14 + aSeed * 19.0) * 2.0;
    pos.y += cos(uTime * 0.11 + aSeed * 31.0) * 1.4;
    pos.z += sin(uTime * 0.12 + aSeed * 43.0) * 2.0;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    float dist = max(1.0, -mvPos.z);

    float nearFade = smoothstep(2.5, 16.0, dist);
    float farFade = 1.0 - smoothstep(180.0, 400.0, dist);
    vAlpha = nearFade * farFade * (0.28 + 0.52 * fract(aSeed * 7.3)) * clamp(uDensity, 0.0, 2.0);
    vWarmth = fract(aSeed * 13.1);

    gl_PointSize = clamp((aSize * 240.0) / dist, 1.0, 6.0);
    gl_Position = projectionMatrix * mvPos;
    #include <logdepthbuf_vertex>
  }
`;

const MOTE_FRAG = /* glsl */ `
  precision mediump float;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  varying float vAlpha;
  varying float vWarmth;

  uniform vec3 uShadowColor;
  uniform vec3 uLitColor;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float d = dot(p, p);
    if (d > 1.0) discard;
    float soft = (1.0 - d) * (1.0 - d);
    vec3 col = mix(uShadowColor * 2.4 + vec3(0.25), uLitColor * 1.35, vWarmth);
    gl_FragColor = vec4(col, soft * vAlpha);
    #include <logdepthbuf_fragment>
  }
`;

/**
 * Potato-GPU-friendly local 3D cosmic dust cloud:
 * - Pre-baked 2x2 procedural wisp atlas (1 texture fetch/pixel, low overdraw)
 *   with directional sun forward-scattering and smooth near-camera fade.
 * - Sunlit drifting micro-motes for close-up ship parallax.
 */
export function createLocalDustField(
  seed: string,
  options: DustFieldOptions = {},
): DustFieldHandle {
  const rng = new SeededRNG(`DUST::${seed}`);
  const wispCount = options.wispCount ?? 44;
  const moteCount = options.moteCount ?? 900;
  const radius = options.radius ?? 340;
  const shadowColor = new THREE.Color(options.shadowColor ?? '#1a2d36');
  const litColor = new THREE.Color(options.litColor ?? '#d89b5c');
  const sunDir = (options.sunDir ?? new THREE.Vector3(-0.62, 0.34, -0.7)).clone().normalize();
  const density = options.density ?? 1.0;

  const group = new THREE.Group();
  const atlasTex = createDustWispAtlas(seed);

  const basePlane = new THREE.PlaneGeometry(1, 1);
  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.index = basePlane.index;
  instGeo.attributes.position = basePlane.attributes.position;
  instGeo.attributes.uv = basePlane.attributes.uv;
  instGeo.instanceCount = wispCount;

  const offsets = new Float32Array(wispCount * 3);
  const scales = new Float32Array(wispCount);
  const seeds = new Float32Array(wispCount);
  const spins = new Float32Array(wispCount);

  for (let i = 0; i < wispCount; i++) {
    const theta = rng.range(0, Math.PI * 2);
    const r = radius * Math.pow(rng.next(), 0.62);
    const y = (rng.next() - 0.5) * radius * 0.4;
    offsets[i * 3] = Math.cos(theta) * r;
    offsets[i * 3 + 1] = y;
    offsets[i * 3 + 2] = Math.sin(theta) * r;
    scales[i] = rng.range(80, 210);
    seeds[i] = rng.next();
    spins[i] = rng.range(-0.015, 0.015);
  }

  instGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
  instGeo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 1));
  instGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  instGeo.setAttribute('aSpin', new THREE.InstancedBufferAttribute(spins, 1));

  const wispMaterial = new THREE.ShaderMaterial({
    vertexShader: WISP_VERT,
    fragmentShader: WISP_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uAtlas: { value: atlasTex },
      uShadowColor: { value: shadowColor.clone() },
      uLitColor: { value: litColor.clone() },
      uSunDir: { value: sunDir.clone() },
      uDensity: { value: density },
    },
  });

  const wispMesh = new THREE.Mesh(instGeo, wispMaterial);
  wispMesh.frustumCulled = false;
  wispMesh.renderOrder = 2;
  group.add(wispMesh);

  // Drifting Micro-Motes
  const moteGeo = new THREE.BufferGeometry();
  const motePos = new Float32Array(moteCount * 3);
  const moteSizes = new Float32Array(moteCount);
  const moteSeeds = new Float32Array(moteCount);

  for (let i = 0; i < moteCount; i++) {
    const theta = rng.range(0, Math.PI * 2);
    const r = radius * 1.15 * Math.pow(rng.next(), 0.55);
    motePos[i * 3] = Math.cos(theta) * r;
    motePos[i * 3 + 1] = (rng.next() - 0.5) * radius * 0.52;
    motePos[i * 3 + 2] = Math.sin(theta) * r;
    moteSizes[i] = rng.range(0.45, 1.5);
    moteSeeds[i] = rng.next();
  }

  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  moteGeo.setAttribute('aSize', new THREE.BufferAttribute(moteSizes, 1));
  moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(moteSeeds, 1));

  const moteMaterial = new THREE.ShaderMaterial({
    vertexShader: MOTE_VERT,
    fragmentShader: MOTE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uShadowColor: { value: shadowColor.clone() },
      uLitColor: { value: litColor.clone() },
      uDensity: { value: density },
    },
  });

  const motePoints = new THREE.Points(moteGeo, moteMaterial);
  motePoints.frustumCulled = false;
  motePoints.renderOrder = 3;
  group.add(motePoints);

  return {
    group,
    wispMaterial,
    moteMaterial,
    update(timeSec: number, nextSunDir?: THREE.Vector3) {
      wispMaterial.uniforms.uTime.value = timeSec;
      moteMaterial.uniforms.uTime.value = timeSec;
      if (nextSunDir) {
        wispMaterial.uniforms.uSunDir.value.copy(nextSunDir).normalize();
      }
    },
    setDensity(nextDensity: number) {
      wispMaterial.uniforms.uDensity.value = nextDensity;
      moteMaterial.uniforms.uDensity.value = nextDensity;
    },
    dispose() {
      atlasTex.dispose();
      basePlane.dispose();
      instGeo.dispose();
      wispMaterial.dispose();
      moteGeo.dispose();
      moteMaterial.dispose();
    },
  };
}
