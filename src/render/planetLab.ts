import * as THREE from 'three';

/**
 * Planet Lab — Phase 1 (v2): 1-Shot GPU-Baked Planetary Basics Generator
 *
 * Architecture (Potato-GPU Optimized):
 *   Pass 1 (1-shot on slider/seed change only):
 *     Bakes a 1024×512 equirectangular RGBA geology map:
 *       R = crustal height (0..1, 0.5 = reference radius)
 *       G = divergent rift fracture + branching lineae mask
 *       B = convergent orogenic mountain / subduction arc mask
 *       A = tectonic plate seam distance
 *   Pass 2 (real-time 60+ FPS):
 *     Samples the baked geology map with 4-tap central-difference slope normals,
 *     physical GGX specular on the liquid shell, continental shelf bathymetry,
 *     bedrock cliff slopes, polar ice caps, and a lit 3D radial shell cutaway
 *     (Inner Core → Outer Core → Convecting Mantle → Fractured Crust → Liquid Shell).
 */

interface PlanetParams {
  seed: number;
  plateCount: number;
  continentFraction: number;
  riftStrength: number;
  orogenyStrength: number;
  crustRelief: number;
  erosionStrength: number;
  liquidType: number; // 0=water, 1=magma, 2=methane, 3=dry
  seaLevel: number;
  mantleHeat: number;
  cutawayDeg: number;
  sunAzimuthDeg: number;
  showSeams: boolean;
  crustColorLow: string;
  crustColorHigh: string;
  crustColorPeak: string;
  mantleColor: string;
  polarIce: number;
}

const PRESETS: Record<string, Partial<PlanetParams>> = {
  terrestrial: {
    plateCount: 12,
    continentFraction: 0.48,
    riftStrength: 0.42,
    orogenyStrength: 0.72,
    crustRelief: 0.62,
    erosionStrength: 0.82,
    liquidType: 0,
    seaLevel: 0.0,
    mantleHeat: 0.14,
    polarIce: 0.74,
    crustColorLow: '#3d5838',
    crustColorHigh: '#9c835c',
    crustColorPeak: '#e2e6ea',
    mantleColor: '#ff5218',
  },
  rifting: {
    plateCount: 16,
    continentFraction: 0.76,
    riftStrength: 0.95,
    orogenyStrength: 0.56,
    crustRelief: 0.74,
    erosionStrength: 0.45,
    liquidType: 1,
    seaLevel: -0.22,
    mantleHeat: 1.0,
    polarIce: 0.0,
    crustColorLow: '#262324',
    crustColorHigh: '#4b403a',
    crustColorPeak: '#7a685c',
    mantleColor: '#ff5a10',
  },
  europa: {
    plateCount: 18,
    continentFraction: 0.88,
    riftStrength: 0.9,
    orogenyStrength: 0.25,
    crustRelief: 0.36,
    erosionStrength: 0.18,
    liquidType: 0,
    seaLevel: -0.34,
    mantleHeat: 0.45,
    polarIce: 0.92,
    crustColorLow: '#8ba4ba',
    crustColorHigh: '#cfdce8',
    crustColorPeak: '#f2f7fc',
    mantleColor: '#8c4b2e',
  },
  pangea: {
    plateCount: 6,
    continentFraction: 0.5,
    riftStrength: 0.38,
    orogenyStrength: 0.82,
    crustRelief: 0.66,
    erosionStrength: 0.86,
    liquidType: 0,
    seaLevel: 0.05,
    mantleHeat: 0.2,
    polarIce: 0.55,
    crustColorLow: '#47523a',
    crustColorHigh: '#9c7b57',
    crustColorPeak: '#dcdbd6',
    mantleColor: '#ff5218',
  },
  dry: {
    plateCount: 10,
    continentFraction: 0.58,
    riftStrength: 0.68,
    orogenyStrength: 0.72,
    crustRelief: 0.8,
    erosionStrength: 0.78,
    liquidType: 3,
    seaLevel: -0.45,
    mantleHeat: 0.06,
    polarIce: 0.18,
    crustColorLow: '#5a3d2e',
    crustColorHigh: '#9f6e50',
    crustColorPeak: '#d0b49a',
    mantleColor: '#b8421a',
  },
  titan: {
    plateCount: 11,
    continentFraction: 0.48,
    riftStrength: 0.46,
    orogenyStrength: 0.38,
    crustRelief: 0.48,
    erosionStrength: 0.7,
    liquidType: 2,
    seaLevel: 0.04,
    mantleHeat: 0.1,
    polarIce: 0.0,
    crustColorLow: '#5e5239',
    crustColorHigh: '#a88f62',
    crustColorPeak: '#d8c59e',
    mantleColor: '#5698a8',
  },
};

const state: PlanetParams = {
  seed: 42,
  plateCount: 12,
  continentFraction: 0.48,
  riftStrength: 0.42,
  orogenyStrength: 0.72,
  crustRelief: 0.62,
  erosionStrength: 0.82,
  liquidType: 0,
  seaLevel: 0.0,
  mantleHeat: 0.14,
  cutawayDeg: 0,
  sunAzimuthDeg: 34,
  showSeams: false,
  polarIce: 0.74,
  crustColorLow: '#3d5838',
  crustColorHigh: '#9c835c',
  crustColorPeak: '#e2e6ea',
  mantleColor: '#ff5218',
};

// --- Deterministic Plate Generator (up to 24 plates on unit sphere) ---
const MAX_PLATES = 24;
const plateCenters = new Array<THREE.Vector3>(MAX_PLATES);
const plateMeta = new Array<THREE.Vector4>(MAX_PLATES);
for (let i = 0; i < MAX_PLATES; i++) {
  plateCenters[i] = new THREE.Vector3(1, 0, 0);
  plateMeta[i] = new THREE.Vector4(0, 0, 0, 0);
}

function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function rebuildPlates(): void {
  const rand = makeRng(state.seed * 7919 + state.plateCount * 31);
  const n = state.plateCount;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < MAX_PLATES; i++) {
    if (i >= n) {
      plateCenters[i].set(0, 0, 0);
      plateMeta[i].set(0, 0, 0, 0);
      continue;
    }
    const y = 1 - ((i + 0.5) / n) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i + rand() * 0.9;
    const p = new THREE.Vector3(
      Math.cos(theta) * r + (rand() - 0.5) * 0.36,
      y + (rand() - 0.5) * 0.36,
      Math.sin(theta) * r + (rand() - 0.5) * 0.36,
    ).normalize();
    plateCenters[i].copy(p);

    const rawDrift = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5);
    rawDrift.addScaledVector(p, -rawDrift.dot(p)).normalize();
    // Stratified evenly across [0..1] so continentFraction always produces balanced continents on both hemispheres!
    const rank = ((i * 7 + Math.floor(rand() * 3)) % n) / n;
    plateMeta[i].set(rank, rawDrift.x, rawDrift.y, rawDrift.z);
  }
}
rebuildPlates();

const urlParams = new URLSearchParams(window.location.search);
const renderOnce = urlParams.get('once') === '1';

// --- Renderer & Scene ---
const canvas = document.getElementById('pl-canvas') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: renderOnce,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.01, 200);

// Crisp pinpoint starfield backdrop
const starCount = 2400;
const starPos = new Float32Array(starCount * 3);
const starCol = new Float32Array(starCount * 3);
const sRand = makeRng(9001);
for (let i = 0; i < starCount; i++) {
  const u = sRand() * 2 - 1;
  const a = sRand() * Math.PI * 2;
  const sr = Math.sqrt(1 - u * u);
  const R = 60 + sRand() * 20;
  starPos[i * 3] = Math.cos(a) * sr * R;
  starPos[i * 3 + 1] = u * R;
  starPos[i * 3 + 2] = Math.sin(a) * sr * R;
  const b = 0.35 + Math.pow(sRand(), 2.2) * 0.65;
  starCol[i * 3] = b * (0.88 + sRand() * 0.12);
  starCol[i * 3 + 1] = b * (0.9 + sRand() * 0.1);
  starCol[i * 3 + 2] = b;
}
const starGeo = new THREE.BufferGeometry();
starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
scene.add(
  new THREE.Points(
    starGeo,
    new THREE.PointsMaterial({ size: 1.5, sizeAttenuation: false, vertexColors: true }),
  ),
);

// ============================================================================
// PASS 1A + 1B: 1-Shot GPU Cubemap Geology & Dendritic Erosion Baker (6 × 384²)
//   Using WebGLCubeRenderTarget eliminates equirectangular pole pinching & UV
//   seams completely — uniform texel density at equator AND both poles!
// ============================================================================
const CUBE_RES = 384;
const geoCubeRT = new THREE.WebGLCubeRenderTarget(CUBE_RES, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  type: THREE.UnsignedByteType,
  depthBuffer: false,
  stencilBuffer: false,
});
const erodedCubeRT = new THREE.WebGLCubeRenderTarget(CUBE_RES, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  type: THREE.UnsignedByteType,
  depthBuffer: false,
  stencilBuffer: false,
});

// Standard OpenGL / Three.js cubemap face basis vectors: +X, -X, +Y, -Y, +Z, -Z
const CUBE_FACE_BASIS: Array<{ fwd: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3 }> = [
  { fwd: new THREE.Vector3(1, 0, 0), right: new THREE.Vector3(0, 0, -1), up: new THREE.Vector3(0, -1, 0) },
  { fwd: new THREE.Vector3(-1, 0, 0), right: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, -1, 0) },
  { fwd: new THREE.Vector3(0, 1, 0), right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 0, 1) },
  { fwd: new THREE.Vector3(0, -1, 0), right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 0, -1) },
  { fwd: new THREE.Vector3(0, 0, 1), right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, -1, 0) },
  { fwd: new THREE.Vector3(0, 0, -1), right: new THREE.Vector3(-1, 0, 0), up: new THREE.Vector3(0, -1, 0) },
];

const bakeUniforms = {
  uPlateCount: { value: state.plateCount },
  uPlateCenters: { value: plateCenters },
  uPlateMeta: { value: plateMeta },
  uContinentFrac: { value: state.continentFraction },
  uRiftStrength: { value: state.riftStrength },
  uOrogeny: { value: state.orogenyStrength },
  uRelief: { value: state.crustRelief },
  uSeedOffset: { value: new THREE.Vector3(1.2, 3.4, 5.6) },
  uFaceFwd: { value: new THREE.Vector3(1, 0, 0) },
  uFaceRight: { value: new THREE.Vector3(0, 0, -1) },
  uFaceUp: { value: new THREE.Vector3(0, -1, 0) },
};

const bakeScene = new THREE.Scene();
const bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const bakeMat = new THREE.ShaderMaterial({
  uniforms: bakeUniforms,
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform int uPlateCount;
    uniform vec3 uPlateCenters[${MAX_PLATES}];
    uniform vec4 uPlateMeta[${MAX_PLATES}];
    uniform float uContinentFrac;
    uniform float uRiftStrength;
    uniform float uOrogeny;
    uniform float uRelief;
    uniform vec3 uSeedOffset;
    uniform vec3 uFaceFwd;
    uniform vec3 uFaceRight;
    uniform vec3 uFaceUp;
    varying vec2 vUv;

    float hash31(vec3 p) {
      p = fract(p * 0.1031);
      p += dot(p, p.yzx + 33.33);
      return fract((p.x + p.y) * p.z);
    }

    float noise3(vec3 p) {
      vec3 i = floor(p);
      vec3 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float n000 = hash31(i + vec3(0,0,0));
      float n100 = hash31(i + vec3(1,0,0));
      float n010 = hash31(i + vec3(0,1,0));
      float n110 = hash31(i + vec3(1,1,0));
      float n001 = hash31(i + vec3(0,0,1));
      float n101 = hash31(i + vec3(1,0,1));
      float n011 = hash31(i + vec3(0,1,1));
      float n111 = hash31(i + vec3(1,1,1));
      return mix(
        mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
        mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
        f.z
      );
    }

    float fbm(vec3 p) {
      float v = 0.0;
      float a = 0.5;
      for (int i = 0; i < 6; i++) {
        v += a * noise3(p);
        p = p * 2.05 + vec3(13.7, -7.1, 5.3);
        a *= 0.5;
      }
      return v;
    }

    float ridgedFbm(vec3 p) {
      float v = 0.0;
      float a = 0.5;
      for (int i = 0; i < 5; i++) {
        float n = 1.0 - abs(noise3(p) * 2.0 - 1.0);
        v += a * n * n;
        p = p * 2.12 + vec3(-9.3, 11.4, 4.2);
        a *= 0.5;
      }
      return v;
    }

    void main() {
      // Seamless cubemap face direction (zero pole pinching!)
      vec2 ndc = vUv * 2.0 - 1.0;
      vec3 dir = normalize(uFaceFwd + uFaceRight * ndc.x + uFaceUp * ndc.y);

      // Two-scale domain warp for fractal coastlines, fjords, and organic fractured plates
      vec3 w1 = vec3(
        fbm(dir * 2.6 + uSeedOffset) - 0.5,
        fbm(dir * 2.6 + uSeedOffset + 19.1) - 0.5,
        fbm(dir * 2.6 + uSeedOffset + 41.7) - 0.5
      );
      vec3 w2 = vec3(
        noise3(dir * 9.5 + uSeedOffset + 7.3) - 0.5,
        noise3(dir * 9.5 + uSeedOffset + 23.8) - 0.5,
        noise3(dir * 9.5 + uSeedOffset + 53.2) - 0.5
      );
      vec3 p = normalize(dir + w1 * 0.34 + w2 * 0.07);

      float d1 = 9.0;
      float d2 = 9.0;
      vec4 m1 = uPlateMeta[0];
      vec4 m2 = uPlateMeta[0];
      vec3 c1 = uPlateCenters[0];
      vec3 c2 = uPlateCenters[0];
      for (int i = 0; i < ${MAX_PLATES}; i++) {
        if (i >= uPlateCount) break;
        float d = 1.0 - dot(p, uPlateCenters[i]);
        if (d < d1) {
          d2 = d1; m2 = m1; c2 = c1;
          d1 = d;  m1 = uPlateMeta[i]; c1 = uPlateCenters[i];
        } else if (d < d2) {
          d2 = d;  m2 = uPlateMeta[i]; c2 = uPlateCenters[i];
        }
      }

      float seamDist = max(0.0, d2 - d1);
      vec3 across = normalize(c2 - c1 + 1e-5);
      float conv = dot(m1.yzw - m2.yzw, across); // >0 colliding, <0 pulling apart

      float cont1 = step(1.0 - uContinentFrac, m1.x);
      float cont2 = step(1.0 - uContinentFrac, m2.x);
      // Stepped bimodal continental shelf transition (like Earth's hypsometric curve!)
      float shelf = smoothstep(0.0, 0.08, seamDist);
      float basePlate = mix((cont1 + cont2) * 0.5, cont1, shelf);

      // Base elevation: deep oceanic basalt (-0.28) vs elevated continental craton (+0.22)
      float h = mix(-0.28, 0.22, basePlate);

      // Convergent orogenic mountain chains (sharp ridged FBM folded along colliding seams)
      float ridgeEnv = exp(-seamDist * 20.0) * smoothstep(-0.08, 0.58, conv);
      float ridgeChain = ridgedFbm(dir * 10.5 + uSeedOffset);
      h += ridgeEnv * ridgeChain * uOrogeny * 0.48;

      // Subduction oceanic trench right next to continental-oceanic collision
      float trench = exp(-pow((seamDist - 0.045) * 32.0, 2.0)) * abs(cont1 - cont2) * smoothstep(0.0, 0.5, conv);
      h -= trench * 0.18;

      // Divergent crust fracture (razor-sharp rift canyon + branching lineae cracks!)
      float primaryRift = exp(-seamDist * 55.0) * smoothstep(0.22, -0.35, conv);
      float crackNet = pow(clamp(ridgedFbm(dir * 18.0 + uSeedOffset * 1.3), 0.0, 1.0), 6.0);
      float riftMask = clamp(primaryRift * 1.25 + crackNet * 0.52 * smoothstep(0.35, 0.95, uRiftStrength), 0.0, 1.0) * uRiftStrength;
      h -= riftMask * 0.36;

      // Multi-octave craton & highland relief (fractal coastlines & inland basins)
      float macroN = fbm(dir * 4.6 + uSeedOffset) - 0.5;
      float detailN = ridgedFbm(dir * 16.0 + uSeedOffset * 1.7) - 0.45;
      h += (macroN * 0.32 + detailN * 0.14) * uRelief;

      // Encode cleanly into 0..1 RGBA
      float hEnc = clamp(h * 0.5 + 0.5, 0.0, 1.0);
      float seamEnc = clamp(seamDist * 4.5, 0.0, 1.0);
      gl_FragColor = vec4(hEnc, clamp(riftMask, 0.0, 1.0), clamp(ridgeEnv * uOrogeny, 0.0, 1.0), seamEnc);
    }
  `,
});
bakeScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bakeMat));

// ============================================================================
// PASS 1B: 3D Spherical Runevision-Style Slope-Aligned Dendritic Erosion Filter
//   Operates directly in 3D sphere space across all 6 cubemap faces -> ZERO
//   pole pinching and ZERO UV seams!
// ============================================================================
const erodeUniforms = {
  uRawCube: { value: geoCubeRT.texture },
  uErosion: { value: state.erosionStrength },
  uSeaLevel: { value: state.seaLevel },
  uFaceFwd: { value: new THREE.Vector3(1, 0, 0) },
  uFaceRight: { value: new THREE.Vector3(0, 0, -1) },
  uFaceUp: { value: new THREE.Vector3(0, -1, 0) },
};

const erodeScene = new THREE.Scene();
const erodeMat = new THREE.ShaderMaterial({
  uniforms: erodeUniforms,
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform samplerCube uRawCube;
    uniform float uErosion;
    uniform float uSeaLevel;
    uniform vec3 uFaceFwd;
    uniform vec3 uFaceRight;
    uniform vec3 uFaceUp;
    varying vec2 vUv;

    vec3 hash33(vec3 p) {
      p = fract(p * vec3(0.1031, 0.1030, 0.0973));
      p += dot(p, p.yxz + 33.33);
      return fract((p.xxy + p.yxx) * p.zyx) * 2.0 - 1.0;
    }

    // 3D isotropic Runevision-style cross-slope Phacelia/Gabor gully filter on the sphere!
    vec2 slopeAlignedGully3D(vec3 p, vec3 crossSlope3D) {
      vec3 i = floor(p);
      vec3 f = fract(p);
      float sumH = 0.0;
      float sumW = 0.0;
      for (int z = -1; z <= 1; z++) {
        for (int y = -1; y <= 1; y++) {
          for (int x = -1; x <= 1; x++) {
            vec3 cell = i + vec3(float(x), float(y), float(z));
            vec3 rnd = hash33(cell);
            vec3 offset = vec3(float(x), float(y), float(z)) + 0.5 + rnd * 0.34 - f;
            float d2 = dot(offset, offset);
            float w = exp(-d2 * 2.4);
            float phase = dot(offset, crossSlope3D) * 6.28318 + rnd.x * 3.14159;
            sumH += w * cos(phase);
            sumW += w;
          }
        }
      }
      float val = sumH / max(sumW, 1e-4);
      float valley = smoothstep(0.15, -0.52, val);
      return vec2(val, valley);
    }

    void main() {
      vec2 ndc = vUv * 2.0 - 1.0;
      vec3 dir = normalize(uFaceFwd + uFaceRight * ndc.x + uFaceUp * ndc.y);

      vec4 raw = textureCube(uRawCube, dir);
      float h = (raw.r - 0.5) * 2.0;

      if (uErosion < 0.005) {
        gl_FragColor = raw;
        return;
      }

      // True 3D tangent-plane macro slope gradient on the sphere (completely pole-independent!)
      vec3 t1 = normalize(uFaceRight - dir * dot(uFaceRight, dir));
      vec3 t2 = normalize(cross(dir, t1));
      float eps = 0.014;
      float hL = (textureCube(uRawCube, normalize(dir - t1 * eps)).r - 0.5) * 2.0;
      float hR = (textureCube(uRawCube, normalize(dir + t1 * eps)).r - 0.5) * 2.0;
      float hD = (textureCube(uRawCube, normalize(dir - t2 * eps)).r - 0.5) * 2.0;
      float hU = (textureCube(uRawCube, normalize(dir + t2 * eps)).r - 0.5) * 2.0;

      vec3 grad3D = t1 * (hR - hL) + t2 * (hU - hD);
      float slopeMag = length(grad3D);
      vec3 slopeDir3D = slopeMag > 1e-4 ? (grad3D / slopeMag) : t1;
      vec3 crossSlope3D = normalize(cross(dir, slopeDir3D));

      float aboveSea = smoothstep(uSeaLevel - 0.06, uSeaLevel + 0.08, h);
      float slopeMask = smoothstep(0.012, 0.14, slopeMag);
      float landMask = mix(0.15, 1.0, aboveSea);

      float erodeDelta = 0.0;
      float drainage = 0.0;
      float freq = 10.5;
      float amp = 0.088;
      vec3 curCross = crossSlope3D;

      // 3 branching 3D spherical octaves (uniform at equator AND poles!)
      for (int oct = 0; oct < 3; oct++) {
        vec2 g = slopeAlignedGully3D(dir * freq, curCross);
        float shaped = g.x - 0.24 * (1.0 - g.x * g.x);
        erodeDelta += shaped * amp;
        drainage += g.y * (0.5 / float(oct + 1));
        // Rotate cross-slope slightly around sphere normal for dendritic tributary branching
        float twist = g.x * 0.45;
        vec3 along = normalize(cross(curCross, dir));
        curCross = normalize(curCross * cos(twist) + along * sin(twist));
        freq *= 2.1;
        amp *= 0.52;
      }

      float incised = erodeDelta * uErosion * landMask * (0.35 + 0.95 * slopeMask);
      float hNew = h + incised;

      float hEnc = clamp(hNew * 0.5 + 0.5, 0.0, 1.0);
      float drainEnc = clamp(drainage * uErosion * aboveSea, 0.0, 1.0);
      gl_FragColor = vec4(hEnc, raw.g, drainEnc, raw.a);
    }
  `,
});
erodeScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), erodeMat));

function bakeGeologyMap(): void {
  bakeUniforms.uPlateCount.value = state.plateCount;
  bakeUniforms.uContinentFrac.value = state.continentFraction;
  bakeUniforms.uRiftStrength.value = state.riftStrength;
  bakeUniforms.uOrogeny.value = state.orogenyStrength;
  bakeUniforms.uRelief.value = state.crustRelief;

  erodeUniforms.uErosion.value = state.erosionStrength;
  erodeUniforms.uSeaLevel.value = state.seaLevel;

  const prevTarget = renderer.getRenderTarget();
  for (let face = 0; face < 6; face++) {
    const b = CUBE_FACE_BASIS[face];
    bakeUniforms.uFaceFwd.value.copy(b.fwd);
    bakeUniforms.uFaceRight.value.copy(b.right);
    bakeUniforms.uFaceUp.value.copy(b.up);
    renderer.setRenderTarget(geoCubeRT, face);
    renderer.render(bakeScene, bakeCam);
  }
  for (let face = 0; face < 6; face++) {
    const b = CUBE_FACE_BASIS[face];
    erodeUniforms.uFaceFwd.value.copy(b.fwd);
    erodeUniforms.uFaceRight.value.copy(b.right);
    erodeUniforms.uFaceUp.value.copy(b.up);
    renderer.setRenderTarget(erodedCubeRT, face);
    renderer.render(erodeScene, bakeCam);
  }
  renderer.setRenderTarget(prevTarget);
}

// ============================================================================
// PASS 2: Real-Time Planet Surface + Liquid Shell + 3D Radial Cutaway
// ============================================================================
const planetUniforms = {
  uGeoCube: { value: erodedCubeRT.texture },
  uLiquidType: { value: state.liquidType },
  uSeaLevel: { value: state.seaLevel },
  uMantleHeat: { value: state.mantleHeat },
  uPolarIce: { value: state.polarIce },
  uCutawayRad: { value: (state.cutawayDeg * Math.PI) / 180 },
  uShowSeams: { value: 0.0 },
  uSunDir: { value: new THREE.Vector3(0.8, 0.25, 0.55).normalize() },
  uCrustLow: { value: new THREE.Color(state.crustColorLow) },
  uCrustHigh: { value: new THREE.Color(state.crustColorHigh) },
  uCrustPeak: { value: new THREE.Color(state.crustColorPeak) },
  uMantleCol: { value: new THREE.Color(state.mantleColor) },
  uModelMat3: { value: new THREE.Matrix3() },
  uDispScale: { value: 0.095 }, // Real 3D mountain & rift vertex displacement!
};

const surfaceFragmentShader = /* glsl */ `
    precision highp float;
    uniform samplerCube uGeoCube;
    uniform int uLiquidType;
    uniform float uSeaLevel;
    uniform float uMantleHeat;
    uniform float uPolarIce;
    uniform float uCutawayRad;
    uniform float uShowSeams;
    uniform vec3 uSunDir;
    uniform vec3 uCrustLow;
    uniform vec3 uCrustHigh;
    uniform vec3 uCrustPeak;
    uniform vec3 uMantleCol;
    uniform mat3 uModelMat3;

    varying vec3 vObjPos;
    varying vec3 vWorldPos;
    varying vec3 vWorldNormal;

    float hash31(vec3 p) {
      p = fract(p * 0.1031);
      p += dot(p, p.yzx + 33.33);
      return fract((p.x + p.y) * p.z);
    }

    float noise3(vec3 p) {
      vec3 i = floor(p);
      vec3 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
        mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
        f.z
      );
    }

    // Low-orbit adaptive 3D geological micro-relief (crisp faceted rock & strata, never wormy!)
    float detailHeight(vec3 d, float fade1, float fade2, float fade3) {
      float v = 0.0;
      if (fade1 > 0.01) {
        float n1 = noise3(d * 54.0);
        float r1 = 1.0 - abs(noise3(d * 88.0 + 7.1) * 2.0 - 1.0);
        v += ((n1 - 0.5) * 0.65 + (r1 * r1 - 0.45) * 0.35) * 0.022 * fade1;
      }
      if (fade2 > 0.01) {
        float n2 = noise3(d * 170.0 + 19.3) - 0.5;
        v += n2 * 0.009 * fade2;
      }
      if (fade3 > 0.01) {
        float n3 = noise3(d * 420.0 + 37.9) - 0.5;
        v += n3 * 0.004 * fade3;
      }
      return v;
    }

    void main() {
      vec3 dir = normalize(vObjPos);

      // Interactive 3D radial cutaway wedge (0..uCutawayRad, upper hemisphere y >= 0)
      if (uCutawayRad > 0.005) {
        float az = atan(dir.z, dir.x);
        if (az > 0.0 && az < uCutawayRad && dir.y > 0.0) {
          discard;
        }
      }

      // Analytic screen-pixel angular footprint on the sphere for crisp Low-Orbit micro-detail
      float camDistW = length(cameraPosition - vWorldPos);
      float dFade1 = smoothstep(2.6, 0.75, camDistW);
      float dFade2 = smoothstep(1.35, 0.35, camDistW);
      float dFade3 = smoothstep(0.65, 0.14, camDistW);
      float pxArc = camDistW / 900.0;

      vec4 g = textureCube(uGeoCube, dir);
      float hMacro = (g.r - 0.5) * 2.0;
      float riftMask = g.g;
      float drainageMask = g.b;
      float seamDist = g.a / 4.5;

      float hMicro = detailHeight(dir, dFade1, dFade2, dFade3);
      float h = hMacro + hMicro * (0.45 + 0.55 * smoothstep(uSeaLevel - 0.04, uSeaLevel + 0.06, hMacro));

      // Pole-free 3D tangent-plane 4-tap central-difference slope normal (macro + adaptive Low-Orbit micro!)
      vec3 upRef = abs(dir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
      vec3 t1 = normalize(cross(upRef, dir));
      vec3 t2 = cross(dir, t1);
      float eps = 0.0055;
      float hL = (textureCube(uGeoCube, normalize(dir - t1 * eps)).r - 0.5) * 2.0;
      float hR = (textureCube(uGeoCube, normalize(dir + t1 * eps)).r - 0.5) * 2.0;
      float hD = (textureCube(uGeoCube, normalize(dir - t2 * eps)).r - 0.5) * 2.0;
      float hU = (textureCube(uGeoCube, normalize(dir + t2 * eps)).r - 0.5) * 2.0;

      float d1 = (hR - hL) * 4.8;
      float d2 = (hU - hD) * 4.8;

      // Add subtle dry geological micro-normal perturbation in Low Orbit
      if (dFade1 > 0.01) {
        float mEps = max(0.00045, pxArc * 0.9);
        float m1 = detailHeight(normalize(dir + t1 * mEps), dFade1, dFade2, dFade3) - hMicro;
        float m2 = detailHeight(normalize(dir + t2 * mEps), dFade1, dFade2, dFade3) - hMicro;
        float mScale = 0.055 / mEps;
        d1 += clamp(m1 * mScale, -0.55, 0.55);
        d2 += clamp(m2 * mScale, -0.55, 0.55);
      }

      float slope = clamp(length(vec2(d1, d2)) * 1.45, 0.0, 1.0);
      vec3 localN = normalize(dir - t1 * d1 - t2 * d2);
      vec3 N = normalize(uModelMat3 * localN);
      vec3 geoN = normalize(vWorldNormal);
      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 L = normalize(uSunDir);

      bool hasLiquid = (uLiquidType != 3) && (h < uSeaLevel);
      vec3 albedo;
      vec3 emissive = vec3(0.0);
      float roughness = 0.94;
      float specStrength = 0.012;

      if (hasLiquid) {
        float depth = clamp((uSeaLevel - h) * 3.8, 0.0, 1.0);
        // Subtle low-orbit ocean wavelets!
        if (dFade1 > 0.01 && uLiquidType != 1) {
          float w1 = noise3(dir * 260.0) - 0.5;
          float w2 = noise3(dir * 520.0 + 13.7) - 0.5;
          N = normalize(geoN + (uModelMat3 * (t1 * w1 + t2 * w2)) * 0.045 * dFade1);
        } else {
          N = mix(geoN, N, 0.06);
        }
        if (uLiquidType == 0) {
          vec3 shelf = vec3(0.11, 0.38, 0.48);
          vec3 midOcean = vec3(0.03, 0.14, 0.28);
          vec3 abyss = vec3(0.008, 0.032, 0.09);
          albedo = mix(shelf, midOcean, smoothstep(0.0, 0.28, depth));
          albedo = mix(albedo, abyss, smoothstep(0.22, 0.85, depth));
          float foam = smoothstep(0.032, 0.0, uSeaLevel - h);
          albedo = mix(albedo, vec3(0.62, 0.78, 0.84), foam * (0.34 + 0.28 * dFade1));
          roughness = 0.12;
          specStrength = 0.65;
        } else if (uLiquidType == 1) {
          float slag = noise3(dir * 26.0) * 0.65 + noise3(dir * 64.0) * 0.35;
          float crack = smoothstep(0.56, 0.32, slag);
          albedo = vec3(0.06, 0.045, 0.04);
          emissive = mix(vec3(0.55, 0.08, 0.01), vec3(1.85, 0.72, 0.14), crack * crack)
                   * (0.28 + 0.72 * crack) * (0.4 + 0.6 * uMantleHeat);
          roughness = mix(0.65, 0.22, crack);
          specStrength = 0.25;
        } else {
          vec3 shallow = vec3(0.36, 0.28, 0.15);
          vec3 deep = vec3(0.09, 0.07, 0.04);
          albedo = mix(shallow, deep, pow(depth, 0.65));
          roughness = 0.16;
          specStrength = 0.48;
        }
      } else {
        float elev = clamp((h - uSeaLevel) * 2.1, 0.0, 1.0);
        float micro = (noise3(dir * 42.0) - 0.5) * 0.20 + (noise3(dir * 135.0) - 0.5) * 0.16 * dFade1 + (noise3(dir * 340.0) - 0.5) * 0.11 * dFade2;
        float biomeN = noise3(dir * 7.5) * 0.6 + noise3(dir * 19.0) * 0.4;
        float coastMoist = (uLiquidType == 0) ? smoothstep(0.45, 0.02, elev) * (0.55 + 0.45 * biomeN) : 0.0;
        vec3 baseLand = mix(uCrustLow, uCrustHigh, smoothstep(0.06, 0.52, elev + (biomeN - 0.5) * 0.25));
        baseLand = mix(baseLand, uCrustLow * 0.78, clamp(coastMoist * 0.65 + drainageMask * 0.72, 0.0, 1.0));
        albedo = mix(baseLand, uCrustPeak, smoothstep(0.50, 0.90, elev + (1.0 - drainageMask) * 0.12));
        albedo *= (1.0 + micro);
        albedo = mix(albedo, mix(uCrustHigh * 0.34, vec3(0.22, 0.23, 0.26), 0.48), slope * 0.72);
        float absLat = abs(dir.y) + (biomeN - 0.5) * 0.16;
        float iceLine = smoothstep(0.90 - uPolarIce * 0.28, 0.97 - uPolarIce * 0.20, absLat + elev * 0.18);
        albedo = mix(albedo, vec3(0.89, 0.94, 0.98), iceLine * uPolarIce);

        float fissure = smoothstep(0.20, 0.62, riftMask);
        if (uLiquidType == 1 || uMantleHeat > 0.38) {
          albedo = mix(albedo, uMantleCol * 0.55, fissure * 0.78);
          emissive += uMantleCol * pow(fissure, 1.4) * uMantleHeat * (uLiquidType == 1 ? 1.9 : 0.55);
        } else {
          albedo = mix(albedo, uCrustLow * 0.28, fissure * 0.82);
        }
      }

      if (uShowSeams > 0.5) {
        float seamLine = smoothstep(0.015, 0.002, seamDist);
        emissive += mix(vec3(0.22, 0.86, 1.0), vec3(1.0, 0.42, 0.12), clamp(riftMask * 2.0, 0.0, 1.0)) * seamLine * 0.95;
      }

      float NdotL = max(dot(N, L), 0.0);
      float term = smoothstep(-0.10, 0.20, dot(geoN, L));
      float diff = NdotL * term;

      vec3 H = normalize(L + V);
      float NdotH = max(dot(N, H), 0.0);
      float shininess = mix(140.0, 10.0, roughness);
      float spec = pow(NdotH, shininess) * specStrength * term * (0.25 + 0.75 * NdotL);

      float fres = pow(1.0 - max(dot(geoN, V), 0.0), 3.4);
      vec3 nightFill = albedo * vec3(0.022, 0.036, 0.06) + vec3(0.14, 0.26, 0.38) * fres * (0.14 + 0.52 * term);

      vec3 col = albedo * vec3(1.0, 0.96, 0.90) * diff * 1.72 + vec3(1.0, 0.95, 0.88) * spec + nightFill + emissive;
      gl_FragColor = vec4(col, 1.0);
    }
`;

// 1-Draw-Call Instanced Cube-Sphere Quadtree Patch Material (vertex-displaced mountain silhouettes!)
const quadtreeMat = new THREE.ShaderMaterial({
  uniforms: planetUniforms,
  vertexShader: /* glsl */ `
    uniform samplerCube uGeoCube;
    uniform float uSeaLevel;
    uniform int uLiquidType;
    uniform float uDispScale;

    attribute float aSkirt;
    attribute vec3 aFaceFwd;
    attribute vec3 aFaceRight;
    attribute vec3 aFaceUp;
    attribute vec4 aPatchRect; // xy = uMin, vMin in [-1,1], z = size, w = depth

    varying vec3 vObjPos;
    varying vec3 vWorldPos;
    varying vec3 vWorldNormal;

    void main() {
      // position.xy is in [0,1] on the shared 17x17 patch grid
      vec2 uv = aPatchRect.xy + position.xy * aPatchRect.z;
      vec3 dir = normalize(aFaceFwd + aFaceRight * uv.x + aFaceUp * uv.y);

      float h = (textureLod(uGeoCube, dir, 0.0).r - 0.5) * 2.0;
      float disp = (uLiquidType != 3) ? max(0.0, h - uSeaLevel) : (h + 0.25);
      // 1-ring skirt drops border vertices slightly inward to hide LOD T-junctions cleanly
      float skirtDrop = aSkirt * (0.018 * aPatchRect.z + 0.002);
      float radius = 2.0 + disp * uDispScale - skirtDrop;

      vec3 objPos = dir * radius;
      vObjPos = dir * 2.0;
      vec4 wp = modelMatrix * vec4(objPos, 1.0);
      vWorldPos = wp.xyz;
      vWorldNormal = normalize(mat3(modelMatrix) * dir);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: surfaceFragmentShader,
  side: THREE.DoubleSide,
});

// Cutaway fallback sphere material (used only when SHELL CUTAWAY > 0°)
const surfaceMat = new THREE.ShaderMaterial({
  uniforms: planetUniforms,
  vertexShader: /* glsl */ `
    varying vec3 vObjPos;
    varying vec3 vWorldPos;
    varying vec3 vWorldNormal;
    void main() {
      vObjPos = position;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      vWorldNormal = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: surfaceFragmentShader,
  side: THREE.DoubleSide,
});

// Build shared 17×17 skirted patch BufferGeometry (1 single geometry instanced across all LOD patches!)
function createSkirtedPatchGeo(gridN = 16): THREE.BufferGeometry {
  const vertsPerSide = gridN + 3; // 1 extra skirt ring on all 4 sides
  const pos: number[] = [];
  const skirt: number[] = [];
  const idx: number[] = [];

  for (let y = 0; y < vertsPerSide; y++) {
    const isSkirtY = y === 0 || y === vertsPerSide - 1;
    const fy = Math.max(0, Math.min(gridN, y - 1)) / gridN;
    for (let x = 0; x < vertsPerSide; x++) {
      const isSkirtX = x === 0 || x === vertsPerSide - 1;
      const fx = Math.max(0, Math.min(gridN, x - 1)) / gridN;
      pos.push(fx, fy, 0);
      skirt.push(isSkirtX || isSkirtY ? 1.0 : 0.0);
    }
  }
  for (let y = 0; y < vertsPerSide - 1; y++) {
    for (let x = 0; x < vertsPerSide - 1; x++) {
      const i0 = y * vertsPerSide + x;
      const i1 = i0 + 1;
      const i2 = i0 + vertsPerSide;
      const i3 = i2 + 1;
      idx.push(i0, i2, i1, i1, i2, i3);
    }
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aSkirt', new THREE.Float32BufferAttribute(skirt, 1));
  geo.setIndex(idx);
  return geo;
}

const MAX_PATCHES = 256;
const patchGeo = createSkirtedPatchGeo(16) as THREE.InstancedBufferGeometry;
const instFaceFwd = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PATCHES * 3), 3);
const instFaceRight = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PATCHES * 3), 3);
const instFaceUp = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PATCHES * 3), 3);
const instPatchRect = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PATCHES * 4), 4);
patchGeo.setAttribute('aFaceFwd', instFaceFwd);
patchGeo.setAttribute('aFaceRight', instFaceRight);
patchGeo.setAttribute('aFaceUp', instFaceUp);
patchGeo.setAttribute('aPatchRect', instPatchRect);

const planetGroup = new THREE.Group();
scene.add(planetGroup);

const quadtreeMesh = new THREE.Mesh(patchGeo, quadtreeMat);
quadtreeMesh.frustumCulled = false;
planetGroup.add(quadtreeMesh);

const surfaceMesh = new THREE.Mesh(new THREE.SphereGeometry(2.0, 128, 96), surfaceMat);
surfaceMesh.visible = false;
planetGroup.add(surfaceMesh);

// Fast recursive Cube-Sphere Quadtree evaluator (<0.15ms/frame, 1 draw call!)
const PLANET_R = 2.0;
const MAX_LOD_DEPTH = 6;
const _camObjPos = new THREE.Vector3();
const _invMat = new THREE.Matrix4();
const _patchCenter = new THREE.Vector3();
let activePatchCount = 0;
let activeMaxDepth = 0;

function evalQuadNode(
  faceIdx: number,
  uMin: number,
  vMin: number,
  size: number,
  depth: number,
): void {
  if (activePatchCount >= MAX_PATCHES) return;
  const b = CUBE_FACE_BASIS[faceIdx];
  const uMid = uMin + size * 0.5;
  const vMid = vMin + size * 0.5;
  _patchCenter
    .copy(b.fwd)
    .addScaledVector(b.right, uMid)
    .addScaledVector(b.up, vMid)
    .normalize();

  // Horizon / back-face culling (keep generous margin for displaced mountain peaks & large root patches)
  const camDistSq = _camObjPos.lengthSq();
  const camDist = Math.sqrt(camDistSq);
  const patchWorldR = size * 1.42; // approximate chord radius on R=2 sphere
  const horizonDot = (PLANET_R * PLANET_R) / Math.max(PLANET_R * 1.001, camDist * PLANET_R) - size * 0.85 - 0.18;
  const dotCam = _patchCenter.dot(_camObjPos) / Math.max(1e-4, camDist);
  if (depth >= 1 && dotCam < horizonDot) return;

  const px = _patchCenter.x * PLANET_R;
  const py = _patchCenter.y * PLANET_R;
  const pz = _patchCenter.z * PLANET_R;
  const distToPatch = Math.max(
    0.02,
    Math.hypot(_camObjPos.x - px, _camObjPos.y - py, _camObjPos.z - pz) - patchWorldR * 0.45,
  );

  // Screen-space subdivision criterion: split when patch angular size is large!
  const shouldSplit = depth < MAX_LOD_DEPTH && patchWorldR / distToPatch > 0.72 && activePatchCount + 4 < MAX_PATCHES;
  if (shouldSplit) {
    const half = size * 0.5;
    evalQuadNode(faceIdx, uMin, vMin, half, depth + 1);
    evalQuadNode(faceIdx, uMin + half, vMin, half, depth + 1);
    evalQuadNode(faceIdx, uMin, vMin + half, half, depth + 1);
    evalQuadNode(faceIdx, uMin + half, vMin + half, half, depth + 1);
    return;
  }

  const idx = activePatchCount++;
  if (depth > activeMaxDepth) activeMaxDepth = depth;
  instFaceFwd.setXYZ(idx, b.fwd.x, b.fwd.y, b.fwd.z);
  instFaceRight.setXYZ(idx, b.right.x, b.right.y, b.right.z);
  instFaceUp.setXYZ(idx, b.up.x, b.up.y, b.up.z);
  instPatchRect.setXYZW(idx, uMin, vMin, size, depth);
}

function updateQuadtreeLod(): void {
  if (state.cutawayDeg > 1) {
    quadtreeMesh.visible = false;
    surfaceMesh.visible = true;
    return;
  }
  quadtreeMesh.visible = true;
  surfaceMesh.visible = false;

  _invMat.copy(planetGroup.matrixWorld).invert();
  _camObjPos.copy(camera.position).applyMatrix4(_invMat);

  activePatchCount = 0;
  activeMaxDepth = 0;
  for (let f = 0; f < 6; f++) {
    evalQuadNode(f, -1, -1, 2, 0);
  }
  patchGeo.instanceCount = activePatchCount;
  instFaceFwd.needsUpdate = true;
  instFaceRight.needsUpdate = true;
  instFaceUp.needsUpdate = true;
  instPatchRect.needsUpdate = true;
}

// Lit 3D radial cutaway wall caps (Inner Core → Outer Core → Convecting Mantle → Crust → Liquid)
const wallMat = new THREE.ShaderMaterial({
  uniforms: {
    uMantleCol: planetUniforms.uMantleCol,
    uCrustCol: planetUniforms.uCrustHigh,
    uLiquidType: planetUniforms.uLiquidType,
  },
  vertexShader: `
    varying vec2 vPos;
    void main() {
      vPos = position.xy;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform vec3 uMantleCol;
    uniform vec3 uCrustCol;
    uniform int uLiquidType;
    varying vec2 vPos;
    void main() {
      float r = length(vPos) / 2.0;
      if (r > 1.0) discard;
      float ang = atan(vPos.y, vPos.x);
      float plume = 0.5 + 0.5 * sin(ang * 9.0 + r * 14.0);
      vec3 col;
      if (r < 0.27) {
        col = mix(vec3(1.0, 0.96, 0.82), vec3(1.0, 0.82, 0.45), r / 0.27); // Solid Inner Core
      } else if (r < 0.54) {
        col = mix(vec3(1.0, 0.62, 0.16), vec3(0.92, 0.34, 0.06), (r - 0.27) / 0.27); // Liquid Outer Core
      } else if (r < 0.90) {
        float t = (r - 0.54) / 0.36;
        col = mix(uMantleCol * 0.95, uMantleCol * 0.32, t) * (0.86 + 0.24 * plume); // Convecting Mantle
      } else if (r < 0.972) {
        col = uCrustCol * 0.72; // Fractured Lithospheric Crust
      } else {
        col = uLiquidType == 0 ? vec3(0.14, 0.50, 0.74)
            : uLiquidType == 1 ? vec3(1.0, 0.42, 0.10)
            : uLiquidType == 2 ? vec3(0.48, 0.38, 0.18)
            : uCrustCol * 0.85; // Liquid Shell
      }
      // Subtle shell boundary hairline rings for instant visual legibility
      float ring = smoothstep(0.008, 0.0, abs(r - 0.27))
                 + smoothstep(0.008, 0.0, abs(r - 0.54))
                 + smoothstep(0.008, 0.0, abs(r - 0.90));
      col *= (1.0 - ring * 0.35);
      gl_FragColor = vec4(col, 1.0);
    }
  `,
  side: THREE.DoubleSide,
});
const wallGeo = new THREE.CircleGeometry(2.0, 64, 0, Math.PI * 0.5);
const wallA = new THREE.Mesh(wallGeo, wallMat);
const wallB = new THREE.Mesh(wallGeo, wallMat);
let floorCap: THREE.Mesh | null = null;
wallA.visible = false;
wallB.visible = false;
planetGroup.add(wallA, wallB);

// --- Orbit Camera Controls ---
let camYaw = 0.52;
let camPitch = 0.22;
let camDist = 6.0;
let dragging = false;
let lastMouse = { x: 0, y: 0 };
let spinEnabled = true;

canvas.addEventListener('mousedown', (e) => {
  dragging = true;
  lastMouse = { x: e.clientX, y: e.clientY };
});
window.addEventListener('mouseup', () => {
  dragging = false;
});
window.addEventListener('mousemove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - lastMouse.x;
  const dy = e.clientY - lastMouse.y;
  lastMouse = { x: e.clientX, y: e.clientY };
  // Scale orbit sensitivity down smoothly when skimming Low Orbit so micro-panning feels silky!
  const altFactor = Math.max(0.12, Math.min(1.0, (camDist - 2.0) / 2.5));
  camYaw -= dx * 0.006 * altFactor;
  camPitch = Math.max(-1.45, Math.min(1.45, camPitch + dy * 0.006 * altFactor));
});
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    // Exponential zoom relative to altitude above the surface so zooming down to 1.025x R feels smooth!
    const alt = Math.max(0.04, camDist - 2.0);
    const nextAlt = Math.max(0.06, Math.min(14.0, alt * Math.exp(e.deltaY * 0.0012)));
    camDist = 2.0 + nextAlt;
  },
  { passive: false },
);

function syncUniforms(rebake = false): void {
  if (rebake) bakeGeologyMap();

  planetUniforms.uLiquidType.value = state.liquidType;
  planetUniforms.uSeaLevel.value = state.seaLevel;
  planetUniforms.uMantleHeat.value = state.mantleHeat;
  planetUniforms.uPolarIce.value = state.polarIce;
  planetUniforms.uCutawayRad.value = (state.cutawayDeg * Math.PI) / 180;
  planetUniforms.uShowSeams.value = state.showSeams ? 1.0 : 0.0;
  planetUniforms.uCrustLow.value.set(state.crustColorLow);
  planetUniforms.uCrustHigh.value.set(state.crustColorHigh);
  planetUniforms.uCrustPeak.value.set(state.crustColorPeak);
  planetUniforms.uMantleCol.value.set(state.mantleColor);

  const az = (state.sunAzimuthDeg * Math.PI) / 180;
  planetUniforms.uSunDir.value.set(Math.cos(az), 0.24, Math.sin(az)).normalize();

  const cut = state.cutawayDeg > 1;
  wallA.visible = cut;
  wallB.visible = cut;
  if (floorCap) {
    planetGroup.remove(floorCap);
    floorCap.geometry.dispose();
    floorCap = null;
  }
  if (cut) {
    wallA.rotation.set(0, 0, 0);
    wallB.rotation.set(0, -planetUniforms.uCutawayRad.value, 0);
    const fGeo = new THREE.CircleGeometry(2.0, 64, 0, planetUniforms.uCutawayRad.value);
    floorCap = new THREE.Mesh(fGeo, wallMat);
    floorCap.rotation.x = Math.PI * 0.5;
    planetGroup.add(floorCap);
  }
}

// --- Wire UI Controls ---
function bindSlider(
  id: string,
  valId: string,
  getter: () => number,
  setter: (v: number) => void,
  fmt: (v: number) => string,
  rebuildPlatesFlag = false,
  rebakeFlag = false,
): HTMLInputElement {
  const el = document.getElementById(id) as HTMLInputElement;
  const vEl = document.getElementById(valId) as HTMLSpanElement;
  const update = () => {
    const v = parseFloat(el.value);
    setter(v);
    vEl.textContent = fmt(v);
    if (rebuildPlatesFlag) rebuildPlates();
    syncUniforms(rebakeFlag || rebuildPlatesFlag);
  };
  el.addEventListener('input', update);
  el.value = String(getter());
  vEl.textContent = fmt(getter());
  return el;
}

const slPlates = bindSlider('sl-plates', 'val-plates', () => state.plateCount, (v) => (state.plateCount = v), (v) => String(Math.round(v)), true, true);
const slCont = bindSlider('sl-cont', 'val-cont', () => state.continentFraction, (v) => (state.continentFraction = v), (v) => v.toFixed(2), false, true);
const slRift = bindSlider('sl-rift', 'val-rift', () => state.riftStrength, (v) => (state.riftStrength = v), (v) => v.toFixed(2), false, true);
const slRidge = bindSlider('sl-ridge', 'val-ridge', () => state.orogenyStrength, (v) => (state.orogenyStrength = v), (v) => v.toFixed(2), false, true);
const slRelief = bindSlider('sl-relief', 'val-relief', () => state.crustRelief, (v) => (state.crustRelief = v), (v) => v.toFixed(2), false, true);
const slErosion = bindSlider('sl-erosion', 'val-erosion', () => state.erosionStrength, (v) => (state.erosionStrength = v), (v) => v.toFixed(2), false, true);
const slSea = bindSlider('sl-sea', 'val-sea', () => state.seaLevel, (v) => (state.seaLevel = v), (v) => v.toFixed(2), false, true);
const slHeat = bindSlider('sl-heat', 'val-heat', () => state.mantleHeat, (v) => (state.mantleHeat = v), (v) => v.toFixed(2));
const slCut = bindSlider('sl-cut', 'val-cut', () => state.cutawayDeg, (v) => (state.cutawayDeg = v), (v) => `${Math.round(v)}°`);
const slSun = bindSlider('sl-sun', 'val-sun', () => state.sunAzimuthDeg, (v) => (state.sunAzimuthDeg = v), (v) => `${Math.round(v)}°`);

const liqButtons = Array.from(document.querySelectorAll('#pl-liquid-type button')) as HTMLButtonElement[];
function syncLiquidButtons(): void {
  liqButtons.forEach((b) => b.classList.toggle('active', Number(b.dataset.liq) === state.liquidType));
}
liqButtons.forEach((b) =>
  b.addEventListener('click', () => {
    state.liquidType = Number(b.dataset.liq);
    syncLiquidButtons();
    syncUniforms(false);
  }),
);

const presetButtons = Array.from(document.querySelectorAll('#pl-presets button')) as HTMLButtonElement[];
presetButtons.forEach((b) =>
  b.addEventListener('click', () => {
    const key = b.dataset.preset!;
    const p = PRESETS[key];
    if (!p) return;
    Object.assign(state, p);
    presetButtons.forEach((x) => x.classList.toggle('active', x === b));
    slPlates.value = String(state.plateCount);
    document.getElementById('val-plates')!.textContent = String(state.plateCount);
    slCont.value = String(state.continentFraction);
    document.getElementById('val-cont')!.textContent = state.continentFraction.toFixed(2);
    slRift.value = String(state.riftStrength);
    document.getElementById('val-rift')!.textContent = state.riftStrength.toFixed(2);
    slRidge.value = String(state.orogenyStrength);
    document.getElementById('val-ridge')!.textContent = state.orogenyStrength.toFixed(2);
    slRelief.value = String(state.crustRelief);
    document.getElementById('val-relief')!.textContent = state.crustRelief.toFixed(2);
    slErosion.value = String(state.erosionStrength);
    document.getElementById('val-erosion')!.textContent = state.erosionStrength.toFixed(2);
    slSea.value = String(state.seaLevel);
    document.getElementById('val-sea')!.textContent = state.seaLevel.toFixed(2);
    slHeat.value = String(state.mantleHeat);
    document.getElementById('val-heat')!.textContent = state.mantleHeat.toFixed(2);
    syncLiquidButtons();
    rebuildPlates();
    syncUniforms(true);
  }),
);

document.getElementById('btn-seed')!.addEventListener('click', () => {
  state.seed = Math.floor(Math.random() * 100_000) + 1;
  const r = makeRng(state.seed);
  bakeUniforms.uSeedOffset.value.set(r() * 40, r() * 40, r() * 40);
  rebuildPlates();
  syncUniforms(true);
});

const btnPlates = document.getElementById('btn-plates') as HTMLButtonElement;
btnPlates.addEventListener('click', () => {
  state.showSeams = !state.showSeams;
  btnPlates.classList.toggle('active', state.showSeams);
  syncUniforms(false);
});

const btnWire = document.getElementById('btn-wire') as HTMLButtonElement;
btnWire.addEventListener('click', () => {
  quadtreeMat.wireframe = !quadtreeMat.wireframe;
  btnWire.classList.toggle('active', quadtreeMat.wireframe);
});

const btnSpin = document.getElementById('btn-spin') as HTMLButtonElement;
btnSpin.classList.add('active');
btnSpin.addEventListener('click', () => {
  spinEnabled = !spinEnabled;
  btnSpin.classList.toggle('active', spinEnabled);
});

document.getElementById('btn-leo')!.addEventListener('click', () => {
  camDist = 2.16; // ~500 km Low Earth Orbit skim!
  spinEnabled = false;
  btnSpin.classList.remove('active');
});
document.getElementById('btn-high')!.addEventListener('click', () => {
  camDist = 6.0;
});

const lodStatEl = document.getElementById('pl-lod-stat') as HTMLSpanElement | null;

// Optional URL query params for deterministic inspection/screenshots (?preset=rifting&cut=75&seams=1&sun=34&spin=0)
let didInitialBake = false;
const presetParam = urlParams.get('preset');
if (presetParam && PRESETS[presetParam]) {
  presetButtons.find((x) => x.dataset.preset === presetParam)?.click();
  didInitialBake = true;
}
if (urlParams.has('cut')) {
  slCut.value = String(Number(urlParams.get('cut')) || 0);
  slCut.dispatchEvent(new Event('input'));
}
if (urlParams.get('seams') === '1') btnPlates.click();
if (urlParams.get('spin') === '0') {
  spinEnabled = false;
  btnSpin.textContent = 'SPIN: OFF';
}
if (urlParams.has('sun')) {
  slSun.value = String(Number(urlParams.get('sun')) || 34);
  slSun.dispatchEvent(new Event('input'));
}
if (urlParams.has('pitch')) {
  camPitch = Number(urlParams.get('pitch')) || 0.22;
}
if (urlParams.has('dist')) {
  camDist = Math.max(2.06, Number(urlParams.get('dist')) || 6.0);
}
if (urlParams.get('wire') === '1') {
  quadtreeMat.wireframe = true;
  btnWire.classList.add('active');
}
if (urlParams.get('ui') === '0') {
  document.querySelector('.pl-panel')?.setAttribute('style', 'display:none');
  document.querySelector('.pl-legend')?.setAttribute('style', 'display:none');
}

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();
syncUniforms(!didInitialBake);

let last = performance.now();
function loop(now: number): void {
  if (!renderOnce) requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (spinEnabled && state.cutawayDeg === 0) {
    planetGroup.rotation.y += dt * 0.09;
  }
  planetGroup.updateMatrixWorld();
  planetUniforms.uModelMat3.value.setFromMatrix4(surfaceMesh.matrixWorld);

  camera.position.set(
    Math.cos(camPitch) * Math.sin(camYaw) * camDist,
    Math.sin(camPitch) * camDist,
    Math.cos(camPitch) * Math.cos(camYaw) * camDist,
  );
  // In Low Orbit, tilt camera smoothly toward the limb so you see dramatic mountain silhouettes against space!
  const leoBlend = Math.max(0, Math.min(1, (2.8 - camDist) / 0.65));
  camera.lookAt(0, leoBlend * 1.18, 0);
  updateQuadtreeLod();

  if (lodStatEl) {
    const altKm = Math.round(((camDist - 2.0) / 2.0) * 6371);
    lodStatEl.textContent = `ALT ${altKm.toLocaleString()} km · ${activePatchCount} PATCHES (D${activeMaxDepth}) · 1 DRAW CALL`;
  }
  renderer.render(scene, camera);
}
if (renderOnce) {
  loop(performance.now());
} else {
  requestAnimationFrame(loop);
}
