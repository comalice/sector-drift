import * as THREE from 'three';

/**
 * Continent Lab — Layer 1: Crustal Architecture & Geological Provinces
 *
 * 100% Buffer-Free, Pixel-Indifferent Analytic Macro-Geology:
 *   Models the distinct continental provinces of a planet-scale landmass (modeled on
 *   the Continental US):
 *     - Deep Ocean & Passive Continental Shelf
 *     - Flat Interior Craton Plains (Great Plains / Mississippi Basin)
 *     - Uplifted Flat-Topped Sedimentary Plateaus (Colorado / Columbia Plateaus)
 *     - Young Active Convergent Orogens (Rockies / Sierra Nevada)
 *     - Ancient Weathered Parallel Fold Belts (Appalachians)
 *     - Divergent Rift Grabens & Shoulders (Rio Grande / East African Rift)
 */

const urlParams = new URLSearchParams(window.location.search);
const renderOnce = urlParams.get('once') === '1';

const canvas = document.getElementById('cl-canvas') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: renderOnce,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#0c1520');
const camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.5, 8000);

// HARD PHYSICAL SCALE:
//   1 horizontal world unit = 10 km  (500x500 = 5,000 km x 5,000 km Continental US; up to 1,000 = 10,000 km!)
//   1 vertical elevation unit = 1 km (rendered with 2.6x orbital relief exaggeration!)
const state = {
  span: 500, // 5,000 km default (full Continental US scale!)
  continentFrac: 0.56,
  youngOrogen: 1.0,
  ancientFolds: 0.85,
  plateauUplift: 0.95,
  riftDepth: 0.8,
  seaLevel: 0.0, // in km
  // Layer 2: Volcanism & Catastrophic Impact Basins (hard km radii!)
  shieldGain: 0.85,
  calderaGain: 0.85,
  impactGain: 0.9,
  impactScale: 1.0,
  // Layer 3: Prevailing Wind, Rain-Shadow & Latitude Climate
  windAzimDeg: 0, // 0° = West -> East (US Westerlies!)
  rainShadow: 0.85,
  globalMoisture: 0.62,
  polarChill: 0.55,
  // Layer 4: Feature Age & Global Hydrology (Priority-Flood Lakes, Salt Playas & Rivers)
  planetAge: 0.45,
  riverCarve: 0.75,
  lakeFill: 1.0,
  // Layer 5: Coastal & Tidal Geomorphology (Wave-Cut Shelves, Sea Cliffs, Barrier Islands, Deltas)
  coastalTide: 0.9,
  // Layer 6: Infinite-LOD wXcfWn Dendritic Erosion & Horizontal Sedimentary Strata
  erosionStrength: 0.85,
  strataStrength: 0.85,
  seedOffset: new THREE.Vector2(45.0, -32.0),
  viewMode: 'climate' as 'clay' | 'provinces' | 'climate',
  showSea: true,
  wireframe: false,
};

const LAYER1_GLSL = /* glsl */ `
#define PI 3.14159265358979
#define clamp01(x) clamp(x, 0.0, 1.0)

vec2 hash2(vec2 x) {
    const vec2 k = vec2(0.3183099, 0.3678794);
    x = x * k + k.yx;
    return -1.0 + 2.0 * fract(16.0 * k * fract(x.x * x.y * (x.x + x.y)));
}

float hash1(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash1(i);
    float b = hash1(i + vec2(1.0, 0.0));
    float c = hash1(i + vec2(0.0, 1.0));
    float d = hash1(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 2.0 - 1.0;
}

float fbm2(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    for (int i = 0; i < 4; i++) {
        v += a * noise2(p);
        p = rot * p * 2.03 + vec2(7.3, -4.1);
        a *= 0.5;
    }
    return v;
}

float ridged2(vec2 p) {
    float v = 0.0;
    float a = 0.55;
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    for (int i = 0; i < 4; i++) {
        float n = 1.0 - abs(noise2(p));
        v += a * n * n;
        p = rot * p * 2.08 + vec2(-5.2, 9.7);
        a *= 0.48;
    }
    return v;
}

struct CrustLayer1 {
    float height;       // 0.0 = sea level reference; ocean < 0, plains ~0.04..0.10, plateau ~0.24, Rockies ~0.60
    float shelfMask;    // 0..1 passive continental shelf
    float plainMask;    // 0..1 flat interior craton (Great Plains)
    float plateauMask;  // 0..1 uplifted flat-topped sedimentary plateau (Colorado Plateau)
    float youngMask;    // 0..1 young steep convergent orogen (Rockies / Sierra)
    float ancientMask;  // 0..1 ancient weathered parallel fold belt (Appalachians)
    float riftMask;     // 0..1 divergent rift graben
    float volcanoMask;  // 0..1 Layer 2: shield volcanoes & collapsed calderas
    float impactMask;   // 0..1 Layer 2: catastrophic impact basins & ejecta rims
    float featureAge;   // 0..1 Per-feature geological age (0=fresh violent, 1=ancient relaxed)
};

// Layer 2A: Shield Volcanoes & Collapsed Calderas (with Per-Feature Geological Age!)
// Returns vec3(heightDelta, volcanoMask, localAge)
vec3 evalVolcanism(vec2 p, float shieldGain, float calderaGain, float planetAge) {
    if (shieldGain < 0.002 && calderaGain < 0.002) return vec3(0.0);

    float hDelta = 0.0;
    float vMask = 0.0;
    float vAgeAcc = 0.0;

    float cellFreq = 1.0 / 95.0;
    vec2 q = p * cellFreq;
    vec2 ip = floor(q);
    vec2 fp = fract(q);

    for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 cid = ip + g;
            float spawn = hash1(cid + vec2(41.2, 19.7));
            if (spawn < 0.36) continue;

            vec2 center = g + 0.5 + hash2(cid + vec2(3.7, 88.1)) * 0.35;
            vec2 dVec = (fp - center) / cellFreq;
            float r = length(dVec);
            if (r > 34.0) continue;

            bool isCaldera = (spawn > 0.70);
            float rSize = hash1(cid + vec2(7.3, 12.1));
            float rHeight = hash1(cid + vec2(61.9, 28.4));
            float rMorph = hash1(cid + vec2(19.4, 93.7));
            float vAge = clamp01(hash1(cid + vec2(88.3, 44.1)) * 0.72 + planetAge * 0.52 - 0.14);
            float fresh = 1.0 - vAge * 0.55;

            if (!isCaldera && shieldGain > 0.002) {
                float R = (3.5 + pow(rSize, 1.45) * 14.5) * (1.0 + vAge * 0.22);
                float H = (1.6 + rHeight * 4.0) * fresh;
                float steep = mix(1.15, 2.85, fresh * (0.5 + 0.5 * rMorph));
                float radialVar = 1.0 + (0.08 + 0.09 * rMorph) * fbm2(dVec * (2.2 / R) + cid * 3.1);
                float rn = (r * radialVar) / R;
                if (rn < 1.85) {
                    float dome = exp(-rn * rn * steep) * H;
                    float pitFrac = (0.08 + 0.24 * hash1(cid + vec2(84.2, 5.1))) * fresh;
                    float summitPit = exp(-rn * rn * (26.0 + rMorph * 38.0)) * H * pitFrac;
                    hDelta += (dome - summitPit) * shieldGain;
                    float m = clamp01(exp(-rn * rn * 2.4) * 1.35 * shieldGain);
                    vMask = max(vMask, m);
                    if (m > 0.05) vAgeAcc = max(vAgeAcc, vAge);
                }
            } else if (isCaldera && calderaGain > 0.002) {
                float R = (2.5 + pow(rSize, 1.35) * 8.5) * (1.0 + vAge * 0.18);
                float H = (1.1 + rHeight * 2.8) * fresh;
                float radialVar = 1.0 + (0.08 + 0.10 * rMorph) * fbm2(dVec * (2.6 / R) + cid * 2.7);
                float rn = (r * radialVar) / R;
                if (rn < 2.3) {
                    float outerApron = exp(-pow(max(0.0, rn - 0.82), 2.0) * (1.8 + rMorph * 1.8)) * H * 0.72;
                    float rimSharp = mix(2.2, 5.4, fresh);
                    float rimRing = exp(-pow((rn - 0.92) * rimSharp, 2.0)) * H * (0.30 + 0.35 * rHeight);
                    float collapse = smoothstep(0.96, 0.52 + 0.12 * rMorph, rn) * H * (0.85 + 0.45 * hash1(cid + vec2(9.2, 71.4)));
                    float resurgent = (rMorph > 0.42) ? exp(-rn * rn * 18.0) * H * 0.28 : 0.0;
                    hDelta += (outerApron + rimRing - collapse + resurgent) * calderaGain;
                    float m = clamp01(smoothstep(1.55, 0.75, rn) * calderaGain);
                    vMask = max(vMask, m);
                    if (m > 0.05) vAgeAcc = max(vAgeAcc, vAge);
                }
            }
        }
    }
    return vec3(hDelta, vMask, vAgeAcc);
}

// Layer 2B: Catastrophic Impact Basins (True Excavation + Per-Feature Geological Age!)
// Returns vec4(newHeight, impactMask, ejectaMask, localAge)
vec4 applyImpacts(vec2 p, float currentH, float impactGain, float impactScale, float planetAge) {
    if (impactGain < 0.002) return vec4(currentH, 0.0, 0.0, 0.0);

    float h = currentH;
    float iMask = 0.0;
    float eMask = 0.0;
    float iAgeAcc = 0.0;

    for (int tier = 0; tier < 2; tier++) {
        float cellFreq = (tier == 0) ? (1.0 / 260.0) : (1.0 / 95.0);
        vec2 seedShift = (tier == 0) ? vec2(119.3, -242.1) : vec2(-173.4, 128.9);
        vec2 q = (p + seedShift) * cellFreq;
        vec2 ip = floor(q);
        vec2 fp = fract(q);

        for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
                vec2 g = vec2(float(i), float(j));
                vec2 cid = ip + g;
                float prob = hash1(cid + seedShift);
                float thresh = (tier == 0) ? 0.56 : 0.66;
                if (prob < thresh) continue;

                vec2 center = g + 0.5 + hash2(cid + vec2(51.1, 14.3)) * 0.36;
                vec2 dVec = (fp - center) / cellFreq;
                float rSize = hash1(cid + vec2(8.1, 9.2));
                float rAge = clamp01(hash1(cid + vec2(77.3, 15.8)) * 0.72 + planetAge * 0.52 - 0.14);
                float rMorph = hash1(cid + vec2(29.6, 83.2));
                float rDepth = hash1(cid + vec2(53.4, 41.9));

                float baseR = (tier == 0)
                    ? (14.0 + pow(rSize, 1.8) * 52.0) * impactScale
                    : (3.2 + pow(rSize, 1.7) * 14.0) * impactScale;

                float obAng = hash1(cid + vec2(12.8, 66.1)) * PI;
                vec2 obDir = vec2(cos(obAng), sin(obAng));
                vec2 obPerp = vec2(-obDir.y, obDir.x);
                float ellip = 1.0 + 0.12 * hash1(cid + vec2(44.7, 91.2));
                vec2 dEll = vec2(dot(dVec, obDir) / ellip, dot(dVec, obPerp));
                float r = length(dEll);

                if (r > baseR * 2.1) continue;

                float rimWarp = 1.0 + (0.03 + 0.045 * rAge) * fbm2(dVec * (1.6 / baseR) + cid * 4.7);
                float rn = (r * rimWarp) / baseR;

                float fresh = 1.0 - rAge * 0.62;
                float depthAmp = ((tier == 0) ? (2.2 + 4.0 * rDepth) : (0.9 + 2.0 * rDepth))
                               * pow(baseR / ((tier == 0) ? 30.0 : 8.0), 0.42) * fresh * impactGain;

                float datumH = min(h, 0.95);
                float floorFlat = 0.62 + 0.16 * rMorph;
                float excavateMask = smoothstep(1.02, floorFlat, rn) * clamp01(impactGain);
                float bowlFloorH = datumH - depthAmp * (0.72 + 0.28 * smoothstep(1.0, 0.0, rn));
                h = mix(h, bowlFloorH, excavateMask);

                float rimSharp = mix(5.8, 2.4, rAge);
                float rim = exp(-pow((rn - 1.02) * rimSharp, 2.0)) * depthAmp * (0.48 + 0.42 * fresh);
                float apronNoise = 0.85 + 0.30 * (fbm2(dVec * (3.2 / baseR) + cid * 1.9) * 0.5 + 0.5);
                float ejectaApron = smoothstep(1.95, 1.04, rn) * smoothstep(0.86, 1.04, rn)
                                  * depthAmp * 0.26 * apronNoise * fresh;

                float ringPos = 1.35 + 0.22 * rMorph;
                float outerRing = (tier == 0 && rMorph > 0.40)
                    ? exp(-pow((rn - ringPos) * (4.5 + 2.2 * fresh), 2.0)) * depthAmp * (0.16 + 0.18 * fresh)
                    : 0.0;

                float interior = 0.0;
                if (rMorph < 0.42) {
                    interior = exp(-rn * rn * (22.0 + 14.0 * rDepth)) * depthAmp * (0.28 + 0.30 * fresh);
                } else if (rMorph < 0.76) {
                    interior = exp(-pow((rn - 0.44) * 8.5, 2.0)) * depthAmp * (0.22 + 0.18 * fresh);
                }

                h += rim + ejectaApron + outerRing + interior;
                float m = clamp01(smoothstep(1.45, 0.85, rn) * impactGain * (0.65 + 0.35 * fresh));
                iMask = max(iMask, m);
                eMask = max(eMask, clamp01(ejectaApron * 0.6));
                if (m > 0.05) iAgeAcc = max(iAgeAcc, rAge);
            }
        }
    }
    return vec4(h, iMask, eMask, iAgeAcc);
}

// Combined Layers 1 + 2 Evaluation (with Per-Feature Age)
CrustLayer1 evalLayer1(
    vec2 p,
    float contFrac,
    float youngGain,
    float oldGain,
    float platGain,
    float riftGain,
    float shieldGain,
    float calderaGain,
    float impactGain,
    float impactScale,
    float planetAge
) {
    // 1. Real Earth-scale Tectonic Plates (~2,600 - 3,400 km wide -> 260-340 units!)
    //    All heights are in REAL KILOMETERS (ocean -4 km, plains +0.4 km, plateau +2 km, Rockies +6 km)!
    float pf = 1.0 / 280.0;
    vec2 warp1 = vec2(fbm2(p * 0.0065 + vec2(3.1, 7.4)), fbm2(p * 0.0065 + vec2(-6.2, 11.3)));
    vec2 warp2 = vec2(noise2(p * 0.025 + vec2(1.7, -8.3)), noise2(p * 0.025 + vec2(12.4, 2.9)));
    vec2 q = (p + warp1 * 48.0 + warp2 * 9.0) * pf;

    vec2 ip = floor(q);
    vec2 fp = fract(q);

    vec2 sites[9];
    vec2 vels[9];
    float isCont[9];
    float plateAge[9];
    float platePlateau[9];
    float weights[9];
    float wSum = 0.0;

    int idx = 0;
    for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 cid = ip + g;
            vec2 site = g + 0.5 + hash2(cid) * 0.36 - fp;
            float d = dot(site, site);
            float w = exp(-d * 10.0);
            sites[idx] = site;
            vels[idx] = hash2(cid + vec2(31.7, 11.3));
            float rCont = hash1(cid + vec2(7.1, 53.9));
            isCont[idx] = smoothstep(1.0 - contFrac - 0.12, 1.0 - contFrac + 0.12, rCont);
            plateAge[idx] = hash1(cid + vec2(91.3, 17.5));
            platePlateau[idx] = hash1(cid + vec2(14.9, 82.1));
            weights[idx] = w;
            wSum += w;
            idx++;
        }
    }

    float invSum = 1.0 / max(wSum, 1e-6);
    float contVal = 0.0;
    float platAffinity = 0.0;
    for (int a = 0; a < 9; a++) {
        weights[a] *= invSum;
        contVal += isCont[a] * weights[a];
        platAffinity += platePlateau[a] * weights[a];
    }

    float coastVar = fbm2(p * 0.009 + vec2(-9.1, 4.3)) * 0.16;
    float landMask = smoothstep(0.38, 0.54, contVal + coastVar);
    float shelfMask = smoothstep(0.18, 0.42, contVal + coastVar) * (1.0 - landMask);

    // Real km elevations: Abyssal ocean (-3.8 km) -> passive shelf (-0.4 km) -> flat Great Plains (+0.35..+0.8 km)
    float oceanH = mix(-3.8, -0.45, smoothstep(0.08, 0.40, contVal + coastVar));
    float cratonH = 0.35 + (fbm2(p * 0.012 + vec2(5.2, -3.1)) * 0.5 + 0.5) * 0.45;
    float h = mix(oceanH, cratonH, landMask);

    // 2. Narrow Plate-Boundary Orogens (~250-350 km wide on a 3,000 km plate!)
    float youngH = 0.0;
    float ancientH = 0.0;
    float riftH = 0.0;
    float youngMask = 0.0;
    float ancientMask = 0.0;
    float riftMask = 0.0;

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
            float seamAge = 0.5 * (plateAge[a] + plateAge[b]);
            float onLand = max(isCont[a], isCont[b]);

            if (convVel > 0.04 && onLand > 0.25) {
                float convStr = smoothstep(0.04, 0.85, convVel);
                // Young Active Orogen (Rockies / Andes): up to +6.2 km tall!
                float isYoung = smoothstep(0.62, 0.32, seamAge);
                float yEnv = convStr * isYoung * pow(pairW, 6.2) * onLand;
                float yRidge = 0.40 + 0.60 * ridged2(p * 0.055 + vec2(3.4, -7.2));
                youngH += yEnv * yRidge * 6.2 * youngGain;
                youngMask = max(youngMask, clamp01(yEnv * 1.9 * youngGain));

                // Ancient Fold Belt (Appalachians): +1.8 km parallel ridge-and-valley folds
                float isOld = 1.0 - isYoung;
                float oEnv = convStr * isOld * pow(pairW, 3.6) * onLand;
                float acrossCoord = dot(p, nDir) * 0.22 + fbm2(p * 0.022) * 2.2;
                float folds = smoothstep(0.1, 0.9, 0.5 + 0.5 * sin(acrossCoord * PI));
                ancientH += oEnv * (0.9 + 1.15 * folds) * oldGain;
                ancientMask = max(ancientMask, clamp01(oEnv * 1.8 * oldGain));
            } else if (convVel < -0.06 && onLand > 0.25) {
                // Divergent Rift Graben (-2.4 km floor + 1.3 km shoulders)
                float rStr = smoothstep(-0.06, -0.85, convVel);
                float rCore = rStr * pow(pairW, 8.5) * onLand;
                float rShoulder = rStr * pow(pairW, 3.6) * (1.0 - pow(pairW, 3.6)) * onLand;
                riftH += (-rCore * 2.6 + rShoulder * 1.35) * riftGain;
                riftMask = max(riftMask, clamp01(rCore * 2.0 * riftGain));
            }
        }
    }

    // 3. Broad Uplifted Flat-Topped Plateaus (Colorado Plateau: ~600-900 km wide, +1.9 km flat top!)
    float platNoise = fbm2(p * 0.015 + vec2(-14.2, 6.8)) * 0.5 + 0.5;
    float platField = platAffinity * 0.62 + platNoise * 0.38;
    float plateauMask = landMask * smoothstep(0.57, 0.65, platField) * (1.0 - clamp01(youngMask * 1.2 + riftMask * 1.4));
    float plateauH = plateauMask * (1.95 + fbm2(p * 0.025) * 0.14) * platGain;

    h += plateauH + youngH + ancientH + riftH;

    // Layer 2: Stamp Volcanic Shields & Calderas (with Age), then EXCAVATE Catastrophic Impact Basins!
    vec3 volc = evalVolcanism(p, shieldGain, calderaGain, planetAge);
    h += volc.x;
    vec4 imp = applyImpacts(p, h, impactGain, impactScale, planetAge);
    h = imp.x;

    float baseAge = clamp01(0.45 + 0.35 * ancientMask - 0.30 * youngMask + (planetAge - 0.45) * 0.6);
    float fAge = mix(baseAge, volc.z, clamp01(volc.y));
    fAge = mix(fAge, imp.w, clamp01(imp.y));

    CrustLayer1 outC;
    outC.height = h;
    outC.shelfMask = shelfMask;
    outC.plainMask = landMask * (1.0 - clamp01(plateauMask + youngMask + ancientMask + riftMask));
    outC.plateauMask = clamp01(plateauMask * platGain);
    outC.youngMask = youngMask;
    outC.ancientMask = ancientMask;
    outC.riftMask = riftMask;
    outC.volcanoMask = volc.y;
    outC.impactMask = imp.y;
    outC.featureAge = fAge;
    return outC;
}
`;

// ============================================================================
// LAYER 6 GLSL: Exact Runevision wXcfWn PhacelleNoise + Infinite-LOD Erosion
//   Ported from Rune Skovbo Johansen (MPL-2.0) with automatic fwidth() pixel-size
//   octave LOD so gullies refine infinitely as you zoom from 5,000 km -> 5 km!
// ============================================================================
const EROSION_L6_GLSL = /* glsl */ `
const float TAU = 6.28318530718;

vec2 hashW(vec2 x) {
    vec2 k = vec2(0.3183099, 0.3678794);
    x = x * k + k.yx;
    return -1.0 + 2.0 * fract(16.0 * k * fract(x.x * x.y * (x.x + x.y)));
}

// Exact Runevision PhacelleNoise: oriented complex-phasor ridges aligned perpendicular to slope!
vec4 PhacelleNoise(vec2 p, vec2 normDir, float freq, float offset, float normalization) {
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
            vec2 randomOffset = hashW(gridPoint) * 0.5;
            vec2 vectorFromCell = pFrac - gridOffset - randomOffset;
            float sqrDist = dot(vectorFromCell, vectorFromCell);
            float weight = exp(-sqrDist * 2.0);
            weight = max(0.0, weight - 0.01111);
            weightSum += weight;
            float waveInput = dot(vectorFromCell, sideDir) + offset;
            phaseDir += vec2(cos(waveInput), sin(waveInput)) * weight;
        }
    }
    vec2 interpolated = phaseDir / max(weightSum, 1e-4);
    float magnitude = sqrt(dot(interpolated, interpolated));
    magnitude = max(1.0 - normalization, magnitude);
    return vec4(interpolated / max(magnitude, 1e-4), sideDir);
}

// Pixel-indifferent Infinite-LOD ErosionFilter (auto-fades octaves via pixelSize!)
//   Returns vec4(heightDelta, gradX, gradZ, ridgeFactor)
vec4 evalInfiniteErosion(
    vec2 p,
    vec2 slopeGrad, // (-N.x/N.y, -N.z/N.y) downhill gradient
    float pixelSize,
    float fadeTarget,
    float strength,
    float detail,
    float ridgeMap
) {
    if (strength < 0.002) return vec4(0.0);

    float slopeMag = length(slopeGrad);
    // Keep a real lowland drainage floor (0.38) on flat plains & plateaus instead of zeroing out!
    // Steep mountains get full alpine ridge incision; flat plains get shallow branching stream-valleys & wadis!
    float steepFactor = smoothstep(0.025, 0.24, slopeMag);
    float slopeMask = mix(0.38, 1.0, steepFactor);

    // On near-flat plains where slopeMag is tiny, synthesize a coherent macro regional drainage direction
    // so lowland dendritic channels still branch & flow consistently instead of spinning randomly!
    vec2 plainTilt = vec2(
        fbm2(p * 0.012 + vec2(4.2, -9.1)),
        fbm2(p * 0.012 + vec2(-7.8, 3.6))
    );
    vec2 effGrad = slopeGrad + plainTilt * (0.065 * (1.0 - steepFactor));
    float effMag = length(effGrad);

    float freq = 0.048; // Coarsest dendritic drainage spacing (~200 km macro valleys -> refines to ~2 km!)
    float amp = 1.0;
    float height = 0.0;
    vec2 grad = vec2(0.0);
    float ridgeAcc = 0.0;

    vec2 baseDir = effGrad / max(effMag, 1e-4);
    vec2 curGrad = effGrad;

    // On flat plains, favor U-shaped shallow valleys & broad interfluves rather than sharp alpine peaks
    float effRidgeMap = mix(ridgeMap * 0.25, ridgeMap, steepFactor);

    for (int oct = 0; oct < 6; oct++) {
        // Automatic Nyquist anti-aliasing LOD: fade out octaves smaller than ~2.6 screen pixels!
        float waveLen = 1.0 / freq;
        float lodFade = smoothstep(pixelSize * 1.8, pixelSize * 5.2, waveLen);
        if (lodFade < 0.005) break;

        vec2 dir = normalize(mix(baseDir, curGrad / max(length(curGrad), 1e-4), 0.55));
        float cellScale = freq * 0.72;
        vec4 ph = PhacelleNoise(p * cellScale, dir, 1.38, 0.25, 0.65);

        float w = ph.x;
        float ridge = mix(w, 1.0 - abs(w) * 2.0, effRidgeMap);
        float dRidge = -ph.y;

        float octaveWeight = amp * lodFade;
        height += ridge * octaveWeight;
        vec2 octGrad = ph.zw * (dRidge * octaveWeight * mix(0.06, 0.105, steepFactor));
        grad += octGrad;
        curGrad += octGrad * 2.4;
        ridgeAcc += max(0.0, ridge) * octaveWeight;

        freq *= 2.05;
        amp *= (0.48 + 0.14 * detail);
    }

    float gain = strength * slopeMask * fadeTarget;
    return vec4(height * gain, grad.x * gain, grad.y * gain, clamp01(ridgeAcc * 0.75));
}
`;

// ============================================================================
// 1-Shot 512x512 Global Macro Height + Far-Orbit Normal Map (uMacroMap)
//   Gives razor-sharp caldera rims, impact rings & fold ridges from 10,000 km
//   orbit at 0 ms/frame live — AND feeds Layer 3's Wind / Rain-Shadow solver!
// ============================================================================
const MACRO_RES = 512;
// Use HalfFloatType (universally renderable) + pack signed normals into [0..1]
// so negative N.x / N.z NEVER clamp to 0 on any GPU!
const macroRT = new THREE.WebGLRenderTarget(MACRO_RES, MACRO_RES, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  wrapS: THREE.ClampToEdgeWrapping,
  wrapT: THREE.ClampToEdgeWrapping,
  type: THREE.UnsignedByteType,
  depthBuffer: false,
  stencilBuffer: false,
});

// Cascade 1: Camera-Snapped Local High-Res Normal Map (512x512, up to 50x sharper up close!)
//   Re-bakes ONLY when camera pans > 12% of window or zooms > 22% (0 ms/frame while idle!)
const detailRT = new THREE.WebGLRenderTarget(MACRO_RES, MACRO_RES, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  wrapS: THREE.ClampToEdgeWrapping,
  wrapT: THREE.ClampToEdgeWrapping,
  type: THREE.UnsignedByteType,
  depthBuffer: false,
  stencilBuffer: false,
});
const detailRect = new THREE.Vector4(0, 0, 100, 1); // xy = centerXZ, z = windowSpan, w = active(0/1)
let lastDetailCenterX = 1e9;
let lastDetailCenterZ = 1e9;
let lastDetailSpan = -1;

const macroOrthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const macroBakeUniforms = {
  uCenterXZ: { value: new THREE.Vector2(0, 0) },
  uSpan: { value: state.span },
  uContFrac: { value: state.continentFrac },
  uYoung: { value: state.youngOrogen },
  uOld: { value: state.ancientFolds },
  uPlat: { value: state.plateauUplift },
  uRift: { value: state.riftDepth },
  uShield: { value: state.shieldGain },
  uCaldera: { value: state.calderaGain },
  uImpact: { value: state.impactGain },
  uImpactScale: { value: state.impactScale },
  uPlanetAge: { value: state.planetAge },
  uSeedOffset: { value: state.seedOffset },
};

const macroBakeScene = new THREE.Scene();
macroBakeScene.add(
  new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: macroBakeUniforms,
      vertexShader: `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec2 uCenterXZ;
        uniform float uSpan;
        uniform float uContFrac;
        uniform float uYoung;
        uniform float uOld;
        uniform float uPlat;
        uniform float uRift;
        uniform float uShield;
        uniform float uCaldera;
        uniform float uImpact;
        uniform float uImpactScale;
        uniform float uPlanetAge;
        uniform vec2 uSeedOffset;
        varying vec2 vUv;
        ${LAYER1_GLSL}
        void main() {
          vec2 worldXZ = uCenterXZ + (vUv - 0.5) * uSpan;
          vec2 p = worldXZ + uSeedOffset;
          const float VERT_EXAG = 2.6;
          float eps = uSpan / float(${MACRO_RES});
          float h = evalLayer1(p, uContFrac, uYoung, uOld, uPlat, uRift, uShield, uCaldera, uImpact, uImpactScale, uPlanetAge).height;
          float hL = evalLayer1(p - vec2(eps, 0.0), uContFrac, uYoung, uOld, uPlat, uRift, uShield, uCaldera, uImpact, uImpactScale, uPlanetAge).height;
          float hR = evalLayer1(p + vec2(eps, 0.0), uContFrac, uYoung, uOld, uPlat, uRift, uShield, uCaldera, uImpact, uImpactScale, uPlanetAge).height;
          float hD = evalLayer1(p - vec2(0.0, eps), uContFrac, uYoung, uOld, uPlat, uRift, uShield, uCaldera, uImpact, uImpactScale, uPlanetAge).height;
          float hU = evalLayer1(p + vec2(0.0, eps), uContFrac, uYoung, uOld, uPlat, uRift, uShield, uCaldera, uImpact, uImpactScale, uPlanetAge).height;
          vec3 N = normalize(vec3(((hL - hR) * VERT_EXAG) / (2.0 * eps), 1.0, ((hD - hU) * VERT_EXAG) / (2.0 * eps)));
          // Pack height [-12..+16 km] -> [0..1] and signed N.xz [-1..+1] -> [0..1] for 100% GPU compatibility!
          float hPacked = clamp((h + 12.0) / 28.0, 0.0, 1.0);
          gl_FragColor = vec4(hPacked, N.x * 0.5 + 0.5, N.z * 0.5 + 0.5, clamp(N.y, 0.0, 1.0));
        }
      `,
    }),
  ),
);

// ============================================================================
// LAYER 3: 128x128 1-Shot Prevailing Wind, Orographic Rain-Shadow & Latitude
//   Climate Solver (~2 ms once on slider/seed change, 0 ms/frame live!)
//   R = precipitation / ground moisture (0=desert .. 1=rainforest)
//   G = surface temperature (0=polar/alpine freeze .. 1=subtropical)
//   B = orographic rainfall intensity (for Layer 4 rivers!)
// ============================================================================
const CLIM_N = 128;
const climSampleRT = new THREE.WebGLRenderTarget(CLIM_N, CLIM_N, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  type: THREE.UnsignedByteType,
  depthBuffer: false,
  stencilBuffer: false,
});
const climCopyUniforms = { uSrc: { value: macroRT.texture } };
const climCopyScene = new THREE.Scene();
climCopyScene.add(
  new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: climCopyUniforms,
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `precision highp float; uniform sampler2D uSrc; varying vec2 vUv; void main() { gl_FragColor = texture2D(uSrc, vUv); }`,
    }),
  ),
);

const climReadBuf = new Uint8Array(CLIM_N * CLIM_N * 4);
const climOutBuf = new Uint8Array(CLIM_N * CLIM_N * 4);
const climTex = new THREE.DataTexture(climOutBuf, CLIM_N, CLIM_N, THREE.RGBAFormat, THREE.UnsignedByteType);
climTex.minFilter = THREE.LinearFilter;
climTex.magFilter = THREE.LinearFilter;
climTex.wrapS = THREE.ClampToEdgeWrapping;
climTex.wrapT = THREE.ClampToEdgeWrapping;

// LAYER 4A: 1-Shot 128x128 Barnes (2014) Priority-Flood Lakes & Arid Salt Playas Texture
const hydroOutBuf = new Uint8Array(CLIM_N * CLIM_N * 4);
const hydroTex = new THREE.DataTexture(hydroOutBuf, CLIM_N, CLIM_N, THREE.RGBAFormat, THREE.UnsignedByteType);
hydroTex.minFilter = THREE.LinearFilter;
hydroTex.magFilter = THREE.LinearFilter;
hydroTex.wrapS = THREE.ClampToEdgeWrapping;
hydroTex.wrapT = THREE.ClampToEdgeWrapping;

// LAYER 4B: 512x512 Smooth Curved Anti-Aliased River & Canyon Texture (CanvasTexture)
//   Eliminates 100% of 128x128 diagonal D8 "beads on a string" stairstepping!
//   R = wide smooth canyon incision profile, G = crisp continuous river channel core
const RIVER_RES = 512;
const riverCanvas = document.createElement('canvas');
riverCanvas.width = RIVER_RES;
riverCanvas.height = RIVER_RES;
const riverCtx = riverCanvas.getContext('2d')!;
const riverTex = new THREE.CanvasTexture(riverCanvas);
riverTex.minFilter = THREE.LinearFilter;
riverTex.magFilter = THREE.LinearFilter;
riverTex.wrapS = THREE.ClampToEdgeWrapping;
riverTex.wrapT = THREE.ClampToEdgeWrapping;
riverTex.flipY = false; // matches raw DataTexture row 0 = bottom (z=0)!

function syncMacroBakeUniforms(): void {
  macroBakeUniforms.uContFrac.value = state.continentFrac;
  macroBakeUniforms.uYoung.value = state.youngOrogen;
  macroBakeUniforms.uOld.value = state.ancientFolds;
  macroBakeUniforms.uPlat.value = state.plateauUplift;
  macroBakeUniforms.uRift.value = state.riftDepth;
  macroBakeUniforms.uShield.value = state.shieldGain;
  macroBakeUniforms.uCaldera.value = state.calderaGain;
  macroBakeUniforms.uImpact.value = state.impactGain;
  macroBakeUniforms.uImpactScale.value = state.impactScale;
  macroBakeUniforms.uPlanetAge.value = state.planetAge;
}

function updateDetailNormalCascade(force = false): void {
  // Desired local normal-map window scales with camera altitude (50x sharper up close!)
  const desiredSpan = Math.max(18, Math.min(state.span * 0.45, dist * 1.15));
  if (desiredSpan >= state.span * 0.44) {
    detailRect.w = 0; // Far orbit: global 512x512 uMacroMap already covers the whole view crisply!
    return;
  }
  const cx = Math.max(-state.span * 0.5, Math.min(state.span * 0.5, target.x));
  const cz = Math.max(-state.span * 0.5, Math.min(state.span * 0.5, target.z));
  const moved = Math.hypot(cx - lastDetailCenterX, cz - lastDetailCenterZ);
  const zoomed = lastDetailSpan <= 0 ? 1 : Math.abs(desiredSpan - lastDetailSpan) / lastDetailSpan;

  if (!force && moved < desiredSpan * 0.12 && zoomed < 0.22 && detailRect.w > 0.5) {
    return;
  }

  lastDetailCenterX = cx;
  lastDetailCenterZ = cz;
  lastDetailSpan = desiredSpan;
  detailRect.set(cx, cz, desiredSpan, 1);

  syncMacroBakeUniforms();
  macroBakeUniforms.uCenterXZ.value.set(cx, cz);
  macroBakeUniforms.uSpan.value = desiredSpan;

  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(detailRT);
  renderer.render(macroBakeScene, macroOrthoCam);
  renderer.setRenderTarget(prev);
}

function rebuildMacroAndClimate(): void {
  syncMacroBakeUniforms();
  macroBakeUniforms.uCenterXZ.value.set(0, 0);
  macroBakeUniforms.uSpan.value = state.span;

  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(macroRT);
  renderer.render(macroBakeScene, macroOrthoCam);

  // Invalidate & refresh local detail cascade if zoomed in
  lastDetailSpan = -1;
  updateDetailNormalCascade(true);

  // Downsample height to 128x128 for fast CPU prevailing-wind advection
  renderer.setRenderTarget(climSampleRT);
  renderer.render(climCopyScene, macroOrthoCam);
  renderer.readRenderTargetPixels(climSampleRT, 0, 0, CLIM_N, CLIM_N, climReadBuf);
  renderer.setRenderTarget(prev);

  const N = CLIM_N;
  const h = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) h[i] = (climReadBuf[i * 4] / 255.0) * 28.0 - 12.0;

  // Prevailing wind direction vector (0° = West -> East, just like US Westerlies!)
  const rad = (state.windAzimDeg * Math.PI) / 180;
  const wx = Math.cos(rad);
  const wz = Math.sin(rad);

  const sampleH = (fx: number, fz: number): number => {
    const cx = Math.max(0, Math.min(N - 1, fx));
    const cz = Math.max(0, Math.min(N - 1, fz));
    const ix = Math.floor(cx);
    const iz = Math.floor(cz);
    const tx = cx - ix;
    const tz = cz - iz;
    const ix1 = Math.min(N - 1, ix + 1);
    const iz1 = Math.min(N - 1, iz + 1);
    const a = h[iz * N + ix] * (1 - tx) + h[iz * N + ix1] * tx;
    const b = h[iz1 * N + ix] * (1 - tx) + h[iz1 * N + ix1] * tx;
    return a * (1 - tz) + b * tz;
  };

  // For each cell, march UPWIND (~42 steps) to compute air-parcel moisture depletion & rain shadow!
  const stepCells = 1.6;
  const maxSteps = 44;
  for (let z = 0; z < N; z++) {
    // Latitude 0 = warm south (z=N-1), 1 = cold north (z=0)
    const latNorth = 1.0 - z / (N - 1);
    for (let x = 0; x < N; x++) {
      const idx = z * N + x;
      const curH = h[idx];

      // Trace upwind air parcel from ocean/upwind boundary to (x, z)
      let parcelMoist = state.globalMoisture;
      let prevElev = Math.max(state.seaLevel, sampleH(x - wx * stepCells * maxSteps, z - wz * stepCells * maxSteps));
      let localOroRain = 0.0;

      for (let s = maxSteps - 1; s >= 0; s--) {
        const sx = x - wx * stepCells * s;
        const sz = z - wz * stepCells * s;
        const elev = sampleH(sx, sz);
        if (elev <= state.seaLevel) {
          // Over ocean: air parcel recharges rapidly via evaporation!
          parcelMoist = Math.min(1.15, parcelMoist + 0.14);
          prevElev = state.seaLevel;
        } else {
          const climb = Math.max(0.0, elev - prevElev);
          // Orographic uplift dumps heavy rain on windward mountain flanks & drains parcel moisture!
          const oroDump = climb * 0.24 * state.rainShadow * parcelMoist;
          const baseDry = 0.014 * (0.4 + 0.6 * state.rainShadow);
          parcelMoist = Math.max(0.04, parcelMoist - oroDump - baseDry);
          if (s <= 1) localOroRain += oroDump * 2.8;
          prevElev = elev;
        }
      }

      // Ground moisture combines remaining parcel humidity + windward orographic rain boost!
      const groundMoist = Math.max(0.0, Math.min(1.0, parcelMoist * 0.92 + localOroRain));

      // Surface temperature: North-South latitude gradient - altitude lapse rate (-0.12 per km)!
      const elevKm = Math.max(0.0, curH - state.seaLevel);
      const latTemp = 1.0 - latNorth * (0.55 + 0.55 * state.polarChill);
      const temp = Math.max(0.0, Math.min(1.0, latTemp - elevKm * 0.125));

      climOutBuf[idx * 4] = Math.round(groundMoist * 255);
      climOutBuf[idx * 4 + 1] = Math.round(temp * 255);
      climOutBuf[idx * 4 + 2] = Math.round(Math.min(1.0, localOroRain) * 255);
      climOutBuf[idx * 4 + 3] = 255;
    }
  }

  // Atmospheric lateral turbulent diffusion (2 fast 3x3 box-blur passes on moisture & temp):
  //   Eliminates razor-straight geometric rain-shadow streaks behind mountain peaks!
  const blurTmp = new Uint8Array(CLIM_N * CLIM_N * 4);
  for (let pass = 0; pass < 2; pass++) {
    for (let z = 0; z < N; z++) {
      for (let x = 0; x < N; x++) {
        let sM = 0, sT = 0, sO = 0, wSum = 0;
        for (let dz = -1; dz <= 1; dz++) {
          const nz = Math.max(0, Math.min(N - 1, z + dz));
          for (let dx = -1; dx <= 1; dx++) {
            const nx = Math.max(0, Math.min(N - 1, x + dx));
            const w = (dx === 0 && dz === 0) ? 4 : (dx === 0 || dz === 0) ? 2 : 1;
            const ni = (nz * N + nx) * 4;
            sM += climOutBuf[ni] * w;
            sT += climOutBuf[ni + 1] * w;
            sO += climOutBuf[ni + 2] * w;
            wSum += w;
          }
        }
        const oi = (z * N + x) * 4;
        blurTmp[oi] = Math.round(sM / wSum);
        blurTmp[oi + 1] = Math.round(sT / wSum);
        blurTmp[oi + 2] = Math.round(sO / wSum);
        blurTmp[oi + 3] = 255;
      }
    }
    climOutBuf.set(blurTmp);
  }
  climTex.needsUpdate = true;

  // ==========================================================================
  // LAYER 4: Barnes (2014) Priority-Flood Lakes / Salt Playas & D8 River DAG!
  // ==========================================================================
  const total = N * N;
  const filled = new Float32Array(total);
  const visited = new Uint8Array(total);
  const heapIdx = new Int32Array(total + 4);
  const heapKey = new Float32Array(total + 4);
  let heapLen = 0;

  const heapPush = (cellIdx: number, elev: number): void => {
    let i = heapLen++;
    heapIdx[i] = cellIdx;
    heapKey[i] = elev;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapKey[p] <= heapKey[i]) break;
      const ti = heapIdx[p]; heapIdx[p] = heapIdx[i]; heapIdx[i] = ti;
      const tk = heapKey[p]; heapKey[p] = heapKey[i]; heapKey[i] = tk;
      i = p;
    }
  };

  const heapPop = (): number => {
    const out = heapIdx[0];
    heapLen--;
    if (heapLen > 0) {
      heapIdx[0] = heapIdx[heapLen];
      heapKey[0] = heapKey[heapLen];
      let i = 0;
      while (true) {
        const l = (i << 1) + 1;
        const r = l + 1;
        let sm = i;
        if (l < heapLen && heapKey[l] < heapKey[sm]) sm = l;
        if (r < heapLen && heapKey[r] < heapKey[sm]) sm = r;
        if (sm === i) break;
        const ti = heapIdx[i]; heapIdx[i] = heapIdx[sm]; heapIdx[sm] = ti;
        const tk = heapKey[i]; heapKey[i] = heapKey[sm]; heapKey[sm] = tk;
        i = sm;
      }
    }
    return out;
  };

  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const i = z * N + x;
      if (x === 0 || z === 0 || x === N - 1 || z === N - 1 || h[i] <= state.seaLevel) {
        visited[i] = 1;
        filled[i] = Math.max(h[i], state.seaLevel);
        heapPush(i, filled[i]);
      }
    }
  }

  const dx8 = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dz8 = [-1, -1, -1, 0, 0, 1, 1, 1];
  const order = new Int32Array(total);
  let orderCount = 0;

  while (heapLen > 0) {
    const cur = heapPop();
    order[orderCount++] = cur;
    const cx = cur % N;
    const cz = (cur - cx) / N;
    const curElev = filled[cur];

    for (let k = 0; k < 8; k++) {
      const nx = cx + dx8[k];
      const nz = cz + dz8[k];
      if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
      const ni = nz * N + nx;
      if (visited[ni]) continue;
      visited[ni] = 1;
      filled[ni] = Math.max(h[ni], curElev + 1e-4);
      heapPush(ni, filled[ni]);
    }
  }

  const discharge = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    if (h[i] > state.seaLevel) {
      const moist = climOutBuf[i * 4] / 255.0;
      const oro = climOutBuf[i * 4 + 2] / 255.0;
      discharge[i] = 0.08 + moist * 1.4 + oro * 2.2;
    }
  }

  const downstream = new Int32Array(total).fill(-1);
  for (let o = orderCount - 1; o >= 0; o--) {
    const cur = order[o];
    if (h[cur] <= state.seaLevel) continue;
    const cx = cur % N;
    const cz = (cur - cx) / N;
    let bestN = -1;
    let bestE = filled[cur];
    for (let k = 0; k < 8; k++) {
      const nx = cx + dx8[k];
      const nz = cz + dz8[k];
      if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
      const ni = nz * N + nx;
      if (filled[ni] < bestE) {
        bestE = filled[ni];
        bestN = ni;
      }
    }
    if (bestN >= 0) {
      downstream[cur] = bestN;
      discharge[bestN] += discharge[cur];
    }
  }

  // Pack Lakes & Arid Salt Playas into hydroTex (128x128)
  const basinMasks = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    if (h[i] <= state.seaLevel) {
      hydroOutBuf[i * 4] = 0;
      hydroOutBuf[i * 4 + 1] = 0;
      hydroOutBuf[i * 4 + 2] = 0;
      hydroOutBuf[i * 4 + 3] = 0;
      continue;
    }
    const moist = climOutBuf[i * 4] / 255.0;
    const basinDepth = Math.max(0, filled[i] - h[i]);
    const basinMask = Math.min(1.0, (basinDepth / 0.35) * state.lakeFill);
    basinMasks[i] = basinMask;

    const wetFactor = Math.max(0, Math.min(1, (moist - 0.24) / 0.20));
    const wetLake = basinMask * wetFactor;
    const saltPlaya = basinMask * (1.0 - wetFactor);

    hydroOutBuf[i * 4] = Math.round(wetLake * 255);
    hydroOutBuf[i * 4 + 1] = Math.round(saltPlaya * 255);
    hydroOutBuf[i * 4 + 2] = 0;
    hydroOutBuf[i * 4 + 3] = 255;
  }
  hydroTex.needsUpdate = true;

  // Rasterize Smooth, Continuous, Round-Capped River & Canyon Strokes onto 512x512 riverCanvas!
  //   Pass 1 (Red channel): wide smooth canyon incision profile (blurred V-valley walls!)
  //   Pass 2 (Green channel): crisp continuous variable-width river channel (headwaters -> broad delta!)
  riverCtx.globalCompositeOperation = 'source-over';
  riverCtx.fillStyle = '#000000';
  riverCtx.fillRect(0, 0, RIVER_RES, RIVER_RES);
  riverCtx.lineCap = 'round';
  riverCtx.lineJoin = 'round';
  riverCtx.globalCompositeOperation = 'lighter';

  const cellToPx = RIVER_RES / N;
  const riverThresh = 14.0;

  // Deterministic organic jitter per D8 node so rivers curve naturally instead of snapping to 45° grid lines!
  const nodeX = (idx: number): number => {
    const cx = idx % N;
    const cz = (idx - cx) / N;
    const jx = Math.sin(cx * 12.9898 + cz * 78.233) * 0.32;
    return (cx + 0.5 + jx) * cellToPx;
  };
  const nodeY = (idx: number): number => {
    const cx = idx % N;
    const cz = (idx - cx) / N;
    const jy = Math.cos(cx * 39.346 + cz * 11.135) * 0.32;
    return (cz + 0.5 + jy) * cellToPx;
  };

  for (let i = 0; i < total; i++) {
    const nxt = downstream[i];
    if (nxt < 0 || h[i] <= state.seaLevel) continue;
    const q = discharge[i];
    if (q < riverThresh) continue;
    if (basinMasks[i] > 0.55 && basinMasks[nxt] > 0.55) continue; // submerged inside lake/playa

    const riverStrength = Math.max(0, Math.min(1, (Math.log(1 + q) - Math.log(1 + riverThresh)) / 3.4));
    const elevAboveSea = Math.max(0, h[i] - state.seaLevel);
    const canyonAmt = Math.min(1.0, riverStrength * (0.28 + 0.62 * Math.min(1.0, elevAboveSea / 2.6)) * state.riverCarve);

    const x0 = nodeX(i);
    const y0 = nodeY(i);
    const x1 = nodeX(nxt);
    const y1 = nodeY(nxt);

    // Subtle midpoint curve control for smooth meandering bends
    const mx = (x0 + x1) * 0.5;
    const my = (y0 + y1) * 0.5;
    const perpX = -(y1 - y0) * 0.22 * Math.sin(i * 1.7);
    const perpY = (x1 - x0) * 0.22 * Math.sin(i * 1.7);

    // Pass 1 (Red): Wide smooth canyon valley incision
    if (canyonAmt > 0.02) {
      const cVal = Math.round(canyonAmt * 185);
      riverCtx.strokeStyle = `rgb(${cVal},0,0)`;
      riverCtx.lineWidth = (2.4 + riverStrength * 4.8);
      riverCtx.beginPath();
      riverCtx.moveTo(x0, y0);
      riverCtx.quadraticCurveTo(mx + perpX, my + perpY, x1, y1);
      riverCtx.stroke();
    }

    // Pass 2 (Green): Crisp continuous river water channel (0.9 px headwaters -> 3.6 px major rivers)
    const gVal = Math.round((0.45 + 0.55 * riverStrength) * 235);
    riverCtx.strokeStyle = `rgb(0,${gVal},0)`;
    riverCtx.lineWidth = (0.85 + riverStrength * 2.5);
    riverCtx.beginPath();
    riverCtx.moveTo(x0, y0);
    riverCtx.quadraticCurveTo(mx + perpX, my + perpY, x1, y1);
    riverCtx.stroke();
  }
  riverTex.needsUpdate = true;
}

const uniforms = {
  uSpan: { value: state.span },
  uContFrac: { value: state.continentFrac },
  uYoung: { value: state.youngOrogen },
  uOld: { value: state.ancientFolds },
  uPlat: { value: state.plateauUplift },
  uRift: { value: state.riftDepth },
  uShield: { value: state.shieldGain },
  uCaldera: { value: state.calderaGain },
  uImpact: { value: state.impactGain },
  uImpactScale: { value: state.impactScale },
  uPlanetAge: { value: state.planetAge },
  uSeaLevel: { value: state.seaLevel },
  uSeedOffset: { value: state.seedOffset },
  uMacroMap: { value: macroRT.texture },
  uDetailMap: { value: detailRT.texture },
  uDetailRect: { value: detailRect },
  uClimMap: { value: climTex },
  uHydroMap: { value: hydroTex },
  uRiverMap: { value: riverTex },
  uCoast: { value: state.coastalTide },
  uErosion: { value: state.erosionStrength },
  uStrata: { value: state.strataStrength },
  uWindDir: { value: new THREE.Vector2(Math.cos((state.windAzimDeg * Math.PI) / 180), Math.sin((state.windAzimDeg * Math.PI) / 180)) },
  uViewMode: { value: 2 }, // 0=clay, 1=provinces, 2=climate
  uShowSea: { value: 1.0 },
  uSunDir: { value: new THREE.Vector3(-0.78, 0.48, 0.38).normalize() },
};

const terrainMat = new THREE.ShaderMaterial({
  uniforms,
  vertexShader: /* glsl */ `
    uniform float uSpan;
    uniform float uContFrac;
    uniform float uYoung;
    uniform float uOld;
    uniform float uPlat;
    uniform float uRift;
    uniform float uShield;
    uniform float uCaldera;
    uniform float uImpact;
    uniform float uImpactScale;
    uniform float uPlanetAge;
    uniform float uSeaLevel;
    uniform vec2 uSeedOffset;
    uniform float uShowSea;
    uniform float uCoast;
    uniform sampler2D uHydroMap;
    uniform sampler2D uRiverMap;

    attribute float aSkirt;
    attribute vec4 aPatchRect; // xy = world min XZ, z = patch world size, w = depth

    varying vec2 vWorldXZ;
    varying vec3 vWorldPos;
    varying vec3 vNormalW;

    ${LAYER1_GLSL}

    void main() {
      // Strugar (2009) Continuous Distance-Dependent LOD (CDLOD) vertex morphing:
      //   Smoothly slides odd grid vertices onto their even parent-grid positions as
      //   distance approaches the quadtree split threshold -> ZERO visual LOD popping!
      vec2 gridCoord = position.xz * 16.0;
      vec2 baseWorldXZ = aPatchRect.xy + position.xz * aPatchRect.z;

      float distToCam = length(cameraPosition.xz - baseWorldXZ);
      float camDist3D = length(cameraPosition - vec3(baseWorldXZ.x, 4.0, baseWorldXZ.y));
      float splitDist = aPatchRect.z / 0.38;
      // Morph odd vertices smoothly across the outer 35% of this patch's LOD range (only for depth > 2)
      float morph = (aPatchRect.w > 2.5)
        ? smoothstep(splitDist * 0.62, splitDist * 0.96, camDist3D)
        : 0.0;

      // Odd vertices slide smoothly to the coarser parent grid; even vertices stay fixed!
      vec2 fracOdd = mod(floor(gridCoord + 0.5), 2.0);
      vec2 morphedUv = (gridCoord - fracOdd * morph) / 16.0;
      vec2 worldXZ = aPatchRect.xy + morphedUv * aPatchRect.z;

      vWorldXZ = worldXZ;
      vec2 p = worldXZ + uSeedOffset;
      vec2 mapUv = clamp(worldXZ / uSpan + 0.5, vec2(0.002), vec2(0.998));
      CrustLayer1 c = evalLayer1(p, uContFrac, uYoung, uOld, uPlat, uRift, uShield, uCaldera, uImpact, uImpactScale, uPlanetAge);
      float canyonCut = texture2D(uRiverMap, mapUv).r * 1.45;
      float hFinal = c.height - canyonCut;

      // LAYER 5: Wave-cut tidal abrasion bench + offshore sandy barrier-island bars on gentle shelves!
      if (uCoast > 0.002) {
        float relSea = hFinal - uSeaLevel;
        // 1. Wave-cut notch/shelf right at sea level: flattens the tidal zone slightly & steepens sea cliffs above
        float tideBand = exp(-pow(relSea / 0.22, 2.0));
        hFinal -= tideBand * 0.075 * uCoast * smoothstep(-0.08, 0.24, relSea);
        // 2. Offshore barrier-island sandbars on gentle passive shelves (-0.28 .. -0.08 km below sea level)
        float barDepth = exp(-pow((relSea + 0.16) / 0.075, 2.0));
        float barBreak = smoothstep(0.18, 0.58, fbm2(p * 0.095 + vec2(17.3, -8.4)));
        float barrierLift = barDepth * barBreak * c.shelfMask * 0.24 * uCoast;
        hFinal += barrierLift;
      }

      const float VERT_EXAG = 2.6;
      float eps = clamp(distToCam * 0.0045, 0.08, 2.2);
      float hx = evalLayer1(p + vec2(eps, 0.0), uContFrac, uYoung, uOld, uPlat, uRift, uShield, uCaldera, uImpact, uImpactScale, uPlanetAge).height;
      float hz = evalLayer1(p + vec2(0.0, eps), uContFrac, uYoung, uOld, uPlat, uRift, uShield, uCaldera, uImpact, uImpactScale, uPlanetAge).height;
      vNormalW = normalize(vec3(((c.height - hx) * VERT_EXAG) / eps, 1.0, ((c.height - hz) * VERT_EXAG) / eps));

      float yKm = uShowSea > 0.5 ? max(hFinal, uSeaLevel) : hFinal;
      float skirtDrop = aSkirt * (aPatchRect.z * 0.045 + 0.35);
      vec3 displaced = vec3(worldXZ.x, yKm * VERT_EXAG - skirtDrop, worldXZ.y);
      vec4 wp = modelMatrix * vec4(displaced, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;

    uniform float uSpan;
    uniform float uContFrac;
    uniform float uYoung;
    uniform float uOld;
    uniform float uPlat;
    uniform float uRift;
    uniform float uShield;
    uniform float uCaldera;
    uniform float uImpact;
    uniform float uImpactScale;
    uniform float uPlanetAge;
    uniform float uSeaLevel;
    uniform vec2 uSeedOffset;
    uniform sampler2D uMacroMap;
    uniform sampler2D uDetailMap;
    uniform vec4 uDetailRect;
    uniform sampler2D uClimMap;
    uniform sampler2D uHydroMap;
    uniform sampler2D uRiverMap;
    uniform float uCoast;
    uniform float uErosion;
    uniform float uStrata;
    uniform vec2 uWindDir;
    uniform int uViewMode;
    uniform float uShowSea;
    uniform vec3 uSunDir;

    varying vec2 vWorldXZ;
    varying vec3 vWorldPos;
    varying vec3 vNormalW;

    ${LAYER1_GLSL}
    ${EROSION_L6_GLSL}

    void main() {
      vec2 p = vWorldXZ + uSeedOffset;
      vec2 mapUv = clamp(vWorldXZ / uSpan + 0.5, vec2(0.002), vec2(0.998));
      CrustLayer1 c = evalLayer1(p, uContFrac, uYoung, uOld, uPlat, uRift, uShield, uCaldera, uImpact, uImpactScale, uPlanetAge);
      vec4 hydro = texture2D(uHydroMap, mapUv);
      // Organic high-frequency meander domain-warp so rivers stay winding & crisp even up close!
      vec2 riverWarp = vec2(fbm2(p * 0.14 + vec2(3.1, 7.4)), fbm2(p * 0.14 + vec2(-5.2, 2.8))) * 0.0028;
      vec4 rivSample = texture2D(uRiverMap, clamp(mapUv + riverWarp, vec2(0.002), vec2(0.998)));
      float wetLake = hydro.r;
      float saltPlaya = hydro.g;
      float canyonCut = rivSample.r;
      float riverMask = rivSample.g;

      // Cascaded LOD Normal Map:
      //   Cascade 0 (Global 512x512 uMacroMap): razor-sharp from 10,000 km orbit
      //   Cascade 1 (Local Camera-Snapped 512x512 uDetailMap): up to 50x sharper up close,
      //     smoothly cross-faded at window edges into Cascade 0!
      vec4 macroSample = texture2D(uMacroMap, mapUv);
      vec3 N = normalize(vec3(macroSample.g * 2.0 - 1.0, max(0.05, macroSample.a), macroSample.b * 2.0 - 1.0));
      if (uDetailRect.w > 0.5) {
        vec2 detUv = (vWorldXZ - uDetailRect.xy) / uDetailRect.z + 0.5;
        vec2 edge = min(detUv, 1.0 - detUv);
        float detBlend = smoothstep(0.02, 0.14, min(edge.x, edge.y));
        if (detBlend > 0.005) {
          vec4 detSample = texture2D(uDetailMap, clamp(detUv, vec2(0.002), vec2(0.998)));
          vec3 detN = normalize(vec3(detSample.g * 2.0 - 1.0, max(0.05, detSample.a), detSample.b * 2.0 - 1.0));
          N = normalize(mix(N, detN, detBlend));
        }
      }

      vec3 L = normalize(uSunDir);
      vec3 V = normalize(cameraPosition - vWorldPos);
      float relSea = (c.height - canyonCut * 1.45) - uSeaLevel;
      // Match Layer 5 barrier-island bars in fragment shader so sandy islands & lagoons render crisply!
      float barDepth = exp(-pow((relSea + 0.16) / 0.075, 2.0));
      float barBreak = smoothstep(0.18, 0.58, fbm2(p * 0.095 + vec2(17.3, -8.4)));
      float barrierLift = barDepth * barBreak * c.shelfMask * 0.24 * uCoast;
      float effRelSea = relSea + barrierLift;
      bool underWater = (uShowSea > 0.5) && (effRelSea < 0.0);

      // ======================================================================
      // LAYER 6: Infinite-LOD wXcfWn Dendritic Erosion + Aeolian Wind Dunes + Strata!
      // ======================================================================
      float eroRidge = 0.0;
      float eroVal = 0.0;
      float strataBand = 0.0;
      float duneMask = 0.0;
      vec2 climWarp = vec2(fbm2(p * 0.045 + vec2(11.3, -4.7)), fbm2(p * 0.045 + vec2(-8.1, 6.2))) * 0.018;
      vec4 climPre = texture2D(uClimMap, clamp(mapUv + climWarp, vec2(0.002), vec2(0.998)));
      float bioNoisePre = fbm2(p * 0.09) * 0.11 + fbm2(p * 0.28) * 0.055;
      float moistPre = clamp01(climPre.r + bioNoisePre);

      if (!underWater && (uErosion > 0.002 || uStrata > 0.002)) {
        float pixelSize = max(0.015, length(fwidth(vWorldXZ)));

        // Couple Layer 6 wXcfWn erosion directly to Layer 4 Rivers & Canyons!
        float rDu = 2.0 / float(${RIVER_RES});
        float cL = texture2D(uRiverMap, mapUv - vec2(rDu, 0.0)).r;
        float cR = texture2D(uRiverMap, mapUv + vec2(rDu, 0.0)).r;
        float cD = texture2D(uRiverMap, mapUv - vec2(0.0, rDu)).r;
        float cU = texture2D(uRiverMap, mapUv + vec2(0.0, rDu)).r;
        vec2 canyonPull = vec2(cR - cL, cU - cD) * 4.5;

        // Damp radial-singularity pinwheels right at steep circular summit vents!
        float ventSingularityDamp = 1.0 - smoothstep(0.65, 0.96, c.volcanoMask) * smoothstep(0.16, 0.02, length(vec2(N.x, N.z)));
        // In hyper-arid flat deserts, water drainage yields to wind-sculpted Aeolian dune seas!
        float aridFlat = smoothstep(0.28, 0.10, moistPre) * clamp01(c.plainMask + c.plateauMask * 0.35) * smoothstep(0.18, 0.04, 1.0 - N.y);

        float ageErodeMask = smoothstep(0.04, 0.32, c.featureAge)
                           * (1.0 + canyonCut * 1.10)
                           * (1.0 - wetLake * 0.95)
                           * (1.0 - saltPlaya * 0.95)
                           * (1.0 - riverMask * 0.90)
                           * (1.0 - aridFlat * 0.72)
                           * ventSingularityDamp;
        float ridgeSharp = clamp01(0.25 + 0.65 * c.youngMask + 0.25 * c.volcanoMask + 0.35 * canyonCut - 0.45 * c.ancientMask);
        vec2 slopeGrad = vec2(-N.x, -N.z) / max(0.22, N.y) + canyonPull;

        vec4 ero = evalInfiniteErosion(p, slopeGrad, pixelSize, ageErodeMask, uErosion, 0.62, ridgeSharp);
        eroVal = ero.x;
        eroRidge = ero.w;

        vec3 eroN = normalize(vec3(N.x - ero.y * 0.85 + canyonPull.x * 0.28, N.y, N.z - ero.z * 0.85 + canyonPull.y * 0.28));

        // AEOLIAN WINDBLOWN DESERT DUNES (ERGS) & YARDANGS:
        //   In hyper-arid rain-shadow plains, prevailing wind (uWindDir) sculpts sweeping
        //   transverse sand-dune ridges perpendicular to the wind with infinite pixel-size LOD!
        if (aridFlat > 0.01 && uErosion > 0.002) {
          vec2 wDir = normalize(uWindDir);
          // Gentle large-scale wind-stream deflection around terrain
          float wDefl = fbm2(p * 0.025) * 0.45;
          mat2 wRot = mat2(cos(wDefl), -sin(wDefl), sin(wDefl), cos(wDefl));
          vec2 duneDir = wRot * wDir;
          float duneFade1 = smoothstep(pixelSize * 1.8, pixelSize * 5.0, 1.0 / 0.16);
          float duneFade2 = smoothstep(pixelSize * 1.8, pixelSize * 5.0, 1.0 / 0.42);
          vec4 d1 = PhacelleNoise(p * 0.11, duneDir, 1.45, 0.1, 0.80);
          vec4 d2 = PhacelleNoise(p * 0.32, duneDir, 1.35, 0.4, 0.75);
          // Sharp asymmetric sand-dune slip-face crests (1 - |cos|)!
          float crest1 = (1.0 - abs(d1.x)) * duneFade1;
          float crest2 = (1.0 - abs(d2.x)) * duneFade2 * 0.42;
          float ergPatch = smoothstep(0.28, 0.72, fbm2(p * 0.022 + vec2(9.1, -3.4)) * 0.5 + 0.5);
          duneMask = aridFlat * ergPatch * (1.0 - saltPlaya) * (1.0 - riverMask) * clamp01(uErosion);
          vec2 duneGrad = (d1.zw * (-d1.y) * duneFade1 * 0.065 + d2.zw * (-d2.y) * duneFade2 * 0.035) * duneMask;
          eroN = normalize(vec3(eroN.x - duneGrad.x, eroN.y, eroN.z - duneGrad.y));
          eroRidge = max(eroRidge, (crest1 + crest2) * duneMask * 0.85);
        }

        N = eroN;

        // Horizontal Sedimentary Strata (ONLY on steep, elevated inland plateau escarpments & river canyon walls!
        //   Suppressed near sea level & gentle coastal hills -> ZERO zebra banding going into the sea!)
        float aboveCoast = smoothstep(0.45, 1.35, c.height - uSeaLevel);
        float cliffSlope = smoothstep(0.24, 0.56, 1.0 - N.y);
        float strataZone = clamp01(c.plateauMask * 1.15 + canyonCut * 1.4 + c.riftMask * 0.75) * aboveCoast;
        float strataNyquist = smoothstep(pixelSize * 2.5, pixelSize * 8.0, 0.35);
        float strataY = (c.height - canyonCut * 1.45) * 6.5 + fbm2(p * 0.055) * 0.9;
        // Irregular natural geological rock bedding (not uniform sine stripes!)
        float bed = fbm2(vec2(strataY * 1.35, 3.7)) * 0.65 + fbm2(vec2(strataY * 3.8, -1.9)) * 0.35;
        float stepBench = smoothstep(-0.15, 0.42, bed);
        strataBand = stepBench * cliffSlope * strataZone * uStrata * strataNyquist;
      }

      vec3 albedo;
      if (uViewMode == 1) {
        // Layer 1-2 Geological Province Map
        if (underWater) {
          albedo = mix(vec3(0.06, 0.16, 0.27), vec3(0.15, 0.43, 0.52), c.shelfMask);
          N = vec3(0.0, 1.0, 0.0);
        } else {
          albedo = vec3(0.54, 0.66, 0.51);
          albedo = mix(albedo, vec3(0.83, 0.58, 0.32), clamp01(c.plateauMask * 1.1));
          albedo = mix(albedo, vec3(0.60, 0.46, 0.78), clamp01(c.ancientMask * 1.2));
          albedo = mix(albedo, vec3(0.88, 0.32, 0.24), clamp01(c.youngMask * 1.3));
          albedo = mix(albedo, vec3(0.28, 0.83, 0.94), clamp01(c.riftMask * 1.3));
          albedo = mix(albedo, vec3(1.00, 0.62, 0.18), clamp01(c.volcanoMask * 1.2));
          albedo = mix(albedo, vec3(0.94, 0.34, 0.66), clamp01(c.impactMask * 1.1));
        }
      } else if (uViewMode == 2) {
        // Layer 3-6: Full Emergent Climate, Hydrology, Coastal Geomorphology & Infinite-LOD Erosion!
        if (underWater) {
          float depth = clamp01(-effRelSea / 4.0);
          // Shallow sunlit turquoise tidal shelf & lagoons -> deep abyssal ocean navy
          float shallowShelf = smoothstep(0.18, 0.0, depth);
          vec3 abyssCol = vec3(0.015, 0.052, 0.125);
          vec3 midSeaCol = vec3(0.05, 0.22, 0.34);
          vec3 shoalCol = mix(vec3(0.14, 0.44, 0.48), vec3(0.32, 0.50, 0.44), clamp01(riverMask * 2.2));
          albedo = mix(midSeaCol, abyssCol, pow(depth, 0.62));
          albedo = mix(albedo, shoalCol, shallowShelf * (0.45 + 0.55 * clamp01(uCoast)));
          // River-mouth estuarine sediment plume fanning out onto the tidal shelf!
          float deltaPlume = clamp01(riverMask * 2.4) * smoothstep(0.26, 0.0, depth) * clamp01(uCoast);
          albedo = mix(albedo, vec3(0.46, 0.48, 0.36), deltaPlume * 0.55);
          // Subtle breaking surf / tidal foam line right where waves meet headlands & barrier bars
          float surfFoam = smoothstep(-0.045, -0.002, effRelSea) * (0.45 + 0.55 * smoothstep(-0.1, 0.4, fbm2(p * 0.45))) * clamp01(uCoast);
          albedo = mix(albedo, vec3(0.76, 0.84, 0.88), surfFoam * 0.42);
          N = vec3(0.0, 1.0, 0.0);
        } else {
          float moist = moistPre;
          float temp  = clamp01(climPre.g + bioNoisePre * 0.45);
          float slope = clamp01(1.0 - N.y);

          // Emergent Whittaker climate palette:
          //   Arid rain-shadow: ochre/terracotta desert & bright windblown Sahara erg sand!
          vec3 desertCol = mix(vec3(0.68, 0.48, 0.32), vec3(0.76, 0.64, 0.46), clamp01(c.plainMask));
          desertCol = mix(desertCol, vec3(0.84, 0.72, 0.50), clamp01(duneMask * 0.85));
          //   Semi-arid steppe / Great Plains grassland: olive-gold prairie
          vec3 steppeCol = vec3(0.46, 0.50, 0.28);
          //   Humid temperate / Pacific NW rainforest: deep lush emerald forest
          vec3 forestCol = mix(vec3(0.16, 0.32, 0.15), vec3(0.10, 0.25, 0.14), smoothstep(0.55, 0.95, moist));
          //   Subarctic taiga / tundra
          vec3 tundraCol = vec3(0.40, 0.44, 0.38);

          albedo = mix(desertCol, steppeCol, smoothstep(0.18, 0.45, moist));
          albedo = mix(albedo, forestCol, smoothstep(0.42, 0.76, moist));
          albedo = mix(albedo, tundraCol, smoothstep(0.32, 0.14, temp));
          // Exposed dark volcanic basalt / alpine bedrock on steep slopes, eroded arêtes & crater rims
          vec3 rockCol = mix(vec3(0.32, 0.29, 0.28), vec3(0.55, 0.34, 0.24), clamp01(c.plateauMask * (1.0 - moist)));
          // Warm terracotta / cream sandstone horizontal strata on plateau & canyon cliffs!
          vec3 strataCol = mix(vec3(0.66, 0.36, 0.22), vec3(0.84, 0.72, 0.54), clamp01(strataBand));
          rockCol = mix(rockCol, strataCol, clamp01(strataBand * 0.95));
          albedo = mix(albedo, rockCol, clamp01(smoothstep(0.13, 0.44, slope) + strataBand * 0.55));
          // Subtle ambient occlusion inside deep eroded dendritic valleys & bright rock on ridges!
          albedo *= (0.86 + 0.24 * clamp01(eroVal * 0.5 + 0.5) + 0.08 * eroRidge);
          // Lowland dendritic drainage veins on flat plains & plateaus:
          //   Humid/steppe plains -> lush darker riparian gallery-forest veins in valley bottoms!
          //   Arid deserts -> pale sandy dry washes / wadis / badlands arroyos!
          float valleyVein = smoothstep(-0.08, -0.52, eroVal) * clamp01(c.plainMask + c.plateauMask * 0.85) * (1.0 - wetLake) * (1.0 - saltPlaya);
          vec3 veinCol = mix(vec3(0.76, 0.68, 0.54), vec3(0.11, 0.26, 0.13), smoothstep(0.20, 0.55, moist));
          albedo = mix(albedo, veinCol, valleyVein * 0.55 * clamp01(uErosion));
          // Polar & high-altitude alpine snow driven directly by Layer 3 temperature!
          float snowMask = smoothstep(0.19, 0.07, temp + slope * 0.08 - eroRidge * 0.04);
          albedo = mix(albedo, vec3(0.92, 0.95, 0.98), snowMask);

          // LAYER 5: Coastal Beaches, Barrier Islands & Wave-Cut Sea Cliffs right at the shoreline!
          if (uCoast > 0.002) {
            float coastBand = smoothstep(0.32, 0.0, effRelSea);
            // Gentle coasts & offshore barrier bars -> warm sandy beaches & tidal mudflats
            float beachMask = smoothstep(0.16, 0.0, effRelSea) * smoothstep(0.16, 0.04, slope) * clamp01(uCoast);
            vec3 sandCol = mix(vec3(0.78, 0.72, 0.56), vec3(0.62, 0.58, 0.50), smoothstep(0.35, 0.12, temp));
            albedo = mix(albedo, sandCol, beachMask * 0.82);
            // Steep wave-undercut coasts -> exposed rocky sea cliffs (pale limestone / dark coastal basalt)
            float cliffCoast = coastBand * smoothstep(0.12, 0.34, slope) * clamp01(uCoast);
            vec3 seaCliffCol = mix(vec3(0.42, 0.40, 0.38), vec3(0.64, 0.60, 0.52), clamp01(c.plateauMask + c.shelfMask * 0.5));
            albedo = mix(albedo, seaCliffCol, cliffCoast * 0.85);
          }

          // Layer 4: Canyon bedrock exposure, Arid Salt Playas, Sapphire Lakes & Shimmering Rivers!
          albedo = mix(albedo, vec3(0.56, 0.34, 0.22), smoothstep(0.15, 0.65, canyonCut) * (1.0 - riverMask * 0.6));
          float playaM = smoothstep(0.18, 0.65, saltPlaya);
          albedo = mix(albedo, vec3(0.86, 0.84, 0.78), playaM);
          N = normalize(mix(N, vec3(0.0, 1.0, 0.0), playaM * 0.85));

          float waterM = clamp01(max(smoothstep(0.16, 0.58, wetLake), smoothstep(0.20, 0.68, riverMask)));
          vec3 waterCol = mix(vec3(0.07, 0.28, 0.42), vec3(0.03, 0.14, 0.28), clamp01(wetLake));
          albedo = mix(albedo, waterCol, waterM);
          N = normalize(mix(N, vec3(0.0, 1.0, 0.0), waterM * 0.95));
        }
      } else {
        // Geological Clay Shaded Relief (with 1 km topo contours)
        if (underWater) {
          float depth = clamp01((uSeaLevel - c.height) / 4.0);
          albedo = mix(vec3(0.10, 0.30, 0.40), vec3(0.025, 0.075, 0.15), pow(depth, 0.65));
          N = vec3(0.0, 1.0, 0.0);
        } else {
          float elev = clamp01((c.height - uSeaLevel) / 6.0);
          albedo = mix(vec3(0.42, 0.45, 0.42), vec3(0.70, 0.67, 0.62), smoothstep(0.0, 0.45, elev));
          albedo = mix(albedo, vec3(0.90, 0.92, 0.95), smoothstep(0.55, 0.95, elev));
          float contour = smoothstep(0.045, 0.0, abs(fract(c.height) - 0.5));
          albedo *= (1.0 - contour * 0.10);
        }
      }

      float NdotL = max(dot(N, L), 0.0);
      vec3 direct = albedo * vec3(1.0, 0.96, 0.90) * NdotL * 1.45;
      vec3 ambient = albedo * vec3(0.20, 0.28, 0.38) * (0.45 + 0.55 * N.y);
      vec3 col = direct + ambient;

      if (underWater) {
        vec3 H = normalize(L + V);
        col += vec3(0.9, 0.95, 1.0) * pow(max(dot(N, H), 0.0), 96.0) * 0.45;
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `,
});

// Build 1-Draw-Call Adaptive CDLOD Instanced Skirted Patch Geometry (17x17 interior + 1-ring skirt)
function createSkirtedPatchGeo(gridN = 16): THREE.InstancedBufferGeometry {
  const vertsPerSide = gridN + 3;
  const pos: number[] = [];
  const skirt: number[] = [];
  const idx: number[] = [];

  for (let z = 0; z < vertsPerSide; z++) {
    const isSkirtZ = z === 0 || z === vertsPerSide - 1;
    const fz = Math.max(0, Math.min(gridN, z - 1)) / gridN;
    for (let x = 0; x < vertsPerSide; x++) {
      const isSkirtX = x === 0 || x === vertsPerSide - 1;
      const fx = Math.max(0, Math.min(gridN, x - 1)) / gridN;
      pos.push(fx, 0, fz);
      skirt.push(isSkirtX || isSkirtZ ? 1.0 : 0.0);
    }
  }
  for (let z = 0; z < vertsPerSide - 1; z++) {
    for (let x = 0; x < vertsPerSide - 1; x++) {
      const i0 = z * vertsPerSide + x;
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

const MAX_PATCHES = 480;
const patchGeo = createSkirtedPatchGeo(16);
const instPatchRect = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PATCHES * 4), 4);
patchGeo.setAttribute('aPatchRect', instPatchRect);

const terrainMesh = new THREE.Mesh(patchGeo, terrainMat);
terrainMesh.frustumCulled = false;
scene.add(terrainMesh);

// Fast recursive CDLOD Quadtree evaluator with frustum culling (< 0.15 ms/frame, 1 draw call!)
const MAX_LOD_DEPTH = 7;
const _frustum = new THREE.Frustum();
const _projScreen = new THREE.Matrix4();
const _box = new THREE.Box3();
let activePatchCount = 0;
let activeMaxDepth = 0;

function evalCdlodNode(minX: number, minZ: number, size: number, depth: number): void {
  if (activePatchCount >= MAX_PATCHES) return;

  // Frustum cull off-screen patches cleanly
  _box.min.set(minX, -20, minZ);
  _box.max.set(minX + size, 32, minZ + size);
  if (depth >= 1 && !_frustum.intersectsBox(_box)) return;

  const cx = minX + size * 0.5;
  const cz = minZ + size * 0.5;
  const dx = Math.max(0, Math.abs(camera.position.x - cx) - size * 0.5);
  const dz = Math.max(0, Math.abs(camera.position.z - cz) - size * 0.5);
  const dy = Math.max(0, camera.position.y - 4.0);
  const distToPatch = Math.max(1.0, Math.hypot(dx, dy, dz));

  // Eager mid-altitude subdivision so high-res triangles kick in long before you're skimming the ground!
  const shouldSplit =
    depth < MAX_LOD_DEPTH &&
    (depth < 2 || size / distToPatch > 0.38) &&
    activePatchCount + 4 < MAX_PATCHES;

  if (shouldSplit) {
    const half = size * 0.5;
    evalCdlodNode(minX, minZ, half, depth + 1);
    evalCdlodNode(minX + half, minZ, half, depth + 1);
    evalCdlodNode(minX, minZ + half, half, depth + 1);
    evalCdlodNode(minX + half, minZ + half, half, depth + 1);
    return;
  }

  const idx = activePatchCount++;
  if (depth > activeMaxDepth) activeMaxDepth = depth;
  instPatchRect.setXYZW(idx, minX, minZ, size, depth);
}

function updateCdlodQuadtree(): void {
  camera.updateMatrixWorld();
  _projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_projScreen);

  activePatchCount = 0;
  activeMaxDepth = 0;
  const halfSpan = state.span * 0.5;
  evalCdlodNode(-halfSpan, -halfSpan, state.span, 0);

  patchGeo.instanceCount = activePatchCount;
  instPatchRect.needsUpdate = true;
}

// --- Orbit / Pan / Zoom Camera ---
let yaw = 0.55;
let pitch = 0.68;
let dist = 820.0;
const target = new THREE.Vector3(0, 2.0, 0);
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
    pitch = Math.max(0.10, Math.min(1.48, pitch + dy * 0.006));
  }
});
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    dist = Math.max(6.0, Math.min(3400.0, dist * Math.exp(e.deltaY * 0.0012)));
  },
  { passive: false },
);

let macroQueued = false;
function scheduleMacroBake(): void {
  if (renderOnce) {
    rebuildMacroAndClimate();
    return;
  }
  if (macroQueued) return;
  macroQueued = true;
  requestAnimationFrame(() => {
    macroQueued = false;
    rebuildMacroAndClimate();
  });
}

function syncUniforms(rebakeMacro = false): void {
  uniforms.uSpan.value = state.span;
  uniforms.uContFrac.value = state.continentFrac;
  uniforms.uYoung.value = state.youngOrogen;
  uniforms.uOld.value = state.ancientFolds;
  uniforms.uPlat.value = state.plateauUplift;
  uniforms.uRift.value = state.riftDepth;
  uniforms.uShield.value = state.shieldGain;
  uniforms.uCaldera.value = state.calderaGain;
  uniforms.uImpact.value = state.impactGain;
  uniforms.uImpactScale.value = state.impactScale;
  uniforms.uPlanetAge.value = state.planetAge;
  uniforms.uSeaLevel.value = state.seaLevel;
  uniforms.uCoast.value = state.coastalTide;
  uniforms.uErosion.value = state.erosionStrength;
  uniforms.uStrata.value = state.strataStrength;
  const wRad = (state.windAzimDeg * Math.PI) / 180;
  uniforms.uWindDir.value.set(Math.cos(wRad), Math.sin(wRad));
  uniforms.uViewMode.value = state.viewMode === 'climate' ? 2 : state.viewMode === 'provinces' ? 1 : 0;
  uniforms.uShowSea.value = state.showSea ? 1.0 : 0.0;
  terrainMat.wireframe = state.wireframe;
  if (rebakeMacro) scheduleMacroBake();
}

function bindSlider(
  id: string,
  vId: string,
  get: () => number,
  set: (v: number) => void,
  fmt: (v: number) => string,
  rebake = true,
): void {
  const el = document.getElementById(id) as HTMLInputElement;
  const vEl = document.getElementById(vId) as HTMLSpanElement;
  el.value = String(get());
  vEl.textContent = fmt(get());
  el.addEventListener('input', () => {
    const v = parseFloat(el.value);
    set(v);
    vEl.textContent = fmt(v);
    syncUniforms(rebake);
  });
}

const scaleReadout = document.getElementById('cl-scale-readout') as HTMLSpanElement | null;

bindSlider('s-span', 'v-span', () => state.span, (v) => (state.span = Math.round(v)), (v) => `${(Math.round(v) * 10).toLocaleString()} km (${Math.round(v)}×${Math.round(v)})`);
bindSlider('s-cont', 'v-cont', () => state.continentFrac, (v) => (state.continentFrac = v), (v) => v.toFixed(2));
bindSlider('s-young', 'v-young', () => state.youngOrogen, (v) => (state.youngOrogen = v), (v) => v.toFixed(2));
bindSlider('s-old', 'v-old', () => state.ancientFolds, (v) => (state.ancientFolds = v), (v) => v.toFixed(2));
bindSlider('s-plat', 'v-plat', () => state.plateauUplift, (v) => (state.plateauUplift = v), (v) => v.toFixed(2));
bindSlider('s-rift', 'v-rift', () => state.riftDepth, (v) => (state.riftDepth = v), (v) => v.toFixed(2));
bindSlider('s-sea', 'v-sea', () => state.seaLevel, (v) => (state.seaLevel = v), (v) => `${v.toFixed(1)} km`);
bindSlider('s-shield', 'v-shield', () => state.shieldGain, (v) => (state.shieldGain = v), (v) => v.toFixed(2));
bindSlider('s-cald', 'v-cald', () => state.calderaGain, (v) => (state.calderaGain = v), (v) => v.toFixed(2));
bindSlider('s-imp', 'v-imp', () => state.impactGain, (v) => (state.impactGain = v), (v) => v.toFixed(2));
bindSlider('s-impscale', 'v-impscale', () => state.impactScale, (v) => (state.impactScale = v), (v) => v.toFixed(2));
bindSlider('s-wind', 'v-wind', () => state.windAzimDeg, (v) => (state.windAzimDeg = v), (v) => {
  const d = Math.round(v);
  const tag = Math.abs(d) <= 22 ? 'W→E' : Math.abs(d) >= 158 ? 'E→W' : d > 0 ? 'NW→SE' : 'SW→NE';
  return `${d}° (${tag})`;
});
bindSlider('s-shadow', 'v-shadow', () => state.rainShadow, (v) => (state.rainShadow = v), (v) => v.toFixed(2));
bindSlider('s-moist', 'v-moist', () => state.globalMoisture, (v) => (state.globalMoisture = v), (v) => v.toFixed(2));
bindSlider('s-chill', 'v-chill', () => state.polarChill, (v) => (state.polarChill = v), (v) => v.toFixed(2));
bindSlider('s-age', 'v-age', () => state.planetAge, (v) => (state.planetAge = v), (v) => v.toFixed(2));
bindSlider('s-river', 'v-river', () => state.riverCarve, (v) => (state.riverCarve = v), (v) => v.toFixed(2));
bindSlider('s-lake', 'v-lake', () => state.lakeFill, (v) => (state.lakeFill = v), (v) => v.toFixed(2));
bindSlider('s-coast', 'v-coast', () => state.coastalTide, (v) => (state.coastalTide = v), (v) => v.toFixed(2), false);
bindSlider('s-erode', 'v-erode', () => state.erosionStrength, (v) => (state.erosionStrength = v), (v) => v.toFixed(2), false);
bindSlider('s-strata', 'v-strata', () => state.strataStrength, (v) => (state.strataStrength = v), (v) => v.toFixed(2), false);

document.getElementById('b-seed')!.addEventListener('click', () => {
  state.seedOffset.set((Math.random() - 0.5) * 20000, (Math.random() - 0.5) * 20000);
  syncUniforms(true);
});

const viewBtns = Array.from(document.querySelectorAll('#cl-view-mode button')) as HTMLButtonElement[];
function setViewMode(mode: 'clay' | 'provinces' | 'climate'): void {
  state.viewMode = mode;
  viewBtns.forEach((b) => b.classList.toggle('active', b.dataset.vmode === mode));
  syncUniforms(false);
}
viewBtns.forEach((b) => b.addEventListener('click', () => setViewMode(b.dataset.vmode as 'clay' | 'provinces' | 'climate')));

const bSea = document.getElementById('b-sea') as HTMLButtonElement;
bSea.addEventListener('click', () => {
  state.showSea = !state.showSea;
  bSea.textContent = `SEA PLANE: ${state.showSea ? 'ON' : 'OFF'}`;
  bSea.classList.toggle('active', state.showSea);
  syncUniforms(false);
});

const bWire = document.getElementById('b-wire') as HTMLButtonElement;
bWire.addEventListener('click', () => {
  state.wireframe = !state.wireframe;
  bWire.classList.toggle('active', state.wireframe);
  syncUniforms(false);
});

if (urlParams.get('prov') === '1') setViewMode('provinces');
if (urlParams.get('view') === 'clay') setViewMode('clay');
if (urlParams.has('span')) {
  state.span = Math.max(100, Math.min(1000, Math.round(Number(urlParams.get('span')) || 500)));
  dist = 1.65 * state.span;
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
  updateCdlodQuadtree();
  updateDetailNormalCascade(false);
  if (scaleReadout) {
    const km = (state.span * 10).toLocaleString();
    const altKm = Math.round(camera.position.y * 10);
    scaleReadout.textContent = `${km} × ${km} KM · ALT ${altKm.toLocaleString()} KM · ${activePatchCount} PATCHES (D${activeMaxDepth}) · 1 DRAW CALL`;
  }
  renderer.render(scene, camera);
}

if (renderOnce) loop();
else requestAnimationFrame(loop);
