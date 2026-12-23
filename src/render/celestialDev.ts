import * as THREE from 'three';
import { NebulaPalette } from '../rng.ts';
import { createSolarMidground } from './asteroids.ts';
import { BlackHoleHandle, createBlackHole } from './blackHole.ts';
import { createLocalDustField } from './dustClouds.ts';
import {
  createFullSizePlanet,
  FullSizePlanetHandle,
  PLANET_SPECS,
  PlanetArchetype,
} from './planets.ts';
import { bakeProceduralSkybox, createCrispStarfield, SkyboxArchetype } from './skybox.ts';
import { createFullSizeStar, FullSizeStarHandle, StarArchetype } from './stars.ts';

interface SectorThemePreset {
  id: string;
  label: string;
  archetype: SkyboxArchetype;
  seed: string;
  palette: NebulaPalette;
  sunDir: [number, number, number];
  sunColor: string;
  fillSky: string;
  fillGround: string;
  dustShadow: string;
  dustLit: string;
  nebula: number;
  rift: number;
  stars: number;
  haze: number;
}

const SECTOR_THEMES: SectorThemePreset[] = [
  {
    id: 'nebula',
    label: 'TEAL & RUST',
    archetype: 'nebula',
    seed: 'CHADEISSON-01',
    palette: {
      name: 'Teal & Rust',
      deep: '#060c11',
      mid: '#132830',
      dust: '#4a2b1d',
      glow: '#c98548',
      starTint: '#ffd9a8',
    },
    sunDir: [-0.62, 0.34, -0.7],
    sunColor: '#ffdfa8',
    fillSky: '#4a768e',
    fillGround: '#1a120d',
    dustShadow: '#162933',
    dustLit: '#d89b5c',
    nebula: 1.05,
    rift: 0.8,
    stars: 1.0,
    haze: 0.55,
  },
  {
    id: 'starfield',
    label: 'DEEP VOID',
    archetype: 'starfield',
    seed: 'ATACAMA-VOID-01',
    palette: {
      name: 'Deep Void',
      deep: '#010204',
      mid: '#060a0f',
      dust: '#111820',
      glow: '#546b80',
      starTint: '#d8ecff',
    },
    sunDir: [0.38, 0.32, -0.87],
    sunColor: '#e6f0ff',
    fillSky: '#243547',
    fillGround: '#05070a',
    dustShadow: '#0d1720',
    dustLit: '#7ab8db',
    nebula: 0.45,
    rift: 0.85,
    stars: 1.35,
    haze: 0.04,
  },
  {
    id: 'pitch-black',
    label: 'PITCH BLACK',
    archetype: 'starfield',
    seed: 'STARK-ECLIPSE-09',
    palette: {
      name: 'Pitch Black',
      deep: '#000000',
      mid: '#020305',
      dust: '#06080c',
      glow: '#24303c',
      starTint: '#e4eef8',
    },
    sunDir: [0.38, 0.32, -0.87],
    sunColor: '#eef4ff',
    fillSky: '#16202b',
    fillGround: '#030406',
    dustShadow: '#080e14',
    dustLit: '#5f87a3',
    nebula: 0.0,
    rift: 0.9,
    stars: 1.25,
    haze: 0.0,
  },
  {
    id: 'cluster',
    label: 'CLUSTER',
    archetype: 'cluster',
    seed: 'CORE-HUB-03',
    palette: {
      name: 'Galactic Core',
      deep: '#080706',
      mid: '#201912',
      dust: '#4c3a22',
      glow: '#e8c488',
      starTint: '#ffe8be',
    },
    sunDir: [0.22, 0.18, -0.96],
    sunColor: '#ffe3ad',
    fillSky: '#7d6646',
    fillGround: '#1c140b',
    dustShadow: '#241c13',
    dustLit: '#ecc078',
    nebula: 0.95,
    rift: 0.55,
    stars: 1.25,
    haze: 0.32,
  },
  {
    id: 'remnant',
    label: 'REMNANT',
    archetype: 'remnant',
    seed: 'VEIL-SCAR-04',
    palette: {
      name: 'Veil Remnant',
      deep: '#04070b',
      mid: '#10242d',
      dust: '#5a2614',
      glow: '#e07a3c',
      starTint: '#d8f0ff',
    },
    sunDir: [-0.55, 0.22, -0.8],
    sunColor: '#ffcaa0',
    fillSky: '#3a6678',
    fillGround: '#24110b',
    dustShadow: '#162830',
    dustLit: '#e07b42',
    nebula: 1.1,
    rift: 0.65,
    stars: 1.1,
    haze: 0.2,
  },
  {
    id: 'abyss',
    label: 'HALO RIM',
    archetype: 'abyss',
    seed: 'HALO-EDGE-05',
    palette: {
      name: 'Halo Abyss',
      deep: '#020407',
      mid: '#0b121c',
      dust: '#222d3d',
      glow: '#e0c69a',
      starTint: '#e6effa',
    },
    sunDir: [0.15, -0.1, -0.98],
    sunColor: '#ffe4ba',
    fillSky: '#39475c',
    fillGround: '#080a0e',
    dustShadow: '#101822',
    dustLit: '#c9b491',
    nebula: 1.05,
    rift: 0.6,
    stars: 1.0,
    haze: 0.12,
  },
];

interface DustPalettePreset {
  id: string;
  label: string;
  shadow: string;
  lit: string;
}

const DUST_PALETTES: DustPalettePreset[] = [
  { id: 'rust-teal', label: 'RUST & TEAL', shadow: '#162933', lit: '#d89b5c' },
  { id: 'golden-ore', label: 'GOLD ORE', shadow: '#241c13', lit: '#ecc078' },
  { id: 'ice-veil', label: 'ICE VEIL', shadow: '#12202e', lit: '#8fd2f5' },
  { id: 'ion-violet', label: 'ION HAZE', shadow: '#1b142c', lit: '#b584f0' },
];

/** Builds a crisp ~18m brutalist scout corvette for unmistakable scale reference. */
function buildReferenceScoutShip(): THREE.Group {
  const ship = new THREE.Group();

  const hullMat = new THREE.MeshStandardMaterial({
    color: '#5a626a',
    roughness: 0.72,
    metalness: 0.35,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: '#b87a3d',
    roughness: 0.6,
    metalness: 0.25,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: '#20262c',
    roughness: 0.85,
    metalness: 0.45,
  });
  const deckLightMat = new THREE.MeshBasicMaterial({ color: '#ffdfa8' });
  const thrusterMat = new THREE.MeshBasicMaterial({ color: '#78e6ff' });

  const core = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.2, 13.5), hullMat);
  ship.add(core);

  const prow = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.5, 5.2), hullMat);
  prow.position.set(0, -0.1, 8.2);
  ship.add(prow);

  const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.25, 10.5), trimMat);
  stripe.position.set(0, 1.18, 1.2);
  ship.add(stripe);

  const bridge = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.1, 3.4), darkMat);
  bridge.position.set(0, 1.65, -1.8);
  ship.add(bridge);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 2.4, 6), darkMat);
  mast.position.set(0.55, 2.8, -2.5);
  ship.add(mast);

  for (const side of [-1, 1]) {
    const sponson = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.3, 8.8), darkMat);
    sponson.position.set(side * 2.8, -0.15, -0.6);
    ship.add(sponson);

    const lightStrip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 3.2), deckLightMat);
    lightStrip.position.set(side * 3.52, 0.15, 0.4);
    ship.add(lightStrip);

    const nozzle = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.1, 0.5), thrusterMat);
    nozzle.position.set(side * 1.45, 0, -6.95);
    ship.add(nozzle);
  }

  const engineGlow = new THREE.PointLight('#68d8ff', 14, 42, 1.8);
  engineGlow.position.set(0, 0, -8.2);
  ship.add(engineGlow);

  return ship;
}

class ShipTrail {
  public readonly line: THREE.Line;
  private readonly maxPts = 110;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly history: THREE.Vector3[] = [];

  constructor() {
    this.positions = new Float32Array(this.maxPts * 3);
    this.colors = new Float32Array(this.maxPts * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    geo.setDrawRange(0, 0);

    const mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.line = new THREE.Line(geo, mat);
    this.line.frustumCulled = false;
  }

  public push(pos: THREE.Vector3): void {
    this.history.unshift(pos.clone());
    if (this.history.length > this.maxPts) this.history.pop();

    for (let i = 0; i < this.history.length; i++) {
      const p = this.history[i];
      const t = 1 - i / this.maxPts;
      const fade = t * t;
      this.positions[i * 3] = p.x;
      this.positions[i * 3 + 1] = p.y;
      this.positions[i * 3 + 2] = p.z;
      this.colors[i * 3] = 0.42 * fade;
      this.colors[i * 3 + 1] = 0.84 * fade;
      this.colors[i * 3 + 2] = 1.0 * fade;
    }

    const geo = this.line.geometry;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.setDrawRange(0, this.history.length);
  }
}

// --- Renderer & Scene (Logarithmic Depth for 18m ship + 70,000km Gas Giants!) ---
const container = document.getElementById('viewport')!;
const dpr = Math.min(window.devicePixelRatio, 1.25);
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  logarithmicDepthBuffer: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(dpr);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
// 1e14m far plane (~668 AU!) under logarithmic depth handles 18m ships + true AU planetary orbits!
const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.5, 1e14);

let activeTheme = SECTOR_THEMES[0];
let currentSeed = activeTheme.seed;
// True Heliocentric Orbit: Star sits FIXED in the inertial sky, Planet revolves around the Star!
const FIXED_STAR_DIR = new THREE.Vector3(0.55, 0.24, -0.80).normalize();
let planetOrbitDeg = 0; // 0° = planet parked right in front of our 18m scout ship!
const sunDir = FIXED_STAR_DIR.clone();

// Synchronized Sector Lighting + Planetshine Bounce Light on orbiting ships
const sunLight = new THREE.DirectionalLight(activeTheme.sunColor, 2.8);
sunLight.position.copy(sunDir).multiplyScalar(1000);
scene.add(sunLight);

const planetshineLight = new THREE.DirectionalLight('#7ec8f2', 0.72);
planetshineLight.position.set(-460, -180, -870);
scene.add(planetshineLight);

const fillLight = new THREE.HemisphereLight(activeTheme.fillSky, activeTheme.fillGround, 0.42);
scene.add(fillLight);

// Fused 1-Shot Baked Cubemap Skybox (~0ms/frame runtime!) for smooth nebula/Milky Way
// (uStarDensity = 0 on the cubemap because crisp native-res stars come from createCrispStarfield!)
const bakedSky = bakeProceduralSkybox(
  renderer,
  activeTheme.palette,
  currentSeed,
  {
    archetype: activeTheme.archetype,
    sunDir,
    sunColor: activeTheme.sunColor,
    nebulaIntensity: activeTheme.nebula,
    riftStrength: activeTheme.rift,
    starDensity: 0.0,
    sunHaze: activeTheme.haze,
  },
  1024,
);
scene.background = bakedSky.cubeTexture;

// Native-screen-resolution razor-sharp spectral starfield (zero blurry cubemap gradient circles!)
const crispStars = createCrispStarfield(currentSeed, 3600, dpr);
crispStars.setBrightness(activeTheme.stars);
scene.add(crispStars.points);

// 1. Local Dust Cloud (Pre-baked 2x2 atlas)
const dust = createLocalDustField('CELESTIAL-DUST-01', {
  wispCount: 44,
  moteCount: 900,
  radius: 340,
  shadowColor: activeTheme.dustShadow,
  litColor: activeTheme.dustLit,
  sunDir,
  density: 1.0,
});
scene.add(dust.group);

// 2. 3-Tier Asteroid LOD + Far-System Moonlet
const midground = createSolarMidground('SOLAR-MID-01', sunDir, dpr);
scene.add(midground.group);

// 3. Full-Size Planet (2,400 km – 70,000 km true-scale radius, 1-shot sector-load baked!)
let activePlanet: FullSizePlanetHandle | null = null;
let activePlanetKind: PlanetArchetype | 'none' = 'ice';
let orbitAltitudeKm = 22000;

// 4. Full-Size Sector Star or Standalone Schwarzschild Black Hole at TRUE AU DISTANCE!
const AU_METERS = 149_597_870_700; // 1 Astronomical Unit in meters
const SECONDS_PER_YEAR = 365.25 * 86400;

type CelestialLightSource = StarArchetype | 'black_hole';
let activeStar: FullSizeStarHandle | null = null;
let activeBlackHole: BlackHoleHandle | null = null;
let activeStarKind: CelestialLightSource = 'g_gold';
let orbitRadiusAU = 1.0; // Default 1.00 AU (Earth orbit, 365.25-day Keplerian period!)

function setPlanet(kind: PlanetArchetype | 'none'): void {
  activePlanetKind = kind;
  if (activePlanet) {
    scene.remove(activePlanet.group);
    activePlanet.dispose();
    activePlanet = null;
  }
  const starLightColor = activeStar?.spec.lightColor ?? activeTheme.sunColor;
  if (kind !== 'none') {
    activePlanet = createFullSizePlanet(
      kind,
      sunDir,
      starLightColor,
      orbitAltitudeKm * 1000,
      renderer,
    );
    scene.add(activePlanet.group);
    planetshineLight.color.set(activePlanet.spec.planetshineColor);
    planetshineLight.intensity = activePlanet.spec.planetshineIntensity;
    planetshineLight.position.copy(activePlanet.bearing).multiplyScalar(1000);
  } else {
    planetshineLight.intensity = 0;
  }
  planetModesWrap?.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b.dataset.planet === kind);
  });
}

function setStar(kind: CelestialLightSource): void {
  activeStarKind = kind;
  if (activeBlackHole) {
    scene.remove(activeBlackHole.group);
    activeBlackHole.dispose();
    activeBlackHole = null;
  }
  if (activeStar) {
    scene.remove(activeStar.group);
    activeStar.dispose();
    activeStar = null;
  }

  const starPosInit = FIXED_STAR_DIR.clone().multiplyScalar(orbitRadiusAU * AU_METERS);
  if (kind === 'black_hole') {
    activeBlackHole = createBlackHole(starPosInit, bakedSky.cubeTexture);
    scene.add(activeBlackHole.group);
  } else {
    activeStar = createFullSizeStar(kind, starPosInit);
    scene.add(activeStar.group);
  }

  syncAllSunLighting();
  starModesWrap?.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b.dataset.star === kind);
  });
}

// Reference Small Scout Ship
const ship = buildReferenceScoutShip();
scene.add(ship);
const trail = new ShipTrail();
scene.add(trail.line);

// --- Camera State ---
let followShip = true;
let paused = false;
let simTime = 0;
let orbitYaw = 0.65;
let orbitPitch = 0.28;
let orbitDist = 52;
const camTarget = new THREE.Vector3();

let dragging = false;
let lastX = 0;
let lastY = 0;
const keys = new Set<string>();

const camModeEl = document.getElementById('cam-mode')!;
const fpsEl = document.getElementById('fps-readout')!;
const lodEl = document.getElementById('lod-readout')!;
const focusBtn = document.getElementById('btn-focus')!;
const pauseBtn = document.getElementById('btn-pause')!;

lodEl.textContent = `LOD0: ${midground.stats.lod0Hero} HERO · LOD1: -- 3D · LOD2: -- 2D PX`;

function setFollowShip(next: boolean): void {
  followShip = next;
  camModeEl.textContent = followShip ? 'CAM: FOLLOW SHIP' : 'CAM: FREE ORIGIN';
  focusBtn.classList.toggle('active', followShip);
}

function computeSolarIrradianceAU(au: number): number {
  // Perceptually compressed inverse-square curve anchored at 1.00 AU:
  // 0.15 AU (Mercury-hot) = ~4.2x, 1.00 AU = 1.00x, 5.2 AU (Jupiter) = ~0.22x, 10 AU = ~0.14x
  return THREE.MathUtils.clamp(Math.pow(1.0 / Math.max(0.08, au), 1.05), 0.14, 4.5);
}

/** Kepler's 3rd Law: orbital period in Earth days for a 1-solar-mass star (T_yr = a_AU^1.5). */
function keplerPeriodDays(au: number): number {
  return 365.25 * Math.pow(Math.max(0.05, au), 1.5);
}

const tmpLitColor = new THREE.Color();
const tmpStarPos = new THREE.Vector3();
const tmpPlanetPos = new THREE.Vector3();
const tmpPlanetSunDir = new THREE.Vector3();
const tmpPlanetToOrigin = new THREE.Vector3();

// Heliocentric orbital path line (faint tactical cyan ellipse centered on the fixed Star)
const orbitRingPts: THREE.Vector3[] = [];
for (let i = 0; i <= 128; i++) {
  const a = (i / 128) * Math.PI * 2;
  orbitRingPts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
}
const orbitRingGeo = new THREE.BufferGeometry().setFromPoints(orbitRingPts);
const orbitRingMat = new THREE.LineBasicMaterial({
  color: '#72d6f5',
  transparent: true,
  opacity: 0.24,
  depthWrite: false,
});
const orbitRingLine = new THREE.Line(orbitRingGeo, orbitRingMat);
orbitRingLine.frustumCulled = false;
scene.add(orbitRingLine);

function syncAllSunLighting(): void {
  const irr = computeSolarIrradianceAU(orbitRadiusAU);
  const baseCol =
    activeBlackHole?.lightColor ?? activeStar?.spec.lightColor ?? activeTheme.sunColor;
  const baseInt =
    activeBlackHole?.lightIntensity ?? activeStar?.spec.lightIntensity ?? 2.8;

  // 1. Star sits FIXED at true physical AU distance along FIXED_STAR_DIR!
  sunDir.copy(FIXED_STAR_DIR);
  tmpStarPos.copy(FIXED_STAR_DIR).multiplyScalar(orbitRadiusAU * AU_METERS);
  sunLight.position.copy(sunDir).multiplyScalar(1000);
  sunLight.color.set(baseCol);
  sunLight.intensity = baseInt * irr;

  tmpLitColor.set(baseCol).multiplyScalar(irr);
  if (activeBlackHole) {
    activeBlackHole.setPosition(tmpStarPos);
  } else if (activeStar) {
    activeStar.setPosition(tmpStarPos);
  }
  midground.setSun(sunDir, tmpLitColor);

  // 2. Planet revolves on a TRUE HELIOCENTRIC ORBIT around the stationary Star!
  if (activePlanet) {
    const startOffset = activePlanet.bearing
      .clone()
      .multiplyScalar(activePlanet.spec.radiusM + orbitAltitudeKm * 1000);
    // Vector from stationary Star -> Planet's starting point (defines orbital radius & plane!)
    const relStart = startOffset.clone().sub(tmpStarPos);
    const orbitR = Math.hypot(relStart.x, relStart.z);
    const startAng = Math.atan2(relStart.z, relStart.x);
    const curAng = startAng + THREE.MathUtils.degToRad(planetOrbitDeg);

    tmpPlanetPos.set(
      tmpStarPos.x + Math.cos(curAng) * orbitR,
      tmpStarPos.y + relStart.y * Math.cos(THREE.MathUtils.degToRad(planetOrbitDeg)),
      tmpStarPos.z + Math.sin(curAng) * orbitR,
    );
    activePlanet.setPosition(tmpPlanetPos);

    // Position the subtle cyan orbital-path circle around the stationary Star
    orbitRingLine.visible = true;
    orbitRingLine.position.set(tmpStarPos.x, tmpStarPos.y, tmpStarPos.z);
    orbitRingLine.scale.set(orbitR, 1, orbitR);

    // Compute TRUE physical sunlight vector from Star -> Planet!
    tmpPlanetSunDir.subVectors(tmpStarPos, tmpPlanetPos).normalize();
    activePlanet.setSun(tmpPlanetSunDir, tmpLitColor);

    // Update Planetshine bounce light direction & intensity from planet's live position
    tmpPlanetToOrigin.copy(tmpPlanetPos).normalize();
    planetshineLight.position.copy(tmpPlanetToOrigin).multiplyScalar(1000);
    const distScale = THREE.MathUtils.clamp(
      (activePlanet.spec.radiusM + orbitAltitudeKm * 1000) / Math.max(1, tmpPlanetPos.length()),
      0.05,
      1.0,
    );
    planetshineLight.intensity =
      activePlanet.spec.planetshineIntensity * Math.min(2.2, irr) * distScale;
  } else {
    orbitRingLine.visible = false;
  }
}

function applySectorTheme(theme: SectorThemePreset, seedOverride?: string): void {
  activeTheme = theme;
  currentSeed = seedOverride ?? theme.seed;

  sunLight.color.set(theme.sunColor);
  fillLight.color.set(theme.fillSky);
  fillLight.groundColor.set(theme.fillGround);

  bakedSky.rebake(renderer, theme.archetype, theme.palette, currentSeed, {
    sunDir,
    sunColor: theme.sunColor,
    nebulaIntensity: theme.nebula,
    riftStrength: theme.rift,
    starDensity: 0.0, // Crisp stars come from native-res Points layer!
    sunHaze: theme.haze,
  });
  crispStars.setBrightness(theme.stars);
  activeBlackHole?.setEnvMap(bakedSky.cubeTexture);

  dust.wispMaterial.uniforms.uShadowColor.value.set(theme.dustShadow);
  dust.wispMaterial.uniforms.uLitColor.value.set(theme.dustLit);
  dust.moteMaterial.uniforms.uShadowColor.value.set(theme.dustShadow);
  dust.moteMaterial.uniforms.uLitColor.value.set(theme.dustLit);
  syncAllSunLighting();

  skyModesWrap.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b.dataset.theme === theme.id);
  });
}

container.addEventListener('pointerdown', (e) => {
  dragging = true;
  lastX = e.clientX;
  lastY = e.clientY;
  container.setPointerCapture(e.pointerId);
});
container.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - lastX;
  const dy = e.clientY - lastY;
  lastX = e.clientX;
  lastY = e.clientY;
  orbitYaw -= dx * 0.005;
  orbitPitch = Math.max(-Math.PI * 0.46, Math.min(Math.PI * 0.46, orbitPitch + dy * 0.005));
});
container.addEventListener('pointerup', () => {
  dragging = false;
});
container.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    orbitDist = Math.max(14, Math.min(1800, orbitDist * Math.exp(e.deltaY * 0.0012)));
  },
  { passive: false },
);

window.addEventListener('keydown', (e) => {
  const code = e.code;
  if (code === 'KeyF') {
    setFollowShip(true);
    return;
  }
  if (
    code === 'KeyW' ||
    code === 'KeyA' ||
    code === 'KeyS' ||
    code === 'KeyD' ||
    code === 'KeyQ' ||
    code === 'KeyE'
  ) {
    keys.add(code);
    if (followShip) setFollowShip(false);
  }
});
window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- UI Panel Wiring ---
const planetModesWrap = document.getElementById('planet-modes')!;
const planetButtons: Array<{ id: PlanetArchetype | 'none'; label: string }> = [
  { id: 'jupiter', label: 'JUPITER · 70,000km' },
  { id: 'adrian', label: 'ADRIAN · 42,000km' },
  { id: 'uranus', label: 'URANUS · 25,300km' },
  { id: 'ice', label: 'ICE RINGED · 6,400km' },
  { id: 'rocky', label: 'ROCKY · 2,400km' },
  { id: 'none', label: 'NONE' },
];
for (const pb of planetButtons) {
  const btn = document.createElement('button');
  btn.textContent = pb.label;
  btn.dataset.planet = pb.id;
  if (pb.id === activePlanetKind) btn.classList.add('active');
  btn.addEventListener('click', () => setPlanet(pb.id));
  planetModesWrap.appendChild(btn);
}
// Suppress unused import check for PLANET_SPECS
void PLANET_SPECS;

const slAltitude = document.getElementById('sl-altitude') as HTMLInputElement;
const valAltitude = document.getElementById('val-altitude')!;
slAltitude.addEventListener('input', () => {
  orbitAltitudeKm = Number(slAltitude.value);
  valAltitude.textContent = `${orbitAltitudeKm.toLocaleString()} km`;
  syncAllSunLighting();
});

const slPhase = document.getElementById('sl-phase') as HTMLInputElement;
const valPhase = document.getElementById('val-phase')!;
let timeScale = 1; // 1 = true real-time Keplerian speed, 86400 = 1 day/s, 864000 = 10 days/s

slPhase.value = '0';
valPhase.textContent = '0°';
slPhase.addEventListener('input', () => {
  planetOrbitDeg = Number(slPhase.value);
  valPhase.textContent = `${planetOrbitDeg.toFixed(1)}°`;
  syncAllSunLighting();
});

document.getElementById('orbit-speed-btns')?.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => {
  btn.addEventListener('click', () => {
    timeScale = Number(btn.dataset.orbit ?? 1);
    document
      .getElementById('orbit-speed-btns')
      ?.querySelectorAll('button')
      .forEach((b) => b.classList.toggle('active', b === btn));
  });
});

// --- Sector Star / Black Hole Selector & True AU Orbital Radius Slider ---
const starModesWrap = document.getElementById('star-modes')!;
const starButtons: Array<{ id: CelestialLightSource; label: string }> = [
  { id: 'black_hole', label: 'BLACK HOLE' },
  { id: 'g_gold', label: 'G · GOLD' },
  { id: 'k_amber', label: 'K · AMBER' },
  { id: 'm_red', label: 'M · RED' },
  { id: 'o_blue', label: 'O · BLUE' },
  { id: 'pulsar', label: 'PULSAR' },
];
for (const sb of starButtons) {
  const btn = document.createElement('button');
  btn.textContent = sb.label;
  btn.dataset.star = sb.id;
  if (sb.id === activeStarKind) btn.classList.add('active');
  btn.addEventListener('click', () => setStar(sb.id));
  starModesWrap.appendChild(btn);
}

const slStarDist = document.getElementById('sl-stardist') as HTMLInputElement;
const valStarDist = document.getElementById('val-stardist')!;
function updateAuReadout(): void {
  const days = keplerPeriodDays(orbitRadiusAU);
  const periodStr = days >= 730 ? `${(days / 365.25).toFixed(1)}y` : `${Math.round(days)}d`;
  const irr = computeSolarIrradianceAU(orbitRadiusAU);
  valStarDist.textContent = `${orbitRadiusAU.toFixed(2)} AU · ${periodStr} (${irr.toFixed(2)}×)`;
}
updateAuReadout();
slStarDist.addEventListener('input', () => {
  orbitRadiusAU = Number(slStarDist.value);
  updateAuReadout();
  syncAllSunLighting();
});

// Spawn initial Sector Star & Full-Size Planet (1-shot sector load!)
setStar(activeStarKind);
setPlanet(activePlanetKind);

const skyModesWrap = document.getElementById('sky-modes')!;
for (const theme of SECTOR_THEMES) {
  const btn = document.createElement('button');
  btn.textContent = theme.label;
  btn.dataset.theme = theme.id;
  if (theme.id === activeTheme.id) btn.classList.add('active');
  btn.addEventListener('click', () => applySectorTheme(theme));
  skyModesWrap.appendChild(btn);
}

document.getElementById('btn-random-seed')?.addEventListener('click', () => {
  const sx = Math.floor(Math.random() * 999) - 500;
  const sy = Math.floor(Math.random() * 999) - 500;
  const sz = Math.floor(Math.random() * 999) - 500;
  applySectorTheme(activeTheme, `SECTOR(${sx},${sy},${sz})`);
});

const paletteWrap = document.getElementById('dust-palettes')!;
for (const p of DUST_PALETTES) {
  const btn = document.createElement('button');
  btn.textContent = p.label;
  if (p.id === DUST_PALETTES[0].id) btn.classList.add('active');
  btn.addEventListener('click', () => {
    dust.wispMaterial.uniforms.uShadowColor.value.set(p.shadow);
    dust.wispMaterial.uniforms.uLitColor.value.set(p.lit);
    dust.moteMaterial.uniforms.uShadowColor.value.set(p.shadow);
    dust.moteMaterial.uniforms.uLitColor.value.set(p.lit);
    paletteWrap.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
  });
  paletteWrap.appendChild(btn);
}

const slDensity = document.getElementById('sl-density') as HTMLInputElement;
const valDensity = document.getElementById('val-density')!;
slDensity.addEventListener('input', () => {
  const v = Number(slDensity.value);
  dust.setDensity(v);
  valDensity.textContent = v.toFixed(2);
});

focusBtn.addEventListener('click', () => setFollowShip(true));
pauseBtn.addEventListener('click', () => {
  paused = !paused;
  pauseBtn.classList.toggle('active', paused);
  pauseBtn.textContent = paused ? 'RESUME' : 'PAUSE';
});

const panel = document.getElementById('panel')!;
const collapseBtn = document.getElementById('btn-collapse')!;
collapseBtn.addEventListener('click', () => {
  panel.classList.toggle('collapsed');
  collapseBtn.textContent = panel.classList.contains('collapsed') ? '+' : '−';
});

function evalShipCircuit(t: number, out: THREE.Vector3): THREE.Vector3 {
  const w = 0.17;
  out.set(Math.sin(t * w) * 185, Math.sin(t * w * 1.5) * 38, Math.sin(t * w * 2.0) * 110);
  return out;
}

const posNow = new THREE.Vector3();
const posNext = new THREE.Vector3();
const fwdVec = new THREE.Vector3();
const rightVec = new THREE.Vector3();
const upVec = new THREE.Vector3(0, 1, 0);
const tailWorld = new THREE.Vector3();

let prevMs = performance.now();
let fpsFrames = 0;
let fpsAccum = 0;
function animate(nowMs: number): void {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (nowMs - prevMs) / 1000);
  prevMs = nowMs;

  fpsFrames++;
  fpsAccum += dt;
  if (fpsAccum >= 0.4) {
    fpsEl.textContent = `${Math.round(fpsFrames / fpsAccum)} FPS`;
    fpsFrames = 0;
    fpsAccum = 0;
  }

  if (!paused) {
    simTime += dt;
    evalShipCircuit(simTime, posNow);
    evalShipCircuit(simTime + 0.08, posNext);
    ship.position.copy(posNow);
    ship.lookAt(posNext);
    ship.rotateZ(Math.cos(simTime * 0.17 * 2.0) * 0.32);

    tailWorld.set(0, 0, -7.2).applyMatrix4(ship.matrixWorld);
    trail.push(tailWorld);

    // True Keplerian Heliocentric Orbit: deg/sec = (360 / (SECONDS_PER_YEAR * a_AU^1.5)) * timeScale!
    const periodSec = SECONDS_PER_YEAR * Math.pow(Math.max(0.05, orbitRadiusAU), 1.5);
    const degPerSec = (360 / periodSec) * timeScale;
    planetOrbitDeg = (planetOrbitDeg + dt * degPerSec) % 360;
    syncAllSunLighting();
    slPhase.value = String(Math.round(planetOrbitDeg));
    valPhase.textContent = `${planetOrbitDeg.toFixed(2)}°`;
  }

  dust.update(simTime, sunDir);
  // Real sidereal planetary rotation scaled by timeScale (capped at 1 day/s so fast orbital timelapse doesn't strobe)
  activePlanet?.update(simTime, paused ? 0 : dt * Math.min(timeScale, 86400));
  activePlanet?.updateRingLod(camera, window.innerHeight, simTime);
  activeStar?.update(simTime, paused ? 0 : dt);
  activeBlackHole?.update(simTime, paused ? 0 : dt);

  if (followShip) {
    camTarget.lerp(ship.position, 1 - Math.exp(-8 * dt));
  } else {
    const panSpeed = Math.max(28, orbitDist * 1.2) * dt;
    camera.getWorldDirection(fwdVec);
    fwdVec.y = 0;
    if (fwdVec.lengthSq() > 1e-4) fwdVec.normalize();
    rightVec.crossVectors(fwdVec, upVec).normalize();

    if (keys.has('KeyW')) camTarget.addScaledVector(fwdVec, panSpeed);
    if (keys.has('KeyS')) camTarget.addScaledVector(fwdVec, -panSpeed);
    if (keys.has('KeyD')) camTarget.addScaledVector(rightVec, panSpeed);
    if (keys.has('KeyA')) camTarget.addScaledVector(rightVec, -panSpeed);
    if (keys.has('KeyE')) camTarget.y += panSpeed;
    if (keys.has('KeyQ')) camTarget.y -= panSpeed;
  }

  const cx = camTarget.x + Math.sin(orbitYaw) * Math.cos(orbitPitch) * orbitDist;
  const cy = camTarget.y + Math.sin(orbitPitch) * orbitDist;
  const cz = camTarget.z + Math.cos(orbitYaw) * Math.cos(orbitPitch) * orbitDist;
  camera.position.set(cx, cy, cz);
  camera.lookAt(camTarget);

  // Keep native-resolution crisp starfield locked to camera (infinite parallax, zero blur!)
  crispStars.points.position.copy(camera.position);

  // Update unified screen-space pixel LOD (even when paused, so WASD flight resolves 2D->3D seamlessly)
  midground.update(paused ? 0.08 : dt, camera, window.innerHeight);
  if (fpsAccum === 0) {
    lodEl.textContent = `LOD0: ${midground.stats.lod0Hero} HERO · LOD1: ${midground.stats.lod1Mesh} 3D · LOD2: ${midground.stats.lod2Pixel} 2D PX`;
  }

  renderer.render(scene, camera);
}

evalShipCircuit(0, posNow);
ship.position.copy(posNow);
camTarget.copy(posNow);
requestAnimationFrame(animate);
