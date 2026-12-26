import * as THREE from 'three';
import { BakedGasFluid, bakeGasGiantFluid, GasFluidParams } from './gasFluidBaker.ts';
import { PlanetaryRingLodHandle, createPlanetaryRingLod } from './ringLod.ts';

export type PlanetArchetype = 'ice' | 'rocky' | 'jupiter' | 'uranus' | 'adrian';

export const GAS_FLUID_PRESETS: Partial<Record<PlanetArchetype, GasFluidParams>> = {
  jupiter: {
    seed: 17.3,
    bandFreq: 44.0,
    vorticity: 0.65,
    coriolis: 0.55,
    jetStrength: 2.1,
    vDamp: 0.84,
    vortexScale: 0.55,
    steps: 28,
    hasGreatSpot: true,
  },
  uranus: {
    seed: 41.7,
    bandFreq: 10.0,
    vorticity: 0.4,
    coriolis: 0.4,
    jetStrength: 0.75,
    vDamp: 0.86,
    vortexScale: 0.9,
    steps: 24,
    hasGreatSpot: false,
  },
  adrian: {
    seed: 83.2,
    bandFreq: 64.0,
    vorticity: 0.75,
    coriolis: 0.55,
    jetStrength: 1.9,
    vDamp: 0.84,
    vortexScale: 0.5,
    steps: 28,
    hasGreatSpot: false,
  },
};

export interface FullSizePlanetSpec {
  id: PlanetArchetype;
  label: string;
  /** True physical radius in meters (e.g. 6_400_000 = 6,400 km; 70_000_000 = 70,000 km). */
  radiusM: number;
  /** Axial tilt in radians. */
  tiltRad: number;
  /** Real sidereal rotation period in hours (e.g. 24h Earth/Ice, 9.9h Jupiter, 17.2h Uranus). */
  dayHours: number;
  hasRings: boolean;
  ringInnerMult?: number;
  ringOuterMult?: number;
  ringTint?: [string, string];
  atmoColor: string;
  sunsetColor: string;
  atmoStrength: number;
  /** Outer atmospheric halo shell scale (0 = none; e.g. Jupiter's scale height is razor-thin!). */
  atmoShellScale: number;
  /** Floating concentric upper cloud-deck shell scale (0 = airless/no clouds). */
  cloudDeckScale: number;
  /** Dominant bounce-light hue cast onto nearby orbiting ships ("planetshine"). */
  planetshineColor: string;
  planetshineIntensity: number;
}

export const PLANET_SPECS: Record<PlanetArchetype, FullSizePlanetSpec> = {
  ice: {
    id: 'ice',
    label: 'ICE WORLD · 6,400 km',
    radiusM: 6_400_000,
    tiltRad: 0.34,
    dayHours: 24.0,
    hasRings: true,
    ringInnerMult: 1.32,
    ringOuterMult: 2.38,
    ringTint: ['#9ebfd4', '#eef4fa'],
    atmoColor: '#76ccff',
    sunsetColor: '#ff9658',
    atmoStrength: 1.15,
    atmoShellScale: 1.022,
    cloudDeckScale: 1.006,
    planetshineColor: '#7ec8f2',
    planetshineIntensity: 0.72,
  },
  rocky: {
    id: 'rocky',
    label: 'ROCKY · 2,400 km',
    radiusM: 2_400_000,
    tiltRad: 0.14,
    dayHours: 58.0,
    hasRings: false,
    atmoColor: '#d99668',
    sunsetColor: '#e86838',
    atmoStrength: 0.04,
    atmoShellScale: 0,
    cloudDeckScale: 0, // Airless small rocky body — zero clouds!
    planetshineColor: '#a67b5b',
    planetshineIntensity: 0.38,
  },
  jupiter: {
    id: 'jupiter',
    label: 'JUPITER · 70,000 km',
    radiusM: 70_000_000,
    tiltRad: 0.08,
    dayHours: 9.9,
    hasRings: false,
    atmoColor: '#d8c4a8',
    sunsetColor: '#d96b34',
    atmoStrength: 0.32,
    atmoShellScale: 0, // Jupiter's 27km scale height is 0.04% of R — razor-sharp limb!
    cloudDeckScale: 1.0035,
    planetshineColor: '#e3a668',
    planetshineIntensity: 0.85,
  },
  uranus: {
    id: 'uranus',
    label: 'URANUS · 25,300 km',
    radiusM: 25_300_000,
    tiltRad: 1.69, // ~97° sideways tilt!
    dayHours: 17.2,
    hasRings: true,
    ringInnerMult: 1.55,
    ringOuterMult: 1.88,
    ringTint: ['#6ca6b8', '#a8d8e6'],
    atmoColor: '#72e8ee',
    sunsetColor: '#a6d4ff',
    atmoStrength: 0.78,
    atmoShellScale: 1.008,
    cloudDeckScale: 1.003,
    planetshineColor: '#6ad9e2',
    planetshineIntensity: 0.75,
  },
  adrian: {
    id: 'adrian',
    label: 'ADRIAN (PHM) · 42,000 km',
    radiusM: 42_000_000,
    tiltRad: 0.24,
    dayHours: 14.5,
    hasRings: false,
    atmoColor: '#6cf0be',
    sunsetColor: '#d9d452',
    atmoStrength: 0.92,
    atmoShellScale: 1.012,
    cloudDeckScale: 1.0045,
    planetshineColor: '#48d6a6',
    planetshineIntensity: 0.92,
  },
};

const ARCHETYPE_IDX: Record<PlanetArchetype, number> = {
  ice: 0,
  rocky: 1,
  jupiter: 2,
  uranus: 3,
  adrian: 4,
};

const PLANET_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vSunLocal;

  uniform vec3 uSunDir;

  void main() {
    vLocalDir = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    mat3 rotMat = mat3(modelMatrix);
    vWorldNormal = normalize(rotMat * normal);
    // Transform sun direction into planet local space for cloud & ring shadow raycasts
    vSunLocal = normalize(transpose(rotMat) * normalize(uSunDir));
    gl_Position = projectionMatrix * viewMatrix * wp;
    #include <logdepthbuf_vertex>
  }
`;

/**
 * Film-Grade Full-Size Planet Fragment Shader (Potato-GPU tuned):
 * - 3-tap tangent-space bump normals for raking terminator relief (craters, cliffs, storm walls)
 * - 1-tap sun-offset cloud & storm-deck self-shadowing
 * - Material-accurate BRDFs: Lommel-Seeliger/Oren-Nayar (rocky), Minnaert velvety gas (giants),
 *   ocean specular glint (ice world)
 * - Rayleigh sunset terminator band + aerial perspective horizon wash
 * - Analytical Ring -> Planet concentric shadow stripes
 */
const PLANET_FRAG = /* glsl */ `
  precision highp float;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vSunLocal;

  uniform int uKind; // 0=ice, 1=rocky, 2=jupiter, 3=uranus, 4=adrian
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uAtmoColor;
  uniform vec3 uSunsetColor;
  uniform float uAtmoStrength;
  uniform float uHasRings;
  uniform float uRingInnerMult;
  uniform float uRingOuterMult;
  uniform float uUseFluid;
  uniform sampler2D uFluidDye;
  uniform sampler2D uFluidVel;

  vec2 dirToEquirect(vec3 d) {
    float lon = atan(d.z, d.x) / 6.2831853 + 0.5;
    float lat = asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5;
    return vec2(lon, lat);
  }

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = hash13(i + vec3(0,0,0));
    float n100 = hash13(i + vec3(1,0,0));
    float n010 = hash13(i + vec3(0,1,0));
    float n110 = hash13(i + vec3(1,1,0));
    float n001 = hash13(i + vec3(0,0,1));
    float n101 = hash13(i + vec3(1,0,1));
    float n011 = hash13(i + vec3(0,1,1));
    float n111 = hash13(i + vec3(1,1,1));
    float nx00 = mix(n000, n100, u.x);
    float nx10 = mix(n010, n110, u.x);
    float nx01 = mix(n001, n101, u.x);
    float nx11 = mix(n011, n111, u.x);
    return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
  }

  float fbm4(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise3(p);
      p = p * 2.06 + vec3(13.1, 27.4, 9.7);
      a *= 0.5;
    }
    return v;
  }

  float ridged3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      float n = 1.0 - abs(noise3(p) * 2.0 - 1.0);
      v += a * n * n;
      p = p * 2.12 + vec3(7.3, 19.1, 23.7);
      a *= 0.5;
    }
    return v;
  }

  // 3D Voronoi circular impact crater profile (raised rim + flat recessed bowl)
  float craterLayer(vec3 p, float scale) {
    vec3 gp = p * scale;
    vec3 cell = floor(gp);
    vec3 f = fract(gp);
    float minD = 2.0;
    for (int z = -1; z <= 1; z++) {
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          vec3 off = vec3(float(x), float(y), float(z));
          vec3 c = cell + off;
          vec3 rnd = vec3(
            hash13(c),
            hash13(c + vec3(17.3, 41.1, 9.2)),
            hash13(c + vec3(53.7, 11.4, 29.8))
          );
          float d = length(off + 0.15 + 0.70 * rnd - f);
          minD = min(minD, d);
        }
      }
    }
    float bowl = smoothstep(0.18, 0.36, minD) - 1.0;
    float rimD = (minD - 0.38) * 14.0;
    float rim = exp(-(rimD * rimD)) * 0.42;
    return bowl * 0.55 + rim;
  }

  // Monumental-scale 2D-on-sphere zonal fluid advection (slow, stately, crisp Juno-style shear!)
  vec3 sampleGasFluid(vec3 p, float lat, float flowSpeed, float shearFreq) {
    float lon = atan(p.z, p.x);
    // Realistic planetary-scale drift (~25x slower so 70,000km clouds feel colossal!)
    float jet = sin(lat * shearFreq) * flowSpeed;
    float advLon = lon + uTime * (0.00055 + jet * 0.04);
    float c = cos(advLon);
    float s = sin(advLon);
    float rLat = sqrt(max(0.0001, 1.0 - lat * lat));
    vec3 sp = vec3(c * rLat, lat, s * rLat);

    vec3 w1 = vec3(
      fbm4(sp * vec3(3.4, 9.5, 3.4) + vec3(uTime * 0.0003, 0.0, 0.0)),
      fbm4(sp * vec3(4.0, 11.0, 4.0) + vec3(5.2, 1.9, 8.4)),
      fbm4(sp * vec3(3.4, 9.5, 3.4) + vec3(9.1, 4.3, 2.7))
    );
    float turb = fbm4(sp * vec3(6.2, 17.5, 6.2) + (w1 - 0.5) * 2.4);
    float fine = ridged3(sp * vec3(11.5, 28.0, 11.5) + (w1 - 0.5) * 2.0);
    float warpedLat = lat + (w1.y - 0.5) * 0.14 + (turb - 0.5) * 0.065;
    return vec3(warpedLat, turb, fine);
  }

  // Analytical Ring -> Planet concentric shadow bands (ray-plane intersection in local unit-sphere space)
  float computeRingShadow(vec3 localP, vec3 sunL) {
    if (uHasRings < 0.5) return 1.0;
    if (abs(sunL.y) < 0.001) return 1.0;
    float t = -localP.y / sunL.y;
    if (t <= 0.0) return 1.0;
    vec2 hitXZ = localP.xz + sunL.xz * t;
    float r = length(hitXZ);
    if (r < uRingInnerMult || r > uRingOuterMult) return 1.0;

    float vr = (r - uRingInnerMult) / max(0.001, uRingOuterMult - uRingInnerMult);
    float edge = smoothstep(0.0, 0.05, vr) * (1.0 - smoothstep(0.93, 1.0, vr));
    float bands = 0.52 + 0.30 * sin(vr * 52.0) + 0.18 * cos(vr * 143.0);
    float cassD = (vr - 0.62) * 28.0;
    float cassini = 1.0 - exp(-(cassD * cassD)) * 0.85;
    float dens = clamp(bands * cassini * edge, 0.0, 1.0);
    return 1.0 - dens * 0.78;
  }

  void main() {
    vec3 p = normalize(vLocalDir);
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 Ls = normalize(vSunLocal);

    // Orthonormal tangent basis on sphere for 3-tap bump normals & cloud shadows
    vec3 upRef = abs(p.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 T_loc = normalize(cross(upRef, p));
    vec3 B_loc = cross(p, T_loc);
    vec3 sunTan = Ls - p * dot(Ls, p);
    float sunTanLen = length(sunTan);
    vec3 sunTanDir = sunTanLen > 0.001 ? sunTan / sunTanLen : T_loc;

    float rawNdl = dot(N, L);
    float ndv = max(0.0, dot(N, V));
    float fresnel = pow(max(1.0 - ndv, 1e-4), 3.2);
    float lat = p.y;

    vec3 albedo = vec3(0.5);
    vec3 emissive = vec3(0.0);
    float specMask = 0.0;
    float bumpDx = 0.0;
    float bumpDy = 0.0;
    float bumpStrength = 0.0;
    float cloudShadow = 1.0;

    if (uKind == 0) {
      // 0: ICE / OCEANIC WORLD (Clouds cast real directional shadows onto oceans & glaciers!)
      float cont = fbm4(p * 3.1 + vec3(2.4, -1.1, 5.7));
      float cracks = ridged3(p * 7.8 + vec3(1.2));
      float cracksU = ridged3((p + T_loc * 0.008) * 7.8 + vec3(1.2));
      float cracksV = ridged3((p + B_loc * 0.008) * 7.8 + vec3(1.2));
      float iceMask = smoothstep(0.42, 0.62, cont + abs(lat) * 0.32);

      vec3 deepOcean = vec3(0.03, 0.09, 0.17);
      vec3 glacialIce = mix(vec3(0.56, 0.70, 0.80), vec3(0.90, 0.95, 0.99), smoothstep(0.35, 0.82, cracks));
      vec3 riftBlue = vec3(0.18, 0.44, 0.64);
      vec3 surface = mix(deepOcean, mix(glacialIce, riftBlue, smoothstep(0.74, 0.92, cracks) * 0.55), iceMask);

      // Floating cloud deck + 1-tap sun-offset shadow onto surface below!
      vec3 cloudOff = vec3(uTime * 0.004, 0.0, 1.3);
      float cNow = smoothstep(0.48, 0.78, fbm4(p * 5.2 + cloudOff));
      float cSun = smoothstep(0.48, 0.78, fbm4((p + sunTanDir * 0.016) * 5.2 + cloudOff));
      cloudShadow = 1.0 - cSun * (1.0 - cNow * 0.6) * 0.62;

      surface *= cloudShadow;
      albedo = mix(surface, vec3(0.94, 0.97, 1.0), cNow * 0.78);
      specMask = (1.0 - iceMask) * (1.0 - cNow) * cloudShadow * 0.42;

      bumpDx = (cracksU - cracks) * iceMask;
      bumpDy = (cracksV - cracks) * iceMask;
      bumpStrength = 1.65;
    } else if (uKind == 1) {
      // 1: BARREN CRATERED ROCKY WORLD (True 3D Voronoi circular impact craters + raking relief!)
      float eps = 0.005;
      // 1-scale 3D Voronoi craters + consistent offset high-freq noise3 detail (3x27 instead of 6x27 -> 2x faster on potato GPUs, true finite-difference derivative!)
      float c0 = craterLayer(p, 5.5) * 0.65 + noise3(p * 13.0 + vec3(3.7)) * 0.35;
      float cU = craterLayer(p + T_loc * eps, 5.5) * 0.65 + noise3((p + T_loc * eps) * 13.0 + vec3(3.7)) * 0.35;
      float cV = craterLayer(p + B_loc * eps, 5.5) * 0.65 + noise3((p + B_loc * eps) * 13.0 + vec3(3.7)) * 0.35;

      float h0 = fbm4(p * 4.2 + vec3(9.1, 3.3, -4.2)) + c0 * 0.55;
      float hU = fbm4((p + T_loc * eps) * 4.2 + vec3(9.1, 3.3, -4.2)) + cU * 0.55;
      float hV = fbm4((p + B_loc * eps) * 4.2 + vec3(9.1, 3.3, -4.2)) + cV * 0.55;

      vec3 maria = vec3(0.11, 0.12, 0.14);
      vec3 highland = vec3(0.42, 0.35, 0.28);
      vec3 ejecta = vec3(0.62, 0.56, 0.49);
      albedo = mix(maria, highland, smoothstep(0.32, 0.72, h0));
      albedo = mix(albedo, ejecta, clamp(c0 * 1.4, 0.0, 0.45));

      bumpDx = hU - h0;
      bumpDy = hV - h0;
      bumpStrength = 4.2;
    } else if (uKind == 2) {
      // 2: JUPITER — Baked Navier-Stokes Multi-Density Fluid (NASA Juno filaments + pearls + polar cyclones!)
      if (uUseFluid > 0.5) {
        vec2 uv0 = dirToEquirect(p);
        vec2 uvSun = dirToEquirect(normalize(p + sunTanDir * 0.008));
        vec2 uvU = dirToEquirect(normalize(p + T_loc * 0.005));
        vec2 uvV = dirToEquirect(normalize(p + B_loc * 0.005));

        vec4 d0 = texture2D(uFluidDye, uv0);
        vec4 dSun = texture2D(uFluidDye, uvSun);
        vec2 vel = texture2D(uFluidVel, uv0).xy;
        float bU = texture2D(uFluidDye, uvU).b;
        float bV = texture2D(uFluidDye, uvV).b;

        // Subtle high-frequency cirrus wisps advected along the exact Navier-Stokes velocity vector
        vec3 flowP = p * 28.0 + vec3(vel.x * 1.2, vel.y * 1.2, 0.0);
        float micro = (fbm4(flowP) - 0.5) * 0.14;
        float upperSilk = clamp(d0.b + micro, 0.0, 1.0);
        float midSilk = clamp(d0.g + micro * 0.7, 0.0, 1.0);

        // Authentic NASA Juno / Voyager palette (jupiter_4.jpg & jupiter_5.jpg):
        // High-value dusty ivory-cream zones, muted sandstone/sienna belts, cool pale slate-blue poles!
        float polar = smoothstep(0.54, 0.90, abs(lat));
        vec3 deepBelt  = mix(vec3(0.62, 0.48, 0.38), vec3(0.30, 0.39, 0.50), polar);
        vec3 midOchre  = mix(vec3(0.84, 0.70, 0.55), vec3(0.56, 0.64, 0.73), polar * 0.75);
        vec3 creamZone = mix(vec3(0.99, 0.98, 0.95), vec3(0.86, 0.91, 0.95), polar * 0.50);
        vec3 greatSpot = vec3(0.82, 0.42, 0.25);

        albedo = deepBelt;
        albedo = mix(albedo, midOchre, smoothstep(0.08, 0.90, midSilk));
        float deckShadow = 1.0 - clamp((dSun.b - upperSilk) * 0.38, 0.0, 0.14);
        albedo *= deckShadow;
        albedo = mix(albedo, creamZone, smoothstep(0.18, 0.92, upperSilk) * 0.90);
        albedo = mix(albedo, greatSpot, smoothstep(0.15, 0.80, d0.a) * 0.86);

        bumpDx = (bU - upperSilk) * 0.28;
        bumpDy = (bV - upperSilk) * 0.28;
        bumpStrength = 0.5;

        // Rare localized sub-cloud night-side lightning flashes inside deep dark troughs
        float nightJ = 1.0 - smoothstep(-0.20, 0.04, rawNdl);
        if (nightJ > 0.01) {
          vec3 cellId = floor(p * 14.0);
          float cellRnd = hash13(cellId);
          float pulse = pow(max(0.0, sin(uTime * (2.6 + cellRnd * 4.5) + cellRnd * 91.0)), 36.0);
          float boltMask = step(0.84, cellRnd) * smoothstep(0.35, 0.80, d0.b) * pulse;
          emissive += vec3(0.75, 0.88, 1.0) * boltMask * nightJ * 1.6;
        }
      } else {
        vec3 fl = sampleGasFluid(p, lat, 0.018, 18.0);
        albedo = mix(vec3(0.68, 0.41, 0.21), vec3(0.90, 0.82, 0.70), sin(fl.x * 26.0) * 0.5 + 0.5);
      }
    } else if (uKind == 3) {
      // 3: URANUS — Silky Low-Vorticity Navier-Stokes Cyan-Jade Ice Giant
      if (uUseFluid > 0.5) {
        vec4 d0 = texture2D(uFluidDye, dirToEquirect(p));
        vec3 deepCyan = vec3(0.22, 0.56, 0.68);
        vec3 midAqua = vec3(0.54, 0.84, 0.88);
        vec3 polarHood = vec3(0.80, 0.95, 0.97);
        albedo = mix(deepCyan, midAqua, smoothstep(0.15, 0.85, d0.g * 0.6 + d0.b * 0.4));
        albedo = mix(albedo, polarHood, smoothstep(0.50, 0.92, abs(lat)) * 0.52 + d0.b * 0.14);
      } else {
        albedo = vec3(0.45, 0.78, 0.84);
      }
    } else {
      // 4: ADRIAN (Project Hail Mary) — Navier-Stokes Emerald/Teal-Gold Multi-Deck Fluid + Night Bioluminescence
      if (uUseFluid > 0.5) {
        vec2 uv0 = dirToEquirect(p);
        vec2 uvSun = dirToEquirect(normalize(p + sunTanDir * 0.009));
        vec2 uvU = dirToEquirect(normalize(p + T_loc * 0.005));
        vec2 uvV = dirToEquirect(normalize(p + B_loc * 0.005));

        vec4 d0 = texture2D(uFluidDye, uv0);
        vec4 dSun = texture2D(uFluidDye, uvSun);
        vec2 vel = texture2D(uFluidVel, uv0).xy;
        float bU = texture2D(uFluidDye, uvU).b;
        float bV = texture2D(uFluidDye, uvV).b;

        vec3 flowP = p * 24.0 + vec3(vel.x * 1.2, vel.y * 1.2, 0.0);
        float micro = (fbm4(flowP) - 0.5) * 0.14;
        float upperSilk = clamp(d0.b + micro, 0.0, 1.0);
        float midSilk = clamp(d0.g + micro * 0.7, 0.0, 1.0);

        vec3 deepAbyss = vec3(0.08, 0.24, 0.27);
        vec3 emeraldBelt = vec3(0.18, 0.54, 0.45);
        vec3 goldFilament = vec3(0.82, 0.81, 0.52);

        float deckShadow = 1.0 - clamp((dSun.b - upperSilk) * 0.55, 0.0, 0.20);
        albedo = mix(deepAbyss, emeraldBelt, smoothstep(0.08, 0.92, midSilk)) * deckShadow;
        albedo = mix(albedo, goldFilament, smoothstep(0.18, 0.94, upperSilk) * 0.82);

        bumpDx = (bU - upperSilk) * 0.35;
        bumpDy = (bV - upperSilk) * 0.35;
        bumpStrength = 0.65;

        float nightMask = 1.0 - smoothstep(-0.24, 0.06, rawNdl);
        emissive = vec3(0.10, 0.62, 0.44) * smoothstep(0.45, 0.88, d0.b) * nightMask * 0.34;
        if (nightMask > 0.01) {
          vec3 cellId = floor(p * 13.0);
          float cellRnd = hash13(cellId + 7.1);
          float pulse = pow(max(0.0, sin(uTime * (2.4 + cellRnd * 4.2) + cellRnd * 73.0)), 38.0);
          float boltMask = step(0.85, cellRnd) * smoothstep(0.35, 0.82, d0.b) * pulse;
          emissive += vec3(0.55, 1.0, 0.85) * boltMask * nightMask * 1.45;
        }
      } else {
        albedo = vec3(0.14, 0.52, 0.44);
      }
    }

    // Apply tangent-space bump perturbation for crisp raking terminator relief
    vec3 wT = normalize(cross(abs(N.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), N));
    vec3 wB = cross(N, wT);
    vec3 Np = normalize(N - (wT * bumpDx + wB * bumpDy) * bumpStrength);
    float ndl = dot(Np, L);

    // Bi-directional Ring -> Planet shadow stripes
    float ringShadow = computeRingShadow(p, Ls);

    // Material-accurate BRDF diffuse term
    float diffuse;
    if (uKind == 1) {
      // Rocky: Lommel-Seeliger dusty regolith (flat dusty face + razor-sharp harsh terminator)
      float lit = max(0.0, ndl);
      diffuse = (lit / (lit + ndv * 0.55 + 0.14)) * 1.25 * smoothstep(-0.04, 0.12, rawNdl);
    } else if (uKind >= 2) {
      // Gas Giants: Minnaert velvety deep-atmosphere limb-darkening
      float lit = max(0.0, ndl);
      diffuse = pow(max(lit, 1e-4), 1.15) * pow(max(ndv, 0.08), 0.24) * 1.22;
    } else {
      // Ice / Oceanic: crisp smooth terminator
      diffuse = smoothstep(-0.06, 0.22, ndl) * (0.25 + 0.75 * max(0.0, ndl));
    }

    // Rayleigh sunset transmittance along the grazing terminator!
    float ssD = (rawNdl - 0.03) * 6.5;
    float sunsetBand = exp(-(ssD * ssD)) * ringShadow;
    vec3 sunTint = mix(uSunColor, uSunsetColor, clamp(sunsetBand * (uKind == 1 ? 0.22 : 0.78), 0.0, 1.0));

    vec3 col = albedo * sunTint * (0.008 + 0.992 * diffuse * ringShadow);

    // Specular solar glint on liquid oceans (broken up by cloud & ring shadows!)
    if (specMask > 0.01) {
      vec3 H = normalize(L + V);
      float spec = pow(max(0.0, dot(Np, H)), 44.0) * specMask * max(0.0, rawNdl) * ringShadow;
      col += uSunColor * spec * 1.1;
    }

    // Aerial perspective: looking toward the horizon looks through thicker sunlit air
    float horizonHaze = pow(max(1.0 - ndv, 1e-4), 2.6) * smoothstep(-0.18, 0.45, rawNdl) * ringShadow;
    col = mix(col, uAtmoColor * 0.92, clamp(horizonHaze * 0.52 * uAtmoStrength, 0.0, 0.75));

    // Crisp Rayleigh + Mie sunlit limb scatter
    float sunLimb = smoothstep(-0.24, 0.40, rawNdl);
    col += mix(uAtmoColor, uSunsetColor, sunsetBand * 0.55) * fresnel * sunLimb * uAtmoStrength * 0.95;

    col += emissive;
    gl_FragColor = vec4(col, 1.0);
    #include <logdepthbuf_fragment>
  }
`;

const CLOUD_DECK_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vLocalDir = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
    #include <logdepthbuf_vertex>
  }
`;

/**
 * NMS-style Concentric Floating Upper Cloud Deck (1 extra draw call):
 * - Physically parallaxes over the deeper planet/storm surface below
 * - 2-phase curl-flow band advection (continuous rolling shear without UV stretching)
 * - Terminator cloud-top overhang (high clouds catch grazing sunset slightly past geometric shadow)
 */
const CLOUD_DECK_FRAG = /* glsl */ `
  precision highp float;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  uniform int uKind;
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSunsetColor;
  uniform float uUseFluid;
  uniform sampler2D uFluidDye;

  vec2 dirToEquirectC(vec3 d) {
    float lon = atan(d.z, d.x) / 6.2831853 + 0.5;
    float lat = asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5;
    return vec2(lon, lat);
  }

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = hash13(i + vec3(0,0,0));
    float n100 = hash13(i + vec3(1,0,0));
    float n010 = hash13(i + vec3(0,1,0));
    float n110 = hash13(i + vec3(1,1,0));
    float n001 = hash13(i + vec3(0,0,1));
    float n101 = hash13(i + vec3(1,0,1));
    float n011 = hash13(i + vec3(0,1,1));
    float n111 = hash13(i + vec3(1,1,1));
    float nx00 = mix(n000, n100, u.x);
    float nx10 = mix(n010, n110, u.x);
    float nx01 = mix(n001, n101, u.x);
    float nx11 = mix(n011, n111, u.x);
    return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * noise3(p);
      p = p * 2.08 + vec3(11.7, 23.1, 7.4);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 p = normalize(vLocalDir);
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    float ndl = dot(N, L);

    // 2-phase cyclic flowmap blend (continuous rolling shear, zero stretching!)
    float phaseA = fract(uTime * 0.008);
    float phaseB = fract(uTime * 0.008 + 0.5);
    float blend = abs(phaseA * 2.0 - 1.0);

    vec3 freq = uKind == 0 ? vec3(5.8, 5.8, 5.8) : vec3(4.6, 13.5, 4.6);
    float flow = sin(p.y * 14.0) * 0.35;
    float nA = fbm3(p * freq + vec3(phaseA * flow, 0.0, phaseA * 0.25));
    float nB = fbm3(p * freq + vec3(phaseB * flow + 4.3, 0.0, phaseB * 0.25 + 2.1));
    float wisp = mix(nA, nB, blend);

    float alpha = 0.0;
    vec3 tint = vec3(1.0);

    if (uKind == 0) {
      // Ice World: crisp floating white/silver cyclone clouds
      alpha = smoothstep(0.50, 0.82, wisp) * 0.58;
      tint = vec3(0.95, 0.98, 1.0);
    } else if (uUseFluid > 0.5) {
      // Gas Giants: sample the Navier-Stokes Upper Ammonia/Gold Cirrus Deck (B channel)
      // so the floating parallax shell aligns with the exact fluid vortices underneath!
      float fluidUpper = texture2D(uFluidDye, dirToEquirectC(p)).b;
      if (uKind == 2) {
        alpha = smoothstep(0.48, 0.90, fluidUpper) * 0.44;
        tint = mix(vec3(0.94, 0.88, 0.78), vec3(0.97, 0.98, 1.0), fluidUpper);
      } else if (uKind == 3) {
        alpha = smoothstep(0.54, 0.88, fluidUpper) * 0.22;
        tint = vec3(0.84, 0.97, 0.98);
      } else {
        alpha = smoothstep(0.46, 0.88, fluidUpper) * 0.50;
        tint = mix(vec3(0.50, 0.90, 0.72), vec3(0.96, 0.92, 0.58), fluidUpper);
      }
    } else {
      alpha = smoothstep(0.48, 0.82, wisp) * 0.46;
      tint = vec3(0.95, 0.90, 0.78);
    }

    if (alpha < 0.01) discard;

    // Terminator cloud-top overhang: high clouds stay lit slightly further past geometric shadow!
    float lit = smoothstep(-0.14, 0.22, ndl);
    float ssC = (ndl + 0.02) * 5.8;
    float sunset = exp(-(ssC * ssC));
    vec3 lightCol = mix(uSunColor, uSunsetColor, sunset * 0.72);
    vec3 col = tint * lightCol * (0.01 + 0.99 * lit);

    gl_FragColor = vec4(col, alpha * (0.15 + 0.85 * lit));
    #include <logdepthbuf_fragment>
  }
`;

const ATMO_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
    #include <logdepthbuf_vertex>
  }
`;

/**
 * Outer Atmospheric Halo with Rayleigh Sunset Rim + Henyey-Greenstein Mie Forward-Scattering
 * (lights up a blazing silver/gold/emerald crescent when the sun swings behind the limb!).
 */
const ATMO_FRAG = /* glsl */ `
  precision highp float;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  uniform vec3 uSunDir;
  uniform vec3 uAtmoColor;
  uniform vec3 uSunsetColor;
  uniform float uAtmoStrength;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    float ndl = dot(N, L);
    float rim = pow(clamp(1.0 - abs(dot(N, V)), 1e-4, 1.0), 4.0);

    // Henyey-Greenstein Mie forward-scattering toward the sun (g = 0.68)
    float cosTheta = dot(-V, L);
    float g = 0.68;
    float mie = (1.0 - g * g) / pow(max(0.12, 1.0 + g * g - 2.0 * g * cosTheta), 1.5);
    float mieBoost = 1.0 + clamp(mie * 0.28, 0.0, 1.8);

    float sunMask = smoothstep(-0.32, 0.42, ndl);
    float ssA = (ndl + 0.04) * 5.2;
    float sunset = exp(-(ssA * ssA));
    vec3 scatterCol = mix(uAtmoColor, uSunsetColor, sunset * 0.55) * mieBoost;

    float alpha = rim * sunMask * 0.58 * uAtmoStrength;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(scatterCol, alpha);
    #include <logdepthbuf_fragment>
  }
`;

const RING_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  varying vec3 vWorldPos;
  varying float vRadial;

  uniform float uInnerR;
  uniform float uOuterR;

  void main() {
    vRadial = (length(position.xz) - uInnerR) / max(1.0, uOuterR - uInnerR);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
    #include <logdepthbuf_vertex>
  }
`;

const RING_FRAG = /* glsl */ `
  precision highp float;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  varying vec3 vWorldPos;
  varying float vRadial;

  uniform vec3 uSunDir;
  uniform vec3 uPlanetPos;
  uniform float uPlanetRadius;
  uniform vec3 uRingColorA;
  uniform vec3 uRingColorB;

  void main() {
    float edge = smoothstep(0.0, 0.06, vRadial) * (1.0 - smoothstep(0.92, 1.0, vRadial));
    float b1 = 0.52 + 0.30 * sin(vRadial * 52.0) + 0.18 * cos(vRadial * 143.0);
    float cassR = (vRadial - 0.62) * 28.0;
    float cassini = 1.0 - exp(-(cassR * cassR)) * 0.85;
    float density = clamp(b1 * cassini, 0.0, 1.0);

    vec3 rel = vWorldPos - uPlanetPos;
    float proj = dot(rel, normalize(uSunDir));
    float perpSq = max(0.0, dot(rel, rel) - proj * proj);
    float umbra = step(proj, 0.0) * (1.0 - smoothstep(uPlanetRadius * 0.985, uPlanetRadius * 1.015, sqrt(perpSq)));

    vec3 col = mix(uRingColorA, uRingColorB, density) * (1.0 - umbra * 0.97);
    gl_FragColor = vec4(col, edge * density * 0.72);
    #include <logdepthbuf_fragment>
  }
`;

export interface FullSizePlanetHandle {
  group: THREE.Group;
  spec: FullSizePlanetSpec;
  bearing: THREE.Vector3;
  update: (timeSec: number, dt: number) => void;
  updateRingLod: (camera: THREE.PerspectiveCamera, viewportHeightPx: number, timeSec: number) => void;
  getRingLodLevel: () => number;
  setAltitude: (altitudeM: number) => void;
  setPosition: (pos: THREE.Vector3) => void;
  setSun: (sunDir: THREE.Vector3, sunColor?: THREE.ColorRepresentation) => void;
  dispose: () => void;
}

const PLANET_BEARING = new THREE.Vector3(-0.46, -0.18, -0.87).normalize();

export function createFullSizePlanet(
  kind: PlanetArchetype,
  sunDir: THREE.Vector3,
  sunColor: THREE.ColorRepresentation = '#ffdfa8',
  altitudeM = 22_000_000,
  renderer?: THREE.WebGLRenderer,
  simW = 512,
  radiusOverrideM?: number,
): FullSizePlanetHandle {
  const baseSpec = PLANET_SPECS[kind];
  const spec =
    radiusOverrideM && radiusOverrideM > 0
      ? { ...baseSpec, radiusM: radiusOverrideM }
      : baseSpec;
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  // Bake 1-shot GPU Navier-Stokes multi-density fluid texture for gas giants!
  let bakedFluid: BakedGasFluid | null = null;
  let currentSimW = simW;
  let currentFluidParams: GasFluidParams | null = GAS_FLUID_PRESETS[kind]
    ? { ...GAS_FLUID_PRESETS[kind]! }
    : null;
  if (renderer && currentFluidParams) {
    // Potato-GPU: bake the dye deck at 1024x512 (4x faster & 4x less VRAM than 2048x1024 on sector warp)
    bakedFluid = bakeGasGiantFluid(renderer, currentFluidParams, currentSimW, currentSimW / 2, 1024, 512);
  }

  const planetPos = PLANET_BEARING.clone().multiplyScalar(spec.radiusM + altitudeM);
  group.position.copy(planetPos);
  group.rotation.z = spec.tiltRad;

  const planetGeo = new THREE.SphereGeometry(spec.radiusM, 72, 54);
  geometries.push(planetGeo);

  const planetMat = new THREE.ShaderMaterial({
    vertexShader: PLANET_VERT,
    fragmentShader: PLANET_FRAG,
    uniforms: {
      uKind: { value: ARCHETYPE_IDX[kind] },
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uSunColor: { value: new THREE.Color(sunColor) },
      uAtmoColor: { value: new THREE.Color(spec.atmoColor) },
      uSunsetColor: { value: new THREE.Color(spec.sunsetColor) },
      uAtmoStrength: { value: spec.atmoStrength },
      uHasRings: { value: spec.hasRings ? 1.0 : 0.0 },
      uRingInnerMult: { value: spec.ringInnerMult ?? 1.35 },
      uRingOuterMult: { value: spec.ringOuterMult ?? 2.35 },
      uUseFluid: { value: bakedFluid ? 1.0 : 0.0 },
      uFluidDye: { value: bakedFluid ? bakedFluid.dyeTexture : null },
      uFluidVel: { value: bakedFluid ? bakedFluid.velocityTexture : null },
    },
  });
  materials.push(planetMat);

  const planetMesh = new THREE.Mesh(planetGeo, planetMat);
  planetMesh.frustumCulled = false;
  group.add(planetMesh);

  // NMS-style Floating Concentric Upper Cloud Deck (only on planets with atmospheres/clouds)
  let cloudMat: THREE.ShaderMaterial | null = null;
  let cloudMesh: THREE.Mesh | null = null;
  if (spec.cloudDeckScale > 1.0) {
    const cloudGeo = new THREE.SphereGeometry(spec.radiusM * spec.cloudDeckScale, 64, 48);
    geometries.push(cloudGeo);
    cloudMat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_DECK_VERT,
      fragmentShader: CLOUD_DECK_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uKind: { value: ARCHETYPE_IDX[kind] },
        uTime: { value: 0 },
        uSunDir: { value: sunDir.clone().normalize() },
        uSunColor: { value: new THREE.Color(sunColor) },
        uSunsetColor: { value: new THREE.Color(spec.sunsetColor) },
        uUseFluid: { value: bakedFluid ? 1.0 : 0.0 },
        uFluidDye: { value: bakedFluid ? bakedFluid.dyeTexture : null },
      },
    });
    materials.push(cloudMat);
    cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    cloudMesh.frustumCulled = false;
    group.add(cloudMesh);
  }

  let atmoMat: THREE.ShaderMaterial | null = null;
  if (spec.atmoShellScale > 1.0) {
    const atmoGeo = new THREE.SphereGeometry(spec.radiusM * spec.atmoShellScale, 56, 40);
    geometries.push(atmoGeo);
    atmoMat = new THREE.ShaderMaterial({
      vertexShader: ATMO_VERT,
      fragmentShader: ATMO_FRAG,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uSunDir: { value: sunDir.clone().normalize() },
        uAtmoColor: { value: new THREE.Color(spec.atmoColor) },
        uSunsetColor: { value: new THREE.Color(spec.sunsetColor) },
        uAtmoStrength: { value: spec.atmoStrength },
      },
    });
    materials.push(atmoMat);
    const atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
    atmoMesh.frustumCulled = false;
    group.add(atmoMesh);
  }

  let ringMat: THREE.ShaderMaterial | null = null;
  let ringLod: PlanetaryRingLodHandle | null = null;
  if (spec.hasRings) {
    const innerR = spec.radiusM * (spec.ringInnerMult ?? 1.35);
    const outerR = spec.radiusM * (spec.ringOuterMult ?? 2.35);
    const ringGeo = new THREE.RingGeometry(innerR, outerR, 128, 1);
    ringGeo.rotateX(Math.PI * 0.5);
    geometries.push(ringGeo);

    const [cA, cB] = spec.ringTint ?? ['#8eb4cc', '#eef4fa'];
    ringMat = new THREE.ShaderMaterial({
      vertexShader: RING_VERT,
      fragmentShader: RING_FRAG,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uInnerR: { value: innerR },
        uOuterR: { value: outerR },
        uSunDir: { value: sunDir.clone().normalize() },
        uPlanetPos: { value: planetPos.clone() },
        uPlanetRadius: { value: spec.radiusM },
        uRingColorA: { value: new THREE.Color(cA) },
        uRingColorB: { value: new THREE.Color(cB) },
      },
    });
    materials.push(ringMat);
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.frustumCulled = false;
    group.add(ringMesh);

    // 6-Level Screen-Space-Pixel Ring LOD (breaks rings out of flat plane into 3D chips/boulders when close!)
    ringLod = createPlanetaryRingLod(spec.radiusM, innerR, outerR, cB);
    group.add(ringLod.group);
  }

  return {
    group,
    spec,
    bearing: PLANET_BEARING.clone(),
    update(timeSec: number, simDtSec: number) {
      planetMat.uniforms.uTime.value = timeSec;
      const radPerSec = (Math.PI * 2) / (spec.dayHours * 3600);
      planetMesh.rotation.y += simDtSec * radPerSec;
      if (cloudMat && cloudMesh) {
        cloudMat.uniforms.uTime.value = timeSec;
        // Upper cloud deck super-rotates ~8% faster than lower deck for real physical parallax!
        cloudMesh.rotation.y += simDtSec * radPerSec * 1.08;
      }
    },
    updateRingLod(camera: THREE.PerspectiveCamera, viewportHeightPx: number, timeSec: number) {
      if (!ringLod || !ringMat) return;
      ringLod.update(
        camera,
        viewportHeightPx,
        group.position,
        group.quaternion,
        ringMat.uniforms.uSunDir.value as THREE.Vector3,
        timeSec,
      );
    },
    getRingLodLevel: () => (ringLod ? ringLod.getActiveLod() : 5),
    setAltitude(nextAltitudeM: number) {
      const nextPos = PLANET_BEARING.clone().multiplyScalar(spec.radiusM + nextAltitudeM);
      group.position.copy(nextPos);
      if (ringMat) {
        ringMat.uniforms.uPlanetPos.value.copy(nextPos);
      }
    },
    setPosition(nextPos: THREE.Vector3) {
      group.position.copy(nextPos);
      if (ringMat) {
        ringMat.uniforms.uPlanetPos.value.copy(nextPos);
      }
    },
    setSun(nextDir: THREE.Vector3, nextColor?: THREE.ColorRepresentation) {
      // Copy straight into each uniform vector — no per-frame Vector3.clone() allocation!
      planetMat.uniforms.uSunDir.value.copy(nextDir).normalize();
      if (nextColor !== undefined) planetMat.uniforms.uSunColor.value.set(nextColor);
      if (cloudMat) {
        cloudMat.uniforms.uSunDir.value.copy(nextDir).normalize();
        if (nextColor !== undefined) cloudMat.uniforms.uSunColor.value.set(nextColor);
      }
      if (atmoMat) atmoMat.uniforms.uSunDir.value.copy(nextDir).normalize();
      if (ringMat) ringMat.uniforms.uSunDir.value.copy(nextDir).normalize();
    },
    dispose() {
      ringLod?.dispose();
      bakedFluid?.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
