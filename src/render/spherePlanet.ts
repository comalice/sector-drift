/**
 * Sector Drift // 3D Sphere Planet Lab (Layers 1–6 on a Seamless Cube-Sphere!)
 *
 * Ports our entire 6-layer geological engine onto a true 3D sphere with:
 *   - ZERO pole pinching & ZERO equirectangular seams (pure 3D sphere-dir evaluation + 6-face WebGLCubeRenderTarget!)
 *   - Layer 1: 3D Spherical Tectonic Plates (Ocean, Shelf, Plains, Plateaus, Young Orogens, Ancient Folds, Rifts)
 *   - Layer 2: 3D Shield Volcanoes, Collapsed Calderas & True-Excavating Impact Basins with Per-Feature Age
 *   - Layer 3: Real 3-Cell Planetary Wind Bands (Trade Winds / Mid-Lat Westerlies / Polar Easterlies) + Rain-Shadow & Latitude Temp
 *   - Layer 4: Spherical Wet Lakes, Arid Salt Playas & Mountain Drainage Channels
 *   - Layer 5: Tidal Wave-Cut Shelves, Sea Cliffs, Turquoise Shoals & Sandy Barrier Bars
 *   - Layer 6: Tangent-Space Infinite-LOD wXcfWn Dendritic Erosion, Windblown Aeolian Sahara Dunes & Inland Strata
 *   - 1-Draw-Call Adaptive 6-Face Cube-Sphere CDLOD Quadtree with Strugar Continuous Vertex Morphing!
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const urlParams = new URLSearchParams(window.location.search);
const renderOnce = urlParams.get('once') === '1';

const app = document.getElementById('app')!;
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: renderOnce,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020408);

// Planet radius = 100 units (1 unit = ~63.7 km -> Earth-scale R = 6,370 km!)
const PLANET_R = 100.0;
const RELIEF_SCALE = 0.18;  // Realistic orbital silhouette (4x lower than before — smooth planetary limb!)
const NORMAL_RELIEF = 0.52; // Crisp raking sunlight on mountains & canyon walls without spiky horizon!

const camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.15, 2500);

const state = {
  planetRadiusEarths: 1.0, // 0.35 R⊕ (Mercury/Mars) -> 1.0 R⊕ (Earth) -> 1.8 R⊕ (Super-Earth)
  insolation: 1.0,         // 0.20x (Snowball) -> 1.00x (Earth) -> 2.40x (Scorched/Venus)
  rotationSpeed: 1.0,      // 0.15x (1 Hadley cell) -> 1.00x (3 bands) -> 3.00x (7 zonal bands)
  axialTiltDeg: 23.5,      // 0° (sharp poles) -> 23.5° (Earth) -> 65° (equatorial ice belt!)
  tectonicMobility: 1.0,   // 0.0 = Stagnant-Lid Mars Eggshell .. 1.0 = Mobile-Lid Earth Plates
  driftMyr: 0,             // 0 .. 500 Myr Wilson-Cycle Continental Drift (rotates plates around Euler poles!)
  contFrac: 0.54,
  mtnGain: 1.0,
  volcGain: 0.75,
  impactGain: 0.25, // Earth-realistic default (rare weathered scars; Mars/Scorched presets raise to 1.0+!)
  planetAge: 0.45,
  seaLevel: 0.0,
  globalMoist: 0.62,
  rainShadow: 0.9,
  polarChill: 0.55,
  coastTide: 0.9,
  erosion: 0.85,
  // Astrochemistry & Layer 7 Atmosphere/Clouds:
  mineralMode: 0,     // 0=Silicate/Iron (Earth/Mars/Venus), 1=Unoxidized (Moon), 2=Sulfuric (Io), 3=Cryo-Ice/Tholin (Europa)
  solventMode: 0,     // 0=H2O Water, 1=CH4 Methane (Titan), 2=Silicate Magma
  atmoDensity: 1.0,   // 0=Vacuum .. 1=Earth .. 3=Venus/Titan
  cloudCover: 0.52,   // 0..1 dynamic Coriolis-sheared cloud/haze deck
  atmoColor: new THREE.Color(0x4ba8ff),
  atmoSunset: new THREE.Color(0xff7238),
  cloudColor: new THREE.Color(0xf6f9ff),
  // Custom mineral tint multiplier (1,1,1 = standard preset; RANDOM CHEM shifts crustal chemistry!)
  chemBaseTint: new THREE.Color(0xffffff),
  chemAccentCol: new THREE.Color(0x162430),
  chemMix: 0.0, // 0 = standard archetype palette, 0.35..0.85 = exotic randomized mineral chemistry!
  sunAzimDeg: 35,
  seedNum: 1337,
  seed: new THREE.Vector3(17.3, -29.1, 41.7),
  viewMode: 'climate' as 'clay' | 'provinces' | 'climate',
  cinemaFx: true,
  wireframe: false,
  autoSpin: false,
};

// ============================================================================
// PLANET-SIZE-DRIVEN GREEDY FLOOD-FILL TECTONIC PLATES (64 Spherical Sub-Cells -> 2..22 Plates!)
//   1. Distribute 64 jittered Voronoi sub-cells over the unit sphere and build their adjacency graph.
//   2. Seed `activePlateCount` (2..22 based on planetRadius) with power-law growth budgets.
//   3. Run randomized greedy frontier flood-fill so sub-cells merge into organic, jagged,
//      interlocking plates (Pacific giants + Caribbean/Nazca minor plates) with realistic
//      zig-zag transform faults & curving subduction arcs — ZERO straight Voronoi lines!
// ============================================================================
const MAX_PLATES = 24;
const SUB_CELLS = 64;
const baseSubDirs: THREE.Vector3[] = Array.from({ length: SUB_CELLS }, () => new THREE.Vector3(0, 1, 0));
const baseSubOwner = new Int32Array(SUB_CELLS);
const plateEulerAxis: THREE.Vector3[] = Array.from({ length: MAX_PLATES }, () => new THREE.Vector3(0, 1, 0));
const plateEulerSpeed = new Float32Array(MAX_PLATES);
const subPosArr: THREE.Vector4[] = Array.from({ length: SUB_CELLS }, () => new THREE.Vector4(0, 1, 0, 0)); // xyz=dir, w=plateId
const plateVelArr: THREE.Vector4[] = Array.from({ length: MAX_PLATES }, () => new THREE.Vector4(0, 0, 0, 0.5)); // xyz=vel, w=buoyancy
const plateCentArr: THREE.Vector3[] = Array.from({ length: MAX_PLATES }, () => new THREE.Vector3(0, 1, 0));
let activePlateCount = 9;

function computePlateCount(radiusEarths: number): number {
  return Math.max(2, Math.min(MAX_PLATES, Math.round(9.0 * Math.pow(radiusEarths, 1.55))));
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rebuildPlates(): void {
  activePlateCount = computePlateCount(state.planetRadiusEarths);
  const rand = mulberry32(state.seedNum);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  // 1. Place 64 jittered Fibonacci-sphere sub-cells
  const dirs: THREE.Vector3[] = [];
  for (let i = 0; i < SUB_CELLS; i++) {
    const t = (i + 0.5) / SUB_CELLS;
    const y = 1 - 2 * t;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const th = i * goldenAngle + (rand() - 0.5) * 0.65;
    const v = new THREE.Vector3(
      r * Math.cos(th) + (rand() - 0.5) * 0.24,
      y + (rand() - 0.5) * 0.24,
      r * Math.sin(th) + (rand() - 0.5) * 0.24,
    ).normalize();
    dirs.push(v);
  }

  // 2. Build k=6 nearest-neighbor spherical adjacency graph
  const adj: number[][] = Array.from({ length: SUB_CELLS }, () => []);
  for (let i = 0; i < SUB_CELLS; i++) {
    const dists: Array<{ j: number; dot: number }> = [];
    for (let j = 0; j < SUB_CELLS; j++) {
      if (i !== j) dists.push({ j, dot: dirs[i].dot(dirs[j]) });
    }
    dists.sort((a, b) => b.dot - a.dot);
    for (let k = 0; k < 6; k++) adj[i].push(dists[k].j);
  }

  // 3. Pick well-spaced root sub-cells for each plate + power-law growth priority
  const owner = new Int32Array(SUB_CELLS).fill(-1);
  const frontiers: number[][] = Array.from({ length: activePlateCount }, () => []);
  const growthBias: number[] = [];

  // Farthest-point seeding so plates cover the globe cleanly
  const roots: number[] = [Math.floor(rand() * SUB_CELLS)];
  while (roots.length < activePlateCount) {
    let bestIdx = 0;
    let bestMinDot = 2;
    for (let i = 0; i < SUB_CELLS; i++) {
      if (roots.includes(i)) continue;
      let maxDot = -2;
      for (const rIdx of roots) maxDot = Math.max(maxDot, dirs[i].dot(dirs[rIdx]));
      const jittered = maxDot + (rand() - 0.5) * 0.12;
      if (jittered < bestMinDot) { bestMinDot = jittered; bestIdx = i; }
    }
    roots.push(bestIdx);
  }

  for (let p = 0; p < activePlateCount; p++) {
    const root = roots[p];
    owner[root] = p;
    frontiers[p].push(...adj[root]);
    // Power-law plate size growth rates (first ~30% grow into Pacific/Eurasian giants!)
    const frac = p / Math.max(1, activePlateCount);
    growthBias.push(frac < 0.30 ? 3.2 + rand() * 2.0 : frac < 0.68 ? 1.1 + rand() * 0.9 : 0.35 + rand() * 0.45);

    // Random tangent drift velocity, 3D Euler rotation pole & continental buoyancy per plate
    const rawV = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5);
    rawV.addScaledVector(dirs[root], -rawV.dot(dirs[root])).normalize().multiplyScalar(0.35 + rand() * 0.65);
    plateVelArr[p].set(rawV.x, rawV.y, rawV.z, rand());
    plateEulerAxis[p].crossVectors(dirs[root], rawV).normalize();
    if (plateEulerAxis[p].lengthSq() < 0.01) plateEulerAxis[p].set(0, 1, 0);
    plateEulerSpeed[p] = rawV.length() * (0.65 + rand() * 0.7);
  }

  // 4. Randomized Greedy Flood-Fill until all 64 sub-cells are claimed!
  let claimed = activePlateCount;
  let guard = 0;
  while (claimed < SUB_CELLS && guard++ < 4000) {
    // Pick a plate weighted by its power-law growthBias
    let totalW = 0;
    for (let p = 0; p < activePlateCount; p++) {
      if (frontiers[p].length > 0) totalW += growthBias[p];
    }
    if (totalW <= 0) break;
    let pick = rand() * totalW;
    let chosenP = 0;
    for (let p = 0; p < activePlateCount; p++) {
      if (frontiers[p].length === 0) continue;
      pick -= growthBias[p];
      if (pick <= 0) { chosenP = p; break; }
    }

    const fr = frontiers[chosenP];
    const fi = Math.floor(rand() * fr.length);
    const cand = fr[fi];
    fr.splice(fi, 1);
    if (owner[cand] !== -1) continue;

    owner[cand] = chosenP;
    claimed++;
    for (const nb of adj[cand]) {
      if (owner[nb] === -1) fr.push(nb);
    }
  }

  for (let i = 0; i < SUB_CELLS; i++) {
    if (owner[i] === -1) owner[i] = 0;
    baseSubDirs[i].copy(dirs[i]);
    baseSubOwner[i] = owner[i];
  }
  applyContinentalDrift();
}

const _driftQuat = new THREE.Quaternion();
const _driftVec = new THREE.Vector3();
function applyContinentalDrift(): void {
  const driftRad = (state.driftMyr / 500.0) * Math.PI * 1.45 * state.tectonicMobility;
  for (let p = 0; p < MAX_PLATES; p++) plateCentArr[p].set(0, 0, 0);
  for (let i = 0; i < SUB_CELLS; i++) {
    const p = baseSubOwner[i];
    _driftVec.copy(baseSubDirs[i]);
    if (driftRad > 1e-4) {
      _driftQuat.setFromAxisAngle(plateEulerAxis[p], driftRad * plateEulerSpeed[p]);
      _driftVec.applyQuaternion(_driftQuat).normalize();
    }
    subPosArr[i].set(_driftVec.x, _driftVec.y, _driftVec.z, p);
    plateCentArr[p].add(_driftVec);
  }
  for (let p = 0; p < MAX_PLATES; p++) {
    if (plateCentArr[p].lengthSq() > 1e-4) plateCentArr[p].normalize();
    else plateCentArr[p].set(0, 1, 0);
  }
}
rebuildPlates();

// Crisp background starfield
{
  const starCount = 2400;
  const pos = new Float32Array(starCount * 3);
  const col = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const u = Math.random() * 2 - 1;
    const th = Math.random() * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    const dist = 900 + Math.random() * 500;
    pos[i * 3] = r * Math.cos(th) * dist;
    pos[i * 3 + 1] = u * dist;
    pos[i * 3 + 2] = r * Math.sin(th) * dist;
    const b = 0.45 + Math.pow(Math.random(), 2.2) * 0.55;
    col[i * 3] = b * (0.9 + 0.1 * Math.random());
    col[i * 3 + 1] = b * (0.92 + 0.08 * Math.random());
    col[i * 3 + 2] = b;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  scene.add(new THREE.Points(geo, new THREE.PointsMaterial({ size: 1.5, vertexColors: true, sizeAttenuation: false })));
}

// ============================================================================
// SHARED 3D SPHERICAL GEOLOGY GLSL (Layers 1 + 2 on Unit Sphere s = normalize(pos))
//   Zero pole pinching, zero seams!
// ============================================================================
const SPHERE_GEO_GLSL = /* glsl */ `
const float PI = 3.14159265359;
const float TAU = 6.28318530718;

float clamp01(float x) { return clamp(x, 0.0, 1.0); }

float hash31(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
}

vec3 hash33(vec3 p) {
    p = vec3(
        dot(p, vec3(127.1, 311.7, 74.7)),
        dot(p, vec3(269.5, 183.3, 246.1)),
        dot(p, vec3(113.5, 271.9, 124.6))
    );
    return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}

float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = dot(hash33(i + vec3(0,0,0)), f - vec3(0,0,0));
    float n100 = dot(hash33(i + vec3(1,0,0)), f - vec3(1,0,0));
    float n010 = dot(hash33(i + vec3(0,1,0)), f - vec3(0,1,0));
    float n110 = dot(hash33(i + vec3(1,1,0)), f - vec3(1,1,0));
    float n001 = dot(hash33(i + vec3(0,0,1)), f - vec3(0,0,1));
    float n101 = dot(hash33(i + vec3(1,0,1)), f - vec3(1,0,1));
    float n011 = dot(hash33(i + vec3(0,1,1)), f - vec3(0,1,1));
    float n111 = dot(hash33(i + vec3(1,1,1)), f - vec3(1,1,1));
    return mix(
        mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
        mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
        u.z
    );
}

float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
        v += a * noise3(p);
        p = p * 2.03 + vec3(11.3, -7.1, 5.7);
        a *= 0.5;
    }
    return v;
}

float ridged3(vec3 p) {
    float v = 0.0;
    float a = 0.55;
    for (int i = 0; i < 4; i++) {
        float n = 1.0 - abs(noise3(p));
        v += a * n * n;
        p = p * 2.07 + vec3(-6.4, 9.1, -4.3);
        a *= 0.48;
    }
    return v;
}

struct SphereCrust {
    float height;      // Elevation in km (-4.5 .. +6.8)
    float shelfMask;
    float plainMask;
    float plateauMask;
    float youngMask;
    float ancientMask;
    float riftMask;
    float volcanoMask;
    float impactMask;
    float featureAge;
};

// Layer 2A: Earth-Scale 3D Spherical Shield Volcanoes & Collapsed Calderas (3x tighter angular scale!)
vec3 evalSphereVolcanism(vec3 s, vec3 seed, float volcGain, float planetAge) {
    if (volcGain < 0.002) return vec3(0.0);
    float hDelta = 0.0;
    float vMask = 0.0;
    float vAgeAcc = 0.0;

    float freq = 14.5; // ~3x denser Earth-scale volcanic provinces (50-180 km shields & calderas!)
    vec3 q = s * freq + seed * 0.13;
    vec3 ip = floor(q);
    vec3 fp = fract(q);

    for (int k = -1; k <= 1; k++) {
        for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
                vec3 g = vec3(float(i), float(j), float(k));
                vec3 cid = ip + g;
                float spawn = hash31(cid + vec3(13.7, 51.2, 8.9));
                if (spawn < 0.86) continue;

                vec3 center = g + 0.5 + hash33(cid + vec3(4.1, 19.3, 73.2)) * 0.34;
                vec3 dVec = (fp - center) / freq;
                float r = length(dVec);
                if (r > 0.068) continue;

                bool isCaldera = (spawn > 0.93);
                float rSize = hash31(cid + vec3(7.3, 12.1, 3.4));
                float rHeight = hash31(cid + vec3(61.9, 28.4, 15.1));
                float vAge = clamp01(hash31(cid + vec3(88.3, 44.1, 9.7)) * 0.72 + planetAge * 0.52 - 0.14);
                float fresh = 1.0 - vAge * 0.55;

                float R = (isCaldera ? (0.008 + rSize * 0.014) : (0.011 + pow(rSize, 1.35) * 0.022)) * (1.0 + vAge * 0.20);
                float radialVar = 1.0 + 0.14 * fbm3(s * (2.5 / R) + cid);
                float rn = (r * radialVar) / R;

                if (!isCaldera && rn < 1.85) {
                    float H = (0.9 + rHeight * 1.9) * fresh;
                    float dome = exp(-rn * rn * mix(1.1, 2.2, fresh)) * H;
                    float pit = exp(-rn * rn * 30.0) * H * 0.14 * fresh;
                    hDelta += (dome - pit) * volcGain;
                    float m = clamp01(exp(-rn * rn * 2.4) * 1.2 * volcGain);
                    vMask = max(vMask, m);
                    if (m > 0.05) vAgeAcc = max(vAgeAcc, vAge);
                } else if (isCaldera && rn < 2.2) {
                    float H = (0.7 + rHeight * 1.4) * fresh;
                    float apD = max(0.0, rn - 0.80);
                    float apron = exp(-(apD * apD) * 1.8) * H * 0.65;
                    float rmD = (rn - 0.92) * mix(1.8, 3.4, fresh);
                    float rim = exp(-(rmD * rmD)) * H * 0.26;
                    float pit = smoothstep(0.96, 0.52, rn) * H * 0.62;
                    float dome = exp(-rn * rn * 18.0) * H * 0.16;
                    hDelta += (apron + rim - pit + dome) * volcGain;
                    float m = clamp01(smoothstep(1.5, 0.75, rn) * volcGain);
                    vMask = max(vMask, m);
                    if (m > 0.05) vAgeAcc = max(vAgeAcc, vAge);
                }
            }
        }
    }
    return vec3(hDelta, vMask, vAgeAcc);
}

// Layer 2B: Earth-Scale 3D Spherical True-Excavating Impact Basins (3x tighter angular scale!)
vec4 applySphereImpacts(vec3 s, vec3 seed, float currentH, float impactGain, float planetAge) {
    if (impactGain < 0.002) return vec4(currentH, 0.0, 0.0, 0.0);
    float h = currentH;
    float iMask = 0.0;
    float iAgeAcc = 0.0;

    for (int tier = 0; tier < 2; tier++) {
        float freq = (tier == 0) ? 6.2 : 16.5;
        vec3 shift = (tier == 0) ? vec3(19.3, -42.1, 11.7) : vec3(-31.4, 18.9, -22.3);
        vec3 q = s * freq + seed * 0.17 + shift;
        vec3 ip = floor(q);
        vec3 fp = fract(q);

        for (int k = -1; k <= 1; k++) {
            for (int j = -1; j <= 1; j++) {
                for (int i = -1; i <= 1; i++) {
                    vec3 g = vec3(float(i), float(j), float(k));
                    vec3 cid = ip + g;
                    float prob = hash31(cid + shift);
                    // Real solar-system power-law rarity:
                    //   Tier 0 (Hellas / Chicxulub mega-basins): RARE (2-4 per planet!)
                    //   Tier 1 (regional craters): ~4x more common
                    float thresh = (tier == 0) ? 0.962 : 0.915;
                    if (prob < thresh) continue;

                    vec3 center = g + 0.5 + hash33(cid + vec3(51.1, 14.3, 27.9)) * 0.34;
                    vec3 dVec = (fp - center) / freq;
                    float r = length(dVec);

                    float rSize = hash31(cid + vec3(8.1, 9.2, 4.7));
                    float rAge = clamp01(hash31(cid + vec3(77.3, 15.8, 31.2)) * 0.72 + planetAge * 0.52 - 0.14);
                    float rMorph = hash31(cid + vec3(29.6, 83.2, 6.1));
                    float rDepth = hash31(cid + vec3(53.4, 41.9, 12.8));

                    float baseR = (tier == 0)
                        ? (0.016 + pow(rSize, 1.9) * 0.036)
                        : (0.0045 + pow(rSize, 1.7) * 0.0095);
                    if (r > baseR * 2.1) continue;

                    float rimWarp = 1.0 + (0.04 + 0.06 * rAge) * fbm3(s * (2.2 / baseR) + cid);
                    float rn = (r * rimWarp) / baseR;

                    // Understated NASA/ESA orbital crater profile (subtle circular pockmarks, zero cartoon donuts!)
                    float fresh = 1.0 - rAge * 0.65;
                    float depthAmp = clamp(baseR * 6.2, 0.08, 0.62) * (0.60 + 0.50 * rDepth) * fresh * impactGain;

                    float excavate = smoothstep(1.06, 0.54 + 0.16 * rMorph, rn) * clamp01(impactGain);
                    float bowlFloorH = h - depthAmp * (0.65 + 0.35 * smoothstep(1.0, 0.0, rn));
                    h = mix(h, bowlFloorH, excavate);

                    float rimSharp = mix(2.4, 1.3, rAge);
                    float rRimD = (rn - 1.06) * rimSharp;
                    float rim = exp(-(rRimD * rRimD)) * depthAmp * (0.11 + 0.10 * fresh);
                    float apron = smoothstep(2.10, 1.08, rn) * smoothstep(0.90, 1.10, rn) * depthAmp * 0.07 * fresh;
                    float rOutD = (rn - (1.42 + 0.18 * rMorph)) * (2.6 + 1.1 * fresh);
                    float outerRing = (tier == 0 && rMorph > 0.55)
                        ? exp(-(rOutD * rOutD)) * depthAmp * 0.05 * fresh
                        : 0.0;
                    float interior = 0.0;
                    if (rMorph < 0.35) {
                        interior = exp(-rn * rn * 18.0) * depthAmp * 0.12 * fresh;
                    } else if (rMorph < 0.62 && tier == 0) {
                        float intD = (rn - 0.44) * 6.0;
                        interior = exp(-(intD * intD)) * depthAmp * 0.08 * fresh;
                    }

                    h += rim + apron + outerRing + interior;
                    float m = clamp01(smoothstep(1.45, 0.85, rn) * impactGain * (0.65 + 0.35 * fresh));
                    iMask = max(iMask, m);
                    if (m > 0.05) iAgeAcc = max(iAgeAcc, rAge);
                }
            }
        }
    }
    return vec4(h, iMask, 0.0, iAgeAcc);
}

// Combined 3D Spherical Layers 1 + 2 Evaluation
//   Uses 64-Sub-Cell Greedy Flood-Fill Plates (internal sub-cell seams dissolve -> jagged,
//   winding, interlocking continents & curving subduction arcs with ZERO straight Voronoi lines!)
SphereCrust evalSphereCrust(
    vec3 s,
    vec3 seed,
    vec4 subPos[${SUB_CELLS}],
    vec4 plateVel[${MAX_PLATES}],
    vec3 plateCent[${MAX_PLATES}],
    float planetRad,
    float mobility,
    float contFrac,
    float mtnGain,
    float volcGain,
    float impactGain,
    float planetAge
) {
    // 3-Scale Cascaded Fractal Fault Warp:
    //   Breaks every sub-cell Voronoi chord into fractal zig-zagging transform faults & curving subduction arcs!
    vec3 wMacro = vec3(
        fbm3(s * 2.6 + seed * 0.11),
        fbm3(s * 2.6 + seed * 0.11 + vec3(5.2, 1.3, -4.1)),
        fbm3(s * 2.6 + seed * 0.11 + vec3(-3.7, 6.4, 2.8))
    ) * 0.28;
    vec3 s1 = normalize(s + wMacro);
    vec3 wMeso = vec3(
        fbm3(s1 * 7.8 + seed * 0.23),
        fbm3(s1 * 7.8 + seed * 0.23 + vec3(-4.1, 8.7, 2.3)),
        fbm3(s1 * 7.8 + seed * 0.23 + vec3(6.9, -2.4, -5.8))
    ) * 0.105;
    vec3 s2 = normalize(s1 + wMeso);
    vec3 wMicro = vec3(
        noise3(s2 * 19.0 + seed * 0.37),
        noise3(s2 * 19.0 + seed * 0.37 + vec3(3.1, -7.2, 4.9)),
        noise3(s2 * 19.0 + seed * 0.37 + vec3(-8.4, 1.9, 6.2))
    ) * 0.032;
    vec3 sw = normalize(s2 + wMicro);

    // Pass 1: Find max dot score (for numerically stable C-infinity Softmax across all 64 sub-cells!)
    float maxDot = -1e9;
    int ownPlate = 0;
    for (int i = 0; i < ${SUB_CELLS}; i++) {
        float sc = dot(sw, subPos[i].xyz);
        if (sc > maxDot) {
            maxDot = sc;
            ownPlate = int(subPos[i].w + 0.5);
        }
    }

    // Pass 2: C-infinity Softmax blend across ALL 64 sub-cells (ZERO hard argmax jumps at triple junctions
    //   or medial axes -> 100% mathematically impossible to ever create a 1-pixel staircase cliff!)
    float kSharp = 24.0;
    float wTotal = 0.0;
    float wSame = 0.0;
    float wForeign = 0.0;
    float contAccum = 0.0;
    float convAccum = 0.0;

    vec4 ownV = plateVel[ownPlate];
    vec3 ownC = plateCent[ownPlate];

    float thresh = 1.0 - contFrac;
    for (int i = 0; i < ${SUB_CELLS}; i++) {
        float w = exp((dot(sw, subPos[i].xyz) - maxDot) * kSharp);
        int pid = int(subPos[i].w + 0.5);
        vec4 pv = plateVel[pid];
        vec3 pc = plateCent[pid];
        float pCont = smoothstep(thresh - 0.11, thresh + 0.11, pv.w);
        contAccum += w * pCont;
        wTotal += w;
        if (pid == ownPlate) {
            wSame += w;
        } else {
            wForeign += w;
            vec3 dir = normalize(pc - ownC + 1e-4);
            convAccum += w * dot(ownV.xyz - pv.xyz, dir);
        }
    }

    // Smoothly blended continental buoyancy (0..1) and boundary proximity (0 inside plate -> 1 on seam!)
    float plateCont = contAccum / max(wTotal, 1e-4);
    float foreignFrac = wForeign / max(wTotal, 1e-4); // 0.0 deep inside plate .. 0.5 right on a seam!
    float boundaryBand = smoothstep(0.02, 0.46, foreignFrac);
    float conv = (wForeign > 1e-4) ? (convAccum / wForeign) : 0.0;

    // In Stagnant-Lid regime (mobility -> 0, Mars), hemispheric crustal dichotomy dominates over mobile plates!
    float hemiDichot = smoothstep(-0.35, 0.45, fbm3(s * 1.45 + seed * 0.09) + (contFrac - 0.5) * 0.8);
    float contBase = mix(hemiDichot, plateCont, mobility);

    // Finer Earth-scale coastal peninsulas, archipelagos & tighter Andes/Himalaya mountain arcs!
    float coastNoise = fbm3(s * 6.5 + seed * 0.19) * 0.22 + fbm3(s * 18.0 + seed * 0.23) * 0.085;
    float landRaw = contBase + coastNoise;
    float landMask = smoothstep(0.44, 0.58, landRaw);
    float shelfMask = smoothstep(0.28, 0.52, landRaw) * (1.0 - landMask);

    // Smooth plate convergence / divergence at boundary (ZERO discontinuities!)
    float youngMask = clamp01(smoothstep(0.05, 0.58, conv) * boundaryBand * (0.35 + 0.65 * landMask) * mobility);
    float riftMask  = clamp01(smoothstep(-0.05, -0.58, conv) * boundaryBand * landMask * mobility);

    // Stagnant-Lid Valles Marineris-style BRANCHING Chaos-Terrain Rift Canyon at a seed-randomized 3D orientation!
    vec3 riftNormal = normalize(hash33(seed * 0.13 + vec3(7.1, -3.4, 9.2)) + vec3(0.01, 0.02, -0.01));
    vec3 riftRef = abs(riftNormal.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 riftCenter = normalize(cross(riftNormal, riftRef));
    float crackDist = dot(s, riftNormal) + fbm3(s * 3.8 + seed * 0.2) * 0.14 + fbm3(s * 12.0) * 0.032;
    float crackSpan = smoothstep(0.18, 0.62, dot(s, riftCenter));
    float mcD = crackDist / 0.022;
    float mainChasm = exp(-(mcD * mcD)) * crackSpan;
    float branchNoise = ridged3(s * 16.0 + riftNormal * (crackDist * 8.0));
    float scD = crackDist / 0.085;
    float sideChasm = exp(-(scD * scD)) * smoothstep(0.56, 0.88, branchNoise) * crackSpan * 0.75;
    float marinerisCrack = (1.0 - mobility) * clamp01(mainChasm + sideChasm) * landMask;
    riftMask = clamp01(riftMask + marinerisCrack);

    // Ancient parallel fold belts (Appalachians) & Uplifted Plateaus
    float foldZone = smoothstep(0.50, 0.72, fbm3(s * 4.8 + seed * 0.29) * 0.5 + 0.5) * landMask * (1.0 - youngMask);
    float foldStripes = sin(dot(s, normalize(vec3(0.6, 0.4, -0.7))) * 88.0 + fbm3(s * 12.0) * 4.2) * 0.5 + 0.5;
    float ancientMask = clamp01(foldZone * (0.35 + 0.65 * foldStripes) * (0.3 + 0.7 * mobility));

    float platField = fbm3(s * 5.8 + seed * 0.37) * 0.5 + 0.5;
    float plateauMask = landMask * smoothstep(0.58, 0.68, platField) * (1.0 - clamp01(youngMask * 1.2 + riftMask * 1.3));

    // Gravity scaling: smaller worlds (Mars) support taller peaks; Super-Earths compress peaks broader/lower!
    float gravRelief = clamp(1.0 / pow(planetRad, 0.55), 0.62, 1.65);

    float oceanH = -3.8 + fbm3(s * 8.0 + seed * 0.1) * 0.55;
    float shelfH = -0.35 + fbm3(s * 14.0 + seed * 0.2) * 0.18;
    float plainH = 0.28 + fbm3(s * 11.5 + seed * 0.3) * 0.24;

    float h = mix(oceanH, shelfH, shelfMask);
    h = mix(h, plainH, landMask);

    float mtnAgeRelax = 1.0 - planetAge * 0.28;
    float youngH = youngMask * (1.8 + ridged3(s * 24.0 + seed * 0.13) * 4.2) * mtnGain * mtnAgeRelax * gravRelief;
    float ancientH = ancientMask * (0.55 + ridged3(s * 19.0 + seed * 0.21) * 1.35) * mtnGain * (1.0 - planetAge * 0.35) * gravRelief;
    float plateauH = plateauMask * (1.85 + fbm3(s * 14.0 + seed * 0.15) * 0.18) * mtnGain * gravRelief;
    float riftH = -riftMask * (2.1 + fbm3(s * 22.0) * 0.35) * mtnGain * gravRelief;
    h += youngH + ancientH + plateauH + riftH;

    // Layer 2: Volcanism (gently boosted on stagnant-lid worlds without extreme 2.2x spikes!) & True-Excavating Impacts
    float volcBoost = mix(1.18, 1.0, mobility) * clamp(gravRelief, 0.8, 1.2);
    vec3 volc = evalSphereVolcanism(s, seed, volcGain * volcBoost, planetAge);
    h += volc.x;
    // On mobile-lid Earth, young subducted ocean floors preserve fewer ancient impacts than ancient continents!
    float crustImpactPreservation = mix(1.0, 0.32 + 0.68 * landMask, mobility);
    vec4 imp = applySphereImpacts(s, seed, h, impactGain * crustImpactPreservation, planetAge);
    h = imp.x;

    float baseAge = clamp01(0.45 + 0.35 * ancientMask - 0.30 * youngMask + (planetAge - 0.45) * 0.6);
    float fAge = mix(baseAge, volc.z, clamp01(volc.y));
    fAge = mix(fAge, imp.w, clamp01(imp.y));

    SphereCrust outC;
    outC.height = h;
    outC.shelfMask = shelfMask;
    outC.plainMask = landMask * (1.0 - clamp01(plateauMask + youngMask + ancientMask + riftMask));
    outC.plateauMask = plateauMask;
    outC.youngMask = youngMask;
    outC.ancientMask = ancientMask;
    outC.riftMask = riftMask;
    outC.volcanoMask = volc.y;
    outC.impactMask = imp.y;
    outC.featureAge = fAge;
    return outC;
}

// 3-Cell Planetary Prevailing Wind Vector on Unit Sphere (Trade Winds / Westerlies / Polar Easterlies!)
vec3 evalPlanetaryWind(vec3 s) {
    // Eastward tangent vector on sphere
    vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), s + vec3(1e-4, 0.0, 1e-4)));
    float absLat = abs(s.y); // sin(|latitude|): 0=equator, 0.5=30°, 0.866=60°, 1=pole
    // Equatorial Trades (E->W: -1) -> Mid-Lat Westerlies (W->E: +1) -> Polar Easterlies (E->W: -1)
    float wSign = -1.0 + 2.0 * smoothstep(0.42, 0.56, absLat) - 2.0 * smoothstep(0.80, 0.90, absLat);
    return east * wSign;
}
`;

// ============================================================================
// LAYER 6 GLSL: Tangent-Space Infinite-LOD wXcfWn Erosion & Aeolian Dunes
// ============================================================================
const SPHERE_L6_GLSL = /* glsl */ `
vec2 hashW(vec2 x) {
    vec2 k = vec2(0.3183099, 0.3678794);
    x = x * k + k.yx;
    return -1.0 + 2.0 * fract(16.0 * k * fract(x.x * x.y * (x.x + x.y)));
}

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

// Triplanar-safe local tangent coordinates on the sphere (zero seam across cube faces!)
vec4 evalSphereErosion(
    vec2 uv2,
    vec2 slopeGrad,
    float pixelSize,
    float fadeTarget,
    float strength,
    float ridgeMap
) {
    if (strength < 0.002 || fadeTarget < 0.002) return vec4(0.0);
    float slopeMag = length(slopeGrad);
    float steepFactor = smoothstep(0.025, 0.24, slopeMag);
    float slopeMask = mix(0.35, 1.0, steepFactor);

    vec2 effGrad = slopeGrad + vec2(0.04, 0.025) * (1.0 - steepFactor);
    vec2 baseDir = effGrad / max(length(effGrad), 1e-4);
    vec2 curGrad = effGrad;

    float freq = 14.0;
    float amp = 1.0;
    float height = 0.0;
    vec2 grad = vec2(0.0);
    float ridgeAcc = 0.0;
    float effRidgeMap = mix(ridgeMap * 0.25, ridgeMap, steepFactor);

    for (int oct = 0; oct < 8; oct++) {
        float waveLen = 1.0 / freq;
        float lodFade = smoothstep(pixelSize * 1.9, pixelSize * 5.2, waveLen);
        if (lodFade < 0.005) break;

        vec2 dir = normalize(mix(baseDir, curGrad / max(length(curGrad), 1e-4), 0.55));
        vec4 ph = PhacelleNoise(uv2 * (freq * 0.72), dir, 1.38, 0.25, 0.65);
        float w = ph.x;
        float ridge = mix(w, 1.0 - abs(w) * 2.0, effRidgeMap);
        float dRidge = -ph.y;

        float octW = amp * lodFade;
        height += ridge * octW;
        vec2 octGrad = ph.zw * (dRidge * octW * mix(0.0045, 0.0085, steepFactor));
        grad += octGrad;
        curGrad += octGrad * 18.0;
        ridgeAcc += max(0.0, ridge) * octW;

        freq *= 2.08;
        amp *= 0.56;
    }
    float gain = strength * slopeMask * fadeTarget;
    return vec4(height * gain, grad.x * gain, grad.y * gain, clamp01(ridgeAcc * 0.75));
}
`;

// ============================================================================
// FAST 2-PASS SEAMLESS CUBEMAP BAKER (< 15 ms on potato GPU — ZERO giant loops!)
//   Pass 1 (geoCubeRT, 384x384x6): Evaluates evalSphereCrust ONCE per texel!
//     R = packedHeight, G = packedAge, B = provinceBits, A = volcano/impact mask
//   Pass 2 (climCubeRT, 128x128x6): Reads ONLY cheap textureCube(uGeoCube) taps!
//     R = basinDepth (lakes/playas), G = groundMoist (3-band wind rain-shadow), B = temp, A = 1
// ============================================================================
const GEO_CUBE_RES = urlParams.get('q') === 'fast' ? 128 : 512;
const geoCubeRT = new THREE.WebGLCubeRenderTarget(GEO_CUBE_RES, {
  minFilter: THREE.LinearMipmapLinearFilter,
  magFilter: THREE.LinearFilter,
  generateMipmaps: true,
  type: THREE.UnsignedByteType,
});
const geoBakeCamera = new THREE.CubeCamera(0.1, 10, geoCubeRT);

const CLIM_CUBE_RES = 128;
const climCubeRT = new THREE.WebGLCubeRenderTarget(CLIM_CUBE_RES, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  generateMipmaps: false,
  type: THREE.UnsignedByteType,
});
const climBakeCamera = new THREE.CubeCamera(0.1, 10, climCubeRT);

// LAYER 7: 1-Shot 512x512x6 Perlin-Worley Cloud Cubemap (Guerrilla/Nubis-style!)
//   R = billowing Perlin-Worley cumulus/storm fronts
//   G = high-altitude wind-sheared wispy cirrus veil
//   B = convective anvil height (for 3D parallax & crisp Sun self-shadowing!)
//   Baked ONCE on seed/rotation change -> 60 FPS live + FREE cast cloud shadows on terrain!
const CLOUD_CUBE_RES = urlParams.get('q') === 'fast' ? 128 : 512;
const cloudCubeRT = new THREE.WebGLCubeRenderTarget(CLOUD_CUBE_RES, {
  // CRITICAL: disable mipmaps so divergent raymarch loops (break) NEVER trigger bogus
  // 2x2-quad dFdx/dFdy mip-level jumps to solid-white coarse mips along cloud borders!
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  generateMipmaps: false,
  type: THREE.UnsignedByteType,
});
const cloudBakeCamera = new THREE.CubeCamera(0.1, 10, cloudCubeRT);

const geoBakeUniforms = {
  uSeed: { value: state.seed },
  uSubPos: { value: subPosArr },
  uPlateVel: { value: plateVelArr },
  uPlateCent: { value: plateCentArr },
  uPlanetRad: { value: state.planetRadiusEarths },
  uMobility: { value: state.tectonicMobility },
  uContFrac: { value: state.contFrac },
  uMtnGain: { value: state.mtnGain },
  uVolcGain: { value: state.volcGain },
  uImpactGain: { value: state.impactGain },
  uPlanetAge: { value: state.planetAge },
};

const geoBakeScene = new THREE.Scene();
geoBakeScene.add(
  new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: geoBakeUniforms,
      vertexShader: `
        varying vec3 vDir;
        void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec3 uSeed;
        uniform vec4 uSubPos[${SUB_CELLS}];
        uniform vec4 uPlateVel[${MAX_PLATES}];
        uniform vec3 uPlateCent[${MAX_PLATES}];
        uniform float uPlanetRad;
        uniform float uMobility;
        uniform float uContFrac;
        uniform float uMtnGain;
        uniform float uVolcGain;
        uniform float uImpactGain;
        uniform float uPlanetAge;
        varying vec3 vDir;
        ${SPHERE_GEO_GLSL}

        void main() {
          vec3 s = normalize(vDir);
          SphereCrust c = evalSphereCrust(s, uSeed, uSubPos, uPlateVel, uPlateCent, uPlanetRad, uMobility, uContFrac, uMtnGain, uVolcGain, uImpactGain, uPlanetAge);
          float hPacked = clamp01((c.height + 8.0) / 18.0);
          // Pack province tint/flags compactly so live fragment shader needs ZERO heavy 3D Voronoi loops!
          float provCode = 0.0;
          if (c.impactMask > 0.35) provCode = 0.95;
          else if (c.volcanoMask > 0.35) provCode = 0.80;
          else if (c.riftMask > 0.35) provCode = 0.65;
          else if (c.youngMask > 0.35) provCode = 0.50;
          else if (c.ancientMask > 0.35) provCode = 0.35;
          else if (c.plateauMask > 0.35) provCode = 0.20;
          else if (c.shelfMask > 0.35) provCode = 0.08;
          gl_FragColor = vec4(hPacked, c.featureAge, provCode, clamp01(c.plainMask + c.shelfMask * 0.5));
        }
      `,
    }),
  ),
);

const climBakeUniforms = {
  uGeoCube: { value: geoCubeRT.texture },
  uSeaLevel: { value: state.seaLevel },
  uGlobalMoist: { value: state.globalMoist },
  uRainShadow: { value: state.rainShadow },
  uPolarChill: { value: state.polarChill },
  uInsolation: { value: state.insolation },
  uRotSpeed: { value: state.rotationSpeed },
  uAxialTilt: { value: state.axialTiltDeg },
  uPlanetRad: { value: state.planetRadiusEarths },
};

const climBakeScene = new THREE.Scene();
climBakeScene.add(
  new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: climBakeUniforms,
      vertexShader: `
        varying vec3 vDir;
        void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform samplerCube uGeoCube;
        uniform float uSeaLevel;
        uniform float uGlobalMoist;
        uniform float uRainShadow;
        uniform float uPolarChill;
        uniform float uInsolation;
        uniform float uRotSpeed;
        uniform float uAxialTilt;
        uniform float uPlanetRad;
        varying vec3 vDir;

        const float PI = 3.14159265359;
        const float TAU = 6.28318530718;
        float clamp01(float x) { return clamp(x, 0.0, 1.0); }

        vec3 evalPlanetaryWind(vec3 s, float rotSpeed) {
          vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), s + vec3(1e-4, 0.0, 1e-4)));
          float lat = asin(clamp(abs(s.y), 0.0, 1.0));
          float bandFreq = 1.0 + 2.0 * rotSpeed;
          float wSign = -cos(lat * 2.0 * bandFreq);
          return east * sign(wSign + 1e-4) * (0.35 + 0.65 * abs(wSign));
        }

        float sampleH(vec3 d) {
          return textureCube(uGeoCube, d).r * 18.0 - 8.0;
        }

        void main() {
          vec3 s = normalize(vDir);
          float h = sampleH(s);

          float retention = clamp01((uPlanetRad - 0.25) / 0.55);
          float heatDry = smoothstep(2.15, 1.25, uInsolation);
          float effGlobalMoist = uGlobalMoist * (0.35 + 0.65 * retention) * heatDry;
          float effSea = uSeaLevel - smoothstep(1.35, 2.25, uInsolation) * 3.8;

          vec3 wDir = evalPlanetaryWind(s, uRotSpeed);
          float parcelMoist = effGlobalMoist;
          float prevH = effSea;
          float localOro = 0.0;
          const int STEPS = 14;
          float stepRad = 0.026;

          for (int k = STEPS; k >= 0; k--) {
            vec3 sp = normalize(s - wDir * (float(k) * stepRad));
            float sh = sampleH(sp);
            if (k == STEPS) { prevH = max(effSea, sh); continue; }
            if (sh <= effSea) {
              parcelMoist = min(1.15, parcelMoist + 0.16 * heatDry);
              prevH = effSea;
            } else {
              float climb = max(0.0, sh - prevH);
              float dump = climb * 0.25 * uRainShadow * parcelMoist;
              parcelMoist = max(0.03, parcelMoist - dump - 0.020 * (0.4 + 0.6 * uRainShadow));
              if (k <= 1) localOro += dump * 2.6;
              prevH = sh;
            }
          }
          float groundMoist = clamp01(parcelMoist * 0.90 + localOro);

          float absLat = abs(s.y);
          float tiltBlend = smoothstep(32.0, 62.0, uAxialTilt);
          float latColdness = mix(pow(absLat, 1.35), pow(1.0 - absLat, 1.25), tiltBlend);
          float elevKm = max(0.0, h - effSea);
          float baseHeat = 0.96 + (uInsolation - 1.0) * 0.58;
          float temp = clamp01(baseHeat - latColdness * (0.68 + 0.45 * uPolarChill) - elevKm * 0.12);

          vec3 refUp = abs(s.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 T = normalize(cross(refUp, s));
          vec3 B = cross(s, T);
          float rimMin = 99.0;
          for (int a = 0; a < 8; a++) {
            float ang = float(a) * (TAU / 8.0);
            vec3 sn = normalize(s + (T * cos(ang) + B * sin(ang)) * 0.022);
            rimMin = min(rimMin, sampleH(sn));
          }
          float basinDepth = (h > effSea) ? clamp01((rimMin - h) / 0.48) : 0.0;

          gl_FragColor = vec4(basinDepth, groundMoist, temp, 1.0);
        }
      `,
    }),
  ),
);

const cloudBakeUniforms = {
  uSeed: { value: state.seed },
  uRotSpeed: { value: state.rotationSpeed },
};

const cloudBakeScene = new THREE.Scene();
cloudBakeScene.add(
  new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: cloudBakeUniforms,
      vertexShader: `
        varying vec3 vDir;
        void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec3 uSeed;
        uniform float uRotSpeed;
        varying vec3 vDir;

        float clamp01(float x) { return clamp(x, 0.0, 1.0); }
        vec3 hash33(vec3 p) {
          p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
          return fract(sin(p) * 43758.5453123);
        }
        float noise3(vec3 p) {
          vec3 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
          vec3 g000 = hash33(i+vec3(0,0,0))*2.0-1.0, g100 = hash33(i+vec3(1,0,0))*2.0-1.0;
          vec3 g010 = hash33(i+vec3(0,1,0))*2.0-1.0, g110 = hash33(i+vec3(1,1,0))*2.0-1.0;
          vec3 g001 = hash33(i+vec3(0,0,1))*2.0-1.0, g101 = hash33(i+vec3(1,0,1))*2.0-1.0;
          vec3 g011 = hash33(i+vec3(0,1,1))*2.0-1.0, g111 = hash33(i+vec3(1,1,1))*2.0-1.0;
          return mix(
            mix(mix(dot(g000,f-vec3(0,0,0)), dot(g100,f-vec3(1,0,0)), u.x),
                mix(dot(g010,f-vec3(0,1,0)), dot(g110,f-vec3(1,1,0)), u.x), u.y),
            mix(mix(dot(g001,f-vec3(0,0,1)), dot(g101,f-vec3(1,0,1)), u.x),
                mix(dot(g011,f-vec3(0,1,1)), dot(g111,f-vec3(1,1,1)), u.x), u.y), u.z);
        }
        float fbm3(vec3 p) {
          float v = 0.0, a = 0.5;
          for (int i = 0; i < 4; i++) { v += a * noise3(p); p = p * 2.04 + vec3(5.3, -3.1, 4.7); a *= 0.5; }
          return v;
        }

        // Inverted 3D Worley Cellular Noise -> bulbous billowing cauliflower cumulus puffs!
        float worleyInv(vec3 p) {
          vec3 ip = floor(p), fp = fract(p);
          float minD = 1.0;
          for (int k = -1; k <= 1; k++) {
            for (int j = -1; j <= 1; j++) {
              for (int i = -1; i <= 1; i++) {
                vec3 g = vec3(float(i), float(j), float(k));
                vec3 pt = g + hash33(ip + g) * 0.82 + 0.09;
                vec3 d = pt - fp;
                minD = min(minD, dot(d, d));
              }
            }
          }
          return clamp01(1.0 - sqrt(minD));
        }

        void main() {
          vec3 s = normalize(vDir);
          float absLat = abs(s.y);
          float rot = clamp(uRotSpeed, 0.25, 2.2);

          // 3-SCALE CASCADED FRACTAL WEATHER WARP (exact same fractal trick as tectonic plates -> ZERO uniform polka dots!):
          //   1. Macro Coriolis swirl & cyclone arms
          float macroShear = sin(s.y * (1.7 + 1.3 * rot)) * 0.24 * min(rot, 1.5);
          float ca = cos(macroShear), sa = sin(macroShear);
          vec3 s0 = vec3(s.x * ca - s.z * sa, s.y, s.x * sa + s.z * ca);

          vec3 wMacro = vec3(
            fbm3(s0 * 2.4 + uSeed * 0.11),
            fbm3(s0 * 2.4 + uSeed * 0.11 + vec3(4.1, -2.3, 6.7)),
            fbm3(s0 * 2.4 + uSeed * 0.11 + vec3(-5.2, 3.8, -1.9))
          ) * 0.46;
          vec3 s1 = normalize(s0 + wMacro);

          //   2. Meso squall-line & frontal billowing warp
          vec3 wMeso = vec3(
            fbm3(s1 * 6.8 + uSeed * 0.23),
            fbm3(s1 * 6.8 + uSeed * 0.23 + vec3(-3.7, 7.1, 2.4)),
            fbm3(s1 * 6.8 + uSeed * 0.23 + vec3(6.2, -1.8, -4.9))
          ) * 0.16;
          vec3 s2 = normalize(s1 + wMeso);

          //   3. Micro feathery edge filaments
          vec3 wMicro = vec3(
            noise3(s2 * 18.0 + uSeed * 0.37),
            noise3(s2 * 18.0 + uSeed * 0.37 + vec3(2.9, -6.1, 4.3)),
            noise3(s2 * 18.0 + uSeed * 0.37 + vec3(-7.4, 1.7, 5.8))
          ) * 0.042;
          vec3 s3 = normalize(s2 + wMicro);

          // 3-CHANNEL ORTHOGONAL METEOROLOGICAL CLOUD CUBEMAP (512x512x6, NO mipmaps):
          //   R = Macro Weather Coverage (Coriolis storm fronts, ITCZ, subtropical clear belts, marine stratus)
          //   G = Sparse Convective Storm Intensity (cumulonimbus supercells ONLY along active fronts!)
          //   B = High-Altitude Wind-Sheared Cirrus Filaments
          float macroFront = fbm3(s1 * 3.1 + uSeed * 0.17) * 0.5 + 0.5;
          float squallArc  = 1.0 - abs(fbm3(s2 * 4.4 - uSeed * 0.13));
          float mesoBillow = fbm3(s3 * 9.5 + uSeed * 0.29) * 0.5 + 0.5;
          float fineWisps  = fbm3(s3 * 22.0 + uSeed * 0.41) * 0.5 + 0.5;

          float rawCloud = macroFront * 0.46 + (squallArc * squallArc) * 0.28 + mesoBillow * 0.26 + (fineWisps - 0.5) * 0.22;

          // Real Earth latitude weather belts
          float itczD = absLat / 0.14;
          float itcz = exp(-(itczD * itczD)) * 0.08;
          float subD = (absLat - 0.42) / 0.14;
          float subtropClear = -exp(-(subD * subD)) * 0.11;
          float stmD = (absLat - 0.68) / 0.16;
          float stormTrack = exp(-(stmD * stmD)) * 0.07;
          float coverage = clamp01(rawCloud + itcz + subtropClear + stormTrack);

          // Sparse convective supercells concentrated along strong fronts & tropical ITCZ
          float convSeed = worleyInv(s2 * 13.0 + uSeed * 0.09) * 0.62 + worleyInv(s3 * 28.0 + uSeed * 0.19) * 0.38;
          float convection = clamp01(smoothstep(0.42, 0.88, coverage) * smoothstep(0.32, 0.85, convSeed));

          // High-altitude silky jet-stream cirrus filaments
          vec3 pCirrus = vec3(s1.x, s1.y * 1.75, s1.z) + wMeso * 0.85;
          float cirrus = smoothstep(0.40, 0.84, fbm3(pCirrus * 7.5 + uSeed * 0.31) * 0.5 + 0.5) * (0.35 + 0.65 * fineWisps);

          gl_FragColor = vec4(coverage, convection, cirrus, 1.0);
        }
      `,
    }),
  ),
);

function bakePlanetCubemap(): void {
  geoBakeUniforms.uSeed.value.copy(state.seed);
  geoBakeUniforms.uPlanetRad.value = state.planetRadiusEarths;
  geoBakeUniforms.uMobility.value = state.tectonicMobility;
  geoBakeUniforms.uContFrac.value = state.contFrac;
  geoBakeUniforms.uMtnGain.value = state.mtnGain;
  geoBakeUniforms.uVolcGain.value = state.volcGain;
  geoBakeUniforms.uImpactGain.value = state.impactGain;
  geoBakeUniforms.uPlanetAge.value = state.planetAge;
  geoBakeCamera.update(renderer, geoBakeScene);

  climBakeUniforms.uSeaLevel.value = state.seaLevel;
  climBakeUniforms.uGlobalMoist.value = state.globalMoist;
  climBakeUniforms.uRainShadow.value = state.rainShadow;
  climBakeUniforms.uPolarChill.value = state.polarChill;
  climBakeUniforms.uInsolation.value = state.insolation;
  climBakeUniforms.uRotSpeed.value = state.rotationSpeed;
  climBakeUniforms.uAxialTilt.value = state.axialTiltDeg;
  climBakeUniforms.uPlanetRad.value = state.planetRadiusEarths;
  climBakeCamera.update(renderer, climBakeScene);

  cloudBakeUniforms.uSeed.value.copy(state.seed);
  cloudBakeUniforms.uRotSpeed.value = state.rotationSpeed;
  cloudBakeCamera.update(renderer, cloudBakeScene);
}

// ============================================================================
// 1-DRAW-CALL 6-FACE CUBE-SPHERE CDLOD QUADTREE (17x17 Skirted Patch, Zero-Pop Morphing!)
// ============================================================================
function createSkirtedPatchGeo(gridN = 16): THREE.InstancedBufferGeometry {
  const vertsPerSide = gridN + 3;
  const pos: number[] = [];
  const skirt: number[] = [];
  const idx: number[] = [];
  for (let z = 0; z < vertsPerSide; z++) {
    const isSkZ = z === 0 || z === vertsPerSide - 1;
    const fz = Math.max(0, Math.min(gridN, z - 1)) / gridN;
    for (let x = 0; x < vertsPerSide; x++) {
      const isSkX = x === 0 || x === vertsPerSide - 1;
      const fx = Math.max(0, Math.min(gridN, x - 1)) / gridN;
      pos.push(fx, 0, fz);
      skirt.push(isSkX || isSkZ ? 1.0 : 0.0);
    }
  }
  for (let z = 0; z < vertsPerSide - 1; z++) {
    for (let x = 0; x < vertsPerSide - 1; x++) {
      const i0 = z * vertsPerSide + x;
      idx.push(i0, i0 + vertsPerSide, i0 + 1, i0 + 1, i0 + vertsPerSide, i0 + vertsPerSide + 1);
    }
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aSkirt', new THREE.Float32BufferAttribute(skirt, 1));
  geo.setIndex(idx);
  return geo;
}

const MAX_PATCHES = 720;
const patchGeo = createSkirtedPatchGeo(16);
const instFaceRect = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PATCHES * 4), 4); // xy=minUV(-1..1), z=size, w=depth
const instFaceIdx = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PATCHES), 1);
patchGeo.setAttribute('aFaceRect', instFaceRect);
patchGeo.setAttribute('aFaceIdx', instFaceIdx);

// 6 Cube Face Basis Vectors (right, up, normal) — all 6 oriented for outward CCW triangle winding!
const FACE_BASIS: Array<[THREE.Vector3, THREE.Vector3, THREE.Vector3]> = [
  [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -1, 0), new THREE.Vector3(1, 0, 0)],   // +X
  [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0), new THREE.Vector3(-1, 0, 0)],   // -X
  [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)],     // +Y
  [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -1, 0)],   // -Y
  [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1)],    // +Z
  [new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1)],  // -Z
];

const planetUniforms = {
  uGeoCube: { value: geoCubeRT.texture },
  uClimCube: { value: climCubeRT.texture },
  uCloudCube: { value: cloudCubeRT.texture },
  uSeed: { value: state.seed },
  uSeaLevel: { value: state.seaLevel },
  uGlobalMoist: { value: state.globalMoist },
  uInsolation: { value: state.insolation },
  uRotSpeed: { value: state.rotationSpeed },
  uPlanetRad: { value: state.planetRadiusEarths },
  uCoast: { value: state.coastTide },
  uErosion: { value: state.erosion },
  uMineralMode: { value: state.mineralMode },
  uSolventMode: { value: state.solventMode },
  uAtmoDensity: { value: state.atmoDensity },
  uAtmoColor: { value: state.atmoColor },
  uAtmoSunset: { value: state.atmoSunset },
  uChemBaseTint: { value: state.chemBaseTint },
  uChemAccentCol: { value: state.chemAccentCol },
  uChemMix: { value: state.chemMix },
  uCloudCover: { value: state.cloudCover },
  uCloudDrift: { value: 0 },
  uViewMode: { value: 2 },
  uSunDir: { value: new THREE.Vector3(0.8, 0.35, 0.5).normalize() },
  uPlanetRot: { value: new THREE.Matrix3() },
};

const planetMat = new THREE.ShaderMaterial({
  uniforms: planetUniforms,
  vertexShader: /* glsl */ `
    precision highp float;
    uniform samplerCube uGeoCube;
    uniform vec3 uSeed;
    uniform float uContFrac;
    uniform float uMtnGain;
    uniform float uVolcGain;
    uniform float uImpactGain;
    uniform float uPlanetAge;
    uniform float uSeaLevel;
    uniform float uCoast;

    attribute float aSkirt;
    attribute vec4 aFaceRect; // xy = minUV in [-1..1], z = patch UV size, w = depth
    attribute float aFaceIdx;

    varying vec3 vSphereDir;
    varying vec3 vWorldPos;
    varying float vHeightKm;

    // Fast 3D analytic micro-detail noise for LPO CDLOD vertex displacement (Depth >= 3 only!)
    float vHash31(vec3 p) {
      p = fract(p * vec3(0.1031, 0.1030, 0.0973));
      p += dot(p, p.yxz + 33.33);
      return fract((p.x + p.y) * p.z);
    }
    float vNoise3(vec3 p) {
      vec3 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(mix(vHash31(i+vec3(0,0,0)), vHash31(i+vec3(1,0,0)), u.x),
            mix(vHash31(i+vec3(0,1,0)), vHash31(i+vec3(1,1,0)), u.x), u.y),
        mix(mix(vHash31(i+vec3(0,0,1)), vHash31(i+vec3(1,0,1)), u.x),
            mix(vHash31(i+vec3(0,1,1)), vHash31(i+vec3(1,1,1)), u.x), u.y), u.z);
    }
    float vRidged3(vec3 p) {
      float n1 = 1.0 - abs(vNoise3(p) * 2.0 - 1.0);
      float n2 = 1.0 - abs(vNoise3(p * 2.15 + vec3(4.3, -2.7, 6.1)) * 2.0 - 1.0);
      float n3 = 1.0 - abs(vNoise3(p * 4.65 - vec3(3.1, 7.2, -5.4)) * 2.0 - 1.0);
      return n1 * n1 * 0.55 + n2 * n2 * 0.30 + n3 * n3 * 0.15;
    }

    vec3 cubeFacePoint(float faceIdx, vec2 uv) {
      int f = int(faceIdx + 0.5);
      if (f == 0) return vec3( 1.0, -uv.y, -uv.x);
      if (f == 1) return vec3(-1.0, -uv.y,  uv.x);
      if (f == 2) return vec3( uv.x,  1.0,  uv.y);
      if (f == 3) return vec3( uv.x, -1.0, -uv.y);
      if (f == 4) return vec3( uv.x, -uv.y,  1.0);
      return vec3(-uv.x, -uv.y, -1.0);
    }

    void main() {
      // Strugar Continuous CDLOD vertex morphing on the 3D sphere -> ZERO popping!
      vec2 gridCoord = position.xz * 16.0;
      vec2 baseUv = aFaceRect.xy + position.xz * aFaceRect.z;
      vec3 baseDir = normalize(cubeFacePoint(aFaceIdx, baseUv));
      vec3 baseWorld = (modelMatrix * vec4(baseDir * ${PLANET_R.toFixed(1)}, 1.0)).xyz;

      float patchWorldSize = aFaceRect.z * ${PLANET_R.toFixed(1)} * 0.85;
      float splitDist = patchWorldSize / 0.42;
      float camDist = length(cameraPosition - baseWorld);
      float morph = (aFaceRect.w > 1.5) ? smoothstep(splitDist * 0.60, splitDist * 0.96, camDist) : 0.0;

      vec2 fracOdd = mod(floor(gridCoord + 0.5), 2.0);
      vec2 morphedPos = (gridCoord - fracOdd * morph) / 16.0;
      vec2 uv = aFaceRect.xy + morphedPos * aFaceRect.z;

      vec3 s = normalize(cubeFacePoint(aFaceIdx, uv));
      vSphereDir = s;

      // Sample 1-shot seamless 6-face cubemap for macro elevation + distance-gated LPO micro-ridge geometry!
      float hPacked = textureLod(uGeoCube, s, 0.0).r;
      float hKm = hPacked * 18.0 - 8.0;

      // Distance-gated 3D LPO micro-mountain & foothill displacement (activates cleanly as patches subdivide!)
      float lpoDetailGain = smoothstep(55.0, 14.0, camDist) * smoothstep(2.0, 4.0, aFaceRect.w);
      if (lpoDetailGain > 0.01) {
        float landElev = (uSeaLevel > -4.75) ? smoothstep(0.05, 1.2, hKm - uSeaLevel) : 1.0;
        float microRidge = (vRidged3(s * 42.0 + uSeed * 0.17) - 0.42) * 1.15;
        hKm += microRidge * landElev * lpoDetailGain;
      }
      vHeightKm = hKm;

      // Smooth tangential beach ramp out of the ocean (prevents 90-degree vertical cake-slice cliffs at the coastline!)
      float dispKm = hKm;
      if (uSeaLevel > -4.75) {
        float aboveSea = max(0.0, hKm - uSeaLevel);
        dispKm = uSeaLevel + aboveSea * smoothstep(0.0, 0.65, aboveSea);
      }
      float skirtDrop = aSkirt * (aFaceRect.z * 3.8 + 0.18);
      vec3 localPos = s * (${PLANET_R.toFixed(1)} + dispKm * ${RELIEF_SCALE.toFixed(3)} - skirtDrop);
      vec4 wp = modelMatrix * vec4(localPos, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform samplerCube uGeoCube;
    uniform samplerCube uClimCube;
    uniform samplerCube uCloudCube;
    uniform vec3 uSeed;
    uniform float uSeaLevel;
    uniform float uGlobalMoist;
    uniform float uInsolation;
    uniform float uRotSpeed;
    uniform float uPlanetRad;
    uniform float uCoast;
    uniform float uErosion;
    uniform int uMineralMode;
    uniform int uSolventMode;
    uniform float uAtmoDensity;
    uniform vec3 uAtmoColor;
    uniform vec3 uAtmoSunset;
    uniform vec3 uChemBaseTint;
    uniform vec3 uChemAccentCol;
    uniform float uChemMix;
    uniform float uCloudCover;
    uniform float uCloudDrift;
    uniform int uViewMode;
    uniform vec3 uSunDir;
    uniform mat3 uPlanetRot;

    varying vec3 vSphereDir;
    varying vec3 vWorldPos;
    varying float vHeightKm;

    const float TAU = 6.28318530718;
    float clamp01(float x) { return clamp(x, 0.0, 1.0); }

    vec3 hash33(vec3 p) {
      p = vec3(
        dot(p, vec3(127.1, 311.7, 74.7)),
        dot(p, vec3(269.5, 183.3, 246.1)),
        dot(p, vec3(113.5, 271.9, 124.6))
      );
      return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
    }
    float noise3(vec3 p) {
      vec3 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(mix(dot(hash33(i+vec3(0,0,0)),f-vec3(0,0,0)), dot(hash33(i+vec3(1,0,0)),f-vec3(1,0,0)), u.x),
            mix(dot(hash33(i+vec3(0,1,0)),f-vec3(0,1,0)), dot(hash33(i+vec3(1,1,0)),f-vec3(1,1,0)), u.x), u.y),
        mix(mix(dot(hash33(i+vec3(0,0,1)),f-vec3(0,0,1)), dot(hash33(i+vec3(1,0,1)),f-vec3(1,0,1)), u.x),
            mix(dot(hash33(i+vec3(0,1,1)),f-vec3(0,1,1)), dot(hash33(i+vec3(1,1,1)),f-vec3(1,1,1)), u.x), u.y), u.z);
    }
    float fbm3(vec3 p) {
      float v = 0.0, a = 0.5;
      for (int i = 0; i < 3; i++) { v += a * noise3(p); p = p * 2.03 + vec3(7.1, -5.3, 3.7); a *= 0.5; }
      return v;
    }
    vec3 evalPlanetaryWind(vec3 s, float rotSpeed) {
      vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), s + vec3(1e-4, 0.0, 1e-4)));
      float lat = asin(clamp(abs(s.y), 0.0, 1.0));
      float bandFreq = 1.0 + 2.0 * rotSpeed;
      float wSign = -cos(lat * 2.0 * bandFreq);
      return east * sign(wSign + 1e-4) * (0.35 + 0.65 * abs(wSign));
    }

    ${SPHERE_L6_GLSL}

    void main() {
      vec3 s = normalize(vSphereDir);
      vec4 geoData = textureCube(uGeoCube, s);
      vec4 climData = textureCube(uClimCube, s);

      float hKm = geoData.r * 18.0 - 8.0;
      float fAge = geoData.g;
      float provCode = geoData.b;
      float plainShelf = geoData.a;

      float basinDepth = climData.r;
      float moist = climData.g;
      float temp = climData.b;

      // Local orthonormal tangent frame on the sphere (T, B, s)
      vec3 refUp = abs(s.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
      vec3 T = normalize(cross(refUp, s));
      vec3 B = cross(s, T);

      // Effective sea level & high-frequency procedural coastal micro-detail (breaks 512px cubemap staircasing!)
      float effSea = uSeaLevel - smoothstep(1.35, 2.25, uInsolation) * 3.8;
      float coastMicro = fbm3(s * 54.0 + uSeed * 0.31) * 0.16 + fbm3(s * 130.0) * 0.06;

      // Clamp gradient taps to visible water surface (max(h, effSea)) so land normals NEVER see
      // the -3.8 km submarine abyssal drop beneath the ocean -> ZERO black coastline shadow edge!
      float pixelSize = max(0.00022, length(fwidth(s)));
      float eps = 0.0042;
      float hL = textureCube(uGeoCube, normalize(s - T * eps)).r * 18.0 - 8.0;
      float hR = textureCube(uGeoCube, normalize(s + T * eps)).r * 18.0 - 8.0;
      float hD = textureCube(uGeoCube, normalize(s - B * eps)).r * 18.0 - 8.0;
      float hU = textureCube(uGeoCube, normalize(s + B * eps)).r * 18.0 - 8.0;
      if (uSeaLevel > -4.75) {
        hL = max(hL, effSea); hR = max(hR, effSea);
        hD = max(hD, effSea); hU = max(hU, effSea);
      }
      float dHdT = ((hR - hL) * ${NORMAL_RELIEF.toFixed(3)}) / (2.0 * eps * ${PLANET_R.toFixed(1)});
      float dHdB = ((hU - hD) * ${NORMAL_RELIEF.toFixed(3)}) / (2.0 * eps * ${PLANET_R.toFixed(1)});
      vec3 N = normalize(s - T * dHdT - B * dHdB);

      // Layer 5: Barrier-island sandbars on gentle passive shelves + fractal micro-coastline!
      float relSea = (hKm - effSea) + coastMicro * smoothstep(0.65, 0.0, abs(hKm - effSea));
      float shelfMask = smoothstep(-0.85, -0.02, relSea) * smoothstep(0.10, -0.02, relSea);
      float barD = (relSea + 0.16) / 0.075;
      float barDepth = exp(-(barD * barD));
      float barBreak = smoothstep(0.18, 0.58, fbm3(s * 28.0 + uSeed * 0.2));
      float effRelSea = relSea + barDepth * barBreak * shelfMask * 0.24 * uCoast;
      bool underWater = (uSeaLevel > -4.75) && (effRelSea < 0.0);

      // Layer 4: Climate-Coupled Wet Lakes vs Arid Salt Playas (NO blue lakes on bone-dry Mars/Mercury!)
      float bioNoise = fbm3(s * 18.0 + uSeed * 0.3) * 0.10 + fbm3(s * 48.0) * 0.05;
      float moistW = clamp01(moist + bioNoise);
      float tempW = clamp01(temp + bioNoise * 0.4);
      float wetFactor = smoothstep(0.24, 0.44, moistW) * smoothstep(0.10, 0.26, uGlobalMoist);
      float wetLake = basinDepth * wetFactor;
      float saltPlaya = basinDepth * (1.0 - wetFactor) * smoothstep(0.08, 0.22, uGlobalMoist);

      // Layer 6: Tangent-Space Infinite-LOD wXcfWn Erosion & Aeolian Windblown Sahara Dunes!
      float eroVal = 0.0;
      float eroRidge = 0.0;
      float duneMask = 0.0;
      if (!underWater && uErosion > 0.002) {
        vec3 as = abs(s);
        vec2 triUv = (as.x >= as.y && as.x >= as.z) ? s.yz : (as.y >= as.z ? s.xz : s.xy);
        vec2 slopeGrad = vec2(dHdT, dHdB) * 3.5;

        float isYoung = smoothstep(0.42, 0.52, provCode) * (1.0 - smoothstep(0.55, 0.62, provCode));
        float isAncient = smoothstep(0.28, 0.36, provCode) * (1.0 - smoothstep(0.40, 0.46, provCode));
        float aridFlat = smoothstep(0.28, 0.10, moistW) * plainShelf * smoothstep(0.20, 0.04, 1.0 - dot(N, s));
        float ageMask = smoothstep(0.04, 0.32, fAge) * (1.0 - wetLake * 0.95) * (1.0 - saltPlaya * 0.95) * (1.0 - aridFlat * 0.72);
        float ridgeSharp = clamp01(0.25 + 0.65 * isYoung - 0.40 * isAncient);

        // Gravity x Moisture x Age coupled erosion rate (high-gravity wet worlds incise faster!)
        float gravMoistErode = uErosion * clamp(uPlanetRad * (0.40 + 0.85 * moistW), 0.30, 1.75);
        vec4 ero = evalSphereErosion(triUv, slopeGrad, pixelSize, ageMask, gravMoistErode, ridgeSharp);
        eroVal = ero.x;
        eroRidge = ero.w;
        N = normalize(N - T * (ero.y * 0.65) - B * (ero.z * 0.65));

        if (aridFlat > 0.01) {
          vec3 w3 = evalPlanetaryWind(s, uRotSpeed);
          vec2 w2 = normalize(vec2(dot(w3, T), dot(w3, B)) + 1e-4);
          float dFade = smoothstep(pixelSize * 1.8, pixelSize * 5.0, 1.0 / 34.0);
          vec4 d1 = PhacelleNoise(triUv * 26.0, w2, 1.45, 0.1, 0.80);
          float ergPatch = smoothstep(0.26, 0.70, fbm3(s * 9.0 + uSeed * 0.2) * 0.5 + 0.5);
          duneMask = aridFlat * ergPatch * (1.0 - saltPlaya) * clamp01(uErosion);
          vec2 dGrad = d1.zw * (-d1.y) * dFade * 0.005 * duneMask;
          N = normalize(N - T * dGrad.x - B * dGrad.y);
          eroRidge = max(eroRidge, (1.0 - abs(d1.x)) * dFade * duneMask * 0.85);
        }
      }

      // Smooth coastal normal feathering AFTER Layer 6 erosion so shadow-side beaches transition
      // seamlessly into the ocean with ZERO dark staircase cliff wall!
      if (uSeaLevel > -4.75 && !underWater) {
        float shoreSmooth = smoothstep(0.0, 0.32, effRelSea);
        N = normalize(mix(s, N, shoreSmooth));
      }

      // Subtle LPO micro-terrain rock/sand grain (gentle 0.085 normal bump -> crisp close-up texture, ZERO sandpaper stucco!)
      float lpoMicro = smoothstep(0.0012, 0.00018, pixelSize);
      float microGrain = 0.0;
      if (!underWater && lpoMicro > 0.01) {
        float mEps = clamp(pixelSize * 1.4, 0.00012, 0.0014);
        float m0 = fbm3(s * 110.0 + uSeed * 0.2) * 0.72 + noise3(s * 260.0) * 0.28;
        float mT = fbm3(normalize(s + T * mEps) * 110.0 + uSeed * 0.2) * 0.72 + noise3(normalize(s + T * mEps) * 260.0) * 0.28;
        float mB = fbm3(normalize(s + B * mEps) * 110.0 + uSeed * 0.2) * 0.72 + noise3(normalize(s + B * mEps) * 260.0) * 0.28;
        float dmT = (mT - m0) / (mEps * 220.0);
        float dmB = (mB - m0) / (mEps * 220.0);
        N = normalize(N - T * (dmT * lpoMicro * 0.09) - B * (dmB * lpoMicro * 0.09));
        microGrain = m0 * lpoMicro;
      }

      vec3 Nw = normalize(uPlanetRot * N);
      vec3 Sw = normalize(uPlanetRot * s);
      vec3 L = normalize(uSunDir);
      vec3 V = normalize(cameraPosition - vWorldPos);
      float slope = clamp01(1.0 - dot(N, s));

      vec3 albedo;
      if (uViewMode == 1) {
        if (underWater) {
          albedo = mix(vec3(0.05, 0.14, 0.25), vec3(0.14, 0.40, 0.48), shelfMask);
          Nw = Sw;
        } else {
          albedo = vec3(0.54, 0.66, 0.51);
          if (provCode > 0.88) albedo = vec3(0.94, 0.34, 0.66);
          else if (provCode > 0.72) albedo = vec3(1.00, 0.62, 0.18);
          else if (provCode > 0.58) albedo = vec3(0.28, 0.83, 0.94);
          else if (provCode > 0.42) albedo = vec3(0.88, 0.32, 0.24);
          else if (provCode > 0.28) albedo = vec3(0.60, 0.46, 0.78);
          else if (provCode > 0.14) albedo = vec3(0.83, 0.58, 0.32);
        }
      } else if (uViewMode == 2) {
        if (underWater) {
          float depth = clamp01(-effRelSea / 3.8);
          float shallow = smoothstep(0.18, 0.0, depth);
          if (uSolventMode == 1) {
            // Titan CH4 / C2H6 Hydrocarbon Seas (dark glossy obsidian-sepia Kraken Mare!)
            albedo = mix(vec3(0.14, 0.10, 0.06), vec3(0.03, 0.025, 0.02), pow(depth, 0.6));
            albedo = mix(albedo, vec3(0.32, 0.24, 0.14), shallow * 0.55);
          } else if (uSolventMode == 2) {
            // MAGMA OCEAN: Broken charred black basalt plates floating over blazing HDR crimson-orange-white lava cracks!
            float crackA = 1.0 - abs(fbm3(s * 14.0 + uSeed * 0.25));
            float crackB = 1.0 - abs(fbm3(s * 34.0 - uSeed * 0.17));
            float lavaHeat = clamp01(pow(crackA, 3.2) * 1.15 + pow(crackB, 4.0) * 0.75);
            vec3 darkCrust = vec3(0.045, 0.038, 0.040);
            vec3 moltenCol = mix(vec3(0.55, 0.04, 0.005), vec3(1.15, 0.28, 0.02), smoothstep(0.15, 0.65, lavaHeat));
            albedo = mix(darkCrust, moltenCol, smoothstep(0.12, 0.70, lavaHeat));
          } else {
            // H2O Water Ocean + Turquoise Shelf + Fractured Arctic Sea-Ice Pack
            albedo = mix(vec3(0.045, 0.21, 0.33), vec3(0.012, 0.045, 0.115), pow(depth, 0.62));
            albedo = mix(albedo, vec3(0.14, 0.44, 0.48), shallow * (0.45 + 0.55 * clamp01(uCoast)));
            float foam = smoothstep(-0.04, -0.002, effRelSea) * clamp01(uCoast);
            albedo = mix(albedo, vec3(0.76, 0.84, 0.88), foam * 0.38);

            float iceEdgeNoise = fbm3(s * 14.0 + uSeed * 0.4) * 0.08 + fbm3(s * 42.0) * 0.035;
            float seaIceRaw = smoothstep(0.16, 0.03, tempW + iceEdgeNoise);
            float floeCracks = smoothstep(0.02, 0.18, abs(fbm3(s * 65.0 + vec3(4.1, -2.7, 8.3))));
            float seaIce = clamp01(seaIceRaw * mix(floeCracks, 1.0, smoothstep(0.55, 0.92, seaIceRaw)));
            vec3 packIceCol = mix(vec3(0.76, 0.88, 0.95), vec3(0.93, 0.97, 0.99), smoothstep(0.25, 0.85, seaIce));
            albedo = mix(albedo, packIceCol, seaIce);
          }
          Nw = Sw;
        } else {
          float isRift = smoothstep(0.58, 0.66, provCode) * (1.0 - smoothstep(0.70, 0.76, provCode));
          float isVolc = smoothstep(0.72, 0.82, provCode) * (1.0 - smoothstep(0.86, 0.92, provCode));
          float isImpact = smoothstep(0.88, 0.96, provCode);

          if (uMineralMode == 2) {
            // IO (Galileo/Juno accurate!): Mottled SO2 white frost plains, vivid sulfur-yellow & olive-chartreuse
            //   deposits, burnt-sienna pyroclastic fallout aprons & irregular jet-black Loki Patera lava lakes!
            float m1 = fbm3(s * 4.5 + uSeed * 0.21) * 0.5 + 0.5;
            float m2 = fbm3(s * 11.5 - uSeed * 0.37) * 0.5 + 0.5;
            float m3 = fbm3(s * 26.0 + uSeed * 0.13) * 0.5 + 0.5;
            vec3 so2Frost   = vec3(0.86, 0.88, 0.80); // Bright white-cream SO2 sulfur-dioxide frost
            vec3 sulfYellow = vec3(0.88, 0.74, 0.18); // Rich golden-yellow sulfur plains
            vec3 oliveSulf  = vec3(0.54, 0.56, 0.20); // Mottled olive-chartreuse silicates
            vec3 pyroRed    = vec3(0.68, 0.26, 0.08); // Burnt-orange/rust pyroclastic fallout rings
            albedo = mix(oliveSulf, sulfYellow, smoothstep(0.28, 0.72, m1));
            albedo = mix(albedo, so2Frost, smoothstep(0.56, 0.82, m2) * 0.85);
            albedo = mix(albedo, pyroRed, smoothstep(0.62, 0.86, m1 * 0.6 + m3 * 0.5) * 0.72);
            // Irregular warped dark basalt lava flows & black volcanic paterae (NOT round brown polka dots!)
            float flowWarp = smoothstep(0.66, 0.88, fbm3(s * 18.0 + uSeed * 0.5) * 0.5 + 0.5);
            albedo = mix(albedo, vec3(0.06, 0.05, 0.04), clamp01(isVolc * (0.45 + 0.55 * m3) + flowWarp * 0.42 + isRift * 0.75));
            albedo *= (0.86 + 0.24 * clamp01(eroVal * 0.5 + 0.5));
          } else if (uMineralMode == 3) {
            // EUROPA (Galileo/Juno accurate!): 90% bright icy-white & pale glacial-cyan water-ice shell
            //   criss-crossed by RAZOR-THIN curved reddish-brown tectonic lineae & mottled chaos-terrain rafts!
            float icePatch = fbm3(s * 5.2 + uSeed * 0.2) * 0.5 + 0.5;
            vec3 europaIce = mix(vec3(0.76, 0.84, 0.88), vec3(0.93, 0.95, 0.96), smoothstep(0.25, 0.78, icePatch));
            // 3 intersecting sets of sweeping, razor-thin curved fracture lineae (great-circle arcs!)
            vec3 wLin = vec3(fbm3(s * 3.5 + uSeed * 0.1), fbm3(s * 3.5 + vec3(3.1, -4.2, 2.7)), fbm3(s * 3.5 + vec3(-5.1, 2.8, 4.3))) * 0.22;
            vec3 sl = normalize(s + wLin);
            float l1 = smoothstep(0.955, 0.992, 1.0 - abs(sin(dot(sl, normalize(vec3(0.7, 0.5, -0.5))) * 14.0 + fbm3(sl * 6.0) * 1.6)));
            float l2 = smoothstep(0.960, 0.994, 1.0 - abs(sin(dot(sl, normalize(vec3(-0.4, 0.8, 0.4))) * 19.0 + fbm3(sl * 8.0) * 1.4)));
            float l3 = smoothstep(0.965, 0.995, 1.0 - abs(sin(dot(sl, normalize(vec3(0.3, -0.3, 0.9))) * 25.0 + fbm3(sl * 10.0) * 1.2)));
            // Localized Conamara-style chaos-terrain reddish-ochre patches (~15% of surface)
            float chaosZone = smoothstep(0.68, 0.86, fbm3(s * 4.2 - uSeed * 0.31) * 0.5 + 0.5) * (0.45 + 0.55 * (fbm3(s * 24.0) * 0.5 + 0.5));
            float lineaeMask = clamp01(l1 * 0.85 + l2 * 0.70 + l3 * 0.55 + isRift * 0.85);
            vec3 tholinRust = mix(vec3(0.50, 0.28, 0.18), vec3(0.64, 0.46, 0.32), icePatch);
            albedo = mix(europaIce, tholinRust, clamp01(chaosZone * 0.65 + lineaeMask * 0.88));
            Nw = normalize(mix(Nw, Sw, 0.58));
          } else if (uMineralMode == 1) {
            // MOON / MERCURY: Pale Anorthosite Highlands + Dark Graphite Basaltic Maria
            float maria = smoothstep(0.45, 0.72, fbm3(s * 3.8 + uSeed * 0.2) * 0.5 + 0.5);
            albedo = mix(vec3(0.56, 0.55, 0.54), vec3(0.24, 0.24, 0.26), maria);
            albedo *= (0.88 + 0.22 * clamp01(eroVal * 0.5 + 0.5));
          } else {
            // SILICATE / IRON (Earth, Mars, Venus, Titan, Magma):
            float dustMantle = smoothstep(0.28, 0.78, fbm3(s * 3.8 + uSeed * 0.19) * 0.5 + 0.5 + clamp01((hKm - 0.5) * 0.18));
            float basaltScour = smoothstep(0.54, 0.82, fbm3(s * 5.2 + uSeed * 0.31 + vec3(4.1, -2.9, 6.3)) * 0.5 + 0.5);
            float sulfateZone = smoothstep(0.52, 0.82, fbm3(s * 7.5 + uSeed * 0.43) * 0.5 + 0.5) * (isRift * 0.85 + (1.0 - plainShelf) * 0.35);

            vec3 slateBasaltCol = vec3(0.16, 0.24, 0.30);
            vec3 rustHematiteCol = vec3(0.64, 0.34, 0.18);
            vec3 goldDustCol = vec3(0.82, 0.66, 0.42);
            vec3 sulfateCol = vec3(0.62, 0.64, 0.44);

            vec3 dryMarsCol = mix(rustHematiteCol, goldDustCol, dustMantle);
            dryMarsCol = mix(dryMarsCol, slateBasaltCol, clamp01(basaltScour * 0.78 + isRift * 0.85));
            dryMarsCol = mix(dryMarsCol, sulfateCol, clamp01(sulfateZone * 0.65));
            dryMarsCol = mix(dryMarsCol, mix(slateBasaltCol, goldDustCol, 0.55), isImpact * 0.22);

            vec3 desertCol = mix(dryMarsCol, vec3(0.76, 0.64, 0.46), clamp01(plainShelf * 0.35));
            desertCol = mix(desertCol, vec3(0.84, 0.72, 0.50), clamp01(duneMask * 0.80));
            vec3 steppeCol = vec3(0.46, 0.50, 0.28);
            vec3 forestCol = mix(vec3(0.15, 0.31, 0.14), vec3(0.09, 0.24, 0.13), smoothstep(0.55, 0.95, moistW));
            vec3 tundraCol = vec3(0.40, 0.44, 0.38);

            float bioAllow = (uSolventMode == 0) ? smoothstep(0.08, 0.24, uGlobalMoist) : 0.0;
            albedo = mix(desertCol, steppeCol, smoothstep(0.18, 0.45, moistW) * bioAllow);
            albedo = mix(albedo, forestCol, smoothstep(0.42, 0.76, moistW) * bioAllow);
            albedo = mix(albedo, tundraCol, smoothstep(0.32, 0.14, tempW) * bioAllow);

            float isPlat = smoothstep(0.14, 0.22, provCode) * (1.0 - smoothstep(0.24, 0.30, provCode));
            vec3 rockCol = mix(vec3(0.32, 0.27, 0.24), vec3(0.56, 0.35, 0.24), clamp01(isPlat * (1.0 - moistW)));
            albedo = mix(albedo, rockCol, smoothstep(0.12, 0.42, slope));
            albedo *= (0.87 + 0.22 * clamp01(eroVal * 0.5 + 0.5) + 0.08 * eroRidge);

            // Magma World: deep charred obsidian basalt continents laced with fiery tectonic cracks!
            if (uSolventMode == 2) {
              albedo = mix(vec3(0.055, 0.048, 0.050), vec3(0.14, 0.11, 0.10), clamp01(eroVal * 0.5 + 0.5));
            } else {
              float vein = smoothstep(-0.08, -0.50, eroVal) * plainShelf * (1.0 - wetLake) * (1.0 - saltPlaya);
              vec3 veinCol = mix(vec3(0.76, 0.68, 0.54), vec3(0.11, 0.26, 0.13), smoothstep(0.20, 0.55, moistW) * bioAllow);
              albedo = mix(albedo, veinCol, vein * 0.48 * clamp01(uErosion));

              float polarZone = smoothstep(0.68, 0.86, abs(s.y));
              float snowMoistGate = (uSolventMode == 0) ? clamp01(max(smoothstep(0.08, 0.28, uGlobalMoist), polarZone)) : 0.0;
              float iceSheet = smoothstep(0.15, 0.03, tempW + fbm3(s * 16.0) * 0.035) * snowMoistGate;
              float nunatakRock = smoothstep(0.30, 0.52, slope) * smoothstep(0.02, 0.10, tempW);
              float glacierMask = clamp01(iceSheet * (1.0 - nunatakRock * 0.85));
              float alpineSnow = smoothstep(0.20, 0.08, tempW + slope * 0.09 - eroRidge * 0.04) * smoothstep(0.10, 0.30, uGlobalMoist) * bioAllow;
              float totalSnow = max(glacierMask, alpineSnow);
              vec3 iceCol = mix(vec3(0.78, 0.89, 0.96), vec3(0.94, 0.97, 0.99), smoothstep(0.15, 0.85, totalSnow));
              albedo = mix(albedo, iceCol, totalSnow);
              Nw = normalize(mix(Nw, Sw, glacierMask * 0.68));

              if (uCoast > 0.002 && uSeaLevel > -4.75) {
                float beach = smoothstep(0.15, 0.0, effRelSea) * smoothstep(0.15, 0.04, slope) * clamp01(uCoast);
                albedo = mix(albedo, vec3(0.78, 0.72, 0.56), beach * 0.78);
                float seaCliff = smoothstep(0.30, 0.0, effRelSea) * smoothstep(0.12, 0.32, slope) * clamp01(uCoast);
                albedo = mix(albedo, vec3(0.46, 0.43, 0.40), seaCliff * 0.82);
              }

              float playaM = smoothstep(0.20, 0.65, saltPlaya);
              albedo = mix(albedo, vec3(0.86, 0.84, 0.78), playaM);
              Nw = normalize(mix(Nw, Sw, playaM * 0.85));

              float lakeM = smoothstep(0.18, 0.60, wetLake);
              albedo = mix(albedo, vec3(0.04, 0.18, 0.32), lakeM);
              Nw = normalize(mix(Nw, Sw, lakeM * 0.95));
            }
          }
        }
      } else {
        if (underWater) {
          float depth = clamp01(-effRelSea / 3.8);
          albedo = mix(vec3(0.09, 0.28, 0.38), vec3(0.02, 0.065, 0.14), pow(depth, 0.65));
          Nw = Sw;
        } else {
          float elev = clamp01((hKm - uSeaLevel) / 5.5);
          albedo = mix(vec3(0.42, 0.45, 0.42), vec3(0.72, 0.69, 0.64), smoothstep(0.0, 0.48, elev));
          albedo = mix(albedo, vec3(0.92, 0.94, 0.96), smoothstep(0.58, 0.95, elev));
        }
      }

      // Apply subtle LPO micro-grain albedo variation on land
      if (uViewMode == 2 && !underWater && abs(microGrain) > 0.001) {
        albedo *= (1.0 + microGrain * 0.11);
      }

      // Apply exotic RANDOM CHEM mineral tinting on dry/rocky surfaces when uChemMix > 0
      if (uViewMode == 2 && !underWater && uChemMix > 0.01) {
        float chemBand = smoothstep(0.30, 0.78, fbm3(s * 5.5 + uSeed * 0.27) * 0.5 + 0.5);
        vec3 tinted = mix(albedo * uChemBaseTint, uChemAccentCol, chemBand * 0.45);
        albedo = mix(albedo, tinted, uChemMix);
      }

      float ndl = max(0.0, dot(Nw, L));
      float swDotL = dot(Sw, L);
      float macroDay = smoothstep(-0.08, 0.14, swDotL);
      vec3 H = normalize(L + V);
      // Cinema HDR Solar Glint on open oceans (like ISS earth_4.webp — triggers selective HDR bloom > 1.08!)
      float oceanGlint = (underWater && uSolventMode != 2 || wetLake > 0.35)
        ? (pow(max(0.0, dot(Nw, H)), 140.0) * 2.25 + pow(max(0.0, dot(Nw, H)), 24.0) * 0.38) * macroDay
        : pow(max(0.0, dot(Nw, H)), 18.0) * 0.04 * macroDay;

      // REAL PHYSICAL CAST CLOUD SHADOWS ON SEA & LAND:
      //   Exact geometric projection: offset = cloudHeight / max(0.18, dot(s, L))
      //   High noon = tight shadow underneath; grazing sun = long dramatic shadow stretching across sunlit ocean!
      float cloudShad = 0.0;
      if (uViewMode == 2 && uCloudCover > 0.02 && macroDay > 0.02) {
        vec3 Lloc = normalize(vec3(dot(uPlanetRot[0], L), dot(uPlanetRot[1], L), dot(uPlanetRot[2], L)));
        float sunElev = max(0.18, dot(s, Lloc));
        float projDist = clamp(0.0036 / sunElev, 0.0036, 0.018);
        vec3 sShad = normalize(s + normalize(Lloc - s * dot(Lloc, s) + 1e-4) * projDist);
        float ccd = cos(-uCloudDrift), scd = sin(-uCloudDrift);
        vec3 sCloud = vec3(sShad.x * ccd - sShad.z * scd, sShad.y, sShad.x * scd + sShad.z * ccd);
        float cDens = textureCube(uCloudCube, sCloud).r;
        float cThresh = mix(0.84, 0.20, uCloudCover);
        cloudShad = smoothstep(cThresh, cThresh + 0.14, cDens) * clamp01(uCloudCover * 1.30) * macroDay;
      }

      // Direct sunlight & ocean solar glint are both cleanly occluded inside cloud shadows!
      float sunDirect = 1.0 - cloudShad * 0.80;
      vec3 col = albedo * (vec3(0.016, 0.022, 0.036) + vec3(1.22, 1.15, 1.05) * ndl * macroDay * sunDirect)
               + vec3(1.0, 0.94, 0.82) * oceanGlint * (1.0 - cloudShad * 0.95);

      // Self-emissive HDR incandescent magma veins (deep crimson -> blazing orange -> white-hot core!)
      if (uViewMode == 2 && uSolventMode == 2) {
        float isRiftGlow = smoothstep(0.58, 0.66, provCode) * (1.0 - smoothstep(0.70, 0.76, provCode));
        float isVolcGlow = smoothstep(0.72, 0.82, provCode) * (1.0 - smoothstep(0.86, 0.92, provCode));
        float cA = 1.0 - abs(fbm3(s * 14.0 + uSeed * 0.25));
        float cB = 1.0 - abs(fbm3(s * 34.0 - uSeed * 0.17));
        float landCrack = pow(1.0 - abs(fbm3(s * 18.0 + uSeed * 0.41)), 7.5);
        float heat = underWater
          ? clamp01(pow(cA, 3.2) * 1.15 + pow(cB, 4.0) * 0.75)
          : clamp01(isRiftGlow * 0.95 + isVolcGlow * 0.55 + landCrack * 0.85);
        vec3 fireCol = mix(vec3(0.85, 0.05, 0.005), vec3(2.40, 0.45, 0.02), smoothstep(0.15, 0.68, heat));
        fireCol = mix(fireCol, vec3(3.60, 1.55, 0.35), smoothstep(0.72, 0.96, heat));
        col += fireCol * smoothstep(0.18, 0.85, heat);
      }

      // Crisp ISS-style razor-thin Rayleigh limb line + analytic horizon feather into matching sky/space color!
      float ndvLimb = max(0.0, dot(Sw, V));
      vec3 horizonSkyCol = vec3(0.0);
      if (uViewMode == 2 && uAtmoDensity > 0.005) {
        float thinLimb = pow(1.0 - ndvLimb, 6.5) * clamp01(uAtmoDensity * 0.95);
        float broadAerial = pow(1.0 - ndvLimb, 3.0) * clamp01(uAtmoDensity * 0.22);
        vec3 limbCol = mix(uAtmoColor, vec3(0.88, 0.96, 1.0), pow(1.0 - ndvLimb, 10.0) * 0.55);
        horizonSkyCol = limbCol * (0.04 + 1.15 * macroDay) * clamp01(uAtmoDensity);
        col = mix(col, limbCol * (0.06 + 1.25 * macroDay), clamp01(broadAerial + thinLimb * 0.85));
        col += limbCol * pow(1.0 - ndvLimb, 11.0) * macroDay * clamp01(uAtmoDensity) * 0.65;
      }
      // Feather terrain limb into matching sunlit sky (day) or space black (night/airless) -> zero dark seam!
      col = mix(horizonSkyCol, col, smoothstep(0.0, 0.045, ndvLimb));

      gl_FragColor = vec4(col, 1.0);
    }
  `,
});

const planetMesh = new THREE.Mesh(patchGeo, planetMat);
planetMesh.frustumCulled = false;
scene.add(planetMesh);

// ============================================================================
// LAYER 7: CLEAN-SHEET 4-PILLAR VOLUMETRIC CLOUD ENGINE (250k mi -> 400 km LPO)
//   - 100% Continuous High-Extinction Beer-Lambert Integration (ZERO binary hit/miss edge artifacts!)
//   - Altitude-adaptive step count (1 step in High Orbit -> 10 steps in LPO with early ray termination!)
//   - 3 Orthogonal Meteorological Channels: R=Coverage, G=Sparse Supercells, B=High Cirrus
//   - C2-continuous quintic 3D Nyquist-LOD micro-sculpting (zero straight 512px edges, zero whipped peaks!)
//   - Nubis Dual-Octave Scattering (Beer-Powder + Henyey-Greenstein silver lining + cool blue undersides)
// ============================================================================
const cloudUniforms = {
  uGeoCube: { value: geoCubeRT.texture },
  uClimCube: { value: climCubeRT.texture },
  uCloudCube: { value: cloudCubeRT.texture },
  uCloudCover: { value: state.cloudCover },
  uCloudColor: { value: state.cloudColor },
  uCloudDrift: { value: 0 },
  uSunDir: { value: planetUniforms.uSunDir.value },
  uPlanetRot: { value: planetUniforms.uPlanetRot.value },
  uShellBaseR: { value: PLANET_R * 1.0010 },
  uShellTopR: { value: PLANET_R * 1.0055 },
  uSteps: { value: 1 }, // Altitude-adaptive: 1 (High Orbit) .. 10 (400 km LPO)
};

const cloudMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  uniforms: cloudUniforms,
  vertexShader: `
    varying vec3 vLocalDir;
    varying vec3 vWorldPos;
    void main() {
      vLocalDir = normalize(position);
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform samplerCube uGeoCube;
    uniform samplerCube uClimCube;
    uniform samplerCube uCloudCube;
    uniform float uCloudCover;
    uniform vec3 uCloudColor;
    uniform float uCloudDrift;
    uniform vec3 uSunDir;
    uniform mat3 uPlanetRot;
    uniform float uShellBaseR;
    uniform float uShellTopR;
    uniform int uSteps;
    varying vec3 vLocalDir;
    varying vec3 vWorldPos;

    float clamp01(float x) { return clamp(x, 0.0, 1.0); }

    vec3 rotY(vec3 v, float a) {
      float c = cos(a), s = sin(a);
      return vec3(v.x * c - v.z * s, v.y, v.x * s + v.z * c);
    }

    float hash31(vec3 p) {
      p = fract(p * vec3(0.1031, 0.1030, 0.0973));
      p += dot(p, p.yxz + 33.33);
      return fract((p.x + p.y) * p.z);
    }

    // C2-continuous quintic Perlin fade -> zero cubic lattice facets at any zoom!
    float vnoise3(vec3 p) {
      vec3 i = floor(p), f = fract(p);
      vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
      return mix(
        mix(mix(hash31(i+vec3(0,0,0)), hash31(i+vec3(1,0,0)), u.x),
            mix(hash31(i+vec3(0,1,0)), hash31(i+vec3(1,1,0)), u.x), u.y),
        mix(mix(hash31(i+vec3(0,0,1)), hash31(i+vec3(1,0,1)), u.x),
            mix(hash31(i+vec3(0,1,1)), hash31(i+vec3(1,1,1)), u.x), u.y), u.z);
    }

    vec2 raySphere(vec3 ro, vec3 rd, float r) {
      float b = dot(ro, rd);
      float c = dot(ro, ro) - r * r;
      float disc = b * b - c;
      if (disc < 0.0) return vec2(-1.0);
      float s = sqrt(disc);
      return vec2(-b - s, -b + s);
    }

    // Continuous 3D Cloud Density at (sDir, r, hNorm in [0..1])
    //   Coupled to REAL TERRAIN ELEVATION (uGeoCube):
    //   - Smoothly feathers clouds around towering mountain peaks (ZERO jagged Z-buffer polygon clipping!)
    //   - Boosts orographic cloud condensation wrapping mountain flanks!
    vec2 sampleCloudVolume(vec3 sDir, float rSample, float hNorm, float thresh, float pixAng, bool doFine) {
      // Soft terrain clearance + Real Orographic Rain-Shadow Cloud Coupling (uClimCube.g)!
      //   - Windward mountain flanks (high moisture): air lifts & piles up thick orographic rain clouds (+0.18)!
      //   - Leeward rain-shadow deserts (low moisture): dry air clears out clouds into sunny desert skies (-0.18)!
      float terrainKm = textureCube(uGeoCube, sDir).r * 18.0 - 8.0;
      float rTerrain = ${PLANET_R.toFixed(1)} + max(0.0, terrainKm) * ${RELIEF_SCALE.toFixed(3)};
      float altAboveGround = rSample - rTerrain;
      float terrainClear = smoothstep(-0.02, 0.22, altAboveGround);
      if (terrainClear < 0.005) return vec2(0.0);

      float climMoist = textureCube(uClimCube, sDir).g;
      float onLand = smoothstep(0.0, 0.4, terrainKm);
      float oroPileUp = smoothstep(0.6, 2.8, terrainKm) * smoothstep(0.55, 0.08, altAboveGround) * smoothstep(0.35, 0.78, climMoist) * 0.22;
      float rainShadowClear = onLand * (climMoist - 0.48) * 0.28; // negative in dry leeward rain-shadow, positive on wet windward slopes!

      vec3 sCloud = rotY(sDir, -uCloudDrift);
      vec3 weather = textureCube(uCloudCube, sCloud).rgb; // R=Coverage, G=Convection, B=Cirrus

      // Live C2 quintic silhouette & billow sculpting (Nyquist-filtered via pixAng!)
      float nCoarse = vnoise3(sCloud * 46.0 + vec3(0.0, hNorm * 1.8, 0.0));
      float nMed = (smoothstep(pixAng * 1.8, pixAng * 5.0, 1.0 / 110.0) > 0.01)
        ? vnoise3(sCloud * 110.0 + vec3(hNorm * 3.2, -2.1, 4.7))
        : 0.5;
      float nFine = (doFine && smoothstep(pixAng * 1.8, pixAng * 5.0, 1.0 / 260.0) > 0.01)
        ? vnoise3(sCloud * 260.0 + vec3(-3.4, hNorm * 4.8, 1.9))
        : 0.5;

      float micro = nCoarse * 0.52 + nMed * 0.32 + nFine * 0.16;

      // 1. Lower Troposphere: sweeping Coriolis storm fronts + orographic mountain pile-up & leeward clearing!
      float cov = weather.r + oroPileUp + rainShadowClear + (micro - 0.5) * 0.14;
      float baseCov = smoothstep(thresh, thresh + 0.18, cov);
      float conv = weather.g;

      float topH = mix(0.36, 0.96, conv * conv);
      float vertShape = smoothstep(0.0, 0.08, hNorm) * smoothstep(topH, topH * 0.38, hNorm);
      float cumDens = baseCov * vertShape * smoothstep(0.14, 0.72, micro + baseCov * 0.38);

      // 2. Upper Troposphere: High-Altitude Silky Cirrus Wisps
      float cirrD = (hNorm - 0.86) / 0.10;
      float cirrBand = exp(-(cirrD * cirrD));
      float cirrCov = smoothstep(thresh + 0.04, thresh + 0.42, weather.b + (nCoarse - 0.5) * 0.16);
      float cirrDens = cirrCov * cirrBand * 0.24;

      return vec2(clamp01((cumDens + cirrDens) * terrainClear), conv);
    }

    // Ultra-fast cubemap-only shadow density tap (0 vnoise3 calls -> 3x faster LPO!)
    float sampleSunShadowFast(vec3 p, float thresh) {
      float r = length(p);
      if (r >= uShellTopR || r <= uShellBaseR) return 0.0;
      float hNorm = clamp01((r - uShellBaseR) / max(0.001, uShellTopR - uShellBaseR));
      vec3 sCloud = rotY(p / max(r, 1e-4), -uCloudDrift);
      vec3 w = textureCube(uCloudCube, sCloud).rgb;
      float baseCov = smoothstep(thresh, thresh + 0.18, w.r);
      float topH = mix(0.36, 0.96, w.g * w.g);
      return baseCov * smoothstep(0.0, 0.08, hNorm) * smoothstep(topH, topH * 0.38, hNorm);
    }

    void main() {
      if (uCloudCover < 0.01) discard;
      vec3 s = normalize(vLocalDir);
      // Uniform-flow pixel footprint (never inside branch!)
      float pixAng = max(0.00022, length(fwidth(s)));

      vec3 L = normalize(uSunDir);
      vec3 Lloc = normalize(vec3(dot(uPlanetRot[0], L), dot(uPlanetRot[1], L), dot(uPlanetRot[2], L)));
      vec3 roW = cameraPosition;
      vec3 rdW = normalize(vWorldPos - cameraPosition);
      vec3 ro = vec3(dot(uPlanetRot[0], roW), dot(uPlanetRot[1], roW), dot(uPlanetRot[2], roW));
      vec3 rd = normalize(vec3(dot(uPlanetRot[0], rdW), dot(uPlanetRot[1], rdW), dot(uPlanetRot[2], rdW)));

      float thresh = mix(0.88, 0.26, uCloudCover);
      float shellThick = max(0.001, uShellTopR - uShellBaseR);

      // Analytic ray-shell intersection
      vec2 hitTop = raySphere(ro, rd, uShellTopR);
      if (hitTop.y < 0.0) discard;
      float tStart = max(0.0, hitTop.x);
      vec2 hitBase = raySphere(ro, rd, uShellBaseR);
      float tEnd = (hitBase.x > tStart) ? hitBase.x : hitTop.y;
      float marchLen = min(tEnd - tStart, 22.0);
      if (marchLen <= 0.0005) discard;

      // Dual-Lobe Henyey-Greenstein Phase (backlit silver lining + gentle back-scatter)
      float cosT = dot(rd, Lloc);
      float g1 = 0.52, g2 = -0.18;
      float hg1 = (1.0 - g1 * g1) / (4.0 * 3.14159 * pow(max(0.12, 1.0 + g1 * g1 - 2.0 * g1 * cosT), 1.5));
      float hg2 = (1.0 - g2 * g2) / (4.0 * 3.14159 * pow(max(0.12, 1.0 + g2 * g2 - 2.0 * g2 * cosT), 1.5));
      float phase = 0.72 + clamp(mix(hg2, hg1, 0.75) * 1.45, 0.0, 1.15);

      // High-Orbit 1-Step Fast Slab vs. LPO Multi-Step Continuous Volumetric Integration (ZERO binary edges!)
      int steps = uSteps;
      float dt = marchLen / float(steps);
      float t = tStart + dt * 0.5;

      vec3 accumLight = vec3(0.0);
      float transmittance = 1.0;

      for (int i = 0; i < 10; i++) {
        if (i >= steps) break;
        vec3 p = ro + rd * t;
        float r = length(p);
        vec3 sDir = p / max(r, 1e-4);
        float hNorm = clamp01((r - uShellBaseR) / shellThick);

        vec2 cd = sampleCloudVolume(sDir, r, hNorm, thresh, pixAng, steps >= 6);
        float dens = cd.x;
        float conv = cd.y;

        if (dens > 0.002) {
          // Tangential + Sun-elevated self-shadow taps so clouds ALWAYS have crisp 3D sunlit/shadowed depth!
          vec3 Ltang = normalize(Lloc - sDir * dot(Lloc, sDir) + 1e-4);
          vec3 sunRayDir = normalize(Lloc * 0.42 + Ltang * 0.78);
          float densSun = sampleSunShadowFast(p + sunRayDir * (shellThick * 0.95), thresh);
          float densFar = sampleSunShadowFast(p + sunRayDir * (shellThick * 2.60), thresh);

          float optDepthSun = (densSun * 2.2 + densFar * 1.6) * (1.1 + 1.5 * conv);
          float beerDirect = exp(-optDepthSun * 2.6);
          float beerMulti  = exp(-optDepthSun * 0.60) * 0.42;
          float powder = 1.0 - exp(-dens * 3.2);
          float directEnergy = max(beerDirect, beerMulti) * (0.45 + 0.55 * powder) * phase;

          float ndl = dot(sDir, Lloc);
          float day = smoothstep(-0.08, 0.22, ndl);

          vec3 ambientCol = uCloudColor * vec3(0.24, 0.36, 0.58) * (0.50 + 0.50 * hNorm);
          vec3 sunCol = uCloudColor * (1.06 + 0.28 * hNorm);
          vec3 stepLight = mix(ambientCol, sunCol * directEnergy, clamp01(beerDirect * 0.90 + beerMulti * 0.42) * smoothstep(-0.04, 0.26, ndl));
          stepLight *= (0.02 + 1.08 * day);

          // Balanced optical extinction: dense storm cores reach ~98% solid; wispy stratus & cirrus stay translucent!
          float sigma = mix(2.4, 12.0, smoothstep(0.12, 0.68, dens)) * clamp(uCloudCover * 1.25, 0.45, 1.45);
          float stepAlpha = 1.0 - exp(-dens * sigma * dt * 1.35);

          accumLight += transmittance * stepLight * stepAlpha;
          transmittance *= (1.0 - stepAlpha);
          if (transmittance < 0.02) break;
        }
        t += dt;
      }

      float finalAlpha = clamp01(1.0 - transmittance);
      if (finalAlpha < 0.008) discard;
      vec3 finalCol = accumLight / max(finalAlpha, 0.001);
      gl_FragColor = vec4(finalCol, finalAlpha * 0.99);
    }
  `,
});

const cloudMesh = new THREE.Mesh(new THREE.SphereGeometry(PLANET_R * 1.0055, 192, 128), cloudMat);
planetMesh.add(cloudMesh);

// ============================================================================
// RAZOR-THIN ISS ATMOSPHERIC HORIZON LINE (BackSide at 1.024 R, ultra-tight falloff!)
//   Matches earth_2.webp & earth_4.webp: crisp thin blue rim on the sunlit edge, ZERO big fuzzy glow ball!
// ============================================================================
const limbUniforms = {
  uAtmoDensity: { value: state.atmoDensity },
  uAtmoColor: { value: state.atmoColor },
  uSunDir: { value: planetUniforms.uSunDir.value },
};
const limbMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  uniforms: limbUniforms,
  vertexShader: `
    varying vec3 vNormalW;
    varying vec3 vWorldPos;
    void main() {
      vNormalW = normalize(mat3(modelMatrix) * normal);
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform float uAtmoDensity;
    uniform vec3 uAtmoColor;
    uniform vec3 uSunDir;
    varying vec3 vNormalW;
    varying vec3 vWorldPos;
    void main() {
      if (uAtmoDensity < 0.02) discard;
      vec3 N = normalize(vNormalW);
      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 L = normalize(uSunDir);
      // Classic smooth BackSide atmosphere horizon fade into deep space:
      //   -dot(N, V) is 0.0 at the outer mesh silhouette and grows inward toward the planet limb!
      //   Multiplying by outerFade guarantees exponential decay to 0.000 BEFORE the polygon edge (ZERO sharp/pixely limb!)
      float viewIn = clamp(-dot(N, V), 0.0, 1.0);
      float outerFade = smoothstep(0.0, 0.34, viewIn);
      float radialCurve = pow(outerFade, 2.8) * pow(clamp(1.0 - viewIn, 0.0, 1.0), 1.8);
      float lowerBand = pow(outerFade, 4.8) * clamp(uAtmoDensity, 0.0, 1.8) * 2.2;
      float upperBand = radialCurve * clamp(uAtmoDensity, 0.0, 1.8) * 1.4;
      float day = smoothstep(-0.22, 0.24, dot(N, L));
      // Subtle real ISS nightside airglow keeps the curved twilight/night horizon silky smooth against space!
      float nightGlow = 0.06 * smoothstep(0.0, 0.45, uAtmoDensity);
      vec3 dayCol = (mix(uAtmoColor, vec3(0.92, 0.97, 1.0), 0.50) * lowerBand + uAtmoColor * upperBand) * day;
      vec3 nightCol = mix(uAtmoColor, vec3(0.35, 0.85, 0.65), 0.35) * (upperBand * nightGlow);
      vec3 col = dayCol + nightCol;
      gl_FragColor = vec4(col, clamp((lowerBand + upperBand) * day + upperBand * nightGlow, 0.0, 1.0));
    }
  `,
});
// Slightly wider outer bounding shell (1.036 R) so the smooth exponential fade reaches 0.0 well before the silhouette!
const limbMesh = new THREE.Mesh(new THREE.SphereGeometry(PLANET_R * 1.036, 192, 128), limbMat);
scene.add(limbMesh);

// ============================================================================
// CINEMA POST-PROCESSING PIPELINE (Potato-GPU Friendly HalfFloat HDR!)
//   1. RenderPass -> HalfFloat HDR RenderTarget
//   2. Selective UnrealBloomPass (threshold 1.06 -> blooms ONLY HDR ocean sun-glint, magma & razor limb!)
//   3. CinemaGradePass (subtle optical vignette, edge-only micro chromatic aberration, 35mm film grain, S-curve contrast)
//   4. OutputPass (ACES Filmic tone mapping)
// ============================================================================
const hdrRT = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
  type: THREE.HalfFloatType,
  samples: 0, // Zero MSAA overhead — analytic horizon feather + subtle nightside airglow handles limb AA for free!
});
const composer = new EffectComposer(renderer, hdrRT);
composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
composer.addPass(new RenderPass(scene, camera));

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.38, // strength: crisp cinema bloom, never washed out!
  0.52, // radius
  1.06, // threshold: ONLY true HDR hotspots (ocean sun glint, lava, sunlit razor limb) bloom!
);
composer.addPass(bloomPass);

const cinemaGradePass = new ShaderPass({
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform float uTime;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // Edge-only micro optical chromatic aberration (0 at center, ~0.8px at extreme corners!)
      vec2 caOff = centered * (r2 * 0.0042);
      float r = texture2D(tDiffuse, vUv + caOff).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - caOff).b;
      vec3 col = vec3(r, g, b);

      // Subtle cinema S-curve contrast on [0..1] midtones ONLY (never invert HDR highlights > 1.0!)
      vec3 sc = clamp(col, 0.0, 1.0);
      col = mix(col, sc * sc * (3.0 - 2.0 * sc), 0.12 * (1.0 - smoothstep(0.85, 1.25, max(col.r, max(col.g, col.b)))));

      // Soft cinema optical vignette
      float vig = clamp(1.0 - r2 * 0.52, 0.55, 1.0);
      col *= vig;

      // Fine 35mm film grain (eliminates dark-space 8-bit banding!)
      float grain = (hash12(gl_FragCoord.xy + fract(uTime * 17.3) * 100.0) - 0.5) * 0.014;
      col = max(vec3(0.0), col + grain);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
composer.addPass(cinemaGradePass);
composer.addPass(new OutputPass());

// ============================================================================
// 6-Face Cube-Sphere Adaptive CDLOD Quadtree Evaluator (< 0.15 ms/frame, 1 Draw Call!)
// ============================================================================
const MAX_LOD_DEPTH = 7;
const _frustum = new THREE.Frustum();
const _projScreen = new THREE.Matrix4();
const _invModel = new THREE.Matrix4();
const _camLocal = new THREE.Vector3();
const _pt = new THREE.Vector3();
const _sphere = new THREE.Sphere();
let activePatches = 0;
let activeMaxDepth = 0;

function evalSphereNode(faceIdx: number, minU: number, minV: number, size: number, depth: number): void {
  if (activePatches >= MAX_PATCHES) return;

  const [right, up, normal] = FACE_BASIS[faceIdx];
  const cu = minU + size * 0.5;
  const cv = minV + size * 0.5;
  _pt.copy(normal).addScaledVector(right, cu).addScaledVector(up, cv).normalize();

  // Back-face horizon culling on sphere!
  const camDistFromCenter = _camLocal.length();
  const dotHorizon = _pt.dot(_camLocal) / Math.max(1e-4, camDistFromCenter);
  const patchAngRadius = size * 0.72;
  const minVisibleDot = (PLANET_R / Math.max(PLANET_R + 0.5, camDistFromCenter)) - Math.sin(Math.min(1.4, patchAngRadius)) - 0.18;
  if (depth >= 1 && dotHorizon < minVisibleDot) return;

  // World-space bounding sphere frustum cull
  _sphere.center.copy(_pt).multiplyScalar(PLANET_R).applyMatrix4(planetMesh.matrixWorld);
  _sphere.radius = size * PLANET_R * 0.78 + 6.0;
  if (depth >= 1 && !_frustum.intersectsSphere(_sphere)) return;

  const distToPatch = Math.max(1.0, _pt.clone().multiplyScalar(PLANET_R).distanceTo(_camLocal) - size * PLANET_R * 0.45);
  const patchWorldSize = size * PLANET_R * 0.85;

  const shouldSplit =
    depth < MAX_LOD_DEPTH &&
    (depth < 2 || patchWorldSize / distToPatch > 0.42) &&
    activePatches + 4 < MAX_PATCHES;

  if (shouldSplit) {
    const half = size * 0.5;
    evalSphereNode(faceIdx, minU, minV, half, depth + 1);
    evalSphereNode(faceIdx, minU + half, minV, half, depth + 1);
    evalSphereNode(faceIdx, minU, minV + half, half, depth + 1);
    evalSphereNode(faceIdx, minU + half, minV + half, half, depth + 1);
    return;
  }

  const idx = activePatches++;
  if (depth > activeMaxDepth) activeMaxDepth = depth;
  instFaceRect.setXYZW(idx, minU, minV, size, depth);
  instFaceIdx.setX(idx, faceIdx);
}

function updateSphereQuadtree(): void {
  camera.updateMatrixWorld();
  planetMesh.updateMatrixWorld();
  _projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_projScreen);
  _invModel.copy(planetMesh.matrixWorld).invert();
  _camLocal.copy(camera.position).applyMatrix4(_invModel);

  activePatches = 0;
  activeMaxDepth = 0;
  for (let f = 0; f < 6; f++) {
    evalSphereNode(f, -1, -1, 2, 0);
  }
  patchGeo.instanceCount = activePatches;
  instFaceRect.needsUpdate = true;
  instFaceIdx.needsUpdate = true;
}

// ============================================================================
// Orbit + Low-Orbit Dive Camera Controls
// ============================================================================
let yaw = 0.65;
let pitch = 0.32;
let camRadius = 310.0; // 3.1 R orbital overview -> zooms all the way down to 105 (low orbit!)
let dragging = false;
let lastX = 0;
let lastY = 0;

renderer.domElement.addEventListener('pointerdown', (e) => {
  dragging = true;
  lastX = e.clientX;
  lastY = e.clientY;
  renderer.domElement.setPointerCapture(e.pointerId);
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - lastX;
  const dy = e.clientY - lastY;
  lastX = e.clientX;
  lastY = e.clientY;
  const altScale = Math.max(0.08, (camRadius - PLANET_R) / 200.0);
  yaw -= dx * 0.0045 * altScale;
  pitch = Math.max(-1.48, Math.min(1.48, pitch + dy * 0.0045 * altScale));
});
renderer.domElement.addEventListener('pointerup', () => (dragging = false));
renderer.domElement.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const alt = Math.max(3.5, camRadius - PLANET_R);
    const nextAlt = Math.max(4.5, Math.min(520.0, alt * Math.exp(e.deltaY * 0.0014)));
    camRadius = PLANET_R + nextAlt;
  },
  { passive: false },
);

// ============================================================================
// UI Bindings
// ============================================================================
let bakeQueued = false;
function scheduleBake(): void {
  if (renderOnce) { bakePlanetCubemap(); return; }
  if (bakeQueued) return;
  bakeQueued = true;
  requestAnimationFrame(() => {
    bakeQueued = false;
    bakePlanetCubemap();
  });
}

function syncUniforms(rebake = false): void {
  planetUniforms.uSeed.value.copy(state.seed);
  planetUniforms.uSeaLevel.value = state.seaLevel;
  planetUniforms.uGlobalMoist.value = state.globalMoist;
  planetUniforms.uInsolation.value = state.insolation;
  planetUniforms.uRotSpeed.value = state.rotationSpeed;
  planetUniforms.uPlanetRad.value = state.planetRadiusEarths;
  planetUniforms.uCoast.value = state.coastTide;
  planetUniforms.uErosion.value = state.erosion;
  planetUniforms.uMineralMode.value = state.mineralMode;
  planetUniforms.uSolventMode.value = state.solventMode;
  planetUniforms.uAtmoDensity.value = state.atmoDensity;
  planetUniforms.uAtmoColor.value.copy(state.atmoColor);
  planetUniforms.uAtmoSunset.value.copy(state.atmoSunset);
  planetUniforms.uChemBaseTint.value.copy(state.chemBaseTint);
  planetUniforms.uChemAccentCol.value.copy(state.chemAccentCol);
  planetUniforms.uChemMix.value = state.chemMix;
  planetUniforms.uCloudCover.value = state.viewMode === 'climate' && !state.wireframe ? state.cloudCover : 0;
  planetUniforms.uViewMode.value = state.viewMode === 'climate' ? 2 : state.viewMode === 'provinces' ? 1 : 0;

  cloudUniforms.uCloudCover.value = state.viewMode === 'climate' ? state.cloudCover : 0;
  cloudUniforms.uCloudColor.value.copy(state.cloudColor);
  cloudMesh.visible = state.viewMode === 'climate' && state.cloudCover > 0.01 && !state.wireframe;

  limbUniforms.uAtmoDensity.value = state.viewMode === 'climate' ? state.atmoDensity : 0;
  limbUniforms.uAtmoColor.value.copy(state.atmoColor);
  limbMesh.visible = state.viewMode === 'climate' && state.atmoDensity > 0.02 && !state.wireframe;

  // Gravity-scaled cloud shell [R_base = 1.0010 .. R_top = 1.0055] & smoothly feathered limb shell
  const gravScale = Math.max(0.55, Math.min(1.85, 1.0 / state.planetRadiusEarths));
  const shellBaseR = PLANET_R * (1.0 + 0.0010 * gravScale);
  const shellTopR = PLANET_R * (1.0 + 0.0055 * gravScale);
  cloudUniforms.uShellBaseR.value = shellBaseR;
  cloudUniforms.uShellTopR.value = shellTopR;
  cloudMesh.scale.setScalar(shellTopR / (PLANET_R * 1.0055));
  limbMesh.scale.setScalar((1.0 + 0.036 * gravScale) / 1.036);

  const rad = (state.sunAzimDeg * Math.PI) / 180;
  planetUniforms.uSunDir.value.set(Math.cos(rad), 0.36, Math.sin(rad)).normalize();
  planetMat.wireframe = state.wireframe;
  if (rebake) scheduleBake();
}

const sliderUpdaters: Array<() => void> = [];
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
  const refresh = (): void => {
    el.value = String(get());
    vEl.textContent = fmt(get());
  };
  sliderUpdaters.push(refresh);
  refresh();
  el.addEventListener('input', () => {
    const v = parseFloat(el.value);
    set(v);
    vEl.textContent = fmt(v);
    syncUniforms(rebake);
  });
}

bindSlider('s-rad', 'v-rad', () => state.planetRadiusEarths, (v) => {
  state.planetRadiusEarths = v;
  rebuildPlates();
}, (v) => `${v.toFixed(2)} R⊕ (${computePlateCount(v)} PLATES)`);
bindSlider('s-insol', 'v-insol', () => state.insolation, (v) => (state.insolation = v), (v) => `${v.toFixed(2)}×`);
bindSlider('s-rot', 'v-rot', () => state.rotationSpeed, (v) => (state.rotationSpeed = v), (v) => {
  const bands = Math.max(1, Math.round(1 + 2 * v));
  return `${v.toFixed(2)}× (${bands} BAND${bands > 1 ? 'S' : ''})`;
});
bindSlider('s-tilt', 'v-tilt', () => state.axialTiltDeg, (v) => (state.axialTiltDeg = v), (v) => `${v.toFixed(1)}°`);
bindSlider('s-mob', 'v-mob', () => state.tectonicMobility, (v) => {
  state.tectonicMobility = v;
  applyContinentalDrift();
}, (v) => v.toFixed(2));
bindSlider('s-drift', 'v-drift', () => state.driftMyr, (v) => {
  state.driftMyr = Math.round(v);
  applyContinentalDrift();
}, (v) => `${Math.round(v)} Myr`);
bindSlider('s-cont', 'v-cont', () => state.contFrac, (v) => (state.contFrac = v), (v) => v.toFixed(2));
bindSlider('s-mtn', 'v-mtn', () => state.mtnGain, (v) => (state.mtnGain = v), (v) => v.toFixed(2));
bindSlider('s-volc', 'v-volc', () => state.volcGain, (v) => (state.volcGain = v), (v) => v.toFixed(2));
bindSlider('s-imp', 'v-imp', () => state.impactGain, (v) => (state.impactGain = v), (v) => v.toFixed(2));
bindSlider('s-age', 'v-age', () => state.planetAge, (v) => (state.planetAge = v), (v) => v.toFixed(2));
bindSlider('s-sea', 'v-sea', () => state.seaLevel, (v) => (state.seaLevel = v), (v) => v.toFixed(2));
bindSlider('s-moist', 'v-moist', () => state.globalMoist, (v) => (state.globalMoist = v), (v) => v.toFixed(2));
bindSlider('s-shadow', 'v-shadow', () => state.rainShadow, (v) => (state.rainShadow = v), (v) => v.toFixed(2));
bindSlider('s-chill', 'v-chill', () => state.polarChill, (v) => (state.polarChill = v), (v) => v.toFixed(2));
bindSlider('s-coast', 'v-coast', () => state.coastTide, (v) => (state.coastTide = v), (v) => v.toFixed(2), false);
bindSlider('s-erode', 'v-erode', () => state.erosion, (v) => (state.erosion = v), (v) => v.toFixed(2), false);
bindSlider('s-atmo', 'v-atmo', () => state.atmoDensity, (v) => (state.atmoDensity = v), (v) => v.toFixed(2), false);
bindSlider('s-cloud', 'v-cloud', () => state.cloudCover, (v) => (state.cloudCover = v), (v) => v.toFixed(2), false);
bindSlider('s-sun', 'v-sun', () => state.sunAzimDeg, (v) => (state.sunAzimDeg = v), (v) => `${Math.round(v)}°`, false);

const presetBtns = Array.from(document.querySelectorAll('#sp-presets button')) as HTMLButtonElement[];
interface PlanetPreset {
  planetRadiusEarths: number; insolation: number; rotationSpeed: number; axialTiltDeg: number;
  tectonicMobility: number; contFrac: number; globalMoist: number; polarChill: number;
  seaLevel: number; impactGain: number; volcGain: number;
  mineralMode: number; solventMode: number; atmoDensity: number; cloudCover: number;
  atmoHex: number; sunsetHex: number; cloudHex: number;
}
const PRESETS: Record<string, PlanetPreset> = {
  earth:    { planetRadiusEarths: 1.0,  insolation: 1.0,  rotationSpeed: 1.0,  axialTiltDeg: 23.5, tectonicMobility: 1.0,  contFrac: 0.54, globalMoist: 0.62, polarChill: 0.55, seaLevel: 0.0,  impactGain: 0.25, volcGain: 0.70, mineralMode: 0, solventMode: 0, atmoDensity: 1.0,  cloudCover: 0.52, atmoHex: 0x4ba8ff, sunsetHex: 0xff7238, cloudHex: 0xf6f9ff },
  mars:     { planetRadiusEarths: 0.53, insolation: 0.58, rotationSpeed: 0.97, axialTiltDeg: 25.0, tectonicMobility: 0.05, contFrac: 0.78, globalMoist: 0.06, polarChill: 0.68, seaLevel: -5.0, impactGain: 0.85, volcGain: 1.05, mineralMode: 0, solventMode: 0, atmoDensity: 0.22, cloudCover: 0.10, atmoHex: 0xdca072, sunsetHex: 0x82b4d8, cloudHex: 0xe8c4a4 },
  venus:    { planetRadiusEarths: 0.95, insolation: 1.90, rotationSpeed: 0.20, axialTiltDeg: 3.0,  tectonicMobility: 0.15, contFrac: 0.72, globalMoist: 0.04, polarChill: 0.15, seaLevel: -5.0, impactGain: 0.20, volcGain: 1.35, mineralMode: 0, solventMode: 0, atmoDensity: 2.60, cloudCover: 0.94, atmoHex: 0xe8cf8e, sunsetHex: 0xff9e4a, cloudHex: 0xefe0b4 },
  titan:    { planetRadiusEarths: 0.42, insolation: 0.28, rotationSpeed: 0.35, axialTiltDeg: 26.7, tectonicMobility: 0.15, contFrac: 0.68, globalMoist: 0.08, polarChill: 0.35, seaLevel: -0.4, impactGain: 0.35, volcGain: 0.30, mineralMode: 0, solventMode: 1, atmoDensity: 1.75, cloudCover: 0.42, atmoHex: 0x58d8b8, sunsetHex: 0xe6a856, cloudHex: 0x76d6bc },
  io:       { planetRadiusEarths: 0.38, insolation: 0.40, rotationSpeed: 0.65, axialTiltDeg: 2.0,  tectonicMobility: 0.20, contFrac: 0.80, globalMoist: 0.02, polarChill: 0.10, seaLevel: -5.0, impactGain: 0.08, volcGain: 1.55, mineralMode: 2, solventMode: 0, atmoDensity: 0.04, cloudCover: 0.00, atmoHex: 0xffe066, sunsetHex: 0xff8822, cloudHex: 0xfff0a0 },
  europa:   { planetRadiusEarths: 0.36, insolation: 0.30, rotationSpeed: 0.55, axialTiltDeg: 3.0,  tectonicMobility: 0.45, contFrac: 0.82, globalMoist: 0.04, polarChill: 0.90, seaLevel: -5.0, impactGain: 0.10, volcGain: 0.15, mineralMode: 3, solventMode: 0, atmoDensity: 0.05, cloudCover: 0.00, atmoHex: 0x9ad8ff, sunsetHex: 0x6ba8d8, cloudHex: 0xe8f4ff },
  magma:    { planetRadiusEarths: 1.15, insolation: 2.35, rotationSpeed: 0.80, axialTiltDeg: 8.0,  tectonicMobility: 0.90, contFrac: 0.52, globalMoist: 0.02, polarChill: 0.05, seaLevel: -0.2, impactGain: 0.55, volcGain: 1.50, mineralMode: 0, solventMode: 2, atmoDensity: 1.25, cloudCover: 0.34, atmoHex: 0xff6224, sunsetHex: 0xff320c, cloudHex: 0x5c463c },
  snowball: { planetRadiusEarths: 0.95, insolation: 0.32, rotationSpeed: 1.10, axialTiltDeg: 18.0, tectonicMobility: 0.75, contFrac: 0.50, globalMoist: 0.65, polarChill: 0.88, seaLevel: 0.1,  impactGain: 0.35, volcGain: 0.55, mineralMode: 0, solventMode: 0, atmoDensity: 0.85, cloudCover: 0.38, atmoHex: 0x72c8ff, sunsetHex: 0xff9870, cloudHex: 0xf4f9ff },
};
presetBtns.forEach((btn) =>
  btn.addEventListener('click', () => {
    const key = btn.dataset.preset!;
    const p = PRESETS[key];
    if (!p) return;
    Object.assign(state, {
      planetRadiusEarths: p.planetRadiusEarths,
      insolation: p.insolation,
      rotationSpeed: p.rotationSpeed,
      axialTiltDeg: p.axialTiltDeg,
      tectonicMobility: p.tectonicMobility,
      contFrac: p.contFrac,
      globalMoist: p.globalMoist,
      polarChill: p.polarChill,
      seaLevel: p.seaLevel,
      impactGain: p.impactGain,
      volcGain: p.volcGain,
      mineralMode: p.mineralMode,
      solventMode: p.solventMode,
      atmoDensity: p.atmoDensity,
      cloudCover: p.cloudCover,
    });
    state.atmoColor.setHex(p.atmoHex);
    state.atmoSunset.setHex(p.sunsetHex);
    state.cloudColor.setHex(p.cloudHex);
    state.chemMix = 0.0;
    state.chemBaseTint.setHex(0xffffff);
    rebuildPlates();
    sliderUpdaters.forEach((fn) => fn());
    presetBtns.forEach((b) => b.classList.toggle('active', b === btn));
    syncUniforms(true);
  }),
);

const viewBtns = Array.from(document.querySelectorAll('#sp-view-mode button')) as HTMLButtonElement[];
function setViewMode(mode: 'clay' | 'provinces' | 'climate'): void {
  state.viewMode = mode;
  viewBtns.forEach((b) => b.classList.toggle('active', b.dataset.vmode === mode));
  syncUniforms(false);
}
viewBtns.forEach((b) => b.addEventListener('click', () => setViewMode(b.dataset.vmode as 'clay' | 'provinces' | 'climate')));

document.getElementById('b-seed')!.addEventListener('click', () => {
  state.seedNum = (Math.random() * 1e9) | 0;
  state.seed.set((Math.random() - 0.5) * 400, (Math.random() - 0.5) * 400, (Math.random() - 0.5) * 400);
  rebuildPlates();
  syncUniforms(true);
});

// Exotic Mineral & Atmospheric Gas Chemistry Randomizer!
const EXOTIC_MINERALS = [
  { base: 0xd8f0d4, accent: 0x266858 }, // Copper-Malachite / Jade carbonate
  { base: 0xd8d0f2, accent: 0x463268 }, // Manganese-Amethyst silicate
  { base: 0xf4dfc4, accent: 0x8a3822 }, // Ferric-Hematite / Rust ochre
  { base: 0xc8dff4, accent: 0x28486e }, // Cobalt-Olivine basalt
  { base: 0xf2eca8, accent: 0x7c6820 }, // Sulfur-Pyrite yellow
  { base: 0xd8dad8, accent: 0x30343a }, // Carbonaceous Graphite / Anorthosite
];
const EXOTIC_GASES = [
  { atmo: 0x48b4ff, cloud: 0xf4f9ff }, // N2/O2 Azure
  { atmo: 0x58e0b8, cloud: 0x98ecd8 }, // CH4/N2 Jade-Teal (Titan-like)
  { atmo: 0x92e868, cloud: 0xd2f4b8 }, // Cl2/S Emerald-Chlorine haze
  { atmo: 0xb878ff, cloud: 0xe6d4ff }, // Photochemical Violet-Ammonia
  { atmo: 0xf0c278, cloud: 0xf6e4b8 }, // H2SO4 Golden-Amber (Venusian)
  { atmo: 0xff7a48, cloud: 0xd89c78 }, // Dusty Iron-Oxide / Volcanic
];
document.getElementById('b-chem')!.addEventListener('click', () => {
  const min = EXOTIC_MINERALS[Math.floor(Math.random() * EXOTIC_MINERALS.length)];
  const gas = EXOTIC_GASES[Math.floor(Math.random() * EXOTIC_GASES.length)];
  state.mineralMode = Math.random() < 0.7 ? 0 : (1 + Math.floor(Math.random() * 3));
  state.solventMode = Math.random() < 0.55 ? 0 : Math.random() < 0.8 ? 1 : 2;
  state.chemBaseTint.setHex(min.base);
  state.chemAccentCol.setHex(min.accent);
  state.chemMix = 0.55 + Math.random() * 0.35;
  state.atmoColor.setHex(gas.atmo);
  state.cloudColor.setHex(gas.cloud);
  state.atmoDensity = Math.random() < 0.15 ? 0.0 : 0.25 + Math.random() * 1.9;
  state.cloudCover = state.atmoDensity < 0.1 ? 0.0 : Math.random() * 0.85;
  state.seaLevel = state.solventMode === 2 ? -0.3 : (Math.random() < 0.35 ? -5.0 : -0.6 + Math.random() * 0.9);
  sliderUpdaters.forEach((fn) => fn());
  presetBtns.forEach((b) => b.classList.remove('active'));
  syncUniforms(true);
});

const bFx = document.getElementById('b-fx') as HTMLButtonElement;
bFx.addEventListener('click', () => {
  state.cinemaFx = !state.cinemaFx;
  bFx.textContent = `CINEMA FX: ${state.cinemaFx ? 'ON' : 'OFF'}`;
  bFx.classList.toggle('active', state.cinemaFx);
});

const bWire = document.getElementById('b-wire') as HTMLButtonElement;
bWire.addEventListener('click', () => {
  state.wireframe = !state.wireframe;
  bWire.classList.toggle('active', state.wireframe);
  syncUniforms(false);
});

const bSpin = document.getElementById('b-spin') as HTMLButtonElement;
bSpin.addEventListener('click', () => {
  state.autoSpin = !state.autoSpin;
  bSpin.textContent = `AUTO-SPIN: ${state.autoSpin ? 'ON' : 'OFF'}`;
  bSpin.classList.toggle('active', state.autoSpin);
});

let lpoMode = false;
const bDive = document.getElementById('b-dive') as HTMLButtonElement;
function setLpoMode(on: boolean): void {
  lpoMode = on;
  const lpoAltUnits = Math.max(3.5, Math.min(16.0, 400.0 / (63.71 * state.planetRadiusEarths)));
  camRadius = lpoMode ? PLANET_R + lpoAltUnits : 310.0;
  bDive.textContent = lpoMode ? 'ORBITAL VIEW' : 'LPO HORIZON';
  bDive.classList.toggle('active', lpoMode);
}
bDive.addEventListener('click', () => setLpoMode(!lpoMode));

// URL hooks for fast automated visual verification (?preset=mars&lpo=1&once=1)
const presetParam = urlParams.get('preset');
if (presetParam && PRESETS[presetParam]) {
  const p = PRESETS[presetParam];
  Object.assign(state, {
    planetRadiusEarths: p.planetRadiusEarths, insolation: p.insolation, rotationSpeed: p.rotationSpeed,
    axialTiltDeg: p.axialTiltDeg, tectonicMobility: p.tectonicMobility, contFrac: p.contFrac,
    globalMoist: p.globalMoist, polarChill: p.polarChill, seaLevel: p.seaLevel,
    impactGain: p.impactGain, volcGain: p.volcGain, mineralMode: p.mineralMode,
    solventMode: p.solventMode, atmoDensity: p.atmoDensity, cloudCover: p.cloudCover,
  });
  state.atmoColor.setHex(p.atmoHex);
  state.atmoSunset.setHex(p.sunsetHex);
  state.cloudColor.setHex(p.cloudHex);
  rebuildPlates();
  sliderUpdaters.forEach((fn) => fn());
  presetBtns.forEach((b) => b.classList.toggle('active', b.dataset.preset === presetParam));
}
if (urlParams.get('lpo') === '1') setLpoMode(true);

const telemetryEl = document.getElementById('sp-telemetry') as HTMLSpanElement;

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  bloomPass.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();
syncUniforms(true);

const _camUp = new THREE.Vector3();
const _camForward = new THREE.Vector3();
const _camLook = new THREE.Vector3();
let clockSec = 0;
function loop(): void {
  if (!renderOnce) requestAnimationFrame(loop);
  clockSec += 0.016;
  const driftAng = clockSec * 0.012;
  cloudUniforms.uCloudDrift.value = driftAng;
  planetUniforms.uCloudDrift.value = driftAng;
  if (state.autoSpin) planetMesh.rotation.y += 0.0016;

  const sx = Math.cos(pitch) * Math.sin(yaw);
  const sy = Math.sin(pitch);
  const sz = Math.cos(pitch) * Math.cos(yaw);
  camera.position.set(sx * camRadius, sy * camRadius, sz * camRadius);

  if (lpoMode) {
    // True ISS / Low Planetary Orbit horizon-skimming camera with EXACT spherical horizon dip angle!
    //   theta_dip = acos(R / camRadius) -> aims slightly below tangent so curved horizon sits in upper third at ANY planet size!
    _camUp.set(sx, sy, sz).normalize();
    _camForward.set(Math.cos(yaw), 0, -Math.sin(yaw)).normalize();
    const dipRad = Math.acos(Math.min(0.999, PLANET_R / Math.max(PLANET_R + 0.5, camRadius)));
    const pitchDown = dipRad * 0.88;
    _camLook
      .copy(camera.position)
      .addScaledVector(_camForward, Math.cos(pitchDown) * 80.0)
      .addScaledVector(_camUp, -Math.sin(pitchDown) * 80.0);
    camera.up.copy(_camUp);
    camera.lookAt(_camLook);
  } else {
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
  }

  updateSphereQuadtree();
  planetUniforms.uPlanetRot.value.setFromMatrix4(planetMesh.matrixWorld);
  cinemaGradePass.uniforms.uTime.value = clockSec;
  const altKm = Math.round((camRadius - PLANET_R) * 63.71 * state.planetRadiusEarths);
  // Continuous Volumetric Steps: 4 (High Orbit -> identical optical integral, zero 1S->2S jump!) -> 10 (LPO)
  const stepT = Math.max(0, Math.min(1, (3200 - altKm) / (3200 - 800)));
  const steps = Math.max(4, Math.min(10, Math.round(4 + stepT * 6)));
  cloudUniforms.uSteps.value = steps;
  telemetryEl.textContent = `ALT ${altKm.toLocaleString()} KM · ${activePatches} PATCHES (D${activeMaxDepth}) · VOL-${steps}S`;
  if (state.cinemaFx) {
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
}

loop();
