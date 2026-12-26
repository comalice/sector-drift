import * as THREE from 'three';
import { NebulaPalette, SeededRNG } from '../rng.ts';

export type SkyboxArchetype = 'starfield' | 'nebula' | 'cluster' | 'remnant' | 'abyss';

export const SKYBOX_ARCHETYPE_INDEX: Record<SkyboxArchetype, number> = {
  starfield: 0,
  nebula: 1,
  cluster: 2,
  remnant: 3,
  abyss: 4,
};

export interface SkyboxOptions {
  /** Cosmic backdrop archetype (default 'nebula'). */
  archetype?: SkyboxArchetype;
  /** Radius of the sky dome (kept well inside camera.far). */
  radius?: number;
  /** Direction toward the sector's primary star (unit vector). */
  sunDir?: THREE.Vector3;
  /** Color of the subtle dusty scattering around the primary star. */
  sunColor?: THREE.ColorRepresentation;
  /** Overall nebula/feature intensity multiplier (default 1.0). */
  nebulaIntensity?: number;
  /** Dark absorption dust-rift strength (default 0.78). */
  riftStrength?: number;
  /** Starfield brightness/density multiplier (default 1.0). */
  starDensity?: number;
  /** Warm dusty scattering around the primary star (default 0.45). */
  sunHaze?: number;
}

const VERTEX_SHADER = /* glsl */ `
  varying vec3 vDir;

  void main() {
    vDir = normalize(position);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec3 vDir;

  uniform int uArchetype; // 0=starfield, 1=nebula, 2=cluster, 3=remnant, 4=abyss
  uniform vec3 uDeep;
  uniform vec3 uMid;
  uniform vec3 uDust;
  uniform vec3 uGlow;
  uniform vec3 uStarTint;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSeedOffset;
  uniform mat3 uGalacticRot;
  uniform float uNebulaIntensity;
  uniform float uRiftStrength;
  uniform float uStarDensity;
  uniform float uSunHaze;

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 hash33(vec3 p3) {
    p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yxx) * p3.zyx);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);

    float n000 = hash13(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash13(i + vec3(1.0, 1.0, 1.0));

    float nx00 = mix(n000, n100, u.x);
    float nx10 = mix(n010, n110, u.x);
    float nx01 = mix(n001, n101, u.x);
    float nx11 = mix(n011, n111, u.x);

    float nxy0 = mix(nx00, nx10, u.y);
    float nxy1 = mix(nx01, nx11, u.y);
    return mix(nxy0, nxy1, u.z);
  }

  float fbm5(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * noise3(p);
      p = p * 2.04 + vec3(17.1, 31.7, 11.3);
      a *= 0.5;
    }
    return v;
  }

  float ridgedFbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      float n = 1.0 - abs(noise3(p) * 2.0 - 1.0);
      v += a * n * n;
      p = p * 2.12 + vec3(7.3, 19.4, 29.1);
      a *= 0.5;
    }
    return v;
  }

  // Crisp 3D Voronoi-cell star layer (zero polar pinching)
  vec3 starLayer(vec3 dir, float scale, float threshold, float sizeScale, float bandBoost) {
    vec3 p = dir * scale;
    vec3 cell = floor(p);
    vec3 f = fract(p);

    vec3 rnd = hash33(cell);
    if (rnd.x < threshold) return vec3(0.0);

    vec3 starPos = 0.15 + 0.70 * hash33(cell + 19.7);
    float d = length(f - starPos);

    float core = exp(-d * d * sizeScale);
    float halo = exp(-d * sqrt(sizeScale) * 0.42) * 0.18;
    float mag = pow(fract(rnd.y * 13.7), 2.2) * (0.45 + 0.95 * bandBoost);

    float spec = rnd.z;
    vec3 col;
    if (spec < 0.18) {
      col = vec3(0.70, 0.84, 1.00);
    } else if (spec < 0.68) {
      col = mix(vec3(0.92, 0.95, 1.00), uStarTint, 0.35);
    } else if (spec < 0.90) {
      col = vec3(1.00, 0.88, 0.70);
    } else {
      col = vec3(1.00, 0.70, 0.52);
    }

    return col * (core + halo) * mag;
  }

  // Subtle distant galaxy smudge for deep starfield & abyss backdrops
  vec3 distantGalaxy(vec3 dir, vec3 centerDir, vec3 upHint, float radius, float tilt, vec3 tint) {
    vec3 fwd = normalize(centerDir);
    vec3 right = normalize(cross(upHint, fwd));
    vec3 up = cross(fwd, right);
    float c = dot(dir, fwd);
    if (c < 0.65) return vec3(0.0);

    vec2 uv = vec2(dot(dir, right), dot(dir, up)) / radius;
    uv.y /= tilt;
    float r = length(uv);
    float core = exp(-r * r * 14.0);
    float disk = exp(-r * 2.8) * 0.35;
    float dustLane = 1.0 - exp(-abs(uv.y) * 9.0) * 0.55 * smoothstep(0.05, 0.6, r);
    return tint * (core * 0.85 + disk * dustLane);
  }

  void main() {
    vec3 dir = normalize(vDir);
    vec3 gDir = uGalacticRot * dir;

    float lat = abs(gDir.y);
    float galBand = exp(-lat * lat * 5.5);
    float wideBand = exp(-lat * lat * 1.45);

    vec3 q = gDir * 2.1 + uSeedOffset;
    vec3 warp = vec3(
      fbm5(q + vec3(0.0, 4.1, 1.7)),
      fbm5(q + vec3(5.2, 1.3, 8.4)),
      fbm5(q + vec3(2.8, 9.2, 3.1))
    );
    float cloudA = fbm5(q * 1.35 + (warp - 0.5) * 1.65);
    float cloudB = fbm5(q * 2.85 - (warp - 0.5) * 1.35 + vec3(11.4));
    float wisps = ridgedFbm(q * 2.2 + (warp - 0.5) * 1.15);

    float riftNoise = ridgedFbm(gDir * 3.4 + (warp - 0.5) * 1.4 + uSeedOffset * 1.7);
    float riftMask = smoothstep(0.46, 0.78, riftNoise) * (0.35 + 0.65 * galBand);
    float occlusion = 1.0 - riftMask * clamp(uRiftStrength, 0.0, 0.95);

    vec3 col = vec3(0.0);
    float starOcclusion = 0.22 + 0.78 * occlusion;
    float starBoost = 1.0;

    if (uArchetype == 0) {
      // 0: DEEP STARFIELD (True deep-space black — gamma-safe so void never lifts to washed-out grey!)
      float mwBand = exp(-lat * lat * 12.0);
      float mwDetail = fbm5(gDir * 4.5 + uSeedOffset);
      float coalSack = smoothstep(0.42, 0.74, ridgedFbm(gDir * 5.2 + uSeedOffset)) * mwBand;
      float mwOcc = 1.0 - coalSack * clamp(uRiftStrength, 0.0, 0.95);

      col = vec3(0.0008, 0.0012, 0.0020);
      col += vec3(0.022, 0.028, 0.038) * mwBand * (0.40 + 0.70 * mwDetail) * mwOcc * uNebulaIntensity;
      // Two tiny distant background galaxies
      col += distantGalaxy(gDir, vec3(0.48, 0.62, -0.62), vec3(0.0, 1.0, 0.0), 0.042, 0.32, vec3(0.70, 0.64, 0.54)) * 0.32 * uNebulaIntensity;
      col += distantGalaxy(gDir, vec3(-0.71, -0.49, 0.50), vec3(1.0, 0.0, 0.0), 0.028, 0.42, vec3(0.55, 0.65, 0.80)) * 0.25 * uNebulaIntensity;
      starOcclusion = 0.25 + 0.75 * mwOcc;
      starBoost = 0.92;
    } else if (uArchetype == 1) {
      // 1: DUSTY INDUSTRIAL NEBULA (Moody low-value Chadeisson backdrop so planets & ships pop!)
      col = mix(uDeep * 0.55, uDeep, wideBand);
      col += uMid * smoothstep(0.30, 0.78, cloudA) * (0.25 + 0.75 * wideBand) * 0.78 * uNebulaIntensity;
      col += uDust * smoothstep(0.42, 0.86, cloudB) * (0.16 + 0.84 * galBand) * 0.48 * uNebulaIntensity;
      col += uGlow * pow(smoothstep(0.54, 0.92, wisps), 2.2) * galBand * 0.24 * uNebulaIntensity;
      col *= mix(1.0, occlusion, 0.88);
    } else if (uArchetype == 2) {
      // 2: STAR CLUSTER / GALACTIC CORE (Dense warm gold-ivory stars, subtle core glow)
      float coreDir = max(0.0, dot(gDir, normalize(vec3(0.25, 0.0, -0.96))));
      float coreBulge = pow(coreDir, 3.2) * exp(-lat * lat * 3.5);
      col = vec3(0.012, 0.012, 0.016);
      col += vec3(0.22, 0.17, 0.10) * (galBand * 0.45 + coreBulge * 1.1) * (0.65 + 0.35 * cloudA) * uNebulaIntensity;
      col *= mix(1.0, occlusion, 0.45);
      starOcclusion = 0.55 + 0.45 * occlusion;
      starBoost = 1.45;
    } else if (uArchetype == 3) {
      // 3: SUPERNOVA REMNANT (Dark crisp void + razor-sharp Veil Nebula shock filaments)
      vec3 shellCenter = normalize(vec3(-0.35, 0.12, -0.92));
      float ang = acos(clamp(dot(gDir, shellCenter), -1.0, 1.0));
      float sr1 = (ang - 0.52) * 5.2;
      float sr2 = (ang - 0.78) * 7.5;
      float shellRing = exp(-(sr1 * sr1)) + exp(-(sr2 * sr2)) * 0.55;
      float filA = pow(max(ridgedFbm(gDir * 5.2 + (warp - 0.5) * 1.2 + uSeedOffset), 1e-4), 4.5);
      float filB = pow(max(ridgedFbm(gDir * 7.4 - (warp - 0.5) * 0.9 + uSeedOffset + 9.1), 1e-4), 5.2);

      col = vec3(0.007, 0.010, 0.015);
      col += vec3(0.18, 0.62, 0.72) * filA * shellRing * 2.4 * uNebulaIntensity;
      col += vec3(0.88, 0.36, 0.16) * filB * shellRing * 2.8 * uNebulaIntensity;
      col += vec3(0.05, 0.09, 0.12) * cloudA * shellRing * 0.55 * uNebulaIntensity;
      starOcclusion = 0.85;
      starBoost = 1.1;
    } else {
      // 4: GALACTIC RIM / ABYSS (Stark empty void on one side, entire distant galaxy on the other)
      vec3 galCenter = normalize(vec3(0.15, -0.10, -0.98));
      col = vec3(0.004, 0.006, 0.009);
      col += distantGalaxy(gDir, galCenter, vec3(0.18, 0.98, 0.0), 0.34, 0.20, vec3(0.95, 0.84, 0.68)) * 1.15 * uNebulaIntensity;
      col += distantGalaxy(gDir, galCenter, vec3(0.18, 0.98, 0.0), 0.52, 0.26, vec3(0.32, 0.46, 0.64)) * 0.45 * uNebulaIntensity;
      // Sparse faint distant galaxies in the dark hemisphere
      col += distantGalaxy(gDir, vec3(-0.62, 0.42, 0.66), vec3(0.0, 1.0, 0.0), 0.032, 0.36, vec3(0.75, 0.80, 0.92)) * 0.45;
      float hemiMask = smoothstep(-0.35, 0.65, dot(gDir, galCenter));
      starOcclusion = 0.18 + 0.82 * hemiMask;
      starBoost = 0.72;
    }

    // Directional atmospheric dust scattering toward the sector's primary star
    float sunCos = max(0.0, dot(dir, normalize(uSunDir)));
    float sunScatter = pow(sunCos, 5.0) * 0.30 + pow(sunCos, 28.0) * 0.42;
    float dustyVeil = 0.55 + 0.45 * cloudA;
    col += uSunColor * sunScatter * dustyVeil * uSunHaze;

    // Multi-tier crisp spectral starfield
    float dens = clamp(uStarDensity, 0.0, 2.5) * starBoost;
    vec3 stars = vec3(0.0);
    stars += starLayer(gDir, 185.0, mix(0.95, 0.78, clamp(galBand * 0.85 + 0.15, 0.0, 1.0)), 620.0, galBand) * 0.65;
    stars += starLayer(gDir + vec3(0.37, -0.19, 0.51), 110.0, 0.91, 780.0, 0.45 + 0.55 * wideBand) * 0.95;
    stars += starLayer(gDir + vec3(-0.61, 0.43, -0.29), 52.0, 0.955, 1150.0, 0.85) * 1.45;

    // Extra dense bright giant-star layer exclusively for Star Cluster / Galactic Core
    if (uArchetype == 2) {
      stars += starLayer(gDir + vec3(0.21, 0.73, -0.44), 68.0, 0.86, 840.0, 0.95) * 1.35;
    }

    col += stars * dens * starOcclusion;

    // Gentle ACES filmic shoulder + gamma
    col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
    col = pow(max(col, vec3(1e-4)), vec3(1.0 / 2.2));

    gl_FragColor = vec4(col, 1.0);
  }
`;

export interface CrispStarfieldHandle {
  points: THREE.Points;
  setBrightness: (brightness: number) => void;
  dispose: () => void;
}

const CRISP_STAR_VERT = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aBright;

  varying vec3 vColor;
  varying float vBright;
  varying float vIsHero;

  uniform float uPixelRatio;
  uniform float uBrightness;

  void main() {
    vColor = aColor;
    vBright = aBright * uBrightness;
    vIsHero = step(2.3, aSize);
    // Render infinitely far behind all world geometry (centered on camera)
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uPixelRatio;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const CRISP_STAR_FRAG = /* glsl */ `
  precision highp float;

  varying vec3 vColor;
  varying float vBright;
  varying float vIsHero;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    // Razor-sharp bright pinpoint stellar core (NOT a soft blurry gradient circle!)
    float core = exp(-r * r * 14.0);
    // Delicate 4-point diffraction cross ONLY on the brightest ~3% hero stars
    float crossGlint = vIsHero * (exp(-abs(p.x) * 14.0) * exp(-abs(p.y) * 2.8) + exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 2.8)) * 0.55;
    float lum = (core * 1.35 + crossGlint) * vBright;
    if (lum < 0.015) discard;

    vec3 col = mix(vColor, vec3(1.0), clamp(core * 0.80, 0.0, 1.0)) * lum;
    gl_FragColor = vec4(col, clamp(lum, 0.0, 1.0));
  }
`;

/**
 * Native-screen-resolution crisp spectral starfield (THREE.Points):
 * Eliminates blurry cubemap-stretched gradient circles so every star is a
 * razor-sharp 1px–3.5px pinpoint with authentic O/B/A/F/G/K/M spectral hues.
 */
export function createCrispStarfield(
  seed: string,
  count = 3600,
  pixelRatio = 1.0,
): CrispStarfieldHandle {
  const rng = new SeededRNG(`CRISP_STARS::${seed}`);
  const galRot = buildGalacticRotation(rng);

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const brights = new Float32Array(count);

  const dir = new THREE.Vector3();
  const c = new THREE.Color();

  for (let i = 0; i < count; i++) {
    // 55% concentrated gently toward the galactic band, 45% uniform all-sky
    const inBand = rng.next() < 0.55;
    const lon = rng.range(0, Math.PI * 2);
    const u = inBand
      ? Math.max(-0.99, Math.min(0.99, (rng.next() + rng.next() - 1.0) * 0.36))
      : rng.range(-1, 1);
    const sinTheta = Math.sqrt(Math.max(0, 1 - u * u));
    dir.set(Math.cos(lon) * sinTheta, u, Math.sin(lon) * sinTheta).applyMatrix3(galRot).normalize();

    // Place on a unit-ish sky shell centered on camera (depthTest: false -> always behind world)
    positions[i * 3] = dir.x * 500;
    positions[i * 3 + 1] = dir.y * 500;
    positions[i * 3 + 2] = dir.z * 500;

    // Power-law stellar magnitude distribution: lots of sharp dim pinpoints, rare blazing magnitude-1 giants
    const m = rng.next();
    if (m > 0.972) {
      sizes[i] = rng.range(2.6, 4.2);
      brights[i] = rng.range(1.15, 1.85);
    } else if (m > 0.84) {
      sizes[i] = rng.range(1.6, 2.3);
      brights[i] = rng.range(0.75, 1.25);
    } else {
      sizes[i] = rng.range(1.0, 1.55);
      brights[i] = rng.range(0.28, 0.78);
    }

    // Spectral O/B/A/F/G/K/M color distribution
    const sp = rng.next();
    if (sp < 0.16) c.set('#a8ccff'); // O/B blue-white
    else if (sp < 0.62) c.set('#eef4ff'); // A/F crisp white
    else if (sp < 0.88) c.set('#ffe4bc'); // G/K warm gold
    else c.set('#ffb482'); // M amber-orange

    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aBright', new THREE.BufferAttribute(brights, 1));

  const mat = new THREE.ShaderMaterial({
    vertexShader: CRISP_STAR_VERT,
    fragmentShader: CRISP_STAR_FRAG,
    // Render in the OPAQUE pass at renderOrder -10000 (immediately after scene.background,
    // BEFORE all planets/ships/asteroids!) so planets & ships cleanly occlude stars behind them!
    transparent: false,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPixelRatio: { value: pixelRatio },
      uBrightness: { value: 1.0 },
    },
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = -10000;

  return {
    points,
    setBrightness(brightness: number) {
      mat.uniforms.uBrightness.value = brightness;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

export interface BakedSkyboxHandle {
  cubeTexture: THREE.CubeTexture;
  rebake: (
    renderer: THREE.WebGLRenderer,
    archetype: SkyboxArchetype,
    palette: NebulaPalette,
    seed: string,
    options?: Partial<SkyboxOptions>,
  ) => void;
  dispose: () => void;
}

/**
 * Renders the 5-archetype 3D GLSL procedural skybox ONCE into a CubeTexture
 * via WebGLCubeRenderTarget so runtime skybox cost is ~0ms/frame (ideal for potato GPUs
 * and ready for PMREM metallic reflections).
 */
export function bakeProceduralSkybox(
  renderer: THREE.WebGLRenderer,
  palette: NebulaPalette,
  seed: string,
  options: SkyboxOptions = {},
  resolution = 1024,
): BakedSkyboxHandle {
  const rt = new THREE.WebGLCubeRenderTarget(resolution, {
    type: THREE.UnsignedByteType,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  // The bake shader already applies ACES + gamma into the pixels, so mark the cubemap as sRGB:
  // Three.js then linearizes it exactly once for scene.background and PMREM IBL (no double gamma).
  rt.texture.colorSpace = THREE.SRGBColorSpace;

  const bakeScene = new THREE.Scene();
  const sky = createProceduralSkybox(palette, seed, { ...options, radius: 100 });
  bakeScene.add(sky.mesh);

  const cubeCam = new THREE.CubeCamera(0.1, 200, rt);

  const doBake = (r: THREE.WebGLRenderer) => {
    const prevToneMapping = r.toneMapping;
    // Shader already applies ACES shoulder + gamma, so bake in NoToneMapping
    r.toneMapping = THREE.NoToneMapping;
    cubeCam.update(r, bakeScene);
    r.toneMapping = prevToneMapping;
  };

  doBake(renderer);

  return {
    cubeTexture: rt.texture,
    rebake(
      r: THREE.WebGLRenderer,
      archetype: SkyboxArchetype,
      nextPalette: NebulaPalette,
      nextSeed: string,
      nextOpts: Partial<SkyboxOptions> = {},
    ) {
      sky.setArchetype(archetype);
      sky.setPalette(nextPalette, nextSeed);
      if (nextOpts.sunDir) sky.setSun(nextOpts.sunDir, nextOpts.sunColor);
      if (nextOpts.nebulaIntensity !== undefined) {
        sky.material.uniforms.uNebulaIntensity.value = nextOpts.nebulaIntensity;
      }
      if (nextOpts.riftStrength !== undefined) {
        sky.material.uniforms.uRiftStrength.value = nextOpts.riftStrength;
      }
      if (nextOpts.starDensity !== undefined) {
        sky.material.uniforms.uStarDensity.value = nextOpts.starDensity;
      }
      if (nextOpts.sunHaze !== undefined) {
        sky.material.uniforms.uSunHaze.value = nextOpts.sunHaze;
      }
      doBake(r);
    },
    dispose() {
      sky.dispose();
      rt.dispose();
    },
  };
}

export interface ProceduralSkyboxHandle {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  setArchetype: (archetype: SkyboxArchetype) => void;
  setPalette: (palette: NebulaPalette, seed: string) => void;
  setSun: (dir: THREE.Vector3, color?: THREE.ColorRepresentation) => void;
  dispose: () => void;
}

function buildGalacticRotation(rng: SeededRNG): THREE.Matrix3 {
  const euler = new THREE.Euler(
    rng.range(-0.65, 0.65),
    rng.range(0, Math.PI * 2),
    rng.range(-0.55, 0.55),
    'YXZ',
  );
  const m4 = new THREE.Matrix4().makeRotationFromEuler(euler);
  return new THREE.Matrix3().setFromMatrix4(m4);
}

/**
 * Pure 3D-direction GLSL procedural skybox supporting 5 cosmic archetypes:
 * 'starfield' | 'nebula' | 'cluster' | 'remnant' | 'abyss'.
 */
export function createProceduralSkybox(
  palette: NebulaPalette,
  seed: string,
  options: SkyboxOptions = {},
): ProceduralSkyboxHandle {
  const rng = new SeededRNG(`SKY3D::${seed}`);
  const radius = options.radius ?? 4500;
  const sunDir = (options.sunDir ?? new THREE.Vector3(-0.65, 0.34, -0.68)).clone().normalize();
  const archetype = options.archetype ?? 'nebula';

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uArchetype: { value: SKYBOX_ARCHETYPE_INDEX[archetype] },
      uDeep: { value: new THREE.Color(palette.deep) },
      uMid: { value: new THREE.Color(palette.mid) },
      uDust: { value: new THREE.Color(palette.dust) },
      uGlow: { value: new THREE.Color(palette.glow) },
      uStarTint: { value: new THREE.Color(palette.starTint) },
      uSunDir: { value: sunDir },
      uSunColor: { value: new THREE.Color(options.sunColor ?? '#ffdda8') },
      uSeedOffset: {
        value: new THREE.Vector3(rng.range(-25, 25), rng.range(-25, 25), rng.range(-25, 25)),
      },
      uGalacticRot: { value: buildGalacticRotation(rng) },
      uNebulaIntensity: { value: options.nebulaIntensity ?? 1.0 },
      uRiftStrength: { value: options.riftStrength ?? 0.78 },
      uStarDensity: { value: options.starDensity ?? 1.0 },
      uSunHaze: { value: options.sunHaze ?? 0.45 },
    },
  });

  const geo = new THREE.SphereGeometry(radius, 48, 32);
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;

  return {
    mesh,
    material,
    setArchetype(next: SkyboxArchetype) {
      material.uniforms.uArchetype.value = SKYBOX_ARCHETYPE_INDEX[next];
    },
    setPalette(nextPalette: NebulaPalette, nextSeed: string) {
      const nextRng = new SeededRNG(`SKY3D::${nextSeed}`);
      material.uniforms.uDeep.value.set(nextPalette.deep);
      material.uniforms.uMid.value.set(nextPalette.mid);
      material.uniforms.uDust.value.set(nextPalette.dust);
      material.uniforms.uGlow.value.set(nextPalette.glow);
      material.uniforms.uStarTint.value.set(nextPalette.starTint);
      material.uniforms.uSeedOffset.value.set(
        nextRng.range(-25, 25),
        nextRng.range(-25, 25),
        nextRng.range(-25, 25),
      );
      material.uniforms.uGalacticRot.value.copy(buildGalacticRotation(nextRng));
    },
    setSun(dir: THREE.Vector3, color?: THREE.ColorRepresentation) {
      material.uniforms.uSunDir.value.copy(dir).normalize();
      if (color !== undefined) {
        material.uniforms.uSunColor.value.set(color);
      }
    },
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}
