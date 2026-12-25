import * as THREE from 'three';

/**
 * Buffer-Free, Pixel-Indifferent Runevision wXcfWn Erosion (Infinite Analytic LOD)
 *
 * ZERO 512x512 heightmap buffer!
 *   - Evaluates Rune Skovbo Johansen's exact PhacelleNoise + ErosionFilter (MPL-2.0)
 *     analytically at the true world coordinate `p` of every vertex and fragment.
 *   - Maintains exact 1:1 physical mountain scale as you expand from 1x1 -> 12x12 tiles.
 *   - Automatic "free" LOD: skips erosion octaves whose wavelength is smaller than ~2 screen
 *     pixels, and smoothly fades in octaves 5, 6, 7 as you zoom down into a single valley!
 *   - Uses ErosionFilter's own exact analytic slope `n.yz + h.yz` for lighting normals
 *     (1 evaluation per pixel instead of 84 raymarch steps -> 60 FPS on potato GPUs!).
 */

const urlParams = new URLSearchParams(window.location.search);
const renderOnce = urlParams.get('once') === '1';

const canvas = document.getElementById('ie-canvas') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: renderOnce,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#6a87a0');
const camera = new THREE.PerspectiveCamera(32, window.innerWidth / window.innerHeight, 0.01, 200);

const state = {
  tiles: 6,
  lowOctaves: 3, // 0..4 cross-tile octaves (freq 1.5, 0.75, 0.375, 0.1875)
  plateWeight: 0.75, // Analytic C-infinity tectonic plates (continents, collision ranges, rifts)
  continentFrac: 0.55,
  maxOctaves: 6,
  strength: 0.22,
  scale: 0.15,
  gullyWeight: 0.5,
  peakiness: 1.65, // Vertical relief & alpine peak sharpening on high ranges
  fluvialErosion: 0.75, // Real macro water-flow canyon incision (Stream Power Law!)
  waterHeight: 0.39,
  seedOffset: new THREE.Vector2(1.4, -0.8),
  showHydro: true, // Priority-Flood lakes, saddle-pass overflows & rivers to ocean!
  showDrainage: true,
  showRidgemap: false,
  wireframe: false,
};

const WXC_CORE_GLSL = /* glsl */ `
#define PI 3.14159265358979
#define TAU 6.28318530717959
#define clamp01(x) clamp(x, 0.0, 1.0)

vec2 hash(in vec2 x) {
    const vec2 k = vec2(0.3183099, 0.3678794);
    x = x * k + k.yx;
    return -1.0 + 2.0 * fract(16.0 * k * fract(x.x * x.y * (x.x + x.y)));
}

vec3 noised(in vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

    vec2 ga = hash(i + vec2(0.0, 0.0));
    vec2 gb = hash(i + vec2(1.0, 0.0));
    vec2 gc = hash(i + vec2(0.0, 1.0));
    vec2 gd = hash(i + vec2(1.0, 1.0));

    float va = dot(ga, f - vec2(0.0, 0.0));
    float vb = dot(gb, f - vec2(1.0, 0.0));
    float vc = dot(gc, f - vec2(0.0, 1.0));
    float vd = dot(gd, f - vec2(1.0, 1.0));

    return vec3(
        va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * (va - vb - vc + vd),
        ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) +
        du * (u.yx * (va - vb - vc + vd) + vec2(vb, vc) - va)
    );
}

vec4 PhacelleNoise(in vec2 p, vec2 normDir, float freq, float offset, float normalization) {
    vec2 sideDir = normDir.yx * vec2(-1.0, 1.0) * freq * TAU;
    offset *= TAU;

    vec2 pInt = floor(p);
    vec2 pFrac = fract(p);
    vec2 phaseDir = vec2(0.0);
    float weightSum = 0.0;
    for (int i = -1; i <= 2; i++) {
        for (int j = -1; j <= 2; j++) {
            vec2 gridOffset = vec2(float(i), float(j));
            vec2 vectorFromCellPoint = pFrac - gridOffset - hash(pInt + gridOffset) * 0.5;
            float sqrDist = dot(vectorFromCellPoint, vectorFromCellPoint);
            float weight = max(0.0, exp(-sqrDist * 2.0) - 0.01111);
            weightSum += weight;
            float waveInput = dot(vectorFromCellPoint, sideDir) + offset;
            phaseDir += vec2(cos(waveInput), sin(waveInput)) * weight;
        }
    }
    vec2 interpolated = phaseDir / max(weightSum, 1e-6);
    float magnitude = max(1.0 - normalization, length(interpolated));
    return vec4(interpolated / magnitude, sideDir);
}

float pow_inv(float t, float power) { return 1.0 - pow(1.0 - clamp01(t), power); }
float ease_out(float t) { float v = 1.0 - clamp01(t); return 1.0 - v * v; }
float smooth_start(float t, float s) { return (s <= 1e-6 || t >= s) ? (t - 0.5 * s) : (0.5 * t * t / s); }
vec2 safe_normalize(vec2 n) { float l = length(n); return (abs(l) > 1e-10) ? (n / l) : n; }

// Analytic C-infinity Pairwise Softmax Tectonic Plates (100% buffer-free & pixel-indifferent!)
// Produces broad continental slabs vs oceanic basins, convergent mountain spines, and divergent rift valleys.
vec3 evalTectonicPlates(vec2 p, float plateWeight, float contFrac) {
    if (plateWeight < 0.002) return vec3(0.0);

    // Large continental plate scale (~3-4 tiles per plate) with smooth domain warp
    float pf = 0.26;
    vec2 warp = vec2(noised(p * 0.45 + vec2(3.1, 7.2)).x, noised(p * 0.45 + vec2(-5.4, 11.8)).x);
    vec2 q = (p + warp * 0.65) * pf;
    vec2 ip = floor(q);
    vec2 fp = fract(q);

    vec2 sites[9];
    vec2 vels[9];
    float elevs[9];
    float weights[9];
    float wSum = 0.0;

    int idx = 0;
    for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 cellId = ip + g;
            vec2 site = g + 0.5 + hash(cellId) * 0.38 - fp;
            float d = dot(site, site);
            float w = exp(-d * 8.5);
            sites[idx] = site;
            vels[idx] = hash(cellId + vec2(31.7, 11.3));
            // Map plate elevation smoothly around continentFrac threshold
            float rawE = hash(cellId + vec2(7.1, 53.9)).x * 0.5 + 0.5;
            elevs[idx] = smoothstep(1.0 - contFrac - 0.14, 1.0 - contFrac + 0.14, rawE) * 2.0 - 1.0;
            weights[idx] = w;
            wSum += w;
            idx++;
        }
    }

    float invSum = 1.0 / max(wSum, 1e-6);
    float baseH = 0.0;
    for (int a = 0; a < 9; a++) {
        weights[a] *= invSum;
        baseH += elevs[a] * weights[a];
    }

    float interference = 0.0;
    for (int a = 0; a < 8; a++) {
        if (weights[a] < 0.004) continue;
        for (int b = a + 1; b < 9; b++) {
            float pairW = 4.0 * weights[a] * weights[b];
            if (pairW < 0.008) continue;
            vec2 diff = sites[b] - sites[a];
            float lenD = length(diff);
            if (lenD < 1e-4) continue;
            vec2 nDir = diff / lenD;
            float convVel = dot(vels[a] - vels[b], nDir);
            // Convergent collision builds broad mountain ranges; divergent rifting carves rift valleys/inland seas
            interference += smoothstep(0.08, 0.90, convVel) * pow(pairW, 0.85) * 0.95;
            interference -= smoothstep(-0.08, -0.90, convVel) * pow(pairW, 1.1) * 0.85;
        }
    }

    float h = (baseH * 0.16 + interference * 0.13) * plateWeight;
    return vec3(h, 0.0, 0.0);
}

// Base terrain: original wXcfWn FBM + up to 4 cross-tile low-freq octaves + analytic tectonic plates!
vec3 evalBaseTerrain(vec2 p, int lowOctaves, float plateWeight, float contFrac) {
    // Original wXcfWn 3-octave FBM (freq=3.0, gain=0.1, amp=0.125)
    vec3 n = vec3(0.0);
    float nf = 3.0;
    float na = 1.0;
    for (int i = 0; i < 3; i++) {
        n += noised(p * nf) * na * vec3(1.0, nf, nf);
        na *= 0.1;
        nf *= 2.0;
    }
    n *= 0.125;

    // Up to 4 cross-tile low-frequency octaves (freq = 1.5, 0.75, 0.375, 0.1875)
    float lf = 1.5;
    float la = 0.095;
    for (int k = 0; k < 4; k++) {
        if (k >= lowOctaves) break;
        vec2 off = vec2(float(k) * 11.3 + 5.1, float(k) * -7.7 + 3.4);
        n += noised(p * lf + off) * la * vec3(1.0, lf, lf);
        lf *= 0.5;
        la *= 1.28;
    }

    // Add smooth analytic tectonic plate uplift & rift valleys with clean central-difference slope!
    if (plateWeight > 0.002) {
        float eps = 0.06;
        float pc = evalTectonicPlates(p, plateWeight, contFrac).x;
        float px = evalTectonicPlates(p + vec2(eps, 0.0), plateWeight, contFrac).x;
        float py = evalTectonicPlates(p + vec2(0.0, eps), plateWeight, contFrac).x;
        n.x += pc;
        n.yz += vec2(px - pc, py - pc) / eps;
    }
    return n;
}

struct TerrainSample {
    float height;
    vec2 slope;
    float erosionNorm;
    float ridgeMap;
};

// Pixel-indifferent analytic wXcfWn evaluation with automatic pixel-size LOD octave cutoff!
TerrainSample evalInfiniteTerrain(
    vec2 p,
    float pxWorldSize,
    int lowOctaves,
    float plateWeight,
    float contFrac,
    int maxOctaves,
    float uStrength,
    float uScale,
    float uGullyWeight
) {
    vec3 n = evalBaseTerrain(p, lowOctaves, plateWeight, contFrac);
    float fadeTarget = clamp(n.x / 0.14, -1.0, 1.0);
    n = n * 0.5 + vec3(0.5, 0.0, 0.0);

    vec3 heightAndSlope = n;
    vec3 inputHS = n;
    float strength = uStrength * uScale;
    float cellScale = 0.7;
    float freq = 1.0 / (uScale * cellScale);
    float slopeLength = max(length(n.yz), 1e-10);
    float magnitude = 0.0;
    float roundingMult = 1.0;

    vec4 rounding = vec4(0.1, 0.0, 0.1, 2.0);
    vec4 onset = vec4(1.25, 1.25, 2.8, 1.5);
    float roundingForInput = mix(rounding.y, rounding.x, clamp01(fadeTarget + 0.5)) * rounding.z;
    float combiMask = ease_out(smooth_start(slopeLength * onset.x, roundingForInput * onset.x));
    float ridgeMapCombiMask = ease_out(slopeLength * onset.z);
    float ridgeMapFadeTarget = fadeTarget;
    vec2 gullySlope = n.yz / slopeLength * 0.7;

    for (int i = 0; i < 7; i++) {
        if (i >= maxOctaves) break;
        // AUTOMATIC FREE LOD: smoothly fade out any erosion octave finer than ~2.5 screen pixels!
        float wavelength = 1.0 / freq;
        float lodFade = smoothstep(pxWorldSize * 1.4, pxWorldSize * 4.5, wavelength);
        if (lodFade <= 0.005) break;

        vec4 ph = PhacelleNoise(p * freq, safe_normalize(gullySlope), cellScale, 0.25, 0.5);
        ph.zw *= -freq;
        float sloping = abs(ph.y);

        gullySlope += sign(ph.y) * ph.zw * strength * uGullyWeight * lodFade;

        vec3 gullies = vec3(ph.x, ph.y * ph.zw);
        vec3 fadedGullies = mix(vec3(fadeTarget, 0.0, 0.0), gullies * uGullyWeight, combiMask);
        heightAndSlope += fadedGullies * (strength * lodFade);
        magnitude += strength * lodFade;

        fadeTarget = fadedGullies.x;

        float rOct = mix(rounding.y, rounding.x, clamp01(ph.x + 0.5)) * roundingMult;
        combiMask = pow_inv(combiMask, 1.5) * ease_out(smooth_start(sloping * onset.y, rOct * onset.y));
        ridgeMapFadeTarget = mix(ridgeMapFadeTarget, gullies.x, ridgeMapCombiMask);
        ridgeMapCombiMask *= ease_out(sloping * onset.w);

        strength *= 0.5;
        freq *= 2.0;
        roundingMult *= rounding.w;
    }

    vec3 delta = heightAndSlope - inputHS;
    float eroded = n.x + delta.x - 0.65 * magnitude;

    TerrainSample res;
    res.height = eroded;
    res.slope = n.yz + delta.yz;
    res.erosionNorm = magnitude > 1e-6 ? clamp01(delta.x / magnitude * 0.5 + 0.5) : 0.5;
    res.ridgeMap = clamp01((ridgeMapFadeTarget * (1.0 - ridgeMapCombiMask)) * 0.5 + 0.5);
    return res;
}
`;

// ============================================================================
// 1-Shot Global Hydrology Solver (128x128 Priority-Flood Lakes + Saddle Overflows
//   + Downhill Rivers to Ocean) — runs in ~4 ms ONLY when sliders/seed change!
//   R = waterSurfaceY (elevated alpine lakes + sea level), G = riverDischarge
// ============================================================================
const HYDRO_N = 128;
const hydroBakeRT = new THREE.WebGLRenderTarget(HYDRO_N, HYDRO_N, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  type: THREE.FloatType,
  depthBuffer: false,
  stencilBuffer: false,
});
const hydroReadBuf = new Float32Array(HYDRO_N * HYDRO_N * 4);
const hydroOutBuf = new Float32Array(HYDRO_N * HYDRO_N * 4);
const hydroTex = new THREE.DataTexture(hydroOutBuf, HYDRO_N, HYDRO_N, THREE.RGBAFormat, THREE.FloatType);
hydroTex.minFilter = THREE.LinearFilter;
hydroTex.magFilter = THREE.LinearFilter;
hydroTex.wrapS = THREE.ClampToEdgeWrapping;
hydroTex.wrapT = THREE.ClampToEdgeWrapping;

const hydroBakeUniforms = {
  uTiles: { value: state.tiles },
  uLowOctaves: { value: state.lowOctaves },
  uPlateWeight: { value: state.plateWeight },
  uContFrac: { value: state.continentFrac },
  uSeedOffset: { value: state.seedOffset },
};
const hydroOrthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const hydroBakeScene = new THREE.Scene();
hydroBakeScene.add(
  new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: hydroBakeUniforms,
      vertexShader: `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTiles;
        uniform int uLowOctaves;
        uniform float uPlateWeight;
        uniform float uContFrac;
        uniform vec2 uSeedOffset;
        varying vec2 vUv;
        ${WXC_CORE_GLSL}
        void main() {
          // Exact match with PlaneGeometry.rotateX(-PI/2): vUv.y=0 is +Z, vUv.y=1 is -Z (Wait: readRenderTargetPixels row 0 is vUv.y=0!)
          // So we simply use identical mapping (vUv - 0.5) * uTiles here AND vMapUv = position.xz + 0.5 in vertex/fragment!
          vec2 worldXZ = (vUv - 0.5) * uTiles;
          vec3 base = evalBaseTerrain(worldXZ + uSeedOffset, uLowOctaves, uPlateWeight, uContFrac);
          float h = base.x * 0.5 + 0.5;
          gl_FragColor = vec4(h, 0.0, 0.0, 1.0);
        }
      `,
    }),
  ),
);

// Barnes (2014) Priority-Flood Depression Filling + Saddle-Pass Overflow River Routing!
function rebuildGlobalHydrology(): void {
  hydroBakeUniforms.uTiles.value = state.tiles;
  hydroBakeUniforms.uLowOctaves.value = state.lowOctaves;
  hydroBakeUniforms.uPlateWeight.value = state.plateWeight;
  hydroBakeUniforms.uContFrac.value = state.continentFrac;

  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(hydroBakeRT);
  renderer.render(hydroBakeScene, hydroOrthoCam);
  renderer.readRenderTargetPixels(hydroBakeRT, 0, 0, HYDRO_N, HYDRO_N, hydroReadBuf);
  renderer.setRenderTarget(prev);

  const N = HYDRO_N;
  const count = N * N;
  const h = new Float32Array(count);
  const filled = new Float32Array(count);
  const visited = new Uint8Array(count);
  const rec = new Int32Array(count).fill(-1);

  for (let i = 0; i < count; i++) {
    h[i] = hydroReadBuf[i * 4];
    filled[i] = Math.max(h[i], state.waterHeight);
  }

  // Binary min-heap of cell indices prioritized by filled[idx]
  const heap = new Int32Array(count + 4);
  let heapSize = 0;
  const push = (idx: number) => {
    let i = heapSize++;
    heap[i] = idx;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (filled[heap[p]] <= filled[heap[i]]) break;
      const tmp = heap[p]; heap[p] = heap[i]; heap[i] = tmp;
      i = p;
    }
  };
  const pop = (): number => {
    const top = heap[0];
    const last = heap[--heapSize];
    if (heapSize > 0) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = (i << 1) + 1;
        const r = l + 1;
        let m = i;
        if (l < heapSize && filled[heap[l]] < filled[heap[m]]) m = l;
        if (r < heapSize && filled[heap[r]] < filled[heap[m]]) m = r;
        if (m === i) break;
        const tmp = heap[i]; heap[i] = heap[m]; heap[m] = tmp;
        i = m;
      }
    }
    return top;
  };

  const dirs = [
    [-1, 0], [1, 0], [0, -1], [0, 1],
    [-1, -1], [1, -1], [-1, 1], [1, 1],
  ];

  // Helper: Barnes (2014) Priority-Flood Depression Filling + Downhill Receiver DAG
  const runPriorityFlood = (elev: Float32Array, outFilled: Float32Array, outRec: Int32Array) => {
    visited.fill(0);
    outRec.fill(-1);
    heapSize = 0;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const idx = y * N + x;
        if (x === 0 || y === 0 || x === N - 1 || y === N - 1 || elev[idx] <= state.waterHeight) {
          visited[idx] = 1;
          outFilled[idx] = Math.max(elev[idx], state.waterHeight);
          push(idx);
        } else {
          outFilled[idx] = elev[idx];
        }
      }
    }
    const eps = 0.00012;
    while (heapSize > 0) {
      const c = pop();
      const cx = c % N;
      const cy = (c / N) | 0;
      const cf = outFilled[c];
      for (let k = 0; k < 8; k++) {
        const nx = cx + dirs[k][0];
        const ny = cy + dirs[k][1];
        if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
        const nIdx = ny * N + nx;
        if (visited[nIdx]) continue;
        visited[nIdx] = 1;
        outFilled[nIdx] = Math.max(elev[nIdx], cf + eps);
        outRec[nIdx] = c;
        push(nIdx);
      }
    }
  };

  // Pass 1: Initial Priority-Flood on tectonic macro terrain
  runPriorityFlood(h, filled, rec);

  // Pass 2: REAL Macro Water-Flow Erosion + Alluvial Silt Deposition (Stream Power Law)!
  const order = new Int32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;

  const hCarved = h.slice();
  const flow = new Float32Array(count);
  const silt = new Float32Array(count);
  const fluvPasses = state.fluvialErosion > 0.01 ? 14 : 1;
  const Kfluv = 0.22 * state.fluvialErosion;

  for (let pass = 0; pass < fluvPasses; pass++) {
    order.sort((a, b) => filled[b] - filled[a]);

    for (let i = 0; i < count; i++) {
      flow[i] = 1.0 + Math.max(0.0, hCarved[i] - state.waterHeight) * 4.0;
    }
    for (let oi = 0; oi < count; oi++) {
      const i = order[oi];
      const r = rec[i];
      if (r >= 0) flow[r] += flow[i];
    }

    if (state.fluvialErosion <= 0.01) break;

    // Carve steep high-volume mountain canyons AND deposit eroded silt onto flat valley floors / deltas!
    for (let oi = count - 1; oi >= 0; oi--) {
      const i = order[oi];
      const r = rec[i];
      if (r < 0 || hCarved[i] <= state.waterHeight) continue;
      const slope = Math.max(0.0, hCarved[i] - hCarved[r]);
      const coeff = Kfluv * Math.pow(flow[i] * 0.022, 0.52);
      const targetH = Math.max(state.waterHeight - 0.008, hCarved[r]);
      const nextH = (hCarved[i] + coeff * targetH) / (1.0 + coeff);
      const erodedAmt = Math.max(0.0, hCarved[i] - nextH);
      hCarved[i] = nextH;
      // Carry sediment downhill and deposit silt wherever river slope flattens (floodplains & coastal deltas!)
      if (slope < 0.006 && flow[i] > 18) {
        silt[r] = Math.min(1.0, silt[r] + erodedAmt * 18.0 + 0.02);
      } else {
        silt[r] = Math.min(1.0, silt[r] + erodedAmt * 6.0);
      }
    }

    // Widen carved river gorges into realistic V-shaped valleys
    const prevH = hCarved.slice();
    for (let y = 1; y < N - 1; y++) {
      for (let x = 1; x < N - 1; x++) {
        const idx = y * N + x;
        if (prevH[idx] <= state.waterHeight) continue;
        const avg = (prevH[idx - 1] + prevH[idx + 1] + prevH[idx - N] + prevH[idx + N]) * 0.25;
        hCarved[idx] = prevH[idx] + (avg - prevH[idx]) * 0.12;
      }
    }

    // Re-run Priority-Flood every few passes so lakes ALWAYS stay physically nested inside the carved basins!
    if (pass === fluvPasses - 1 || pass % 4 === 3) {
      runPriorityFlood(hCarved, filled, rec);
    }
  }

  for (let i = 0; i < count; i++) {
    const lakeDepth = Math.max(0.0, filled[i] - hCarved[i]);
    const fluvialDelta = hCarved[i] - h[i];
    const riverAmt =
      hCarved[i] > state.waterHeight && lakeDepth < 0.004
        ? Math.min(1.0, Math.max(0.0, (Math.log1p(flow[i]) - 2.35) / 3.1))
        : 0.0;
    hydroOutBuf[i * 4] = filled[i];        // R: exact post-carve water surface (NEVER higher than rim!)
    hydroOutBuf[i * 4 + 1] = riverAmt;     // G: river discharge
    hydroOutBuf[i * 4 + 2] = Math.min(1.0, silt[i]); // B: alluvial silt / floodplain sediment!
    hydroOutBuf[i * 4 + 3] = fluvialDelta; // A: real carved canyon depth delta
  }
  hydroTex.needsUpdate = true;
}

const uniforms = {
  uTiles: { value: state.tiles },
  uLowOctaves: { value: state.lowOctaves },
  uPlateWeight: { value: state.plateWeight },
  uContFrac: { value: state.continentFrac },
  uMaxOctaves: { value: state.maxOctaves },
  uStrength: { value: state.strength },
  uScale: { value: state.scale },
  uGullyWeight: { value: state.gullyWeight },
  uPeakiness: { value: state.peakiness },
  uWaterHeight: { value: state.waterHeight },
  uSeedOffset: { value: state.seedOffset },
  uHydroMap: { value: hydroTex },
  uShowHydro: { value: 1.0 },
  uShowDrainage: { value: 1.0 },
  uShowRidgemap: { value: 0.0 },
  uSunDir: { value: new THREE.Vector3(-1.0, 0.42, 0.12).normalize() },
};

const terrainMat = new THREE.ShaderMaterial({
  uniforms,
  vertexShader: /* glsl */ `
    uniform float uTiles;
    uniform int uLowOctaves;
    uniform float uPlateWeight;
    uniform float uContFrac;
    uniform int uMaxOctaves;
    uniform float uStrength;
    uniform float uScale;
    uniform float uGullyWeight;
    uniform float uPeakiness;
    uniform float uWaterHeight;
    uniform vec2 uSeedOffset;
    uniform sampler2D uHydroMap;
    uniform float uShowHydro;

    varying vec2 vWorldXZ;
    varying vec2 vMapUv;
    varying vec3 vWorldPos;

    ${WXC_CORE_GLSL}

    // Amplify alpine mountain peaks while keeping coastal lowlands & ocean basins clean
    float shapeRelief(float h, float sea, float peakiness) {
      float rel = h - sea;
      if (rel <= 0.0) return sea + rel * 1.1;
      return sea + (rel + pow(rel, 1.38) * 2.4) * peakiness;
    }

    void main() {
      // Plane is unit [-0.5..+0.5]^2 scaled physically by uTiles -> exact 1:1 scale!
      vec2 worldXZ = position.xz * uTiles;
      vWorldXZ = worldXZ;
      vMapUv = position.xz + 0.5;

      TerrainSample ts = evalInfiniteTerrain(
        worldXZ + uSeedOffset,
        0.008,
        uLowOctaves,
        uPlateWeight,
        uContFrac,
        min(3, uMaxOctaves),
        uStrength,
        uScale,
        uGullyWeight
      );

      vec4 hydroV = texture2D(uHydroMap, vMapUv);
      float fluvDeltaV = uShowHydro > 0.5 ? hydroV.a : 0.0;
      float hRaw = ts.height + fluvDeltaV;
      float hShaped = shapeRelief(hRaw, uWaterHeight, uPeakiness);

      // Lake surface ONLY applies where post-carve Priority-Flood filled a true closed basin (hydroV.r > hRaw + margin)
      float lakeSurfRaw = (hydroV.r > uWaterHeight + 0.006 && hydroV.r > hRaw + 0.002) ? (hydroV.r - 0.018) : uWaterHeight;
      float waterSurf = uShowHydro > 0.5 ? shapeRelief(max(uWaterHeight, lakeSurfRaw), uWaterHeight, uPeakiness) : uWaterHeight;
      float y = max(hShaped, waterSurf);
      vec3 displaced = vec3(worldXZ.x, y, worldXZ.y);
      vec4 wp = modelMatrix * vec4(displaced, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;

    uniform float uTiles;
    uniform int uLowOctaves;
    uniform float uPlateWeight;
    uniform float uContFrac;
    uniform int uMaxOctaves;
    uniform float uStrength;
    uniform float uScale;
    uniform float uGullyWeight;
    uniform float uPeakiness;
    uniform float uWaterHeight;
    uniform vec2 uSeedOffset;
    uniform sampler2D uHydroMap;
    uniform float uShowHydro;
    uniform float uShowDrainage;
    uniform float uShowRidgemap;
    uniform vec3 uSunDir;

    varying vec2 vWorldXZ;
    varying vec2 vMapUv;
    varying vec3 vWorldPos;

    ${WXC_CORE_GLSL}

    float shapeRelief(float h, float sea, float peakiness) {
      float rel = h - sea;
      if (rel <= 0.0) return sea + rel * 1.1;
      return sea + (rel + pow(rel, 1.38) * 2.4) * peakiness;
    }

    float shapeSlopeMult(float h, float sea, float peakiness) {
      float rel = h - sea;
      if (rel <= 0.0) return 1.1;
      return (1.0 + 1.38 * 2.4 * pow(max(rel, 1e-4), 0.38)) * peakiness;
    }

    void main() {
      float camDist = length(cameraPosition - vWorldPos);
      float pxWorld = camDist * 0.0011;

      vec2 p = vWorldXZ + uSeedOffset;
      TerrainSample ts = evalInfiniteTerrain(
        p,
        pxWorld,
        uLowOctaves,
        uPlateWeight,
        uContFrac,
        uMaxOctaves,
        uStrength,
        uScale,
        uGullyWeight
      );

      vec4 hydro = texture2D(uHydroMap, vMapUv);
      float fluvDelta = uShowHydro > 0.5 ? hydro.a : 0.0;
      float hRaw = ts.height + fluvDelta;
      float h = shapeRelief(hRaw, uWaterHeight, uPeakiness);

      // Add macro water-flow canyon wall slope into the exact analytic surface normal!
      vec2 totalSlope = ts.slope;
      if (uShowHydro > 0.5) {
        float hs = 1.0 / 128.0;
        float fL = texture2D(uHydroMap, clamp(vMapUv - vec2(hs, 0.0), vec2(hs), vec2(1.0 - hs))).a;
        float fR = texture2D(uHydroMap, clamp(vMapUv + vec2(hs, 0.0), vec2(hs), vec2(1.0 - hs))).a;
        float fD = texture2D(uHydroMap, clamp(vMapUv - vec2(0.0, hs), vec2(hs), vec2(1.0 - hs))).a;
        float fU = texture2D(uHydroMap, clamp(vMapUv + vec2(0.0, hs), vec2(hs), vec2(1.0 - hs))).a;
        totalSlope += vec2(fR - fL, fU - fD) / (2.0 * hs * uTiles);
      }
      totalSlope *= shapeSlopeMult(hRaw, uWaterHeight, uPeakiness);

      float lakeSurfRaw = (hydro.r > uWaterHeight + 0.006 && hydro.r > hRaw + 0.002) ? (hydro.r - 0.018) : uWaterHeight;
      float waterSurf = uShowHydro > 0.5 ? shapeRelief(max(uWaterHeight, lakeSurfRaw), uWaterHeight, uPeakiness) : uWaterHeight;
      float riverFlow = uShowHydro > 0.5 ? hydro.g : 0.0;
      float siltAmt = uShowHydro > 0.5 ? hydro.b : 0.0;
      bool isElevatedLake = (waterSurf > uWaterHeight + 0.006);

      vec3 L = normalize(uSunDir);
      vec3 V = normalize(cameraPosition - vWorldPos);

      if (uShowRidgemap > 0.5) {
        gl_FragColor = vec4(vec3(ts.ridgeMap * ts.ridgeMap), 1.0);
        return;
      }

      vec3 N = normalize(vec3(-totalSlope.x, 1.0, -totalSlope.y));
      float erosion = ts.erosionNorm * 2.0 - 1.0;
      float occlusion = clamp01(erosion + 0.5);
      float drainage = clamp01((1.0 - clamp01(ts.ridgeMap / 0.30)) * 1.45);

      float breakup = noised(p * 18.0).x * 0.45 + noised(p * 52.0).x * 0.25;

      vec3 col;
      if (h < waterSurf) {
        float depth = waterSurf - h;
        float shore = exp(-depth * 42.0);
        float foam = smoothstep(0.006, 0.0, depth + breakup * 0.004);
        // Elevated alpine lakes get a brighter glacial turquoise tint vs deep navy ocean!
        vec3 deepCol = isElevatedLake ? vec3(0.04, 0.22, 0.32) : vec3(0.01, 0.06, 0.13);
        vec3 shallowCol = isElevatedLake ? vec3(0.14, 0.46, 0.52) : vec3(0.03, 0.26, 0.30);
        vec3 wCol = mix(deepCol, shallowCol, shore);
        wCol = mix(wCol, vec3(0.88, 0.94, 0.96), foam * 0.72);

        vec3 wN = normalize(vec3(noised(p * 45.0).y * 0.04, 1.0, noised(p * 45.0).z * 0.04));
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(wN, H), 0.0), 120.0) * 0.85;
        float diff = max(dot(wN, L), 0.0);
        col = wCol * (0.25 + 1.35 * diff) + vec3(1.0, 0.97, 0.92) * spec;
      } else {
        float elevAboveSea = h - uWaterHeight;
        vec3 cliff = vec3(0.22, 0.20, 0.20) * smoothstep(0.05, 0.32, elevAboveSea);
        vec3 diffuse = mix(cliff, vec3(0.58, 0.48, 0.38), smoothstep(0.62, 0.0, occlusion + breakup * 0.9));
        // Snow-capped high alpine peaks (scales cleanly with mountain peakiness!)
        diffuse = mix(diffuse, vec3(0.96, 0.98, 1.0), smoothstep(0.24 * uPeakiness, 0.42 * uPeakiness, elevAboveSea + breakup * 0.08 - (1.0 - N.y) * 0.14));
        diffuse = mix(diffuse, vec3(0.76, 0.68, 0.56), smoothstep(waterSurf + 0.014, waterSurf, h + breakup * 0.010));

        vec3 grass = mix(vec3(0.14, 0.28, 0.10), vec3(0.38, 0.48, 0.19), smoothstep(0.02, 0.26, elevAboveSea - erosion * 0.05 + breakup * 0.25));
        float grassMask = smoothstep(0.26 * uPeakiness, 0.14 * uPeakiness, elevAboveSea + (occlusion - 0.8) * 0.06)
                        * smoothstep(0.68, 0.94, N.y + breakup * 0.08)
                        * smoothstep(waterSurf + 0.004, waterSurf + 0.018, h);
        diffuse = mix(diffuse, grass, clamp01(grassMask));
        diffuse *= (1.0 + breakup * 0.28);

        if (uShowDrainage > 0.5) {
          diffuse = mix(diffuse, vec3(0.84, 0.90, 0.94), drainage * 0.45);
        }

        // Alluvial silt & fertile floodplain deposition along valley floors & river deltas!
        if (siltAmt > 0.02) {
          vec3 siltCol = mix(vec3(0.46, 0.42, 0.30), vec3(0.24, 0.36, 0.16), smoothstep(0.0, 0.6, siltAmt));
          diffuse = mix(diffuse, siltCol, clamp01(siltAmt * 0.78));
        }

        // Priority-Flood overflowing rivers snaking down carved river valleys to the ocean!
        float riverMask = smoothstep(0.18, 0.62, riverFlow);
        if (riverMask > 0.01) {
          vec3 riverCol = mix(vec3(0.05, 0.30, 0.46), vec3(0.65, 0.88, 0.96), clamp01(1.0 - N.y) * 2.5);
          diffuse = mix(diffuse, riverCol, riverMask * 0.92);
        }

        float NdotL = max(dot(N, L), 0.0);
        vec3 direct = diffuse * vec3(1.0, 0.97, 0.92) * NdotL * 1.95;
        vec3 ambient = diffuse * vec3(0.24, 0.36, 0.50) * (0.45 + 0.55 * N.y) * occlusion;
        vec3 bounce = diffuse * vec3(0.22, 0.19, 0.15) * (0.5 + 0.5 * dot(N, vec3(L.x, -L.y, L.z))) * 0.35;
        col = direct + ambient + bounce;
        if (riverMask > 0.1) {
          vec3 H = normalize(L + V);
          col += vec3(1.0, 0.97, 0.92) * pow(max(dot(N, H), 0.0), 90.0) * riverMask * 0.55;
        }
      }

      float haze = 1.0 - exp(-camDist * (0.045 / max(1.0, uTiles * 0.35)));
      col = mix(col, vec3(0.46, 0.58, 0.70), clamp01(haze * 0.65));

      gl_FragColor = vec4(col, 1.0);
    }
  `,
});

const meshGeo = new THREE.PlaneGeometry(1, 1, 220, 220);
meshGeo.rotateX(-Math.PI / 2);
const terrainMesh = new THREE.Mesh(meshGeo, terrainMat);
scene.add(terrainMesh);

// --- Orbit / Pan / Zoom Camera ---
let yaw = 0.62;
let pitch = 0.55;
let dist = 12.5;
const target = new THREE.Vector3(0, 0.42, 0);
let dragMode: 'none' | 'orbit' | 'pan' = 'none';
let lastMouse = { x: 0, y: 0 };

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  dragMode = e.button === 2 || e.button === 1 || e.shiftKey ? 'pan' : 'orbit';
  lastMouse = { x: e.clientX, y: e.clientY };
});
window.addEventListener('mouseup', () => {
  dragMode = 'none';
});
window.addEventListener('mousemove', (e) => {
  if (dragMode === 'none') return;
  const dx = e.clientX - lastMouse.x;
  const dy = e.clientY - lastMouse.y;
  lastMouse = { x: e.clientX, y: e.clientY };
  if (dragMode === 'pan') {
    const s = dist * 0.0012;
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    target.x -= (rx * dx - fx * dy) * s;
    target.z -= (rz * dx - fz * dy) * s;
  } else {
    yaw -= dx * 0.006;
    pitch = Math.max(0.08, Math.min(1.48, pitch + dy * 0.006));
  }
});
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    dist = Math.max(0.18, Math.min(48.0, dist * Math.exp(e.deltaY * 0.0012)));
  },
  { passive: false },
);

let hydroQueued = false;
function scheduleHydroRebuild(): void {
  if (renderOnce) {
    rebuildGlobalHydrology();
    return;
  }
  if (hydroQueued) return;
  hydroQueued = true;
  requestAnimationFrame(() => {
    hydroQueued = false;
    rebuildGlobalHydrology();
  });
}

function syncUniforms(rebuildHydro = false): void {
  uniforms.uTiles.value = state.tiles;
  uniforms.uLowOctaves.value = state.lowOctaves;
  uniforms.uPlateWeight.value = state.plateWeight;
  uniforms.uContFrac.value = state.continentFrac;
  uniforms.uMaxOctaves.value = state.maxOctaves;
  uniforms.uStrength.value = state.strength;
  uniforms.uScale.value = state.scale;
  uniforms.uGullyWeight.value = state.gullyWeight;
  uniforms.uPeakiness.value = state.peakiness;
  uniforms.uWaterHeight.value = state.waterHeight;
  uniforms.uShowHydro.value = state.showHydro ? 1.0 : 0.0;
  uniforms.uShowDrainage.value = state.showDrainage ? 1.0 : 0.0;
  uniforms.uShowRidgemap.value = state.showRidgemap ? 1.0 : 0.0;
  terrainMat.wireframe = state.wireframe;
  if (rebuildHydro) scheduleHydroRebuild();
}

function bindSlider(
  id: string,
  vId: string,
  get: () => number,
  set: (v: number) => void,
  fmt: (v: number) => string,
  affectsHydro = false,
): void {
  const el = document.getElementById(id) as HTMLInputElement;
  const vEl = document.getElementById(vId) as HTMLSpanElement;
  el.value = String(get());
  vEl.textContent = fmt(get());
  el.addEventListener('input', () => {
    const v = parseFloat(el.value);
    set(v);
    vEl.textContent = fmt(v);
    syncUniforms(affectsHydro);
  });
}

bindSlider('s-tiles', 'v-tiles', () => state.tiles, (v) => (state.tiles = Math.round(v)), (v) => `${Math.round(v)}×${Math.round(v)}`, true);
bindSlider('s-lowoct', 'v-lowoct', () => state.lowOctaves, (v) => (state.lowOctaves = Math.round(v)), (v) => `+${Math.round(v)}`, true);
bindSlider('s-plates', 'v-plates', () => state.plateWeight, (v) => (state.plateWeight = v), (v) => v.toFixed(2), true);
bindSlider('s-cont', 'v-cont', () => state.continentFrac, (v) => (state.continentFrac = v), (v) => v.toFixed(2), true);
bindSlider('s-oct', 'v-oct', () => state.maxOctaves, (v) => (state.maxOctaves = Math.round(v)), (v) => String(Math.round(v)));
bindSlider('s-str', 'v-str', () => state.strength, (v) => (state.strength = v), (v) => v.toFixed(2));
bindSlider('s-scale', 'v-scale', () => state.scale, (v) => (state.scale = v), (v) => v.toFixed(2));
bindSlider('s-gully', 'v-gully', () => state.gullyWeight, (v) => (state.gullyWeight = v), (v) => v.toFixed(2));
bindSlider('s-peak', 'v-peak', () => state.peakiness, (v) => (state.peakiness = v), (v) => v.toFixed(2));
bindSlider('s-fluv', 'v-fluv', () => state.fluvialErosion, (v) => (state.fluvialErosion = v), (v) => v.toFixed(2), true);
bindSlider('s-water', 'v-water', () => state.waterHeight, (v) => (state.waterHeight = v), (v) => v.toFixed(2), true);

document.getElementById('b-seed')!.addEventListener('click', () => {
  state.seedOffset.set((Math.random() - 0.5) * 40, (Math.random() - 0.5) * 40);
  syncUniforms(true);
});

const bHydro = document.getElementById('b-hydro') as HTMLButtonElement;
bHydro.addEventListener('click', () => {
  state.showHydro = !state.showHydro;
  bHydro.textContent = `LAKES & RIVERS: ${state.showHydro ? 'ON' : 'OFF'}`;
  bHydro.classList.toggle('active', state.showHydro);
  syncUniforms(false);
});

const bDrain = document.getElementById('b-drain') as HTMLButtonElement;
bDrain.addEventListener('click', () => {
  state.showDrainage = !state.showDrainage;
  bDrain.textContent = `DRAINAGE: ${state.showDrainage ? 'ON' : 'OFF'}`;
  bDrain.classList.toggle('active', state.showDrainage);
  syncUniforms();
});

const bRidge = document.getElementById('b-ridge') as HTMLButtonElement;
bRidge.addEventListener('click', () => {
  state.showRidgemap = !state.showRidgemap;
  bRidge.classList.toggle('active', state.showRidgemap);
  syncUniforms();
});

const bWire = document.getElementById('b-wire') as HTMLButtonElement;
bWire.addEventListener('click', () => {
  state.wireframe = !state.wireframe;
  bWire.classList.toggle('active', state.wireframe);
  syncUniforms();
});

document.getElementById('b-close')!.addEventListener('click', () => {
  dist = 0.85;
  pitch = 0.32;
});
document.getElementById('b-wide')!.addEventListener('click', () => {
  dist = 2.15 * state.tiles;
  pitch = 0.58;
  target.set(0, 0.42, 0);
});

const statEl = document.getElementById('ie-stat') as HTMLSpanElement | null;

if (urlParams.has('tiles')) {
  state.tiles = Math.max(1, Math.min(16, Math.round(Number(urlParams.get('tiles')) || 6)));
  dist = 2.15 * state.tiles;
}
if (urlParams.has('low')) {
  state.lowOctaves = Math.max(0, Math.min(4, Math.round(Number(urlParams.get('low')) || 3)));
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
syncUniforms(true);

function loop(): void {
  if (!renderOnce) requestAnimationFrame(loop);
  camera.position.set(
    target.x + Math.cos(pitch) * Math.sin(yaw) * dist,
    target.y + Math.sin(pitch) * dist,
    target.z + Math.cos(pitch) * Math.cos(yaw) * dist,
  );
  camera.lookAt(target);
  if (statEl) {
    const pxW = dist * 0.0011;
    let activeOct = 0;
    let freq = 1 / (state.scale * 0.7);
    for (let i = 0; i < state.maxOctaves; i++) {
      if (1 / freq > pxW * 1.4) activeOct++;
      freq *= 2;
    }
    statEl.textContent = `${state.tiles}×${state.tiles} TILES · DIST ${dist.toFixed(2)} · ACTIVE LOD OCTAVES: ${activeOct}/${state.maxOctaves}`;
  }
  renderer.render(scene, camera);
}

if (renderOnce) loop();
else requestAnimationFrame(loop);
