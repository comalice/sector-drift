import { Vec3d, vec3d } from './origin.ts';
import { CosmicResource } from './techSchema.ts';

/** Deterministic 128-bit string hash (cyrb128). */
export function hashString(str: string): [number, number, number, number] {
  let h1 = 1779033703,
    h2 = 3144134277,
    h3 = 1013904242,
    h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  return [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
}

/** Deterministic PRNG (sfc32). */
export class SeededRNG {
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(seed: string) {
    const [a, b, c, d] = hashString(seed);
    this.a = a;
    this.b = b;
    this.c = c;
    this.d = d;
    // Warm up
    for (let i = 0; i < 12; i++) this.next();
  }

  /** Returns float in [0, 1). */
  next(): number {
    this.a |= 0;
    this.b |= 0;
    this.c |= 0;
    this.d |= 0;
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) | 0;
    return (t >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  int(min: number, max: number): number {
    return Math.floor(this.range(min, max + 1));
  }

  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }
}

export type BodyKind = 'star' | 'terrestrial' | 'desert' | 'ice' | 'gas-giant' | 'moon' | 'comet';

export interface CelestialBodyData {
  id: string;
  name: string;
  kind: BodyKind;
  parentId: string | null;
  radius: number; // meters
  orbitRadius: number; // semi-major axis in meters around parent
  orbitEccentricity: number; // 0 = circle, 0.5-0.75 = comet ellipse
  orbitInclination: number; // radians off ecliptic plane
  orbitNode: number; // longitude of ascending node (radians)
  orbitAngle: number; // current orbital anomaly (radians)
  orbitSpeed: number; // rad/s (varies by radius/body)
  tilt: number; // axial tilt radians
  spinSpeed: number; // axial rotation rad/s
  colorPrimary: string;
  colorSecondary: string;
  atmosphereColor: string | null;
  hasRings: boolean;
  ringInner: number;
  ringOuter: number;
  ringColor: string;
  seed: number;
  position: Vec3d; // computed world meters
}

/** Compute 3D world position on an inclined elliptical orbit around `parentPos`. */
export function computeOrbitalPosition(
  parentPos: Vec3d,
  body: CelestialBodyData,
  angle: number,
): Vec3d {
  const a = body.orbitRadius;
  const e = body.orbitEccentricity;
  const b = a * Math.sqrt(Math.max(0.05, 1 - e * e));
  // Local orbital plane coordinates (focus shifted by a*e)
  const lx = Math.cos(angle) * a - a * e;
  const lz = Math.sin(angle) * b;

  // Apply orbital inclination around X, then ascending node around Y
  const cosI = Math.cos(body.orbitInclination);
  const sinI = Math.sin(body.orbitInclination);
  const iy = lz * sinI;
  const iz = lz * cosI;

  const cosN = Math.cos(body.orbitNode);
  const sinN = Math.sin(body.orbitNode);
  const wx = lx * cosN - iz * sinN;
  const wz = lx * sinN + iz * cosN;

  return vec3d(parentPos.x + wx, parentPos.y + iy, parentPos.z + wz);
}

export type AsteroidScaleClass = 'boulder' | 'mothership' | 'monolith' | 'moonlet' | 'planetoid';
export type ResourceRichness = 'poor' | 'standard' | 'rich' | 'pure';

export interface AsteroidData {
  id: string;
  frameBodyId: string | null;
  position: Vec3d;
  radius: number; // meters (40m boulder -> 400m mothership-scale -> 2-5km moonlet -> 8-20km planetoid!)
  scaleClass: AsteroidScaleClass;
  richness: ResourceRichness;
  rotation: [number, number, number];
  rotSpeed: [number, number, number];
  resourceType: CosmicResource;
  oreCapacity: number;
  oreRemaining: number;
  seed: number;
}

/**
 * Pick one of the 5 cosmic resources using real galactic / stellar-nucleosynthesis
 * abundance weighted by orbital zone (Volatiles > Silicates > Metals > Heavies > Exotics).
 */
function pickGalacticResource(
  rng: SeededRNG,
  zone: 'inner' | 'mid' | 'outer' | 'void' | 'anomaly',
): CosmicResource {
  const weights: Record<typeof zone, [CosmicResource, number][]> = {
    outer: [
      ['volatiles', 56],
      ['silicates', 22],
      ['metals', 12],
      ['heavies', 7],
      ['exotics', 3],
    ],
    mid: [
      ['volatiles', 38],
      ['silicates', 30],
      ['metals', 21],
      ['heavies', 8],
      ['exotics', 3],
    ],
    inner: [
      ['volatiles', 18],
      ['silicates', 30],
      ['metals', 32],
      ['heavies', 16],
      ['exotics', 4],
    ],
    void: [
      ['volatiles', 42],
      ['silicates', 26],
      ['metals', 18],
      ['heavies', 10],
      ['exotics', 4],
    ],
    anomaly: [
      ['volatiles', 18],
      ['silicates', 16],
      ['metals', 20],
      ['heavies', 24],
      ['exotics', 22],
    ],
  };
  const table = weights[zone];
  const roll = rng.next() * 100;
  let acc = 0;
  for (const [res, w] of table) {
    acc += w;
    if (roll <= acc) return res;
  }
  return 'volatiles';
}

function pickRichness(rng: SeededRNG, bias = 0): ResourceRichness {
  const roll = Math.min(0.999, rng.next() + bias);
  if (roll < 0.22) return 'poor';
  if (roll < 0.68) return 'standard';
  if (roll < 0.92) return 'rich';
  return 'pure';
}

const RICHNESS_MULT: Record<ResourceRichness, number> = {
  poor: 0.55,
  standard: 1.0,
  rich: 1.8,
  pure: 3.0,
};

export function classifyAsteroidScale(radiusMeters: number): AsteroidScaleClass {
  if (radiusMeters >= 7_000) return 'planetoid';
  if (radiusMeters >= 1_800) return 'moonlet';
  if (radiusMeters >= 550) return 'monolith';
  if (radiusMeters >= 200) return 'mothership';
  return 'boulder';
}

/**
 * True spherical volume-based ore reserve (4/3 * pi * r^3 * richness):
 * Scales naturally from quick ~200-ore boulders up to multi-million-ore Moonlets & Planetoids
 * so a single star system truly sustains centuries/millennia of industrial extraction!
 */
function computeAsteroidOreVolume(radiusMeters: number, richness: ResourceRichness): number {
  const rUnit = radiusMeters / 100; // 100m reference boulder
  const volUnits = (4 / 3) * Math.PI * rUnit * rUnit * rUnit * 22 * RICHNESS_MULT[richness];
  return Math.round(Math.max(120, volUnits));
}

export interface NebulaPalette {
  name: string;
  deep: string;
  mid: string;
  glow: string;
  dust: string;
  starTint: string;
}

export interface SectorData {
  universeKey: string;
  sx: number;
  sy: number;
  sz: number;
  seedHash: string;
  sectorClass: 'STAR SYSTEM' | 'DEEP VOID' | 'ANOMALY DRIFT';
  systemName: string;
  palette: NebulaPalette;
  bodies: CelestialBodyData[];
  asteroids: AsteroidData[];
  spawnPoint: Vec3d;
  spawnBodyId: string | null;
}

const PALETTES: readonly NebulaPalette[] = [
  {
    // Classic Homeworld 1 Kharak / Kadesh warm amber-rust
    name: 'KADESH OCHRE',
    deep: '#07060a',
    mid: '#2c1710',
    glow: '#c86428',
    dust: '#e6a04a',
    starTint: '#ffd9a0',
  },
  {
    // Homeworld 2 Hiigara cold slate-teal & burnt gold
    name: 'HIIGARA SLATE',
    deep: '#04080e',
    mid: '#0e2430',
    glow: '#2b6c82',
    dust: '#c98842',
    starTint: '#d8f0ff',
  },
  {
    // Supernova Research Station / Karos Graveyard crimson-ash
    name: 'KAROS EMBER',
    deep: '#090507',
    mid: '#2a1014',
    glow: '#8e2824',
    dust: '#d47c48',
    starTint: '#ffcaa8',
  },
  {
    // Deep abyssal indigo-cyan
    name: 'TANIS ABYSS',
    deep: '#03050b',
    mid: '#0c162b',
    glow: '#244b78',
    dust: '#62b0c8',
    starTint: '#cfe8ff',
  },
  {
    // Gritty sulfur-olive industrial nebula
    name: 'GEHENNA SULFUR',
    deep: '#060705',
    mid: '#1f2112',
    glow: '#6e6a26',
    dust: '#c7a94e',
    starTint: '#fff0ba',
  },
];

const SYLLABLES_A = [
  'KAD', 'HII', 'KAR', 'TAN', 'GEH', 'KHA', 'SAR', 'VEL', 'DRA', 'MOR', 'ZAN', 'VAY', 'TOR', 'SOL', 'ASH', 'ORV',
];
const SYLLABLES_B = [
  'ESH', 'ARA', 'OS', 'IS', 'ENNA', 'RAK', 'UM', 'ON', 'AX', 'IR', 'UL', 'AN', 'OR', 'EK', 'AL', 'ETH',
];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];

/** Check if a sector coordinate contains one of the 1% star systems. */
export function isStarSystemSector(universeKey: string, sx: number, sy: number, sz: number): boolean {
  if (sx === 0 && sy === 0 && sz === 0) return true; // Guaranteed rich starter system
  const rng = new SeededRNG(`${universeKey}::SECTOR_CHECK::${sx},${sy},${sz}`);
  return rng.next() < 0.01;
}

/** Deterministic spiral search from (sx, sy, sz) to find the next 1% star system. */
export function findNearestSystem(
  universeKey: string,
  sx: number,
  sy: number,
  sz: number,
  skipCurrent = true,
): [number, number, number] {
  for (let r = skipCurrent ? 1 : 0; r <= 24; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== r) continue;
          const tx = sx + dx;
          const ty = sy + dy;
          const tz = sz + dz;
          if (isStarSystemSector(universeKey, tx, ty, tz)) {
            return [tx, ty, tz];
          }
        }
      }
    }
  }
  return [0, 0, 0];
}

/** Generate full fractal sector data deterministically from (universeKey, sx, sy, sz). */
export function generateSector(universeKey: string, sx: number, sy: number, sz: number): SectorData {
  const key = universeKey.trim().toUpperCase() || 'KADESH-09';
  const seedStr = `${key}::SECTOR::${sx},${sy},${sz}`;
  const [h1, h2] = hashString(seedStr);
  const seedHash = ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).toUpperCase();
  const rng = new SeededRNG(seedStr);

  const hasSystem = isStarSystemSector(key, sx, sy, sz);
  const palette = rng.pick(PALETTES);
  const systemName = `${rng.pick(SYLLABLES_A)}${rng.pick(SYLLABLES_B)}-${(h1 % 900) + 100}`;

  const bodies: CelestialBodyData[] = [];
  const asteroids: AsteroidData[] = [];
  let spawnPoint = vec3d(0, 0, 0);
  let spawnBodyId: string | null = null;

  if (!hasSystem) {
    // 99% sparse deep void — eerie empty space with a few stray rogue asteroids
    const isAnomaly = rng.next() < 0.08;
    const rogueCount = isAnomaly ? 18 : rng.int(4, 10);
    for (let i = 0; i < rogueCount; i++) {
      const dist = rng.range(1_200, 14_000);
      const theta = rng.range(0, Math.PI * 2);
      const y = rng.range(-1_500, 1_500);
      const radius = i === 0 && isAnomaly ? rng.range(1_800, 3_600) : rng.range(45, 340);
      const scaleClass = classifyAsteroidScale(radius);
      const richness = pickRichness(rng, isAnomaly ? 0.18 : 0);
      const cap = computeAsteroidOreVolume(radius, richness);
      asteroids.push({
        id: scaleClass === 'moonlet' ? `MNL-${i + 1}` : `AST-${i + 1}`,
        frameBodyId: null,
        position: vec3d(Math.cos(theta) * dist, y, Math.sin(theta) * dist),
        radius,
        scaleClass,
        richness,
        rotation: [rng.range(0, 6), rng.range(0, 6), rng.range(0, 6)],
        rotSpeed: [rng.range(-0.08, 0.08), rng.range(-0.08, 0.08), rng.range(-0.08, 0.08)],
        resourceType: pickGalacticResource(rng, isAnomaly ? 'anomaly' : 'void'),
        oreCapacity: cap,
        oreRemaining: cap,
        seed: rng.int(1, 999999),
      });
    }

    return {
      universeKey: key,
      sx,
      sy,
      sz,
      seedHash,
      sectorClass: isAnomaly ? 'ANOMALY DRIFT' : 'DEEP VOID',
      systemName: isAnomaly ? `DRIFT ${systemName}` : `VOID [${sx},${sy},${sz}]`,
      palette,
      bodies,
      asteroids,
      spawnPoint,
      spawnBodyId,
    };
  }

  // 1% rich star system: Full-scale star, planets, moons, rings, asteroid belt
  const starColors = [
    { primary: '#fff1cc', secondary: '#ff9b42' },
    { primary: '#ffe0b0', secondary: '#e86828' },
    { primary: '#d8eeff', secondary: '#6cb8ff' },
    { primary: '#ffd2b8', secondary: '#d94832' },
  ];
  const starCol = rng.pick(starColors);
  const starRadius = rng.range(3.6e8, 6.8e8); // 360,000 - 680,000 km (true Sun-class scale)

  const star: CelestialBodyData = {
    id: 'STAR-0',
    name: `${systemName} PRIME`,
    kind: 'star',
    parentId: null,
    radius: starRadius,
    orbitRadius: 0,
    orbitEccentricity: 0,
    orbitInclination: 0,
    orbitNode: 0,
    orbitAngle: 0,
    orbitSpeed: 0,
    tilt: 0,
    spinSpeed: 0.002,
    colorPrimary: starCol.primary,
    colorSecondary: starCol.secondary,
    atmosphereColor: starCol.secondary,
    hasRings: false,
    ringInner: 0,
    ringOuter: 0,
    ringColor: '#ffffff',
    seed: rng.int(1, 999999),
    position: vec3d(0, 0, 0),
  };
  bodies.push(star);

  const planetCount = rng.int(4, 6);
  let currentOrbit = rng.range(7.5e9, 1.1e10); // 7.5M - 11M km (~15-20 star radii)

  let chosenSpawnPlanet: CelestialBodyData | null = null;

  for (let i = 0; i < planetCount; i++) {
    const isOuter = i >= Math.floor(planetCount * 0.5);
    let kind: BodyKind;
    let radius: number;
    let colorPrimary: string;
    let colorSecondary: string;
    let atmosphereColor: string | null = null;
    let hasRings = false;

    if (isOuter && rng.next() < 0.65) {
      kind = 'gas-giant';
      radius = rng.range(4.4e7, 7.2e7); // 44,000 - 72,000 km (true Jupiter/Saturn scale — 10x Earth!)
      const giantPalettes = [
        ['#b88858', '#6e472b', '#d9a870'],
        ['#5c8299', '#2b4354', '#8cc4de'],
        ['#a86448', '#52291c', '#d48d68'],
        ['#8e8868', '#4a4734', '#c2ba8e'],
      ];
      const gp = rng.pick(giantPalettes);
      colorPrimary = gp[0];
      colorSecondary = gp[1];
      atmosphereColor = gp[2];
      hasRings = rng.next() < 0.7;
    } else if (i === 0 || rng.next() < 0.45) {
      kind = 'desert';
      radius = rng.range(3.2e6, 6.8e6); // 3,200 - 6,800 km (Earth/Mars scale)
      colorPrimary = rng.pick(['#b57a4c', '#9c6644', '#c28c56', '#8a5a3c']);
      colorSecondary = rng.pick(['#523220', '#694028', '#42281a']);
      atmosphereColor = '#e09b5c';
    } else if (isOuter) {
      kind = 'ice';
      radius = rng.range(2.6e6, 5.8e6);
      colorPrimary = '#9cb8c9';
      colorSecondary = '#456075';
      atmosphereColor = '#84c4e8';
      hasRings = rng.next() < 0.25;
    } else {
      kind = 'terrestrial';
      radius = rng.range(4.5e6, 7.6e6);
      colorPrimary = '#4d768a';
      colorSecondary = '#8c7858';
      atmosphereColor = '#66b8e6';
      hasRings = rng.next() < 0.2;
    }

    const orbitAngle = rng.range(0, Math.PI * 2);
    const orbitSpeed = (rng.next() < 0.12 ? -1 : 1) * (0.000022 / Math.pow(currentOrbit / 1.5e9, 0.75));
    const orbitInclination = rng.range(-0.16, 0.16);
    const orbitNode = rng.range(0, Math.PI * 2);

    const planet: CelestialBodyData = {
      id: `PL-${i + 1}`,
      name: `${systemName} ${ROMAN[i] ?? i + 1}`,
      kind,
      parentId: star.id,
      radius,
      orbitRadius: currentOrbit,
      orbitEccentricity: rng.range(0, 0.08),
      orbitInclination,
      orbitNode,
      orbitAngle,
      orbitSpeed,
      tilt: rng.range(-0.42, 0.42),
      spinSpeed: rng.range(0.005, 0.028) * (rng.next() < 0.15 ? -1 : 1),
      colorPrimary,
      colorSecondary,
      atmosphereColor,
      hasRings,
      ringInner: radius * rng.range(1.4, 1.65),
      ringOuter: radius * rng.range(2.2, 2.9),
      ringColor: kind === 'ice' ? '#9ec6db' : '#c9a67c',
      seed: rng.int(1, 999999),
      position: vec3d(0, 0, 0),
    };
    planet.position = computeOrbitalPosition(star.position, planet, orbitAngle);
    const planetPos = planet.position;
    bodies.push(planet);

    // Pick planet 2 (or 1) as the dramatic Homeworld backdrop spawn planet
    if (i === 1 || (i === 0 && !chosenSpawnPlanet)) {
      chosenSpawnPlanet = planet;
    }

    // Moons (with inclined, varying-speed orbits)
    const moonCount = kind === 'gas-giant' ? rng.int(2, 3) : rng.next() < 0.6 ? 1 : 0;
    let moonOrbit = radius * rng.range(3.2, 4.2);
    for (let m = 0; m < moonCount; m++) {
      const mRadius = rng.range(radius * 0.08, Math.min(radius * 0.24, 2.2e6));
      const mAngle = rng.range(0, Math.PI * 2);
      const moon: CelestialBodyData = {
        id: `${planet.id}-M${m + 1}`,
        name: `${planet.name}${String.fromCharCode(97 + m)}`,
        kind: 'moon',
        parentId: planet.id,
        radius: mRadius,
        orbitRadius: moonOrbit,
        orbitEccentricity: rng.range(0, 0.12),
        orbitInclination: rng.range(-0.32, 0.32),
        orbitNode: rng.range(0, Math.PI * 2),
        orbitAngle: mAngle,
        orbitSpeed: (rng.next() < 0.2 ? -1 : 1) * (0.00022 / Math.sqrt(moonOrbit / radius)),
        tilt: rng.range(-0.2, 0.2),
        spinSpeed: rng.range(0.008, 0.035),
        colorPrimary: rng.pick(['#8e9499', '#9e8e7e', '#76828c']),
        colorSecondary: '#3b4046',
        atmosphereColor: null,
        hasRings: false,
        ringInner: 0,
        ringOuter: 0,
        ringColor: '#ffffff',
        seed: rng.int(1, 999999),
        position: vec3d(0, 0, 0),
      };
      moon.position = computeOrbitalPosition(planetPos, moon, mAngle);
      bodies.push(moon);
      moonOrbit += radius * rng.range(1.9, 3.0);
    }

    currentOrbit *= rng.range(1.52, 1.82); // Geometric Titius-Bode orbital spacing
  }

  // Add 1-2 inclined eccentric icy comets sweeping across the star system
  const cometCount = rng.int(1, 2);
  for (let c = 0; c < cometCount; c++) {
    const cOrbit = rng.range(9.0e9, currentOrbit * 0.85);
    const cAngle = rng.range(0, Math.PI * 2);
    const comet: CelestialBodyData = {
      id: `CMT-${c + 1}`,
      name: `COMET ${systemName.slice(0, 3)}-${c + 1}`,
      kind: 'comet',
      parentId: star.id,
      radius: rng.range(14_000, 32_000), // 14 - 32 km icy nucleus (with massive luminous coma & ion tail)
      orbitRadius: cOrbit,
      orbitEccentricity: rng.range(0.52, 0.72),
      orbitInclination: rng.range(0.38, 0.85) * (c % 2 === 0 ? 1 : -1),
      orbitNode: rng.range(0, Math.PI * 2),
      orbitAngle: cAngle,
      orbitSpeed: 0.000095 / Math.sqrt(cOrbit / 2e9),
      tilt: 0,
      spinSpeed: 0.06,
      colorPrimary: '#c6ecff',
      colorSecondary: '#58b8e8',
      atmosphereColor: '#72d6f5',
      hasRings: false,
      ringInner: 0,
      ringOuter: 0,
      ringColor: '#ffffff',
      seed: rng.int(1, 999999),
      position: vec3d(0, 0, 0),
    };
    comet.position = computeOrbitalPosition(star.position, comet, cAngle);
    bodies.push(comet);
  }

  // Place player fleet in dramatic high orbit near chosenSpawnPlanet, facing the sun-lit limb
  if (chosenSpawnPlanet) {
    spawnBodyId = chosenSpawnPlanet.id;
    const toStarAngle = Math.atan2(-chosenSpawnPlanet.position.z, -chosenSpawnPlanet.position.x);
    const offsetAngle = toStarAngle + 0.65; // dramatic terminator lighting
    const orbitalAltitude = chosenSpawnPlanet.radius * 1.48;
    spawnPoint = vec3d(
      chosenSpawnPlanet.position.x + Math.cos(offsetAngle) * orbitalAltitude,
      chosenSpawnPlanet.position.y + chosenSpawnPlanet.radius * 0.14,
      chosenSpawnPlanet.position.z + Math.sin(offsetAngle) * orbitalAltitude,
    );

    // Local orbital asteroid cluster near the fleet for mining / cover / scale reference
    const clusterCenter = vec3d(
      spawnPoint.x + Math.cos(offsetAngle + 1.2) * 5_200,
      spawnPoint.y - 350,
      spawnPoint.z + Math.sin(offsetAngle + 1.2) * 5_200,
    );

    const zone: 'inner' | 'mid' | 'outer' =
      chosenSpawnPlanet.kind === 'ice' || chosenSpawnPlanet.kind === 'gas-giant'
        ? 'outer'
        : chosenSpawnPlanet.kind === 'desert'
          ? 'inner'
          : 'mid';

    // Power-law scale ladder: boulders -> mothership-sized -> monoliths -> anchorable moonlets -> planetoid!
    for (let i = 0; i < 42; i++) {
      const a = rng.range(0, Math.PI * 2);
      let radius: number;
      let rDist: number;
      let ySpread: number;
      if (i === 0) {
        // 1 massive Planetoid (8–16 km radius, millennia-scale industrial heart of the belt!)
        radius = rng.range(8_000, 15_500);
        rDist = rng.range(34_000, 52_000);
        ySpread = 4_500;
      } else if (i <= 3) {
        // 3 Anchorable Moonlets (2.0–4.8 km radius, Stage-2 outpost foundations!)
        radius = rng.range(2_000, 4_800);
        rDist = rng.range(14_000, 29_000);
        ySpread = 2_800;
      } else if (i <= 9) {
        // 6 Kilometre-class Monoliths (600m–1.5km)
        radius = rng.range(600, 1_500);
        rDist = rng.range(5_800, 15_000);
        ySpread = 1_800;
      } else if (i <= 19) {
        // 10 Mothership-sized Asteroids (210m–480m) right around the fleet's operational pocket
        radius = rng.range(210, 480);
        rDist = rng.range(1_800, 9_500);
        ySpread = 1_100;
      } else {
        // 22 Smaller Boulders (45m–190m)
        radius = rng.range(45, 190);
        rDist = rng.range(650, 7_500);
        ySpread = 900;
      }
      const y = rng.range(-ySpread, ySpread);
      const scaleClass = classifyAsteroidScale(radius);
      const richness = pickRichness(rng, scaleClass === 'planetoid' || scaleClass === 'moonlet' ? 0.14 : 0);
      const cap = computeAsteroidOreVolume(radius, richness);
      const prefix =
        scaleClass === 'planetoid'
          ? 'PLD'
          : scaleClass === 'moonlet'
            ? 'MNL'
            : scaleClass === 'monolith'
              ? 'MON'
              : 'AST';
      const spinScale = radius > 1_500 ? 0.008 : radius > 400 ? 0.025 : 0.06;
      asteroids.push({
        id: `${prefix}-${i + 1}`,
        frameBodyId: chosenSpawnPlanet.id,
        position: vec3d(
          clusterCenter.x + Math.cos(a) * rDist,
          clusterCenter.y + y,
          clusterCenter.z + Math.sin(a) * rDist,
        ),
        radius,
        scaleClass,
        richness,
        rotation: [rng.range(0, 6), rng.range(0, 6), rng.range(0, 6)],
        rotSpeed: [
          rng.range(-spinScale, spinScale),
          rng.range(-spinScale, spinScale),
          rng.range(-spinScale, spinScale),
        ],
        resourceType: pickGalacticResource(rng, zone),
        oreCapacity: cap,
        oreRemaining: cap,
        seed: rng.int(1, 999999),
      });
    }
  }

  return {
    universeKey: key,
    sx,
    sy,
    sz,
    seedHash,
    sectorClass: 'STAR SYSTEM',
    systemName,
    palette,
    bodies,
    asteroids,
    spawnPoint,
    spawnBodyId,
  };
}

export interface GalacticStarSummary {
  sx: number;
  sy: number;
  sz: number;
  name: string;
  starColor: string;
  spectral: string;
  distSectors: number;
  planetCount: number;
  isCurrent: boolean;
}

/**
 * Deterministic 3D Galactic Neighborhood scanner:
 * Scans a (2R+1)^3 cube around [cx, cy, cz] for the active universeKey seed (~2ms for R=9)
 * and returns every real 1% Star System with its deterministic name, spectral class, and coords.
 */
export function scanStarNeighborhood(
  universeKey: string,
  cx: number,
  cy: number,
  cz: number,
  radius = 9,
): GalacticStarSummary[] {
  const key = universeKey.trim() || 'KADESH-09';
  const stars: GalacticStarSummary[] = [];

  for (let dx = -radius; dx <= radius; dx++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const sx = cx + dx;
        const sy = cy + dy;
        const sz = cz + dz;
        const isCur = dx === 0 && dy === 0 && dz === 0;
        if (!isCur && !isStarSystemSector(key, sx, sy, sz)) continue;

        const seedStr = `${key}::${sx},${sy},${sz}`;
        const [h1, h2] = hashString(seedStr);
        const rng = new SeededRNG(seedStr);
        const name = `${rng.pick(SYLLABLES_A)}${rng.pick(SYLLABLES_B)}-${(h1 % 900) + 100}`;
        const specRoll = Math.abs(h1) % 100;
        const [spectral, starColor] =
          specRoll < 10
            ? ['PULSAR', '#b8d8ff']
            : specRoll < 28
              ? ['O · BLUE', '#9bc6ff']
              : specRoll < 56
                ? ['G · GOLD', '#ffe6b0']
                : specRoll < 80
                  ? ['K · AMBER', '#ffba72']
                  : ['M · RED', '#ff7a52'];

        stars.push({
          sx,
          sy,
          sz,
          name: isCur && !isStarSystemSector(key, sx, sy, sz) ? `VOID [${sx},${sy},${sz}]` : name,
          starColor: isCur && !isStarSystemSector(key, sx, sy, sz) ? '#72d6f5' : starColor,
          spectral: isCur && !isStarSystemSector(key, sx, sy, sz) ? 'DEEP VOID' : spectral,
          distSectors: Math.hypot(dx, dy, dz),
          planetCount: isCur && !isStarSystemSector(key, sx, sy, sz) ? 0 : 2 + (Math.abs(h2) % 6),
          isCurrent: isCur,
        });
      }
    }
  }
  stars.sort((a, b) => a.distSectors - b.distSectors);
  return stars;
}
