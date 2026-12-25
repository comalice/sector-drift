import * as THREE from 'three';

/**
 * Exact WebGL2 / Three.js port of Rune Skovbo Johansen's "Advanced Terrain Erosion Filter" (wXcfWn)
 *   - PhacelleNoise + ErosionFilter: copyright (c) 2025 Rune Skovbo Johansen (MPL-2.0)
 *   - Terrain raymarching & PBR shading derived from Fewes (7ljcRW) & Runevision (wXcfWn)
 *
 * Architecture:
 *   - Buffer A (512x512 RGBA Float): Baked 1-shot whenever parameters or seed change (0 ms/frame while orbiting!)
 *       R = eroded height, G = erosion delta, B = ridgeMap (-1 creases .. +1 ridges), A = trees
 *   - Buffer B (512x512 RGBA HalfFloat): Supplemental 8-octave detail noise baked once on startup
 *   - Image Pass: Full-screen raymarched terrain block with Burley/GGX PBR, shadows, water,
 *       drainage channels, strata sides, and Rayleigh/Mie atmospheric haze.
 */

const urlParams = new URLSearchParams(window.location.search);
const renderOnce = urlParams.get('once') === '1';

const canvas = document.getElementById('el-canvas') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: renderOnce,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));

const MAP_RES = 512;
const floatType = renderer.capabilities.isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;

const bufferA = new THREE.WebGLRenderTarget(MAP_RES, MAP_RES, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  wrapS: THREE.ClampToEdgeWrapping,
  wrapT: THREE.ClampToEdgeWrapping,
  type: THREE.FloatType,
  depthBuffer: false,
  stencilBuffer: false,
});

const bufferB = new THREE.WebGLRenderTarget(MAP_RES, MAP_RES, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  wrapS: THREE.RepeatWrapping,
  wrapT: THREE.RepeatWrapping,
  type: floatType,
  depthBuffer: false,
  stencilBuffer: false,
});

const COMMON_GLSL = /* glsl */ `
#define PI 3.14159265358979
#define TAU 6.28318530717959
#define DEG_TO_RAD (PI / 180.0)
#define clamp01(x) clamp(x, 0.0, 1.0)
#define sq(x) ((x)*(x))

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

    return vec3(va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * (va - vb - vc + vd),
        ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) +
        du * (u.yx * (va - vb - vc + vd) + vec2(vb, vc) - va));
}
`;

const quadGeo = new THREE.PlaneGeometry(2, 2);
const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

const quadVS = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// ============================================================================
// BUFFER A: Exact Runevision PhacelleNoise + ErosionFilter
// ============================================================================
const state = {
  tab: 'erosion' as 'erosion' | 'tectonic' | 'rigid',
  seed: 42,
  seedOffset: new THREE.Vector2(0.0, 0.0),
  worldScale: 1.0,
  macroPlates: true,
  erosionEnabled: true,
  strength: 0.22,
  scale: 0.15,
  gullyWeight: 0.5,
  detail: 1.5,
  ridgeRounding: 0.1,
  creaseRounding: 0.0,
  octaves: 5,
  waterHeight: 0.36,
  showRidgemap: false,
  showDrainage: true,
  // Tectonic Plate Interference parameters (Tab 2)
  plateFreq: 3.5,
  plateWarp: 0.32,
  plateConv: 0.85,
  plateRift: 0.9,
  plateShear: 0.55,
  plateStep: 0.45,
  showZones: false,
  // 3D Rigid Plate -> Crumble -> Slough -> Erode parameters (Tab 3)
  rigidCount: 8,
  rigidMotion: 0.6,
  rigidTilt: 0.35,
  rigidCrumble: 0.65,
  rigidBrittle: 0.6,
  rigidSloughSteps: 18,
  rigidTalus: 0.42,
  rigidAge: 0.75,
  rigidErodeMode: 'none' as 'none' | 'envelope' | 'dag',
  rigidShowTalus: false,
  rigidShowRivers: true,
  camYaw: -0.45 * Math.PI * 2,
  camPitch: -0.43,
  camDist: 3.1,
  camFov: 12.0,
};

const bufAUniforms = {
  uSeedOffset: { value: state.seedOffset },
  uWorldScale: { value: state.worldScale },
  uMacroPlates: { value: 1.0 },
  uMode: { value: 0 }, // 0 = wXcfWn FBM, 1 = Tectonic Plate Interference
  uErosionEnabled: { value: 1.0 },
  uStrength: { value: state.strength },
  uScale: { value: state.scale },
  uGullyWeight: { value: state.gullyWeight },
  uDetail: { value: state.detail },
  uRidgeRounding: { value: state.ridgeRounding },
  uCreaseRounding: { value: state.creaseRounding },
  uOctaves: { value: state.octaves },
  uWaterHeight: { value: state.waterHeight },
  uPlateFreq: { value: state.plateFreq },
  uPlateWarp: { value: state.plateWarp },
  uPlateConv: { value: state.plateConv },
  uPlateRift: { value: state.plateRift },
  uPlateShear: { value: state.plateShear },
  uPlateStep: { value: state.plateStep },
};

const bufAScene = new THREE.Scene();
bufAScene.add(
  new THREE.Mesh(
    quadGeo,
    new THREE.ShaderMaterial({
      uniforms: bufAUniforms,
      vertexShader: quadVS,
      fragmentShader: /* glsl */ `
        precision highp float;
        ${COMMON_GLSL}

        uniform vec2 uSeedOffset;
        uniform float uWorldScale;
        uniform float uMacroPlates;
        uniform int uMode;
        uniform float uErosionEnabled;
        uniform float uStrength;
        uniform float uScale;
        uniform float uGullyWeight;
        uniform float uDetail;
        uniform float uRidgeRounding;
        uniform float uCreaseRounding;
        uniform int uOctaves;
        uniform float uWaterHeight;
        uniform float uPlateFreq;
        uniform float uPlateWarp;
        uniform float uPlateConv;
        uniform float uPlateRift;
        uniform float uPlateShear;
        uniform float uPlateStep;

        varying vec2 vUv;

        #define GRASS_HEIGHT 0.465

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
                    vec2 gridPoint = pInt + gridOffset;
                    vec2 randomOffset = hash(gridPoint) * 0.5;
                    vec2 vectorFromCellPoint = pFrac - gridOffset - randomOffset;
                    float sqrDist = dot(vectorFromCellPoint, vectorFromCellPoint);
                    float weight = max(0.0, exp(-sqrDist * 2.0) - 0.01111);
                    weightSum += weight;
                    float waveInput = dot(vectorFromCellPoint, sideDir) + offset;
                    phaseDir += vec2(cos(waveInput), sin(waveInput)) * weight;
                }
            }

            vec2 interpolated = phaseDir / max(weightSum, 1e-6);
            float magnitude = sqrt(dot(interpolated, interpolated));
            magnitude = max(1.0 - normalization, magnitude);
            return vec4(interpolated / magnitude, sideDir);
        }

        float pow_inv(float t, float power) {
            return 1.0 - pow(1.0 - clamp01(t), power);
        }

        float ease_out(float t) {
            float v = 1.0 - clamp01(t);
            return 1.0 - v * v;
        }

        float smooth_start(float t, float smoothing) {
            if (smoothing <= 1e-6 || t >= smoothing)
                return t - 0.5 * smoothing;
            return 0.5 * t * t / smoothing;
        }

        vec2 safe_normalize(vec2 n) {
            float l = length(n);
            return (abs(l) > 1e-10) ? (n / l) : n;
        }

        vec4 ErosionFilter(
            in vec2 p, vec3 heightAndSlope, float fadeTarget,
            float strength, float gullyWeight, float detail, vec4 rounding, vec4 onset, vec2 assumedSlope,
            float scale, int octaves, float lacunarity,
            float gain, float cellScale, float normalization,
            out float ridgeMap
        ) {
            strength *= scale;
            fadeTarget = clamp(fadeTarget, -1.0, 1.0);

            vec3 inputHeightAndSlope = heightAndSlope;
            float freq = 1.0 / (scale * cellScale);
            float slopeLength = max(length(heightAndSlope.yz), 1e-10);
            float magnitude = 0.0;
            float roundingMult = 1.0;

            float roundingForInput = mix(rounding.y, rounding.x, clamp01(fadeTarget + 0.5)) * rounding.z;
            float combiMask = ease_out(smooth_start(slopeLength * onset.x, roundingForInput * onset.x));

            float ridgeMapCombiMask = ease_out(slopeLength * onset.z);
            float ridgeMapFadeTarget = fadeTarget;

            vec2 gullySlope = mix(heightAndSlope.yz, heightAndSlope.yz / slopeLength * assumedSlope.x, assumedSlope.y);

            for (int i = 0; i < 6; i++) {
                if (i >= octaves) break;
                vec4 phacelle = PhacelleNoise(p * freq, safe_normalize(gullySlope), cellScale, 0.25, normalization);
                phacelle.zw *= -freq;
                float sloping = abs(phacelle.y);

                gullySlope += sign(phacelle.y) * phacelle.zw * strength * gullyWeight;

                vec3 gullies = vec3(phacelle.x, phacelle.y * phacelle.zw);
                vec3 fadedGullies = mix(vec3(fadeTarget, 0.0, 0.0), gullies * gullyWeight, combiMask);
                heightAndSlope += fadedGullies * strength;
                magnitude += strength;

                fadeTarget = fadedGullies.x;

                float roundingForOctave = mix(rounding.y, rounding.x, clamp01(phacelle.x + 0.5)) * roundingMult;
                float newMask = ease_out(smooth_start(sloping * onset.y, roundingForOctave * onset.y));
                combiMask = pow_inv(combiMask, detail) * newMask;

                ridgeMapFadeTarget = mix(ridgeMapFadeTarget, gullies.x, ridgeMapCombiMask);
                float newRidgeMapMask = ease_out(sloping * onset.w);
                ridgeMapCombiMask = ridgeMapCombiMask * newRidgeMapMask;

                strength *= gain;
                freq *= lacunarity;
                roundingMult *= rounding.w;
            }

            ridgeMap = ridgeMapFadeTarget * (1.0 - ridgeMapCombiMask);
            vec3 heightAndSlopeDelta = heightAndSlope - inputHeightAndSlope;
            return vec4(heightAndSlopeDelta, magnitude);
        }

        vec3 FractalNoise(vec2 p, float freq, int octaves, float lacunarity, float gain) {
            vec3 n = vec3(0.0);
            float nf = freq;
            float na = 1.0;
            for (int i = 0; i < 4; i++) {
                if (i >= octaves) break;
                n += noised(p * nf) * na * vec3(1.0, nf, nf);
                na *= gain;
                nf *= lacunarity;
            }
            return n;
        }

        float GetTreesAmount(float height, float normalY, float occlusion, float ridgeMap) {
            return ((
                smoothstep(GRASS_HEIGHT + 0.05, GRASS_HEIGHT + 0.01, height + 0.01 + (occlusion - 0.8) * 0.05)
                * smoothstep(0.0, 0.4, occlusion)
                * smoothstep(0.95, 1.0, normalY)
                * smoothstep(-1.4, 0.0, ridgeMap)
                * smoothstep(uWaterHeight + 0.000, uWaterHeight + 0.007, height)
            ) - 0.5) / 0.6;
        }

        // GPU Tectonic Plate Interference Field (C-infinity Pairwise Softmax Voronoi):
        //   NO hard id1 winner -> ZERO boundary snaps and ZERO triple-junction cliffs!
        //   Every plate a in the 3x3 neighborhood gets a smooth softmax weight w_a.
        //   Every unordered pair (a, b) interacts with weight (4.0 * w_a * w_b), which
        //   peaks cleanly at 1.0 right on the a|b seam and is 100% C-infinity everywhere!
        vec4 TectonicSample(vec2 p) {
            vec2 w1 = vec2(noised(p * 2.4 + 3.1).x, noised(p * 2.4 + 17.7).x);
            vec2 w2 = vec2(noised(p * 7.5 + 9.4).x, noised(p * 7.5 + 29.2).x);
            vec2 q = (p + w1 * 0.14 * uPlateWarp + w2 * 0.032 * uPlateWarp) * uPlateFreq;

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
                    vec2 site = g + 0.5 + hash(cellId) * 0.40 - fp;
                    float d = dot(site, site);
                    float w = exp(-d * 10.5);
                    sites[idx] = site;
                    vels[idx] = hash(cellId + vec2(31.7, 11.3));
                    elevs[idx] = hash(cellId + vec2(7.1, 53.9)).x;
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
            baseH *= 0.085 * uPlateStep;

            float upliftSum = 0.0;
            float riftSum = 0.0;
            float shearSum = 0.0;
            float convMaskSum = 0.0;
            float riftMaskSum = 0.0;
            float shearMaskSum = 0.0;

            // Smooth symmetric interaction over all unordered plate pairs (a < b)
            for (int a = 0; a < 8; a++) {
                if (weights[a] < 0.002) continue;
                for (int b = a + 1; b < 9; b++) {
                    float pairW = 4.0 * weights[a] * weights[b]; // peaks at 1.0 on a|b seam!
                    if (pairW < 0.004) continue;

                    vec2 diff = sites[b] - sites[a];
                    float lenD = length(diff);
                    if (lenD < 1e-4) continue;
                    vec2 nDir = diff / lenD;
                    vec2 tDir = vec2(-nDir.y, nDir.x);

                    vec2 relV = vels[a] - vels[b];
                    float convVel = dot(relV, nDir);       // >0 colliding, <0 pulling apart
                    float shearVel = abs(dot(relV, tDir)); // strike-slip transform shear

                    // 1. Convergent collision -> smooth broad mountain belt
                    float convAmt = smoothstep(0.05, 0.90, convVel);
                    float cm = convAmt * pow(pairW, 0.85);
                    upliftSum += cm * 0.14 * uPlateConv;
                    convMaskSum += cm;

                    // 2. Divergent rifting -> smooth pull-apart canyon + gentle shoulder
                    float riftAmt = smoothstep(-0.05, -0.90, convVel);
                    float rm = riftAmt * pow(pairW, 1.15);
                    float shoulder = riftAmt * pairW * (1.0 - pairW) * 0.12 * uPlateRift;
                    riftSum += rm * 0.15 * uPlateRift - shoulder;
                    riftMaskSum += rm;

                    // 3. Transform shear -> smooth strike-slip valley
                    float shearAmt = smoothstep(0.30, 1.25, shearVel);
                    float sm = shearAmt * pow(pairW, 1.4) * (1.0 - clamp01(convAmt + riftAmt) * 0.65);
                    shearSum += sm * 0.05 * uPlateShear;
                    shearMaskSum += sm;
                }
            }

            float h = baseH + upliftSum - riftSum - shearSum;
            return vec4(
                h,
                clamp01(convMaskSum * uPlateConv),
                clamp01(riftMaskSum * uPlateRift),
                clamp01(shearMaskSum * uPlateShear)
            );
        }

        void main() {
            vec2 p = vUv + uSeedOffset;

            vec4 EROSION_ROUNDING = vec4(uRidgeRounding, uCreaseRounding, 0.1, 2.0);
            vec4 EROSION_ONSET = vec4(1.25, 1.25, 2.8, 1.5);
            vec2 EROSION_ASSUMED_SLOPE = vec2(0.7, 1.0);
            float EROSION_CELL_SCALE = 0.7;
            float EROSION_NORMALIZATION = 0.5;
            float EROSION_LACUNARITY = 2.0;
            float EROSION_GAIN = 0.5;
            vec2 TERRAIN_HEIGHT_OFFSET = vec2(-0.65, 0.0);

            float HEIGHT_FREQUENCY = 3.0;
            float HEIGHT_AMP = 0.125;

            vec3 n;
            float fadeTarget;
            float zoneCode = 0.5; // Packed into trees/zone channel when in tectonic mode

            if (uMode == 1) {
                // Evaluate Tectonic Plate Interference across uWorldScale x uWorldScale tiles!
                vec2 pTec = vUv * max(1.0, uWorldScale) + uSeedOffset;
                float eps = 0.0025 * max(1.0, uWorldScale);
                vec4 tc = TectonicSample(pTec);
                float tx = TectonicSample(pTec + vec2(eps, 0.0)).x;
                float ty = TectonicSample(pTec + vec2(0.0, eps)).x;
                vec2 grad = vec2(tx - tc.x, ty - tc.x) / eps;
                n = vec3(tc.x, grad.x, grad.y);
                fadeTarget = clamp(tc.x / 0.09, -1.0, 1.0);
                n = n * 0.5 + vec3(0.49, 0.0, 0.0);

                // Encode dominant interference zone for visual inspection:
                //   0.0 = neutral, 0.33 = transform shear, 0.66 = divergent rift, 1.0 = convergent uplift
                if (tc.y > 0.18 && tc.y >= tc.z) zoneCode = 0.75 + 0.25 * tc.y;
                else if (tc.z > 0.18) zoneCode = 0.45 + 0.20 * tc.z;
                else if (tc.w > 0.18) zoneCode = 0.18 + 0.20 * tc.w;
                else zoneCode = 0.0;
            } else {
                // Exact unmodified wXcfWn math evaluated seamlessly across N x N adjacent tiles!
                vec2 pWorld = vUv * max(1.0, uWorldScale) + uSeedOffset;
                n = FractalNoise(pWorld, HEIGHT_FREQUENCY, 3, 2.0, 0.1) * HEIGHT_AMP;
                fadeTarget = clamp(n.x / (HEIGHT_AMP * 0.6), -1.0, 1.0);
                n = n * 0.5 + vec3(0.5, 0.0, 0.0);
            }

            float ridgeMap = 1.0;
            vec4 h = vec4(0.0);
            if (uErosionEnabled > 0.5 && uStrength > 0.001) {
                vec2 pErode = vUv * max(1.0, uWorldScale) + uSeedOffset;
                h = ErosionFilter(
                    pErode, n, fadeTarget,
                    uStrength, uGullyWeight, uDetail,
                    EROSION_ROUNDING, EROSION_ONSET, EROSION_ASSUMED_SLOPE,
                    uScale, uOctaves, EROSION_LACUNARITY,
                    EROSION_GAIN, EROSION_CELL_SCALE, EROSION_NORMALIZATION,
                    ridgeMap
                );
            }

            float offset = mix(TERRAIN_HEIGHT_OFFSET.x, -fadeTarget, TERRAIN_HEIGHT_OFFSET.y) * h.w;
            float eroded = n.x + h.x + offset;

            float erosionNorm = h.w > 1e-6 ? clamp01(h.x / h.w * 0.5 + 0.5) : 0.5;
            vec2 deriv = n.yz + h.yz;
            float normalY = 1.0 / sqrt(1.0 + dot(deriv, deriv));
            float treesAmount = GetTreesAmount(eroded, normalY, (erosionNorm * 2.0 - 1.0) + 0.5, ridgeMap);
            float trees = (1.0 - pow(noised((p + 0.5) * 200.0).x * 0.5 + 0.5, 2.0) - 1.0 + treesAmount) * 1.5;
            if (uMode == 0 && trees > 0.0) {
                eroded += trees / 300.0;
            }

            // Store natively in RGBA Float: R=height, G=erosionNorm, B=ridgeMap01, A=trees01 (or zoneCode in Tectonic mode)
            gl_FragColor = vec4(
                eroded,
                erosionNorm,
                clamp01(ridgeMap * 0.5 + 0.5),
                uMode == 1 ? zoneCode : clamp01(trees * 0.5 + 0.5)
            );
        }
      `,
    }),
  ),
);

// ============================================================================
// BUFFER B: 8-Octave Supplemental Detail Texture
// ============================================================================
const bufBScene = new THREE.Scene();
bufBScene.add(
  new THREE.Mesh(
    quadGeo,
    new THREE.ShaderMaterial({
      vertexShader: quadVS,
      fragmentShader: /* glsl */ `
        precision highp float;
        ${COMMON_GLSL}
        varying vec2 vUv;
        void main() {
            vec3 color = vec3(0.0);
            float a = 0.5;
            float f = 2.0;
            for (int i = 0; i < 8; i++) {
                color += noised(vUv * f) * a;
                a *= 0.95;
                f *= 2.0;
            }
            gl_FragColor = vec4(color, 1.0);
        }
      `,
    }),
  ),
);

// ============================================================================
// TAB 3 PIPELINE: 3D Rigid Plates -> Crumble Blocks -> Ortho Height Bake ->
//                 GPU Ping-Pong Thermal Sloughing -> Runevision ErosionFilter
// ============================================================================
const rigidRT_A = new THREE.WebGLRenderTarget(MAP_RES, MAP_RES, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  wrapS: THREE.ClampToEdgeWrapping,
  wrapT: THREE.ClampToEdgeWrapping,
  type: THREE.FloatType,
  depthBuffer: true,
  stencilBuffer: false,
});
const rigidRT_B = new THREE.WebGLRenderTarget(MAP_RES, MAP_RES, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  wrapS: THREE.ClampToEdgeWrapping,
  wrapT: THREE.ClampToEdgeWrapping,
  type: THREE.FloatType,
  depthBuffer: false,
  stencilBuffer: false,
});

const rigidScene = new THREE.Scene();
const rigidOrthoCam = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.01, 4.0);
rigidOrthoCam.position.set(0, 2.0, 0);
rigidOrthoCam.lookAt(0, 0, 0);

// Height-encoding material for 3D rigid plate slabs & crumbled sedimentary blocks
function makeHeightEncodeMat(plateIdNorm: number, crumbleMask: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPlateId: { value: plateIdNorm },
      uCrumble: { value: crumbleMask },
    },
    vertexShader: /* glsl */ `
      varying float vWorldY;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldY = wp.y;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uPlateId;
      uniform float uCrumble;
      varying float vWorldY;
      void main() {
        // R = world height, G = talus/crumble accumulator (0 on intact slabs, 0.65 on rubble), B = plateId, A = 1
        gl_FragColor = vec4(vWorldY, uCrumble, uPlateId, 1.0);
      }
    `,
    side: THREE.DoubleSide,
  });
}

function makeSeededRng(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Clip a 2D convex polygon against half-plane dot(p - mid, normal) <= 0
function clipPolyHalfPlane(
  poly: Array<[number, number]>,
  mx: number,
  my: number,
  nx: number,
  ny: number,
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const n = poly.length;
  if (n === 0) return out;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const da = (a[0] - mx) * nx + (a[1] - my) * ny;
    const db = (b[0] - mx) * nx + (b[1] - my) * ny;
    const inA = da <= 0;
    const inB = db <= 0;
    if (inA && inB) {
      out.push(b);
    } else if (inA && !inB) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    } else if (!inA && inB) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      out.push(b);
    }
  }
  return out;
}

function rebuildRigidPlatesScene(): void {
  // Dispose previous rigid meshes cleanly
  while (rigidScene.children.length > 0) {
    const obj = rigidScene.children[0] as THREE.Mesh;
    obj.geometry?.dispose();
    if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
    else obj.material?.dispose();
    rigidScene.remove(obj);
  }

  const rand = makeSeededRng(state.seed * 131 + state.rigidCount * 17);

  // Underlying rift/mantle floor slab (balanced gorge depth instead of bottomless chasm)
  const floorGeo = new THREE.PlaneGeometry(1.4, 1.4);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMesh = new THREE.Mesh(floorGeo, makeHeightEncodeMat(0.0, 0.0));
  floorMesh.position.y = 0.375;
  rigidScene.add(floorMesh);

  // Generate N Voronoi plate seeds inside [-0.46, +0.46]^2
  interface RigidPlate {
    id: number;
    sx: number;
    sz: number;
    vx: number;
    vz: number;
    baseY: number;
    tiltX: number;
    tiltZ: number;
    spin: number;
    poly: Array<[number, number]>;
  }

  // Scale plate count smoothly with WORLD SCALE so expanding 1x -> 10x reveals a larger multi-plate continent!
  const effectivePlates = Math.min(36, Math.round(state.rigidCount * Math.sqrt(state.worldScale)));
  const plates: RigidPlate[] = [];
  for (let i = 0; i < effectivePlates; i++) {
    const angle = rand() * Math.PI * 2;
    const speed = 0.05 + rand() * 0.1;
    plates.push({
      id: i,
      sx: (rand() - 0.5) * 0.84,
      sz: (rand() - 0.5) * 0.84,
      vx: Math.cos(angle) * speed,
      vz: Math.sin(angle) * speed,
      baseY: 0.43 + (rand() - 0.48) * 0.07,
      tiltX: (rand() - 0.5) * 0.48,
      tiltZ: (rand() - 0.5) * 0.48,
      spin: (rand() - 0.5) * 0.22,
      poly: [
        [-0.65, -0.65],
        [0.65, -0.65],
        [0.65, 0.65],
        [-0.65, 0.65],
      ],
    });
  }

  // Exact Voronoi half-plane clipping for every parent tectonic plate
  for (let i = 0; i < plates.length; i++) {
    const a = plates[i];
    for (let j = 0; j < plates.length; j++) {
      if (i === j) continue;
      const b = plates[j];
      a.poly = clipPolyHalfPlane(
        a.poly,
        (a.sx + b.sx) * 0.5,
        (a.sz + b.sz) * 0.5,
        b.sx - a.sx,
        b.sz - a.sz,
      );
    }
  }

  const mot = state.rigidMotion;
  const tiltAmt = state.rigidTilt;
  const crum = state.rigidCrumble;
  const brit = state.rigidBrittle;

  // Precompute all active plate boundary segments (collision vs. rift) so fracture stress propagates INWARD through every plate!
  interface BoundarySeg {
    plateA: number;
    plateB: number;
    p0x: number;
    p0z: number;
    p1x: number;
    p1z: number;
    nx: number;
    nz: number;
    relConv: number; // >0 colliding/crushing, <0 rifting apart
  }
  const boundaries: BoundarySeg[] = [];
  for (let i = 0; i < plates.length; i++) {
    const a = plates[i];
    for (let j = i + 1; j < plates.length; j++) {
      const b = plates[j];
      const nx0 = b.sx - a.sx;
      const nz0 = b.sz - a.sz;
      const nLen = Math.hypot(nx0, nz0);
      if (nLen < 1e-4) continue;
      const nx = nx0 / nLen;
      const nz = nz0 / nLen;
      const mx = (a.sx + b.sx) * 0.5;
      const mz = (a.sz + b.sz) * 0.5;
      const edgePts: Array<[number, number]> = [];
      for (const pt of a.poly) {
        if (Math.abs((pt[0] - mx) * nx + (pt[1] - mz) * nz) < 0.01) edgePts.push(pt);
      }
      if (edgePts.length < 2) continue;
      const p0 = edgePts[0];
      const p1 = edgePts[edgePts.length - 1];
      if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 0.025) continue;
      const relConv = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
      boundaries.push({ plateA: i, plateB: j, p0x: p0[0], p0z: p0[1], p1x: p1[0], p1z: p1[1], nx, nz, relConv });
    }
  }

  // Distance from 2D point to line segment
  const distToSeg = (px: number, pz: number, s: BoundarySeg): number => {
    const dx = s.p1x - s.p0x;
    const dz = s.p1z - s.p0z;
    const l2 = dx * dx + dz * dz;
    const t = l2 > 1e-8 ? Math.max(0, Math.min(1, ((px - s.p0x) * dx + (pz - s.p0z) * dz) / l2)) : 0;
    return Math.hypot(px - (s.p0x + dx * t), pz - (s.p0z + dz * t));
  };

    // Helper to extrude a 2D polygon into a solid 3D sedimentary slab pivoted at (cx, cz)
  // Adds subtle broad crustal flexure so plates feel like geological slabs instead of machined tabletops
  const makeSlabGeo = (poly: Array<[number, number]>, cx: number, cz: number, thickness: number, seedPhase: number) => {
    const shape = new THREE.Shape();
    shape.moveTo(poly[0][0] - cx, -(poly[0][1] - cz));
    for (let k = 1; k < poly.length; k++) {
      shape.lineTo(poly[k][0] - cx, -(poly[k][1] - cz));
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: thickness,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.006,
      bevelSegments: 2,
    });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, -thickness - 0.008, 0);
    const pos = geo.attributes.position;
    for (let vi = 0; vi < pos.count; vi++) {
      const vx = pos.getX(vi) + cx;
      const vy = pos.getY(vi);
      const vz = pos.getZ(vi) + cz;
      const swell =
        Math.sin(vx * 9.5 + seedPhase) * Math.cos(vz * 8.5 - seedPhase * 0.7) * 0.014 +
        Math.sin((vx + vz) * 17.0 + seedPhase * 1.9) * 0.005;
      pos.setY(vi, vy + swell);
    }
    pos.needsUpdate = true;
    return geo;
  };

  // For each parent plate: shatter it into secondary Voronoi sedimentary shards!
  // Stress from colliding/rifting boundaries PROPAGATES INWARD through the shards:
  //   - High stress near collision -> shards heave upward, tilt sharply, & break apart into thrust shingles!
  //   - Medium stress mid-plate -> propagating fault cracks & stepped tilted blocks!
  //   - Zero stress far interior -> shards remain coplanar on the parent plate's tilted plane!
  const shardsPerPlate = crum > 0.02 ? Math.round(7 + brit * 14) : 1;
  // How far fracture stress propagates inward from the colliding boundary
  const propRadius = 0.06 + crum * (0.14 + brit * 0.16);

  for (const pl of plates) {
    if (pl.poly.length < 3) continue;

    // Bounding box of parent plate
    let minX = 9, maxX = -9, minZ = 9, maxZ = -9;
    for (const [x, z] of pl.poly) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }

    // Parent plate's rigid tilt plane driven cleanly by independent PLATE TILT slider
    const slopeX = Math.tan(pl.tiltZ * tiltAmt);
    const slopeZ = Math.tan(pl.tiltX * tiltAmt);
    const plateIdNorm = (pl.id + 1) / (plates.length + 1);
    const phase = state.seed * 0.37 + pl.id * 2.1;

    if (shardsPerPlate <= 1) {
      const mesh = new THREE.Mesh(makeSlabGeo(pl.poly, pl.sx, pl.sz, 0.16, phase), makeHeightEncodeMat(plateIdNorm, 0.0));
      mesh.position.set(pl.sx + pl.vx * mot, pl.baseY, pl.sz + pl.vz * mot);
      mesh.rotation.set(pl.tiltX * tiltAmt, pl.spin * mot, pl.tiltZ * tiltAmt);
      rigidScene.add(mesh);
      continue;
    }

    // Generate sub-plate fracture shard centers inside parent plate
    const shardSeeds: Array<[number, number]> = [];
    for (let s = 0; s < shardsPerPlate; s++) {
      shardSeeds.push([minX + rand() * (maxX - minX), minZ + rand() * (maxZ - minZ)]);
    }

    for (let s = 0; s < shardSeeds.length; s++) {
      const [cx, cz] = shardSeeds[s];
      let shardPoly = pl.poly.map((pt) => [pt[0], pt[1]] as [number, number]);
      for (let t = 0; t < shardSeeds.length; t++) {
        if (s === t) continue;
        const [ox, oz] = shardSeeds[t];
        shardPoly = clipPolyHalfPlane(shardPoly, (cx + ox) * 0.5, (cz + oz) * 0.5, ox - cx, oz - cz);
        if (shardPoly.length < 3) break;
      }
      if (shardPoly.length < 3) continue;

      // Exact centroid of this sedimentary shard
      let mx = 0, mz = 0;
      for (const [x, z] of shardPoly) { mx += x; mz += z; }
      mx /= shardPoly.length;
      mz /= shardPoly.length;

      // Accumulate propagating fracture stress from all boundaries touching this parent plate!
      let crushStress = 0;
      let riftStress = 0;
      let pushX = 0;
      let pushZ = 0;
      for (const b of boundaries) {
        if (b.plateA !== pl.id && b.plateB !== pl.id) continue;
        const d = distToSeg(mx, mz, b);
        if (d > propRadius) continue;
        const falloff = Math.pow(1.0 - d / propRadius, 1.35);
        const mag = Math.min(1.0, Math.abs(b.relConv) * 8.5) * falloff * crum * (0.3 + 0.7 * mot);
        const sign = b.plateA === pl.id ? 1 : -1; // normal pointing toward neighbor
        if (b.relConv > 0.004) {
          crushStress += mag;
          pushX -= b.nx * sign * mag;
          pushZ -= b.nz * sign * mag;
        } else if (b.relConv < -0.004) {
          riftStress += mag;
        }
      }

      const totalStress = Math.min(1.0, crushStress + riftStress);
      // Shrink fractured shards slightly so real physical cracks open between broken blocks!
      if (totalStress > 0.08 && brit > 0.1) {
        const shrink = 1.0 - Math.min(0.14, totalStress * brit * 0.14);
        shardPoly = shardPoly.map(([x, z]) => [mx + (x - mx) * shrink, mz + (z - mz) * shrink]);
      }

      // Shard elevation = parent plate's tilted plane + strong convergent thrust uplift (balanced against moderate rift drop!)
      const parentPlaneY = pl.baseY + slopeX * (mx - pl.sx) + slopeZ * (mz - pl.sz);
      const heaveY = crushStress * (0.165 + rand() * 0.085) - riftStress * (0.042 + rand() * 0.028);

      // Shard tilt = parent plate's independent rigid tilt + propagating thrust-fault shingle tilt!
      const extraTiltX = (pushZ * 0.65 + (rand() - 0.5) * 0.45 * totalStress) * (0.5 + 0.7 * brit);
      const extraTiltZ = (-pushX * 0.65 + (rand() - 0.5) * 0.45 * totalStress) * (0.5 + 0.7 * brit);
      const extraSpin = (rand() - 0.5) * 0.35 * totalStress * brit;

      const mesh = new THREE.Mesh(
        makeSlabGeo(shardPoly, mx, mz, 0.16, phase + s * 0.15),
        makeHeightEncodeMat(plateIdNorm, Math.min(1.0, totalStress * 1.15)),
      );
      mesh.position.set(
        mx + pl.vx * mot + pushX * 0.022,
        parentPlaneY + heaveY,
        mz + pl.vz * mot + pushZ * 0.022,
      );
      mesh.rotation.set(
        pl.tiltX * tiltAmt + extraTiltX,
        pl.spin * mot + extraSpin,
        pl.tiltZ * tiltAmt + extraTiltZ,
      );
      rigidScene.add(mesh);
    }
  }
}

// Stage 4: GPU Ping-Pong Thermal Material Sloughing (Mass-Conserving Angle of Repose!)
const sloughUniforms = {
  uPrev: { value: rigidRT_A.texture },
  uTexel: { value: 1.0 / MAP_RES },
  uTalus: { value: state.rigidTalus * (1.0 / MAP_RES) * 1.8 },
};
const sloughScene = new THREE.Scene();
sloughScene.add(
  new THREE.Mesh(
    quadGeo,
    new THREE.ShaderMaterial({
      uniforms: sloughUniforms,
      vertexShader: quadVS,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D uPrev;
        uniform float uTexel;
        uniform float uTalus;
        varying vec2 vUv;

        void main() {
            vec4 c = texture2D(uPrev, vUv);
            float h = c.r;
            float talusMask = c.g;
            float totalDelta = 0.0;
            float deposited = 0.0;

            // 8-neighbor mass-conserving thermal talus relaxation
            for (int dy = -1; dy <= 1; dy++) {
                for (int dx = -1; dx <= 1; dx++) {
                    if (dx == 0 && dy == 0) continue;
                    vec2 off = vec2(float(dx), float(dy)) * uTexel;
                    float dist = (dx != 0 && dy != 0) ? 1.41421356 : 1.0;
                    float nh = texture2D(uPrev, clamp(vUv + off, vec2(uTexel), vec2(1.0 - uTexel))).r;
                    float dh = h - nh;
                    float thresh = uTalus * dist;
                    if (dh > thresh) {
                        // Slough material downhill!
                        totalDelta -= (dh - thresh) * 0.11;
                    } else if (-dh > thresh) {
                        // Receive sloughed talus scree from taller cliff!
                        float gain = (-dh - thresh) * 0.11;
                        totalDelta += gain;
                        deposited += gain;
                    }
                }
            }

            float newH = h + totalDelta;
            float newTalus = clamp(talusMask + deposited * 32.0, 0.0, 1.0);
            gl_FragColor = vec4(newH, newTalus, c.b, 1.0);
        }
      `,
    }),
  ),
);

// Option A: Separable GPU Gaussian Tectonic Envelope (smooth continuous macro uplift U_smooth for wXcfWn!)
const envRT_H = new THREE.WebGLRenderTarget(MAP_RES, MAP_RES, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  wrapS: THREE.ClampToEdgeWrapping,
  wrapT: THREE.ClampToEdgeWrapping,
  type: THREE.FloatType,
  depthBuffer: false,
  stencilBuffer: false,
});
const envRT_V = new THREE.WebGLRenderTarget(MAP_RES, MAP_RES, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  wrapS: THREE.ClampToEdgeWrapping,
  wrapT: THREE.ClampToEdgeWrapping,
  type: THREE.FloatType,
  depthBuffer: false,
  stencilBuffer: false,
});

const blurUniforms = {
  uSrc: { value: rigidRT_A.texture },
  uStep: { value: new THREE.Vector2(1 / MAP_RES, 0) },
};
const blurScene = new THREE.Scene();
blurScene.add(
  new THREE.Mesh(
    quadGeo,
    new THREE.ShaderMaterial({
      uniforms: blurUniforms,
      vertexShader: quadVS,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D uSrc;
        uniform vec2 uStep;
        varying vec2 vUv;
        void main() {
            vec4 sum = vec4(0.0);
            float wSum = 0.0;
            for (int i = -10; i <= 10; i++) {
                float fi = float(i);
                float w = exp(-(fi * fi) / 28.0);
                vec2 uv = clamp(vUv + uStep * fi * 2.2, vec2(0.002), vec2(0.998));
                sum += texture2D(uSrc, uv) * w;
                wSum += w;
            }
            gl_FragColor = sum / wSum;
        }
      `,
    }),
  ),
);

// Option B: Downhill Drainage DAG (cgf.14992 / Fastscape Stream Power Law) on a 96x96 grid!
const DAG_N = 96;
const dagSampleRT = new THREE.WebGLRenderTarget(DAG_N, DAG_N, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  type: THREE.FloatType,
  depthBuffer: false,
  stencilBuffer: false,
});
const dagCopyUniforms = { uSrc: { value: rigidRT_A.texture } };
const dagCopyScene = new THREE.Scene();
dagCopyScene.add(
  new THREE.Mesh(
    quadGeo,
    new THREE.ShaderMaterial({
      uniforms: dagCopyUniforms,
      vertexShader: quadVS,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D uSrc;
        varying vec2 vUv;
        void main() { gl_FragColor = texture2D(uSrc, vUv); }
      `,
    }),
  ),
);

const dagReadBuf = new Float32Array(DAG_N * DAG_N * 4);
const dagOutBuf = new Float32Array(DAG_N * DAG_N * 4);
const dagOutTex = new THREE.DataTexture(dagOutBuf, DAG_N, DAG_N, THREE.RGBAFormat, THREE.FloatType);
dagOutTex.minFilter = THREE.LinearFilter;
dagOutTex.magFilter = THREE.LinearFilter;
dagOutTex.wrapS = THREE.ClampToEdgeWrapping;
dagOutTex.wrapT = THREE.ClampToEdgeWrapping;

// Fastscape Downhill Drainage DAG solver (~8-12 ms for 9,216 nodes x 18 iterations!)
function runDrainageDagErosion(srcRT: THREE.WebGLRenderTarget): void {
  dagCopyUniforms.uSrc.value = srcRT.texture;
  renderer.setRenderTarget(dagSampleRT);
  renderer.render(dagCopyScene, orthoCam);
  renderer.readRenderTargetPixels(dagSampleRT, 0, 0, DAG_N, DAG_N, dagReadBuf);

  const count = DAG_N * DAG_N;
  const h = new Float32Array(count);
  const hOrig = new Float32Array(count);
  const talus = new Float32Array(count);
  const rec = new Int32Array(count);
  const recDist = new Float32Array(count);
  const area = new Float32Array(count);
  const order = new Int32Array(count);
  const jitterX = new Float32Array(count);
  const jitterY = new Float32Array(count);

  const rand = makeSeededRng(state.seed * 577 + 19);
  for (let i = 0; i < count; i++) {
    h[i] = dagReadBuf[i * 4];
    hOrig[i] = h[i];
    talus[i] = dagReadBuf[i * 4 + 1];
    order[i] = i;
    jitterX[i] = (rand() - 0.5) * 0.45;
    jitterY[i] = (rand() - 0.5) * 0.45;
  }

  const dxCell = 1.0 / DAG_N;
  const iters = Math.max(2, Math.round(3 + state.rigidAge * 18));
  const K = 0.055 * (0.35 + state.strength * 3.5);
  const mExp = 0.46;
  const dt = 0.55;
  const diffK = 0.08;

  const dirs = [
    [-1, 0], [1, 0], [0, -1], [0, 1],
    [-1, -1], [1, -1], [-1, 1], [1, 1],
  ];

  for (let it = 0; it < iters; it++) {
    // 1. Build Downhill Drainage DAG: link every node to its steepest downhill neighbor!
    for (let y = 0; y < DAG_N; y++) {
      for (let x = 0; x < DAG_N; x++) {
        const idx = y * DAG_N + x;
        if (x === 0 || y === 0 || x === DAG_N - 1 || y === DAG_N - 1 || h[idx] <= state.waterHeight) {
          rec[idx] = -1; // Outlet / sea level sink
          recDist[idx] = dxCell;
          continue;
        }
        let bestIdx = -1;
        let bestSlope = 0;
        let bestDist = dxCell;
        for (let k = 0; k < 8; k++) {
          const nx = x + dirs[k][0];
          const ny = y + dirs[k][1];
          const nIdx = ny * DAG_N + nx;
          const dh = h[idx] - h[nIdx];
          if (dh <= 0) continue;
          const dist = Math.hypot(
            dirs[k][0] + jitterX[nIdx] - jitterX[idx],
            dirs[k][1] + jitterY[nIdx] - jitterY[idx],
          ) * dxCell;
          const slope = dh / dist;
          if (slope > bestSlope) {
            bestSlope = slope;
            bestIdx = nIdx;
            bestDist = dist;
          }
        }
        rec[idx] = bestIdx;
        recDist[idx] = bestDist;
      }
    }

    // 2. Topological sort (highest peak -> lowest valley) guarantees acyclic DAG traversal!
    order.sort((a, b) => h[b] - h[a]);

    // 3. Accumulate watershed drainage area top-down along the DAG!
    area.fill(dxCell * dxCell);
    for (let oi = 0; oi < count; oi++) {
      const i = order[oi];
      const r = rec[i];
      if (r >= 0) area[r] += area[i];
    }

    // 4. Implicit Fastscape Stream Power Law incision bottom-up (unconditionally stable!)
    for (let oi = count - 1; oi >= 0; oi--) {
      const i = order[oi];
      const r = rec[i];
      if (r < 0) continue;
      const coeff = (dt * K * Math.pow(area[i], mExp)) / Math.max(recDist[i], 1e-4);
      h[i] = (h[i] + coeff * h[r]) / (1.0 + coeff);
    }

    // 5. Gentle hillslope diffusion so interfluve divides stay sharp & smooth without spikes
    const hPrev = h.slice();
    for (let y = 1; y < DAG_N - 1; y++) {
      for (let x = 1; x < DAG_N - 1; x++) {
        const idx = y * DAG_N + x;
        if (hPrev[idx] <= state.waterHeight) continue;
        const avg = (hPrev[idx - 1] + hPrev[idx + 1] + hPrev[idx - DAG_N] + hPrev[idx + DAG_N]) * 0.25;
        h[idx] = hPrev[idx] + (avg - hPrev[idx]) * diffK;
      }
    }
  }

  // Pack eroded height, delta, real DAG river discharge (log area!), and talus into Float DataTexture
  for (let i = 0; i < count; i++) {
    const delta = h[i] - hOrig[i];
    // High discharge -> low ridgeMap (matches wXcfWn's drainage convention: 0 = river, 1 = ridge!)
    const riverNorm = Math.min(1.0, Math.log1p(area[i] * 2600.0) / 5.2);
    const ridgeMap01 = Math.max(0.0, 1.0 - riverNorm * 1.15);
    dagOutBuf[i * 4] = h[i];
    dagOutBuf[i * 4 + 1] = Math.max(0.0, Math.min(1.0, delta * 8.0 + 0.5));
    dagOutBuf[i * 4 + 2] = ridgeMap01;
    dagOutBuf[i * 4 + 3] = talus[i];
  }
  dagOutTex.needsUpdate = true;
}

// Stage 5: Option A (Smooth Tectonic Envelope -> Unmodified wXcfWn) OR Option B (DAG Upload -> Buffer A)
const rigidErodeUniforms = {
  uRigidHeight: { value: rigidRT_A.texture },
  uEnvelope: { value: envRT_V.texture },
  uDagTex: { value: dagOutTex },
  uTexel: { value: 1.0 / MAP_RES },
  uRigidMode: { value: 0 }, // 0 = raw sloughed, 1 = Option A (Envelope -> wXcfWn), 2 = Option B (Drainage DAG)
  uAge: { value: state.rigidAge },
  uStrength: { value: state.strength },
  uScale: { value: state.scale },
  uGullyWeight: { value: state.gullyWeight },
  uDetail: { value: state.detail },
  uRidgeRounding: { value: state.ridgeRounding },
  uCreaseRounding: { value: state.creaseRounding },
  uOctaves: { value: state.octaves },
  uSeedOffset: { value: state.seedOffset },
};
const rigidErodeScene = new THREE.Scene();
rigidErodeScene.add(
  new THREE.Mesh(
    quadGeo,
    new THREE.ShaderMaterial({
      uniforms: rigidErodeUniforms,
      vertexShader: quadVS,
      fragmentShader: /* glsl */ `
        precision highp float;
        ${COMMON_GLSL}

        uniform sampler2D uRigidHeight;
        uniform sampler2D uEnvelope;
        uniform sampler2D uDagTex;
        uniform float uTexel;
        uniform int uRigidMode;
        uniform float uAge;
        uniform float uStrength;
        uniform float uScale;
        uniform float uGullyWeight;
        uniform float uDetail;
        uniform float uRidgeRounding;
        uniform float uCreaseRounding;
        uniform int uOctaves;
        uniform vec2 uSeedOffset;

        varying vec2 vUv;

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
                    float weight = max(0.0, exp(-dot(vectorFromCellPoint, vectorFromCellPoint) * 2.0) - 0.01111);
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

        void main() {
            vec4 sample0 = texture2D(uRigidHeight, vUv);
            float rawH = sample0.r;
            float talusMask = sample0.g;

            if (uRigidMode == 0) {
                gl_FragColor = vec4(rawH, 0.5, 1.0, talusMask);
                return;
            }

            if (uRigidMode == 2) {
                // OPTION B: Downhill Drainage DAG (cgf.14992 Fastscape) + subtle crisp rock detail!
                vec4 dag = texture2D(uDagTex, vUv);
                float hDag = dag.r;
                // Blend between crisp sloughed slabs (age=0) and deeply carved DAG rivers (age=1)
                float hBlend = mix(rawH, hDag, clamp01(uAge * 1.15));
                gl_FragColor = vec4(hBlend, dag.g, dag.b, dag.a);
                return;
            }

            // OPTION A: Smooth Tectonic Envelope (U_smooth) -> Unmodified Runevision wXcfWn!
            vec2 p = vUv + uSeedOffset;
            float envH = texture2D(uEnvelope, vUv).r;
            float s = uTexel * 3.0;
            float eL = texture2D(uEnvelope, clamp(vUv - vec2(s, 0.0), vec2(uTexel), vec2(1.0 - uTexel))).r;
            float eR = texture2D(uEnvelope, clamp(vUv + vec2(s, 0.0), vec2(uTexel), vec2(1.0 - uTexel))).r;
            float eD = texture2D(uEnvelope, clamp(vUv - vec2(0.0, s), vec2(uTexel), vec2(1.0 - uTexel))).r;
            float eU = texture2D(uEnvelope, clamp(vUv + vec2(0.0, s), vec2(uTexel), vec2(1.0 - uTexel))).r;
            vec2 envGrad = vec2(eR - eL, eU - eD) / (2.0 * s);

            // Subtle broad tectonic relief so flat plate interiors also form crisp watersheds
            vec3 nMacro = noised(p * 3.0) * 0.045 * vec3(1.0, 3.0, 3.0);
            float baseH = envH + nMacro.x;
            vec2 grad = envGrad + nMacro.yz;

            vec3 heightAndSlope = vec3(baseH, grad.x, grad.y);
            vec3 inputHS = heightAndSlope;
            float fadeTarget = clamp((baseH - 0.44) / 0.09, -1.0, 1.0);

            float strength = uStrength * uScale * (0.25 + 0.95 * uAge);
            float cellScale = 0.7;
            float freq = 1.0 / (uScale * cellScale);
            float slopeLength = max(length(grad), 1e-10);
            float magnitude = 0.0;
            float roundingMult = 1.0;

            vec4 rounding = vec4(uRidgeRounding, uCreaseRounding, 0.1, 2.0);
            vec4 onset = vec4(1.25, 1.25, 2.8, 1.5);
            float roundingForInput = mix(rounding.y, rounding.x, clamp01(fadeTarget + 0.5)) * rounding.z;
            float combiMask = ease_out(smooth_start(slopeLength * onset.x, roundingForInput * onset.x));
            float ridgeMapCombiMask = ease_out(slopeLength * onset.z);
            float ridgeMapFadeTarget = fadeTarget;
            vec2 gullySlope = grad / slopeLength * 0.7;

            for (int i = 0; i < 6; i++) {
                if (i >= uOctaves) break;
                vec4 ph = PhacelleNoise(p * freq, safe_normalize(gullySlope), cellScale, 0.25, 0.5);
                ph.zw *= -freq;
                float sloping = abs(ph.y);
                gullySlope += sign(ph.y) * ph.zw * strength * uGullyWeight;

                vec3 gullies = vec3(ph.x, ph.y * ph.zw);
                vec3 fadedGullies = mix(vec3(fadeTarget, 0.0, 0.0), gullies * uGullyWeight, combiMask);
                heightAndSlope += fadedGullies * strength;
                magnitude += strength;
                fadeTarget = fadedGullies.x;

                float rOct = mix(rounding.y, rounding.x, clamp01(ph.x + 0.5)) * roundingMult;
                combiMask = pow_inv(combiMask, uDetail) * ease_out(smooth_start(sloping * onset.y, rOct * onset.y));
                ridgeMapFadeTarget = mix(ridgeMapFadeTarget, gullies.x, ridgeMapCombiMask);
                ridgeMapCombiMask *= ease_out(sloping * onset.w);

                strength *= 0.5;
                freq *= 2.0;
                roundingMult *= rounding.w;
            }

            float ridgeMap = ridgeMapFadeTarget * (1.0 - ridgeMapCombiMask);
            float deltaH = heightAndSlope.x - inputHS.x;
            float eroded = baseH + deltaH - 0.60 * magnitude;
            // Young worlds retain crisp sloughed fault scarps; older worlds settle into full wXcfWn mountains!
            float finalH = mix(rawH, eroded, smoothstep(0.0, 0.85, uAge));
            float erosionNorm = magnitude > 1e-6 ? clamp01(deltaH / magnitude * 0.5 + 0.5) : 0.5;

            gl_FragColor = vec4(finalH, erosionNorm, clamp01(ridgeMap * 0.5 + 0.5), talusMask);
        }
      `,
    }),
  ),
);

// ============================================================================
// IMAGE PASS: Exact wXcfWn Raymarched PBR Terrain + Water + Drainage + Haze
// ============================================================================
const imgUniforms = {
  uChannel0: { value: bufferA.texture },
  uChannel1: { value: bufferB.texture },
  uResolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
  uMapRes: { value: MAP_RES },
  uCamAngles: { value: new THREE.Vector2(state.camYaw, state.camPitch) },
  uCamDist: { value: state.camDist },
  uCamFov: { value: state.camFov },
  uWaterHeight: { value: state.waterHeight },
  uShowRidgemap: { value: 0.0 },
  uShowDrainage: { value: 1.0 },
  uShowZones: { value: 0.0 },
  uMode: { value: 0 },
  uTileSpan: { value: 1.0 },
};

const imgScene = new THREE.Scene();
imgScene.add(
  new THREE.Mesh(
    quadGeo,
    new THREE.ShaderMaterial({
      uniforms: imgUniforms,
      vertexShader: quadVS,
      fragmentShader: /* glsl */ `
        precision highp float;
        ${COMMON_GLSL}

        uniform sampler2D uChannel0;
        uniform sampler2D uChannel1;
        uniform vec2 uResolution;
        uniform float uMapRes;
        uniform vec2 uCamAngles;
        uniform float uCamDist;
        uniform float uCamFov;
        uniform float uWaterHeight;
        uniform float uShowRidgemap;
        uniform float uShowDrainage;
        uniform float uShowZones;
        uniform int uMode;
        uniform float uTileSpan;

        varying vec2 vUv;

        #define M_GROUND 0
        #define M_STRATA 1
        #define M_WATER  2

        #define GRASS_HEIGHT 0.465
        #define DRAINAGE_WIDTH 0.3

        #define CLIFF_COLOR    vec3(0.22, 0.2, 0.2)
        #define DIRT_COLOR     vec3(0.6, 0.5, 0.4)
        #define TREE_COLOR     vec3(0.12, 0.26, 0.1)
        #define GRASS_COLOR1   vec3(0.15, 0.3, 0.1)
        #define GRASS_COLOR2   vec3(0.4, 0.5, 0.2)
        #define SAND_COLOR     vec3(0.8, 0.7, 0.6)
        #define WATER_COLOR    vec3(0.0, 0.05, 0.1)
        #define WATER_SHORE_COLOR vec3(0.0, 0.25, 0.25)
        #define SUN_COLOR      (vec3(1.0, 0.98, 0.95) * 2.0)
        #define AMBIENT_COLOR  (vec3(0.3, 0.5, 0.7) * 0.1)

        #define C_RAYLEIGH (vec3(5.802, 13.558, 33.100) * 1e-6)
        #define C_MIE      (vec3(3.996,  3.996,  3.996) * 1e-6)

        vec2 boxIntersection(in vec3 ro, in vec3 rd, vec3 boxSize, out vec3 outNormal) {
            vec3 m = 1.0 / rd;
            vec3 n = m * ro;
            vec3 k = abs(m) * boxSize;
            vec3 t1 = -n - k;
            vec3 t2 = -n + k;
            float tN = max(max(t1.x, t1.y), t1.z);
            float tF = min(min(t2.x, t2.y), t2.z);
            if (tN > tF || tF < 0.0) return vec2(-1.0);
            outNormal = -sign(rd) * step(t1.yzx, t1.xyz) * step(t1.zxy, t1.xyz);
            return vec2(tN, tF);
        }

        vec3 CameraRay(float fov, vec2 size, vec2 pos) {
            vec2 xy = pos - size * 0.5;
            float cot_half_fov = tan((90.0 - fov * 0.5) * DEG_TO_RAD);
            float z = size.y * 0.5 * cot_half_fov;
            return normalize(vec3(xy, -z));
        }

        mat3 CameraRotation(vec2 angle) {
            vec2 c = cos(angle);
            vec2 s = sin(angle);
            return mat3(
                c.y      ,  0.0, -s.y,
                s.y * s.x,  c.x,  c.y * s.x,
                s.y * c.x, -s.x,  c.y * c.x
            );
        }

        vec3 SkyColor(vec3 rd, vec3 sun) {
            float costh = dot(rd, sun);
            return AMBIENT_COLOR * PI * (1.0 - abs(costh) * 0.8);
        }

        vec3 Tonemap_ACES(vec3 x) {
            const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
            return (x * (a * x + b)) / (x * (c * x + d) + e);
        }

        float pow5(float x) { float x2 = x * x; return x2 * x2 * x; }
        float D_GGX(float linearRoughness, float NoH) {
            float oneMinus = 1.0 - NoH * NoH;
            float a = NoH * linearRoughness;
            float k = linearRoughness / (oneMinus + a * a);
            return k * k * (1.0 / PI);
        }
        float V_SmithGGXCorrelated(float linearRoughness, float NoV, float NoL) {
            float a2 = linearRoughness * linearRoughness;
            float GGXV = NoL * sqrt((NoV - a2 * NoV) * NoV + a2);
            float GGXL = NoV * sqrt((NoL - a2 * NoL) * NoL + a2);
            return 0.5 / (GGXV + GGXL);
        }
        vec3 F_Schlick(const vec3 f0, float VoH) { return f0 + (vec3(1.0) - f0) * pow5(1.0 - VoH); }
        float F_Schlick1(float f0, float f90, float VoH) { return f0 + (f90 - f0) * pow5(1.0 - VoH); }
        float Fd_Burley(float linearRoughness, float NoV, float NoL, float LoH) {
            float f90 = 0.5 + 2.0 * linearRoughness * LoH * LoH;
            return F_Schlick1(1.0, f90, NoL) * F_Schlick1(1.0, f90, NoV) * (1.0 / PI);
        }
        vec3 Shade(vec3 diffuse, vec3 f0, float smoothness, vec3 n, vec3 v, vec3 l, vec3 lc) {
            vec3 h = normalize(v + l);
            float NoV = abs(dot(n, v)) + 1e-5;
            float NoL = clamp01(dot(n, l));
            float NoH = clamp01(dot(n, h));
            float LoH = clamp01(dot(l, h));
            float roughness = 1.0 - smoothness;
            float linearRoughness = roughness * roughness;
            vec3 Fr = (D_GGX(linearRoughness, NoH) * V_SmithGGXCorrelated(linearRoughness, NoV, NoL)) * F_Schlick(f0, LoH);
            vec3 Fd = diffuse * Fd_Burley(linearRoughness, NoV, NoL, LoH);
            return (Fd + Fr) * lc * NoL;
        }

        float PhaseRayleigh(float costh) { return 3.0 * (1.0 + costh * costh) / (16.0 * PI); }
        float PhaseMie(float costh, float g) {
            g = min(g, 0.9381);
            float k = 1.55 * g - 0.55 * g * g * g;
            float kc = k * costh;
            return (1.0 - k * k) / ((4.0 * PI) * (1.0 - kc) * (1.0 - kc));
        }

        vec2 GetUV(vec3 p) {
            float pixel = 1.0 / uMapRes;
            vec2 uv = (p.xz / uTileSpan) * (1.0 - pixel * 2.0) + vec2(0.5);
            return clamp(uv, vec2(pixel), vec2(1.0 - pixel));
        }

        float mapHeight(vec2 uv) {
            return texture2D(uChannel0, uv).r;
        }

        vec4 mapFull(vec2 uv, out float erosion, out float ridgemap, out float trees) {
            vec4 tex = texture2D(uChannel0, uv);
            float height = tex.r;
            float inv = 1.0 / uMapRes;
            float worldStep = inv * uTileSpan;
            // 3x3 Sobel normal in true physical world units (accounts for uTileSpan!)
            float tl = texture2D(uChannel0, uv + vec2(-inv,  inv)).r;
            float tc = texture2D(uChannel0, uv + vec2( 0.0,  inv)).r;
            float tr = texture2D(uChannel0, uv + vec2( inv,  inv)).r;
            float ml = texture2D(uChannel0, uv + vec2(-inv,  0.0)).r;
            float mr = texture2D(uChannel0, uv + vec2( inv,  0.0)).r;
            float bl = texture2D(uChannel0, uv + vec2(-inv, -inv)).r;
            float bc = texture2D(uChannel0, uv + vec2( 0.0, -inv)).r;
            float br = texture2D(uChannel0, uv + vec2( inv, -inv)).r;
            float dhdx = ((tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl)) / (8.0 * worldStep);
            float dhdz = ((tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br)) / (8.0 * worldStep);
            vec3 normal = normalize(vec3(-dhdx, 1.0, -dhdz));

            erosion = tex.g * 2.0 - 1.0;
            ridgemap = tex.b;
            trees = tex.a;
            return vec4(height, normal);
        }

        vec3 getBoxSize() {
            return vec3(0.5 * uTileSpan, 1.0, 0.5 * uTileSpan);
        }

        float march(vec3 ro, vec3 rd, out vec3 normal, out int material, out float s_t) {
            s_t = 9999.0;
            vec3 boxSize = getBoxSize();
            vec3 boxNormal;
            vec2 box = boxIntersection(ro, rd, boxSize, boxNormal);
            float tStart = max(0.0, box.x) + 1e-2;
            float tEnd = box.y - 1e-2;
            material = M_GROUND;

            float stepSize = 0.0;
            float stepScale = 0.5;
            float t = tStart;
            float altitude = 0.0;
            for (int i = 0; i < 110; i++) {
                vec3 pos = ro + rd * t;
                float h = mapHeight(GetUV(pos));
                altitude = pos.y - h;
                s_t = max(0.0, min(s_t, altitude / max(t, 1e-4)));

                if (altitude < 0.0 && i < 1) {
                    if (pos.y < 0.35) { s_t = 9999.0; return -1.0; }
                    normal = boxNormal;
                    material = M_STRATA;
                    break;
                }
                if (altitude < 0.0) {
                    stepScale *= 0.5;
                    t -= stepSize * stepScale;
                } else {
                    stepSize = abs(altitude) + min(1e-2 * uTileSpan, abs(altitude) * 0.01);
                    t += stepSize * stepScale;
                }
            }

            vec3 waterNormal;
            vec2 water = boxIntersection(ro, rd, vec3(boxSize.x, uWaterHeight, boxSize.z), waterNormal);
            if ((water.y > 0.0 && (water.x < t || t < 0.0)) && material != M_STRATA) {
                t = max(0.0, water.x);
                normal = waterNormal;
                material = M_WATER;
            }

            if (box.y < 0.0 || t > tEnd) {
                s_t = 9999.0;
                return -1.0;
            }
            return t;
        }

        void main() {
            vec2 fragCoord = vUv * uResolution;
            mat3 rot = CameraRotation(uCamAngles.yx);
            vec3 rd = rot * CameraRay(uCamFov, uResolution, fragCoord);
            vec3 ro = vec3(0.0, 0.40, 0.0) + rot * vec3(0.0, 0.0, uCamDist);

            vec3 normal = vec3(0.0, 1.0, 0.0);
            int material = M_GROUND;
            float dummySt;
            float t = march(ro, rd, normal, material, dummySt);

            vec3 sun = normalize(vec3(-1.0, 0.4, 0.05));
            vec3 fogColor = 1.0 - exp(-SkyColor(rd, sun) * 2.0);
            vec3 color;

            if (t < 0.0) {
                color = fogColor * (1.0 + pow(vUv.y, 3.0) * 3.0) * 0.5;
            } else {
                vec3 pos = ro + rd * t;
                float erosion, ridgemap, trees;
                vec4 mapData = mapFull(GetUV(pos), erosion, ridgemap, trees);
                float drainage = clamp01((1.0 - clamp01(ridgemap / DRAINAGE_WIDTH)) * 1.5);
                float diff = pos.y - mapData.x;

                vec4 breakupTex = texture2D(uChannel1, GetUV(pos));
                float breakup = uMode == 1 ? 0.0 : breakupTex.x;
                if (material == M_WATER) {
                    normal.xz += breakupTex.zy * (uMode == 1 ? 0.02 : 0.1);
                    normal = normalize(normal);
                }

                vec3 f0 = vec3(0.04);
                float smoothness = 0.0;
                float occlusion = 1.0;
                vec3 diffuseColor = vec3(0.5);

                if (material == M_GROUND) {
                    normal = mapData.yzw;
                    occlusion = clamp01(erosion + 0.5);
                    float treeVal = uMode == 1 ? 0.5 : trees;

                    if (uMode == 1) {
                        // Clean matte geological slab shading (no grass/dirt/breakup noise)
                        diffuseColor = mix(vec3(0.30, 0.34, 0.39), vec3(0.68, 0.70, 0.72), smoothstep(0.36, 0.58, pos.y));
                    } else if (uMode == 2) {
                        // Tab 3 (3D Rigid Plates -> Crumble -> Slough -> Erode):
                        //   Clean geological bedrock + warm ochre talus/scree aprons where rock crumbled/sloughed!
                        vec3 slabCol = mix(vec3(0.28, 0.32, 0.36), vec3(0.64, 0.66, 0.68), smoothstep(0.36, 0.58, pos.y));
                        vec3 talusCol = vec3(0.68, 0.54, 0.38);
                        if (uShowZones > 0.5) {
                            // TALUS VIEW: highlight crumbled/sloughed scree aprons in bright amber
                            diffuseColor = mix(slabCol * 0.65, vec3(0.98, 0.62, 0.16), clamp01(trees * 1.35));
                        } else {
                            diffuseColor = mix(slabCol, talusCol, clamp01(trees * 0.85));
                            diffuseColor = mix(diffuseColor, vec3(0.92, 0.95, 0.98), smoothstep(0.54, 0.63, pos.y));
                        }
                        if (uShowDrainage > 0.5 && drainage > 0.02) {
                            // Highlight real drainage rivers / valleys in crisp cyan-blue!
                            diffuseColor = mix(diffuseColor, vec3(0.22, 0.65, 0.88), drainage * 0.85);
                        }
                    } else {
                        diffuseColor = CLIFF_COLOR * smoothstep(0.4, 0.52, pos.y);
                        diffuseColor = mix(diffuseColor, DIRT_COLOR, smoothstep(0.6, 0.0, occlusion + breakup * 1.5));
                        diffuseColor = mix(diffuseColor, vec3(1.0), smoothstep(0.53, 0.6, pos.y + breakup * 0.1));
                        diffuseColor = mix(diffuseColor, SAND_COLOR, smoothstep(uWaterHeight + 0.005, uWaterHeight, pos.y + breakup * 0.01));

                        vec3 grassMix = mix(GRASS_COLOR1, GRASS_COLOR2, smoothstep(0.4, 0.6, pos.y - erosion * 0.05 + breakup * 0.3));
                        diffuseColor = mix(diffuseColor, grassMix,
                            smoothstep(GRASS_HEIGHT + 0.05, GRASS_HEIGHT + 0.02, pos.y + 0.01 + (occlusion - 0.8) * 0.05 - breakup * 0.02)
                            * smoothstep(0.8, 1.0, 1.0 - (1.0 - normal.y) * (1.0 - treeVal) + breakup * 0.1));

                        diffuseColor = mix(diffuseColor, TREE_COLOR * pow(treeVal, 8.0), clamp01(treeVal * 2.2 - 0.8) * 0.6);
                        diffuseColor *= 1.0 + breakup * 0.5;
                    }

                    if (uShowDrainage > 0.5 && uMode == 0) {
                        diffuseColor = mix(diffuseColor, vec3(1.0), drainage);
                    }

                    // Tectonic Interference Zone Map overlay:
                    //   RED/ORANGE = Convergent Uplift, CYAN/BLUE = Divergent Rift, AMBER = Transform Shear
                    if (uMode == 1 && uShowZones > 0.5) {
                        vec3 zCol = diffuseColor * 0.55;
                        if (trees >= 0.74) {
                            zCol = mix(zCol, vec3(1.0, 0.25, 0.12), clamp01((trees - 0.74) * 4.5));
                        } else if (trees >= 0.44) {
                            zCol = mix(zCol, vec3(0.15, 0.78, 1.0), clamp01((trees - 0.44) * 5.0));
                        } else if (trees >= 0.16) {
                            zCol = mix(zCol, vec3(1.0, 0.78, 0.18), clamp01((trees - 0.16) * 5.0));
                        }
                        diffuseColor = zCol;
                    }
                } else if (material == M_STRATA) {
                    vec3 strata = smoothstep(0.0, 1.0, cos(diff * vec3(130.0, 190.0, 250.0)));
                    diffuseColor = vec3(0.3);
                    diffuseColor = mix(diffuseColor, vec3(0.50), strata.x);
                    diffuseColor = mix(diffuseColor, vec3(0.55), strata.y);
                    diffuseColor = mix(diffuseColor, vec3(0.60), strata.z);
                    diffuseColor *= exp(diff * 10.0) * vec3(1.0, 0.9, 0.7);
                } else if (material == M_WATER) {
                    float shore = normal.y > 1e-2 ? exp(-diff * 60.0) : 0.0;
                    float foam = normal.y > 1e-2 ? smoothstep(0.005, 0.0, diff + breakup * 0.005) : 0.0;
                    diffuseColor = mix(WATER_COLOR, WATER_SHORE_COLOR, shore);
                    diffuseColor = mix(diffuseColor, vec3(1.0), foam);
                    smoothness = 0.95;
                }

                float shadow = 1.0;
                if (material != M_STRATA) {
                    vec3 fooN; int sMat; float s_t;
                    march(pos + vec3(0.0, 1e-4, 0.0), sun, fooN, sMat, s_t);
                    shadow = 1.0 - exp(-s_t * 20.0);
                }

                color = diffuseColor * SkyColor(normal, sun) * (1.0 / PI) * occlusion;
                color += Shade(diffuseColor, f0, smoothness, normal, -rd, sun, SUN_COLOR * shadow);
                color += diffuseColor * SUN_COLOR * (dot(normal, sun * vec3(1.0, -1.0, 1.0)) * 0.5 + 0.5) / (PI * PI);

                if (uShowRidgemap > 0.5 && material == M_GROUND) {
                    color = vec3(ridgemap * ridgemap);
                }
            }

            // Rayleigh/Mie atmospheric haze
            vec3 boxNormal;
            vec2 box = boxIntersection(ro, rd, getBoxSize(), boxNormal);
            if (box.y > 0.0) {
                float costh = dot(rd, sun);
                float phaseR = PhaseRayleigh(costh);
                float phaseM = PhaseMie(costh, 0.6);
                vec2 od = vec2(0.0);
                vec3 tsm = vec3(1.0);
                vec3 sct = vec3(0.0);
                float rayLength = (t > 0.0 ? t : box.y) - box.x;
                float stepSize = rayLength / 16.0;
                for (int i = 0; i < 16; i++) {
                    vec3 p = ro + rd * (box.x + (float(i) + 0.5) * stepSize);
                    float d = p.y < 0.35 ? 0.0 : (1.0 - clamp01(max(0.0, p.y - 0.35) / 0.2));
                    float dens = (d * 1e5) / max(1.0, uTileSpan);
                    od += stepSize * vec2(dens, dens);
                    tsm = exp(-(od.x * C_RAYLEIGH + od.y * C_MIE));
                    sct += tsm * (C_RAYLEIGH * phaseR + C_MIE * phaseM) * dens * stepSize;
                }
                color = color * tsm + sct * 10.0;
            }

            color = Tonemap_ACES(color);
            color = pow(max(color, vec3(0.0)), vec3(1.0 / 2.2));
            gl_FragColor = vec4(color, 1.0);
        }
      `,
    }),
  ),
);

function bakeBufferB(): void {
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(bufferB);
  renderer.render(bufBScene, orthoCam);
  renderer.setRenderTarget(prev);
}

function bakeRigidPipeline(): void {
  rebuildRigidPlatesScene();

  const prev = renderer.getRenderTarget();

  // Stage 3: Top-down orthographic GPU height render of 3D rigid plates + crumbled fragments
  renderer.setRenderTarget(rigidRT_A);
  renderer.setClearColor(new THREE.Color(0.34, 0, 0), 1);
  renderer.clear(true, true, false);
  renderer.render(rigidScene, rigidOrthoCam);

  // Stage 4: Mass-conserving GPU ping-pong Thermal Material Sloughing (angle of repose!)
  sloughUniforms.uTalus.value = state.rigidTalus * (1.0 / MAP_RES) * 1.8;
  let readRT = rigidRT_A;
  let writeRT = rigidRT_B;
  for (let s = 0; s < state.rigidSloughSteps; s++) {
    sloughUniforms.uPrev.value = readRT.texture;
    renderer.setRenderTarget(writeRT);
    renderer.render(sloughScene, orthoCam);
    const tmp = readRT;
    readRT = writeRT;
    writeRT = tmp;
  }

  // Stage 5: Option A (Smooth Envelope -> wXcfWn) OR Option B (Downhill Drainage DAG) -> Buffer A!
  if (state.rigidErodeMode === 'envelope') {
    blurUniforms.uSrc.value = readRT.texture;
    blurUniforms.uStep.value.set(1 / MAP_RES, 0);
    renderer.setRenderTarget(envRT_H);
    renderer.render(blurScene, orthoCam);

    blurUniforms.uSrc.value = envRT_H.texture;
    blurUniforms.uStep.value.set(0, 1 / MAP_RES);
    renderer.setRenderTarget(envRT_V);
    renderer.render(blurScene, orthoCam);
  } else if (state.rigidErodeMode === 'dag') {
    runDrainageDagErosion(readRT);
  }

  rigidErodeUniforms.uRigidHeight.value = readRT.texture;
  rigidErodeUniforms.uEnvelope.value = envRT_V.texture;
  rigidErodeUniforms.uRigidMode.value =
    state.rigidErodeMode === 'envelope' ? 1 : state.rigidErodeMode === 'dag' ? 2 : 0;
  rigidErodeUniforms.uAge.value = state.rigidAge;
  rigidErodeUniforms.uStrength.value = state.strength;
  rigidErodeUniforms.uScale.value = state.scale;
  rigidErodeUniforms.uGullyWeight.value = state.gullyWeight;
  rigidErodeUniforms.uDetail.value = state.detail;
  rigidErodeUniforms.uRidgeRounding.value = state.ridgeRounding;
  rigidErodeUniforms.uCreaseRounding.value = state.creaseRounding;
  rigidErodeUniforms.uOctaves.value = state.octaves;

  renderer.setRenderTarget(bufferA);
  renderer.render(rigidErodeScene, orthoCam);
  renderer.setRenderTarget(prev);
}

function bakeBufferA(): void {
  if (state.tab === 'rigid') {
    bakeRigidPipeline();
    return;
  }
  bufAUniforms.uWorldScale.value = state.worldScale;
  bufAUniforms.uMacroPlates.value = state.macroPlates ? 1.0 : 0.0;
  bufAUniforms.uMode.value = state.tab === 'tectonic' ? 1 : 0;
  bufAUniforms.uErosionEnabled.value = state.erosionEnabled ? 1.0 : 0.0;
  bufAUniforms.uStrength.value = state.strength;
  bufAUniforms.uScale.value = state.scale;
  bufAUniforms.uGullyWeight.value = state.gullyWeight;
  bufAUniforms.uDetail.value = state.detail;
  bufAUniforms.uRidgeRounding.value = state.ridgeRounding;
  bufAUniforms.uCreaseRounding.value = state.creaseRounding;
  bufAUniforms.uOctaves.value = state.octaves;
  bufAUniforms.uWaterHeight.value = state.waterHeight;
  bufAUniforms.uPlateFreq.value = state.plateFreq;
  bufAUniforms.uPlateWarp.value = state.plateWarp;
  bufAUniforms.uPlateConv.value = state.plateConv;
  bufAUniforms.uPlateRift.value = state.plateRift;
  bufAUniforms.uPlateShear.value = state.plateShear;
  bufAUniforms.uPlateStep.value = state.plateStep;

  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(bufferA);
  renderer.render(bufAScene, orthoCam);
  renderer.setRenderTarget(prev);
}

function syncImageUniforms(): void {
  const tileSpan = state.worldScale;
  imgUniforms.uMode.value = state.tab === 'rigid' ? 2 : state.tab === 'tectonic' ? 1 : 0;
  imgUniforms.uTileSpan.value = tileSpan;
  imgUniforms.uShowZones.value = (state.tab === 'rigid' ? state.rigidShowTalus : state.showZones) ? 1.0 : 0.0;
  imgUniforms.uCamAngles.value.set(state.camYaw, state.camPitch);
  imgUniforms.uCamDist.value = state.camDist;
  imgUniforms.uCamFov.value = state.camFov;
  imgUniforms.uWaterHeight.value = state.waterHeight;
  imgUniforms.uShowRidgemap.value = state.showRidgemap ? 1.0 : 0.0;
  imgUniforms.uShowDrainage.value = (state.tab === 'rigid' ? state.rigidShowRivers : state.showDrainage) ? 1.0 : 0.0;
}

// --- Orbit / Zoom Controls ---
let dragging = false;
let lastMouse = { x: 0, y: 0 };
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
  state.camYaw -= dx * 0.006;
  state.camPitch = Math.max(-1.42, Math.min(-0.08, state.camPitch - dy * 0.006));
  syncImageUniforms();
});
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    state.camDist = Math.max(0.85, Math.min(45.0, state.camDist * Math.exp(e.deltaY * 0.0011)));
    syncImageUniforms();
  },
  { passive: false },
);

let bakeQueued = false;
function scheduleBakeBufferA(): void {
  if (renderOnce) {
    bakeBufferA();
    return;
  }
  if (bakeQueued) return;
  bakeQueued = true;
  requestAnimationFrame(() => {
    bakeQueued = false;
    bakeBufferA();
  });
}

// --- Wire Sliders & Buttons ---
function bindSlider(
  id: string,
  vId: string,
  get: () => number,
  set: (v: number) => void,
  fmt: (v: number) => string,
  rebake = true,
  onAfter?: (v: number) => void,
): void {
  const el = document.getElementById(id) as HTMLInputElement;
  const vEl = document.getElementById(vId) as HTMLSpanElement;
  el.value = String(get());
  vEl.textContent = fmt(get());
  el.addEventListener('input', () => {
    const v = parseFloat(el.value);
    set(v);
    vEl.textContent = fmt(v);
    if (onAfter) onAfter(v);
    if (rebake) scheduleBakeBufferA();
    syncImageUniforms();
  });
}

bindSlider(
  's-wscale',
  'v-wscale',
  () => state.worldScale,
  (v) => (state.worldScale = Math.round(v)),
  (v) => `${Math.round(v)}×${Math.round(v)}`,
  true,
  (v) => {
    state.camDist = 3.1 * Math.round(v);
  },
);
bindSlider('s-str', 'v-str', () => state.strength, (v) => (state.strength = v), (v) => v.toFixed(2));
bindSlider('s-scale', 'v-scale', () => state.scale, (v) => (state.scale = v), (v) => v.toFixed(2));
bindSlider('s-gully', 'v-gully', () => state.gullyWeight, (v) => (state.gullyWeight = v), (v) => v.toFixed(2));
bindSlider('s-detail', 'v-detail', () => state.detail, (v) => (state.detail = v), (v) => v.toFixed(2));
bindSlider('s-rround', 'v-rround', () => state.ridgeRounding, (v) => (state.ridgeRounding = v), (v) => v.toFixed(2));
bindSlider('s-cround', 'v-cround', () => state.creaseRounding, (v) => (state.creaseRounding = v), (v) => v.toFixed(2));
bindSlider('s-oct', 'v-oct', () => state.octaves, (v) => (state.octaves = Math.round(v)), (v) => String(Math.round(v)));
bindSlider('s-water', 'v-water', () => state.waterHeight, (v) => (state.waterHeight = v), (v) => v.toFixed(2));
bindSlider('s-pcount', 'v-pcount', () => state.plateFreq, (v) => (state.plateFreq = v), (v) => v.toFixed(1));
bindSlider('s-pwarp', 'v-pwarp', () => state.plateWarp, (v) => (state.plateWarp = v), (v) => v.toFixed(2));
bindSlider('s-pconv', 'v-pconv', () => state.plateConv, (v) => (state.plateConv = v), (v) => v.toFixed(2));
bindSlider('s-prift', 'v-prift', () => state.plateRift, (v) => (state.plateRift = v), (v) => v.toFixed(2));
bindSlider('s-pshear', 'v-pshear', () => state.plateShear, (v) => (state.plateShear = v), (v) => v.toFixed(2));
bindSlider('s-pstep', 'v-pstep', () => state.plateStep, (v) => (state.plateStep = v), (v) => v.toFixed(2));
bindSlider('s-rcount', 'v-rcount', () => state.rigidCount, (v) => (state.rigidCount = Math.round(v)), (v) => String(Math.round(v)));
bindSlider('s-rmotion', 'v-rmotion', () => state.rigidMotion, (v) => (state.rigidMotion = v), (v) => v.toFixed(2));
bindSlider('s-rtilt', 'v-rtilt', () => state.rigidTilt, (v) => (state.rigidTilt = v), (v) => v.toFixed(2));
bindSlider('s-rcrumble', 'v-rcrumble', () => state.rigidCrumble, (v) => (state.rigidCrumble = v), (v) => v.toFixed(2));
bindSlider('s-rbrittle', 'v-rbrittle', () => state.rigidBrittle, (v) => (state.rigidBrittle = v), (v) => v.toFixed(2));
bindSlider('s-rslough', 'v-rslough', () => state.rigidSloughSteps, (v) => (state.rigidSloughSteps = Math.round(v)), (v) => String(Math.round(v)));
bindSlider('s-rtalus', 'v-rtalus', () => state.rigidTalus, (v) => (state.rigidTalus = v), (v) => v.toFixed(2));
bindSlider('s-rage', 'v-rage', () => state.rigidAge, (v) => (state.rigidAge = v), (v) => v.toFixed(2));

const paneTectonic = document.getElementById('pane-tectonic') as HTMLDivElement;
const paneRigid = document.getElementById('pane-rigid') as HTMLDivElement;
const tabBtns = Array.from(document.querySelectorAll('#el-tabs button')) as HTMLButtonElement[];
const bRigidTalus = document.getElementById('b-rtalus') as HTMLButtonElement;
const bRigidRivers = document.getElementById('b-rrivers') as HTMLButtonElement;
const rigidModeBtns = Array.from(document.querySelectorAll('#rigid-erode-mode button')) as HTMLButtonElement[];

function syncErodeButtons(): void {
  bErode.textContent = `EROSION: ${state.erosionEnabled ? 'ON' : 'OFF'}`;
  bErode.classList.toggle('active', state.erosionEnabled);
  rigidModeBtns.forEach((b) => b.classList.toggle('active', b.dataset.rmode === state.rigidErodeMode));
}

function setTab(tab: 'erosion' | 'tectonic' | 'rigid'): void {
  state.tab = tab;
  tabBtns.forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  paneTectonic.style.display = tab === 'tectonic' ? 'block' : 'none';
  paneRigid.style.display = tab === 'rigid' ? 'block' : 'none';
  if (tab === 'tectonic') {
    state.erosionEnabled = false;
    state.showZones = true;
    bZones.textContent = 'ZONE MAP: ON';
    bZones.classList.add('active');
  } else if (tab === 'rigid') {
    state.erosionEnabled = false;
  } else {
    state.erosionEnabled = true;
  }
  syncErodeButtons();
  bakeBufferA();
  syncImageUniforms();
}
tabBtns.forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab as 'erosion' | 'tectonic' | 'rigid')));

rigidModeBtns.forEach((b) =>
  b.addEventListener('click', () => {
    state.rigidErodeMode = b.dataset.rmode as 'none' | 'envelope' | 'dag';
    syncErodeButtons();
    bakeBufferA();
    syncImageUniforms();
  }),
);

bRigidTalus.addEventListener('click', () => {
  state.rigidShowTalus = !state.rigidShowTalus;
  bRigidTalus.textContent = `TALUS VIEW: ${state.rigidShowTalus ? 'ON' : 'OFF'}`;
  bRigidTalus.classList.toggle('active', state.rigidShowTalus);
  syncImageUniforms();
});
bRigidRivers.classList.add('active');
bRigidRivers.addEventListener('click', () => {
  state.rigidShowRivers = !state.rigidShowRivers;
  bRigidRivers.textContent = `RIVERS: ${state.rigidShowRivers ? 'ON' : 'OFF'}`;
  bRigidRivers.classList.toggle('active', state.rigidShowRivers);
  syncImageUniforms();
});

const bZones = document.getElementById('b-zones') as HTMLButtonElement;
bZones.addEventListener('click', () => {
  state.showZones = !state.showZones;
  bZones.textContent = `ZONE MAP: ${state.showZones ? 'ON' : 'OFF'}`;
  bZones.classList.toggle('active', state.showZones);
  syncImageUniforms();
});

const bRaw = document.getElementById('b-raw') as HTMLButtonElement;
bRaw.addEventListener('click', () => {
  bErode.click();
});

document.getElementById('b-seed')!.addEventListener('click', () => {
  state.seed = Math.floor(Math.random() * 100_000) + 1;
  state.seedOffset.set((Math.random() - 0.5) * 20, (Math.random() - 0.5) * 20);
  bakeBufferA();
});

const bErode = document.getElementById('b-erode') as HTMLButtonElement;
bErode.addEventListener('click', () => {
  state.erosionEnabled = !state.erosionEnabled;
  syncErodeButtons();
  bakeBufferA();
});

const bRidge = document.getElementById('b-ridge') as HTMLButtonElement;
bRidge.addEventListener('click', () => {
  state.showRidgemap = !state.showRidgemap;
  bRidge.classList.toggle('active', state.showRidgemap);
  syncImageUniforms();
});

const bDrain = document.getElementById('b-drain') as HTMLButtonElement;
bDrain.addEventListener('click', () => {
  state.showDrainage = !state.showDrainage;
  bDrain.classList.toggle('active', state.showDrainage);
  syncImageUniforms();
});

const bHigh = document.getElementById('b-high') as HTMLButtonElement;
const bLow = document.getElementById('b-low') as HTMLButtonElement;
bHigh.addEventListener('click', () => {
  state.camYaw = -0.45 * Math.PI * 2;
  state.camPitch = -0.43;
  state.camDist = 3.1;
  state.camFov = 12.0;
  bHigh.classList.add('active');
  bLow.classList.remove('active');
  syncImageUniforms();
});
bLow.addEventListener('click', () => {
  state.camYaw = 0.25 * Math.PI * 2;
  state.camPitch = -0.35;
  state.camDist = 1.5;
  state.camFov = 20.0;
  bLow.classList.add('active');
  bHigh.classList.remove('active');
  syncImageUniforms();
});

if (urlParams.has('wscale')) {
  state.worldScale = Math.max(1, Math.min(10, Math.round(Number(urlParams.get('wscale')) || 1)));
  const el = document.getElementById('s-wscale') as HTMLInputElement;
  el.value = String(state.worldScale);
  document.getElementById('v-wscale')!.textContent = `${state.worldScale}×${state.worldScale}`;
  state.camDist = 3.1 * state.worldScale;
  bakeBufferA();
}
if (urlParams.get('tab') === 'tectonic') setTab('tectonic');
if (urlParams.get('tab') === 'rigid') setTab('rigid');
if (urlParams.get('zones') === '1') bZones.click();
if (urlParams.get('erode') === '0' && state.erosionEnabled) bErode.click();
if (urlParams.get('erode') === '1' && !state.erosionEnabled) bErode.click();
if (urlParams.has('slough')) {
  state.rigidSloughSteps = Number(urlParams.get('slough')) || 0;
  bakeBufferA();
}
if (urlParams.get('rmode') === 'envelope' || urlParams.get('rmode') === 'dag') {
  state.rigidErodeMode = urlParams.get('rmode') as 'envelope' | 'dag';
  syncErodeButtons();
  bakeBufferA();
  syncImageUniforms();
}
if (urlParams.get('view') === 'low') bLow.click();
if (urlParams.get('ui') === '0') {
  document.querySelector('.el-panel')?.setAttribute('style', 'display:none');
  document.querySelector('.el-foot')?.setAttribute('style', 'display:none');
}

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  const dpr = renderer.getPixelRatio();
  imgUniforms.uResolution.value.set(w * dpr, h * dpr);
}
window.addEventListener('resize', resize);
resize();

bakeBufferB();
bakeBufferA();
syncImageUniforms();

function renderFrame(): void {
  if (!renderOnce) requestAnimationFrame(renderFrame);
  renderer.render(imgScene, orthoCam);
}

if (renderOnce) {
  renderFrame();
} else {
  requestAnimationFrame(renderFrame);
}
