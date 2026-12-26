import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { TacticalCamera } from './camera.ts';
import { FleetEconomy, TECH_TREE, TechId } from './economy.ts';
import {
  BoxSelectState,
  MoveDiskState,
  StatusBarsMode,
  formatEta,
  projectWorldToScreen,
  renderTacticalHud,
} from './hud.ts';
import { MODULE_CATALOG, SlotKind, computeLoadoutStats } from './loadout.ts';
import { SectorSwarm } from './network.ts';
import { Vec3d, distVec3d, formatDist, lenVec3d, subVec3d, vec3d, worldToRender } from './origin.ts';
import {
  NomadicSaveData,
  SectorBookmark,
  decodeSaveString,
  encodeSaveString,
  clearNomadicState,
  loadNomadicState,
  saveNomadicState,
} from './persistence.ts';
import {
  AsteroidData,
  CelestialBodyData,
  SectorData,
  SeededRNG,
  computeOrbitalPosition,
  findNearestSystem,
  generateSector,
} from './rng.ts';
import { SensorSystem } from './sensors.ts';
import {
  SPECIES_TREES,
} from './techEngine.ts';
import { HudController } from './ui/hudController.ts';
import { GalacticMapOverlay } from './ui/galacticMap.ts';
import {
  HudAlert,
  HudSnapshot,
  UnitCommandId,
  FormationKind,
  CicTab,
} from './ui/hudTypes.ts';
import {
  BakedSkyboxHandle,
  CrispStarfieldHandle,
  SkyboxArchetype,
  bakeProceduralSkybox,
  createCrispStarfield,
} from './render/skybox.ts';
import { DustFieldHandle, createLocalDustField } from './render/dustClouds.ts';
import {
  FullSizePlanetHandle,
  PlanetArchetype,
  createFullSizePlanet,
} from './render/planets.ts';
import {
  FullSizeStarHandle,
  StarArchetype,
  createFullSizeStar,
} from './render/stars.ts';
import {
  BeamVisual,
  FormationType,
  HostileDrone,
  PING_COOLDOWN_SEC,
  SHIP_SPECS,
  ShipClass,
  ShipEntity,
  advancePointInGravityWell,
  applyReferenceFrameDeltas,
  computeKeplerOmega,
  createStarterFleet,
  findDominantGravityWell,
  estimateTravelSeconds,
  executeBlinkJump,
  issueDockOrder,
  issueHarvestOrder,
  issueMoveOrder,
  issueOrbitOrder,
  launchDockedShips,
  recomputeShipStats,
  spawnBuiltShip,
  spawnRogueDrones,
  stepShipsSimulation,
  syncShipsRender,
} from './ships.ts';
import {
  createGlowTexture,
  createPlanetTexture,
} from './textures.ts';

function showWebglFallback(): void {
  const el = document.createElement('div');
  el.id = 'sd-webgl-fallback';
  el.style.cssText =
    'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:#070b12;color:#dce6f2;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:24px;';
  el.innerHTML = `
    <div style="max-width:480px;border:1px solid rgba(240,168,72,0.45);background:rgba(12,18,28,0.96);padding:24px 28px;box-shadow:0 16px 48px rgba(0,0,0,0.65);">
      <div style="color:#f0a848;font-size:13px;font-weight:700;letter-spacing:0.12em;margin-bottom:10px;">SECTOR DRIFT // WEBGL2 REQUIRED</div>
      <p style="font-size:12px;line-height:1.6;margin:0 0 14px 0;color:#b8c7d9;">
        Sector Drift requires a WebGL2-capable browser and GPU context to render 3D star systems and tactical fleets.
      </p>
      <p style="font-size:11px;line-height:1.5;margin:0 0 18px 0;color:#7e93ab;">
        Enable hardware acceleration in your browser settings or switch to a WebGL2-supported browser, then reload.
      </p>
      <button id="sd-webgl-retry" style="background:#f0a848;color:#070b12;border:none;padding:8px 16px;font:700 11px/1 ui-monospace,monospace;letter-spacing:0.08em;cursor:pointer;">RELOAD</button>
    </div>
  `;
  document.body.appendChild(el);
  el.querySelector('#sd-webgl-retry')?.addEventListener('click', () => window.location.reload());
}

function showWebglContextLostBanner(): void {
  if (document.getElementById('sd-webgl-lost')) return;
  const el = document.createElement('div');
  el.id = 'sd-webgl-lost';
  el.style.cssText =
    'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(7,11,18,0.88);color:#dce6f2;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:24px;';
  el.innerHTML = `
    <div style="max-width:440px;border:1px solid rgba(240,96,80,0.6);background:rgba(16,12,18,0.96);padding:20px 24px;text-align:center;">
      <div style="color:#f06050;font-size:13px;font-weight:700;letter-spacing:0.12em;margin-bottom:8px;">GPU CONTEXT LOST</div>
      <p style="font-size:11.5px;line-height:1.55;margin:0 0 16px 0;color:#c8d4e3;">
        The WebGL2 graphics context was interrupted by the browser or GPU driver. Your nomadic fleet state is saved locally.
      </p>
      <button id="sd-webgl-reload" style="background:#56e6ff;color:#070b12;border:none;padding:8px 16px;font:700 11px/1 ui-monospace,monospace;letter-spacing:0.08em;cursor:pointer;">RELOAD SECTOR</button>
    </div>
  `;
  document.body.appendChild(el);
  el.querySelector('#sd-webgl-reload')?.addEventListener('click', () => window.location.reload());
}

function startApp(): void {

// --- DOM Elements ---
const glCanvas = document.getElementById('gl-canvas') as HTMLCanvasElement;
const hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement;
const hudCtx = hudCanvas.getContext('2d')!;
const hyperspaceFlash = document.getElementById('hyperspace-flash') as HTMLDivElement;
const toastEl = document.getElementById('toast') as HTMLDivElement;

const inputKey = document.getElementById('input-key') as HTMLInputElement;
const inputSx = document.getElementById('input-sx') as HTMLInputElement;
const inputSy = document.getElementById('input-sy') as HTMLInputElement;
const inputSz = document.getElementById('input-sz') as HTMLInputElement;
const selectEntry = document.getElementById('select-entry') as HTMLSelectElement;
const btnJump = document.getElementById('btn-jump') as HTMLButtonElement;
const btnScan = document.getElementById('btn-scan') as HTMLButtonElement;
const btnMagnet = document.getElementById('btn-magnet') as HTMLButtonElement;

const hudRoot = document.getElementById('hud-root') as HTMLDivElement;
const paneNav = document.getElementById('pane-nav') as HTMLDivElement;
const paneRefit = document.getElementById('pane-refit') as HTMLDivElement;
const statOrigin = document.getElementById('stat-origin') as HTMLSpanElement;
const beaconListEl = document.getElementById('beacon-list') as HTMLDivElement;
const btnAddBeacon = document.getElementById('btn-add-beacon') as HTMLButtonElement;

const btnRefitClass = document.getElementById('btn-refit-class') as HTMLButtonElement;
const btnRefitBespoke = document.getElementById('btn-refit-bespoke') as HTMLButtonElement;
const btnDeployShipyard = document.getElementById('btn-deploy-shipyard') as HTMLButtonElement;
const btnUpgradeMoorage = document.getElementById('btn-upgrade-moorage') as HTMLButtonElement;
const labLoadoutBody = document.getElementById('lab-loadout-body') as HTMLDivElement;
const hangarBuildBody = document.getElementById('hangar-build-body') as HTMLDivElement;
const speciesModal = document.getElementById('species-modal') as HTMLDivElement;
const speciesModalGrid = document.getElementById('species-modal-grid') as HTMLDivElement;
const speciesModalPicked = document.getElementById('species-modal-picked') as HTMLSpanElement;
const btnSpeciesLaunch = document.getElementById('btn-species-launch') as HTMLButtonElement;

let peerCount = 0;
let scanlinesEnabled = true;
let bloomEnabled = true;
const hudAlerts: HudAlert[] = [];
let alertSeq = 1;
let hudController!: HudController;
let galacticMap!: GalacticMapOverlay;

// --- Three.js Renderer & Scene ---
let renderer: THREE.WebGLRenderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas: glCanvas,
    antialias: true,
    logarithmicDepthBuffer: true,
    powerPreference: 'high-performance',
  });
  if (!renderer.capabilities.isWebGL2) {
    renderer.dispose();
    throw new Error('WebGL2 context required');
  }
} catch (err) {
  console.error('[Main] WebGL2 initialization failed:', err);
  showWebglFallback();
  return;
}

glCanvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  showWebglContextLostBanner();
});

renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

const scene = new THREE.Scene();
const tacticalCam = new TacticalCamera(window.innerWidth / window.innerHeight);

// 1-shot PMREM Space Environment Map generator (0 ms/frame IBL reflections for metallic hulls!)
const pmremGenerator = new THREE.PMREMGenerator(renderer);
pmremGenerator.compileCubemapShader();
let bakedEnvRT: THREE.WebGLRenderTarget | null = null;

// Selective HDR Bloom composer (only HDR emissives > 1.05 bloom; toggleable in MENU for potato GPUs)
const canHalfFloat =
  renderer.extensions.has('EXT_color_buffer_float') ||
  renderer.extensions.has('EXT_color_buffer_half_float');
bloomEnabled = canHalfFloat;
const bloomRT = new THREE.WebGLRenderTarget(
  Math.max(1, window.innerWidth),
  Math.max(1, window.innerHeight),
  { type: canHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType, samples: 0 },
);
const composer = new EffectComposer(renderer, bloomRT);
const renderPass = new RenderPass(scene, tacticalCam.camera);
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.46, // strength
  0.34, // radius
  1.05, // HDR threshold — hulls & planets stay crisp, only plumes/beams/cages bloom!
);
const outputPass = new OutputPass();
composer.addPass(renderPass);
composer.addPass(bloomPass);
composer.addPass(outputPass);

// Dual-color holographic wireframe resource cage (snaps around hovered or actively mined asteroids)
const resourceCageGroup = new THREE.Group();
resourceCageGroup.visible = false;
const cageInnerMat = new THREE.LineBasicMaterial({
  color: new THREE.Color('#56e6ff').multiplyScalar(1.35),
  transparent: true,
  opacity: 0.65,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  toneMapped: false,
});
const cageOuterMat = new THREE.LineBasicMaterial({
  color: new THREE.Color('#56e6ff').multiplyScalar(1.2),
  transparent: true,
  opacity: 0.38,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  toneMapped: false,
});
const cageInnerMesh = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.22, 1)),
  cageInnerMat,
);
const cageOuterMesh = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(2.35, 2.35, 2.35)),
  cageOuterMat,
);
resourceCageGroup.add(cageInnerMesh, cageOuterMesh);
scene.add(resourceCageGroup);

// Lighting: Crisp directional sunlight + subtle gritty ambient/hemisphere fill
const sunLight = new THREE.DirectionalLight('#fff2dc', 2.8);
scene.add(sunLight);
const ambientFill = new THREE.HemisphereLight('#5c88a8', '#2c1e16', 0.42);
scene.add(ambientFill);

// Dynamic scene containers rebuilt on sector jump
const sectorGroup = new THREE.Group();
scene.add(sectorGroup);
const remoteGroup = new THREE.Group();
scene.add(remoteGroup);

const sectorSwarm = new SectorSwarm(remoteGroup);
sectorSwarm.onPeerCountChange = (count) => {
  peerCount = count;
  syncHud();
};
sectorSwarm.onToast = (msg) => showToast(msg);
sectorSwarm.onRemotePing = (origin, maxRadius, sourceId) => {
  sensorSystem.pings.push({
    id: Date.now() + Math.random(),
    origin,
    sourceShipId: sourceId,
    currentRadius: 0,
    maxRadius,
    speed: maxRadius / 3.2,
    age: 0,
    duration: 3.2,
  });
  showToast(`REMOTE ACTIVE LIDAR DETECTED (${sourceId.toUpperCase()})`);
};

let bakedSky: BakedSkyboxHandle | null = null;
let crispStars: CrispStarfieldHandle | null = null;
let localDust: DustFieldHandle | null = null;
let currentSector: SectorData;
let prevSectorCoords: [number, number, number] | null = null;
let ships: ShipEntity[] = [];
let drones: HostileDrone[] = [];
let beams: BeamVisual[] = [];
const economy = new FleetEconomy();
let activeCic: CicTab | null = null;
let refitMode: 'class' | 'bespoke' = 'class';
let bookmarks: SectorBookmark[] = [];
const visitedSectors = new Set<string>();
let persistedShipStates: NomadicSaveData['ships'] = [];
let hydrated = false;
const bodyMeshes = new Map<string, THREE.Object3D>();
const planetHandles = new Map<string, FullSizePlanetHandle>();
const starHandles = new Map<string, FullSizeStarHandle>();
const asteroidMeshes = new Map<
  string,
  { mesh: THREE.Mesh; opticalMat: THREE.MeshStandardMaterial; wireMat: THREE.MeshBasicMaterial }
>();
const sensorSystem = new SensorSystem();

// Interaction state
let hoveredBodyId: string | null = null;
let hoveredAsteroidId: string | null = null;
let isOrbitDragging = false;
let rightDownPos = { x: 0, y: 0 };
let lastMouse = { x: 0, y: 0 };
let shiftDown = false;
let barsMode: StatusBarsMode = 'selected';
let activeFormation: FormationType = 'delta';
let speedMatch = true;
let activeSubgroup: ShipClass | 'all' = 'all';
const controlGroups = new Map<number, string[]>();
let lastGroupRecall = { num: -1, time: 0 };
let lastShipClick = { id: '', time: 0 };

const boxSelect: BoxSelectState = { active: false, x0: 0, y0: 0, x1: 0, y1: 0 };
const moveDisk: MoveDiskState = {
  active: false,
  mode: 'move',
  anchor: vec3d(0, 0, 0),
  planePos: vec3d(0, 0, 0),
  altitudeOffset: 0,
  adjustingAltitude: false,
};

let toastTimer: number | null = null;
function showToast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 2400);

  // Also surface key tactical events in the new HudController Alert Stack
  const colonIdx = msg.indexOf(':');
  const tag = colonIdx > 0 && colonIdx <= 20 ? msg.slice(0, colonIdx).trim() : 'CIC';
  const detail = colonIdx > 0 && colonIdx <= 20 ? msg.slice(colonIdx + 1).trim() : msg;
  const severity =
    /HOSTILE|UNDER FIRE|OVERLOAD/i.test(msg)
      ? 'danger'
      : /PING|LIDAR|SCAN|TRANSIENT/i.test(msg)
        ? 'ew'
        : /INSUFFICIENT|NEED |LOCKED|NO /i.test(msg)
          ? 'warn'
          : 'info';
  hudAlerts.unshift({
    id: `AL-${alertSeq++}`,
    tag,
    detail,
    severity,
    ageSec: 0,
  });
  if (hudAlerts.length > 3) hudAlerts.length = 3;
  syncHud();
}

// --- Sector Loading & Procedural 3D Meshes ---
function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        if (m.userData?.shared === true) continue;
        const std = m as THREE.MeshStandardMaterial;
        if (std.map) std.map.dispose();
        m.dispose();
      }
    } else if (mat) {
      if (mat.userData?.shared !== true) {
        const std = mat as THREE.MeshStandardMaterial;
        if (std.map) std.map.dispose();
        mat.dispose();
      }
    }
  });
}

function clearSectorScene(): void {
  for (const h of planetHandles.values()) {
    h.dispose();
    sectorGroup.remove(h.group);
  }
  planetHandles.clear();
  for (const h of starHandles.values()) {
    h.dispose();
    sectorGroup.remove(h.group);
  }
  starHandles.clear();
  for (const entry of asteroidMeshes.values()) {
    sectorGroup.remove(entry.mesh);
    entry.mesh.geometry.dispose();
    entry.opticalMat.dispose();
    entry.wireMat.dispose();
  }
  asteroidMeshes.clear();
  while (sectorGroup.children.length > 0) {
    const child = sectorGroup.children[0];
    disposeObject3D(child);
    sectorGroup.remove(child);
  }
  bodyMeshes.clear();
  ships = [];
  drones = [];
  beams = [];
  if (localDust) {
    scene.remove(localDust.group);
    localDust.dispose();
    localDust = null;
  }
  if (crispStars) {
    scene.remove(crispStars.points);
    crispStars.dispose();
    crispStars = null;
  }
  if (bakedSky) {
    bakedSky.dispose();
    bakedSky = null;
    scene.background = null;
  }
  if (bakedEnvRT) {
    bakedEnvRT.dispose();
    bakedEnvRT = null;
    scene.environment = null;
  }
}

function buildAsteroidEntry(ast: AsteroidData): {
  mesh: THREE.Mesh;
  opticalMat: THREE.MeshStandardMaterial;
  wireMat: THREE.MeshBasicMaterial;
} {
  const geo = new THREE.DodecahedronGeometry(ast.radius, 1);
  const posAttr = geo.attributes.position;
  const rng = new SeededRNG(`AST_GEO::${ast.seed}`);
  // Perturb vertices deterministically for jagged gritty rock silhouette
  const v = new THREE.Vector3();
  const seen = new Map<string, number>();
  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i);
    const key = `${Math.round(v.x * 10)},${Math.round(v.y * 10)},${Math.round(v.z * 10)}`;
    let scale = seen.get(key);
    if (scale === undefined) {
      scale = rng.range(0.72, 1.25);
      seen.set(key, scale);
    }
    v.multiplyScalar(scale);
    posAttr.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();

  const resOpticalColors: Record<string, string> = {
    volatiles: '#7ca3b8',
    silicates: '#8c7a66',
    metals: '#6e645c',
    heavies: '#7a5a4a',
    exotics: '#647d8c',
  };
  const resWireColors: Record<string, string> = {
    volatiles: '#72d6f5',
    silicates: '#d4b483',
    metals: '#f0a848',
    heavies: '#ff7b47',
    exotics: '#c084fc',
  };
  const color = resOpticalColors[ast.resourceType] ?? '#6c6158';
  const opticalMat = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.92,
    metalness: ast.resourceType === 'metals' || ast.resourceType === 'heavies' ? 0.32 : 0.12,
    flatShading: true,
  });
  opticalMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `
      vec3 astRimN = normalize(normal);
      vec3 astRimV = normalize(vViewPosition);
      float astRim = pow(clamp(1.0 - max(dot(astRimN, astRimV), 0.0), 1e-4, 1.0), 3.2);
      gl_FragColor.rgb += vec3(0.42, 0.62, 0.78) * astRim * 0.28;
      #include <dithering_fragment>
      `,
    );
  };
  opticalMat.customProgramCacheKey = () => 'sd-asteroid-fresnel';
  const wireMat = new THREE.MeshBasicMaterial({
    color: resWireColors[ast.resourceType] ?? '#f0a848',
    wireframe: true,
    transparent: true,
    opacity: 0.48,
  });
  const mesh = new THREE.Mesh(geo, opticalMat);
  mesh.rotation.set(ast.rotation[0], ast.rotation[1], ast.rotation[2]);
  return { mesh, opticalMat, wireMat };
}

function pickStarArchetype(body: CelestialBodyData): StarArchetype {
  if (body.seed % 11 === 0) return 'pulsar';
  const choices: StarArchetype[] = ['g_gold', 'k_amber', 'm_red', 'o_blue'];
  return choices[Math.abs(body.seed) % choices.length];
}

function pickPlanetArchetype(body: CelestialBodyData): PlanetArchetype {
  if (body.kind === 'gas-giant') {
    const gasChoices: PlanetArchetype[] = ['jupiter', 'uranus', 'adrian'];
    return gasChoices[Math.abs(body.seed) % gasChoices.length];
  }
  if (body.kind === 'ice') return 'ice';
  return 'rocky';
}

function buildBodyMesh(body: CelestialBodyData): THREE.Object3D {
  if (body.kind === 'star') {
    const arch = pickStarArchetype(body);
    const starHandle = createFullSizeStar(arch, new THREE.Vector3(), body.radius);
    starHandles.set(body.id, starHandle);
    return starHandle.group;
  }

  if (body.kind === 'comet') {
    const group = new THREE.Group();
    // Icy comet nucleus + glowing coma + elongated ion tail (+Z oriented away from star)
    const nucleus = new THREE.Mesh(
      new THREE.DodecahedronGeometry(body.radius * 0.45, 1),
      new THREE.MeshBasicMaterial({ color: '#e4f8ff' }),
    );
    group.add(nucleus);

    const comaTex = createGlowTexture('#e8faff', '#58c4ff');
    const coma = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: comaTex,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    coma.scale.set(body.radius * 5.5, body.radius * 5.5, 1);
    group.add(coma);

    const tailLen = body.radius * 42;
    const tailGeo = new THREE.ConeGeometry(body.radius * 2.2, tailLen, 16, 1, true);
    tailGeo.translate(0, tailLen / 2, 0);
    tailGeo.rotateX(Math.PI / 2); // Point along +Z
    const tailMat = new THREE.MeshBasicMaterial({
      color: '#72d6f5',
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const tail = new THREE.Mesh(tailGeo, tailMat);
    group.add(tail);
    return group;
  }

  if (body.kind === 'moon') {
    const group = new THREE.Group();
    const tex = createPlanetTexture(body.kind, body.colorPrimary, body.colorSecondary, body.seed);
    const planetMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0.05 });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(body.radius, 48, 36), planetMat);
    sphere.rotation.z = body.tilt;
    group.add(sphere);
    return group;
  }

  // Film-lit procedural planet (1-shot GPU Navier-Stokes gas giants, Voronoi cratered rockies, ringed ice worlds)
  const arch = pickPlanetArchetype(body);
  const planetHandle = createFullSizePlanet(
    arch,
    new THREE.Vector3(0.55, 0.24, -0.80).normalize(),
    '#ffe6bc',
    body.radius * 2.5,
    renderer,
    384, // Fast 384px potato-GPU 1-shot fluid bake per gas giant
    body.radius,
  );
  planetHandles.set(body.id, planetHandle);
  return planetHandle.group;
}

/**
 * Compute a gravity-well-cleared arrival point for a sector:
 * - On sector-to-sector jumps (or explicit ENTRY bearing), drops outside the outermost orbital gravity well
 *   on the predictable adjacent edge of the new sector, with random per-fleet dispersion.
 * - On initial boot (no previous sector), scatters around the starter planet's safe orbital perimeter
 *   so two tabs never spawn on top of each other.
 */
function computeArrivalPoint(
  sector: SectorData,
  fromCoords: [number, number, number] | null,
  entryMode: string,
): { pos: Vec3d; edgeLabel: string } {
  // Determine directional unit vector for edge drop-in (if jumping or manual entry selected)
  let dir: Vec3d | null = null;
  let edgeLabel = 'ORBITAL DROP';

  if (entryMode === '+x') {
    dir = vec3d(1, 0, 0);
    edgeLabel = '+X RIM';
  } else if (entryMode === '-x') {
    dir = vec3d(-1, 0, 0);
    edgeLabel = '-X RIM';
  } else if (entryMode === '+z') {
    dir = vec3d(0, 0, 1);
    edgeLabel = '+Z RIM';
  } else if (entryMode === '-z') {
    dir = vec3d(0, 0, -1);
    edgeLabel = '-Z RIM';
  } else if (entryMode === '+y') {
    dir = vec3d(0, 1, 0);
    edgeLabel = '+Y POLAR';
  } else if (entryMode === '-y') {
    dir = vec3d(0, -1, 0);
    edgeLabel = '-Y POLAR';
  } else if (fromCoords) {
    // AUTO sector adjacency: jumping +X from [0,0,0] -> [1,0,0] enters on the -X edge of [1,0,0]!
    const dx = fromCoords[0] - sector.sx;
    const dy = fromCoords[1] - sector.sy;
    const dz = fromCoords[2] - sector.sz;
    const len = Math.hypot(dx, dy, dz);
    if (len > 0.001) {
      dir = vec3d(dx / len, dy / len, dz / len);
      edgeLabel = `ADJ [${fromCoords[0]},${fromCoords[1]},${fromCoords[2]}]`;
    }
  }

  // Random per-client dispersion so two peers arriving at the same sector never stack on top of each other
  const scatterAngle = Math.random() * Math.PI * 2;
  const scatterR = 6_000 + Math.random() * 14_000; // 6-20 km dispersion
  const scatterY = (Math.random() - 0.5) * 3_500;

  if (dir) {
    // Clear all planetary & stellar gravity wells by a wide margin
    const maxOrbit = sector.bodies.reduce(
      (m, b) => Math.max(m, b.orbitRadius + b.radius * 4),
      0,
    );
    const rimRadius = maxOrbit > 0 ? maxOrbit * 1.18 : 28_000;
    return {
      pos: vec3d(
        dir.x * rimRadius + Math.cos(scatterAngle) * scatterR,
        dir.y * rimRadius + scatterY,
        dir.z * rimRadius + Math.sin(scatterAngle) * scatterR,
      ),
      edgeLabel,
    };
  }

  // Initial boot in starter system: scatter around the starter planet's safe orbital shell
  return {
    pos: vec3d(
      sector.spawnPoint.x + Math.cos(scatterAngle) * scatterR,
      sector.spawnPoint.y + scatterY,
      sector.spawnPoint.z + Math.sin(scatterAngle) * scatterR,
    ),
    edgeLabel,
  };
}

/** Applies persisted ship state to the current fleet and re-spawns saved custom-built hulls. */
function restorePersistedShips(): void {
  if (persistedShipStates.length === 0) return;
  const savedMap = new Map(persistedShipStates.map((s) => [s.id, s]));
  for (const s of ships) {
    const saved = savedMap.get(s.id);
    if (saved) {
      s.loadout = { ...saved.loadout };
      s.hull = saved.hull;
      s.dockedInId = saved.dockedInId;
    }
  }
  // Re-spawn custom-built ships that are not part of the starter fleet so they survive jumps & reloads.
  const starterIds = new Set(ships.map((s) => s.id));
  const carrier = ships.find((s) => !s.dockedInId && s.stats.baySlots > 0) ?? ships[0];
  if (!carrier) return;
  for (const savedShip of persistedShipStates) {
    if (starterIds.has(savedShip.id)) continue;
    // Skip legacy/corrupt entries that predate ship-class persistence.
    if (!savedShip.shipClass || !SHIP_SPECS[savedShip.shipClass]) continue;
    const built = spawnBuiltShip(
      sectorGroup,
      savedShip.shipClass,
      savedShip.callsign,
      carrier,
      savedShip.id,
    );
    built.loadout = { ...savedShip.loadout };
    built.hull = savedShip.hull;
    built.dockedInId = savedShip.dockedInId;
    ships.push(built);
  }
}

function loadSector(
  universeKey: string,
  sx: number,
  sy: number,
  sz: number,
  flash = false,
  skipSnapshot = false,
): void {
  if (!skipSnapshot && hydrated && ships.length > 0) {
    buildSaveSnapshot();
  }
  if (flash) {
    hyperspaceFlash.classList.add('active');
    window.setTimeout(() => hyperspaceFlash.classList.remove('active'), 140);
  }

  const fromCoords = prevSectorCoords;
  clearSectorScene();
  sensorSystem.reset();
  activeSubgroup = 'all';
  currentSector = generateSector(universeKey, sx, sy, sz);
  visitedSectors.add(`${currentSector.universeKey}::${sx},${sy},${sz}`);
  prevSectorCoords = [sx, sy, sz];

  // Sync URL hash & inputs
  inputKey.value = currentSector.universeKey;
  inputSx.value = String(currentSector.sx);
  inputSy.value = String(currentSector.sy);
  inputSz.value = String(currentSector.sz);
  window.history.replaceState(
    null,
    '',
    `#key=${encodeURIComponent(currentSector.universeKey)}&sector=${sx},${sy},${sz}`,
  );

  // 1-Shot Baked 5-Archetype Procedural Cubemap Skybox (~0ms/frame) + Crisp Native-Res Spectral Starfield
  // Darken nebula palette floor & keep nebula moody so bright crisp stars & ships pop with high contrast!
  const archetypes: SkyboxArchetype[] = ['nebula', 'starfield', 'cluster', 'remnant', 'abyss'];
  const hashNum = Array.from(currentSector.seedHash).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const skyArch = currentSector.bodies.length === 0 ? 'starfield' : archetypes[hashNum % archetypes.length];
  const moodyPalette = {
    ...currentSector.palette,
    deep: new THREE.Color(currentSector.palette.deep).multiplyScalar(0.28).getStyle(),
    mid: new THREE.Color(currentSector.palette.mid).multiplyScalar(0.42).getStyle(),
    dust: new THREE.Color(currentSector.palette.dust).multiplyScalar(0.55).getStyle(),
    glow: new THREE.Color(currentSector.palette.glow).multiplyScalar(0.65).getStyle(),
  };
  bakedSky = bakeProceduralSkybox(
    renderer,
    moodyPalette,
    currentSector.seedHash,
    {
      archetype: skyArch,
      sunDir: new THREE.Vector3(0.55, 0.24, -0.80).normalize(),
      sunColor: currentSector.bodies[0]?.colorPrimary ?? '#ffe6bc',
      nebulaIntensity: skyArch === 'starfield' ? 0.22 : 0.44,
      riftStrength: 0.85,
      starDensity: 0.0, // Crisp native-res stars come from createCrispStarfield!
      sunHaze: skyArch === 'starfield' ? 0.02 : 0.06,
    },
    1024,
  );
  scene.background = bakedSky.cubeTexture;
  if (canHalfFloat) {
    bakedEnvRT = pmremGenerator.fromCubemap(bakedSky.cubeTexture);
    scene.environment = bakedEnvRT.texture;
    scene.environmentIntensity = 0.85;
  } else {
    scene.environment = null;
  }

  crispStars = createCrispStarfield(currentSector.seedHash, 3800, renderer.getPixelRatio());
  crispStars.setBrightness(skyArch === 'starfield' ? 2.1 : 1.85);
  scene.add(crispStars.points);

  // Backlit local cosmic dust cloud around the floating origin (potato-GPU 2x2 wisp atlas)
  localDust = createLocalDustField(currentSector.seedHash, {
    shadowColor: currentSector.palette.mid,
    litColor: currentSector.palette.glow,
    sunDir: new THREE.Vector3(0.55, 0.24, -0.80).normalize(),
    radius: 1600,
    density: 0.72,
  });
  scene.add(localDust.group);

  // Build celestial bodies
  for (const body of currentSector.bodies) {
    const obj = buildBodyMesh(body);
    sectorGroup.add(obj);
    bodyMeshes.set(body.id, obj);
  }

  // Build asteroids (with optical + lidar wireframe materials)
  for (const ast of currentSector.asteroids) {
    const entry = buildAsteroidEntry(ast);
    sectorGroup.add(entry.mesh);
    asteroidMeshes.set(ast.id, entry);
  }

  // Compute gravity-well-cleared arrival point (adjacent rim on jump, dispersed on boot)
  const arrival = computeArrivalPoint(currentSector, fromCoords, selectEntry.value);

  // Spawn player's nomadic Homeworld fleet & restore saved loadouts/hull + tech multipliers
  ships = createStarterFleet(arrival.pos, sectorGroup);
  restorePersistedShips();
  ships.forEach((s) => recomputeShipStats(s, economy));
  if (ships.length > 0) {
    ships[0].selected = true; // Select Mothership by default
  }

  // Snap camera inertial frame onto fleet
  tacticalCam.sensorsMode = false;
  tacticalCam.snapTo(arrival.pos, 1_950);
  tacticalCam.yaw = 0.72;
  tacticalCam.pitch = 0.34;
  tacticalCam.followGetter = () => ships[0]?.position ?? null;

  syncHud();

  // Join BitTorrent WebRTC swarm for this exact sector hash
  const totalMass = ships.reduce((sum, s) => sum + s.stats.radius, 0);
  sectorSwarm.joinSector(currentSector.seedHash, arrival.pos, totalMass);
  persistNow();

  if (flash) {
    showToast(`JUMP COMPLETE: ${currentSector.systemName} [${sx},${sy},${sz}] (${arrival.edgeLabel})`);
  }
}

function buildSaveSnapshot(): NomadicSaveData {
  persistedShipStates = ships.map((s) => ({
    id: s.id,
    callsign: s.callsign,
    shipClass: s.shipClass,
    hull: Math.round(s.hull),
    dockedInId: s.dockedInId,
    loadout: { ...s.loadout },
  }));
  return {
    version: 1,
    savedAt: Date.now(),
    universeKey: currentSector.universeKey,
    sector: [currentSector.sx, currentSector.sy, currentSector.sz],
    resources: { ...economy.resources },
    cosmic: { ...economy.cosmic },
    speciesId: economy.speciesTech.speciesId,
    researchedNodes: Array.from(economy.speciesTech.researched),
    activeResearch: economy.activeResearch ? { ...economy.activeResearch } : null,
    activeSpeciesResearch: economy.speciesTech.active ? { ...economy.speciesTech.active } : null,
    techLevels: { ...economy.techLevels },
    shipyardDeployed: economy.shipyardDeployed,
    advancedMoorage: economy.advancedMoorage,
    ships: persistedShipStates,
    buildQueue: economy.buildQueue.map((job) => ({
      hull: { ...job.hull },
      elapsed: job.elapsed,
      duration: job.duration,
    })),
    bookmarks: [...bookmarks],
    visitedSectors: Array.from(visitedSectors),
  };
}

function persistNow(): void {
  if (!hydrated) return;
  if (!currentSector || ships.length === 0) return;
  void saveNomadicState(buildSaveSnapshot());
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function renderBeaconsList(): void {
  if (bookmarks.length === 0) {
    beaconListEl.innerHTML = '<div class="dim" style="padding:3px 6px">NO SAVED BEACONS</div>';
    return;
  }
  beaconListEl.innerHTML = bookmarks
    .map(
      (b) =>
        `<div class="list-item" data-beacon="${b.id}"><span>${escapeHtml(b.name)}</span><span class="tag">[${b.sx},${b.sy},${b.sz}]</span></div>`,
    )
    .join('');

  beaconListEl.querySelectorAll<HTMLDivElement>('[data-beacon]').forEach((el) => {
    el.addEventListener('click', () => {
      const bm = bookmarks.find((b) => b.id === el.dataset.beacon);
      if (!bm) return;
      loadSector(bm.universeKey, bm.sx, bm.sy, bm.sz, true);
    });
  });
}

// --- Decoupled HUD Snapshot & Controller Sync ---
function buildHudSnapshot(): HudSnapshot {
  const allSel = getSelectedShips();
  const classes = Array.from(new Set(allSel.map((s) => s.shipClass)));
  if (activeSubgroup !== 'all' && !classes.includes(activeSubgroup)) {
    activeSubgroup = 'all';
  }
  const targets = getCommandTargets();
  const lead = targets[0];

  const availableCommands: UnitCommandId[] = [];
  if (targets.length > 0) {
    availableCommands.push('move', 'halt', 'patrol', 'orbit', 'blink', 'ping');
    if (targets.every((s) => s.stats.dockClass !== 'none')) availableCommands.push('dock');
    if (
      targets.some(
        (s) => s.stats.baySlots > 0 && ships.some((other) => other.dockedInId === s.id),
      )
    ) {
      availableCommands.push('launch');
    }
    if (
      targets.some((s) => s.shipClass === 'harvester' || s.loadout.weapon === 'wpn-mining')
    ) {
      availableCommands.push('mine');
    }
  }

  const totalHull = targets.reduce((a, s) => a + s.hull, 0);
  const maxHull = targets.reduce((a, s) => a + s.stats.maxHull, 0) || 1;
  const hullFrac = targets.length > 0 ? totalHull / maxHull : 1;
  const refBody = lead?.frameBodyId
    ? currentSector.bodies.find((b) => b.id === lead.frameBodyId)
    : null;
  const dockedAboardLead =
    lead && lead.stats.baySlots > 0
      ? ships.filter((s) => s.dockedInId === lead.id).length
      : 0;

  const subgroups =
    classes.length > 1
      ? [
          {
            id: 'all',
            label: 'ALL',
            count: allSel.length,
            active: activeSubgroup === 'all',
          },
          ...classes.map((cls) => ({
            id: cls,
            label: cls.slice(0, 3).toUpperCase(),
            count: allSel.filter((s) => s.shipClass === cls).length,
            active: activeSubgroup === cls,
          })),
        ]
      : [];

  const aoi = getNearestAoiBody(tacticalCam.focus);
  const inSensors = tacticalCam.sensorsMode || tacticalCam.distance > 3e7;
  const inAoi = !inSensors && tacticalCam.distance > 250_000;

  const activeJob = economy.buildQueue[0] ?? null;
  const activeBuild = activeJob
    ? {
        label: `BUILD ${activeJob.hull.name.slice(0, 14).toUpperCase()}`,
        progress: Math.min(1, activeJob.elapsed / Math.max(1, activeJob.duration)),
        etaText: `${Math.max(0, Math.ceil(activeJob.duration - activeJob.elapsed))}s`,
      }
    : null;

  const spActive = economy.speciesTech.active;
  const activeResearch = spActive
    ? (() => {
        const n = economy.speciesTech.tree.nodes.find((x) => x.id === spActive.nodeId);
        return {
          label: `R&D ${(n?.name ?? spActive.nodeId).slice(0, 14).toUpperCase()}`,
          progress: Math.min(1, spActive.elapsed / Math.max(1, spActive.duration)),
          etaText: `${Math.max(0, Math.ceil(spActive.duration - spActive.elapsed))}s`,
        };
      })()
    : economy.activeResearch
      ? {
          label: `R&D ${TECH_TREE[economy.activeResearch.techId].name.split(' ')[0].toUpperCase()}`,
          progress: Math.min(
            1,
            economy.activeResearch.elapsed / Math.max(1, economy.activeResearch.duration),
          ),
          etaText: `${Math.max(0, Math.ceil(economy.activeResearch.duration - economy.activeResearch.elapsed))}s`,
        }
      : null;

  const cgs = [];
  for (let slot = 1; slot <= 9; slot++) {
    const ids = controlGroups.get(slot);
    if (!ids || ids.length === 0) continue;
    const members = ships.filter((s) => ids.includes(s.id) && !s.dockedInId);
    if (members.length === 0) continue;
    cgs.push({
      slot,
      count: members.length,
      leadClass: members[0].stats.label.slice(0, 4).toUpperCase(),
      active: members.every((m) => m.selected) && members.length === allSel.length,
    });
  }

  const bodyMap = new Map(currentSector.bodies.map((b) => [b.id, b]));
  const activePlans = ships
    .filter((s) => !s.dockedInId && s.order.type !== 'idle')
    .slice(0, 12)
    .map((s) => {
      if (s.order.type === 'move') {
        const d = distVec3d(s.position, s.order.target);
        const eta = estimateTravelSeconds(s, s.order.target, s.order.cruiseSpeedCap);
        return {
          id: s.id,
          shipCallsign: s.callsign,
          kind: (s.patrolLoop ? 'patrol' : 'move') as 'move' | 'patrol' | 'orbit' | 'mine',
          etaText: formatEta(eta),
          distText: formatDist(d),
        };
      }
      if (s.order.type === 'orbit') {
        const b = bodyMap.get(s.order.bodyId);
        return {
          id: s.id,
          shipCallsign: s.callsign,
          kind: 'orbit' as const,
          etaText: 'ORBIT',
          distText: b?.name ?? '--',
        };
      }
      return {
        id: s.id,
        shipCallsign: s.callsign,
        kind: (s.order.type === 'harvest' ? 'mine' : 'move') as 'move' | 'patrol' | 'orbit' | 'mine',
        etaText: s.order.type.toUpperCase(),
        distText:
          s.order.type === 'harvest'
            ? s.order.asteroidId
            : s.order.type === 'dock'
              ? s.order.carrierId
              : '--',
      };
    });

  return {
    sectorName: `${currentSector.systemName} [${currentSector.sx},${currentSector.sy},${currentSector.sz}]`,
    sectorClass: currentSector.sectorClass,
    aoiName: aoi ? `AOI: ${aoi.name}` : 'DEEP VOID',
    focusTier: galacticMap?.isOpen() ? 'galaxy' : inSensors ? 'sector' : inAoi ? 'aoi' : 'fleet',
    sensorsActive: tacticalCam.sensorsMode,
    emconActivePing: sensorSystem.pings.length > 0,
    barsMode,
    scanlinesEnabled,
    bloomEnabled,
    resources: {
      vol: Math.floor(economy.cosmic.volatiles),
      sil: Math.floor(economy.cosmic.silicates),
      met: Math.floor(economy.cosmic.metals),
      hvy: Math.floor(economy.cosmic.heavies),
      exo: Math.floor(economy.cosmic.exotics),
    },
    activeBuild,
    activeResearch,
    peerCount,
    selection: {
      totalCount: targets.length,
      title:
        targets.length === 1
          ? lead.callsign
          : targets.length > 1
            ? `TASK GROUP (${targets.length} UNITS)`
            : 'NO SELECTION',
      subtitle:
        targets.length === 1
          ? lead.stats.label
          : activeSubgroup === 'all'
            ? 'MIXED FLEET'
            : lead?.stats.label ?? '--',
      velocityText: lead ? `${lenVec3d(lead.velocity).toFixed(0)} m/s` : '--',
      orderText: lead ? lead.order.type.toUpperCase() : '--',
      altitudeText: lead
        ? refBody
          ? `${refBody.name} · ${(lead.orbitalSpeed / 1000).toFixed(1)}km/s`
          : 'DEEP VOID'
        : '--',
      hullText: targets.length > 0 ? `${Math.round(hullFrac * 100)}%` : '--',
      hullFrac,
      subgroups,
      availableCommands,
      activeCommand: moveDisk.active ? (moveDisk.mode as UnitCommandId) : null,
      badgeText:
        lead && lead.stats.baySlots > 0
          ? `${dockedAboardLead}/${lead.stats.baySlots} DOCKED`
          : undefined,
    },
    formation: activeFormation as FormationKind,
    syncSpeed: speedMatch,
    controlGroups: cgs,
    fleet: ships.map((s) => ({
      id: s.id,
      callsign: s.callsign,
      shipClass: s.stats.label,
      hullFrac: s.hull / Math.max(1, s.stats.maxHull),
      orderLabel: s.dockedInId ? 'DOCKED' : s.order.type.toUpperCase(),
      selected: s.selected,
      docked: Boolean(s.dockedInId),
    })),
    contacts: currentSector.bodies.map((b) => ({
      id: b.id,
      name: b.name,
      kind: (b.kind === 'star'
        ? 'star'
        : b.kind === 'moon'
          ? 'moon'
          : b.kind === 'comet'
            ? 'comet'
            : 'planet') as 'star' | 'planet' | 'moon' | 'comet' | 'peer' | 'transient',
      distText: formatDist(distVec3d(tacticalCam.focus, b.position)),
      meta: b.kind.toUpperCase(),
    })),
    plans: activePlans,
    alerts: hudAlerts,
    techState: economy.speciesTech,
  };
}

function syncHud(): void {
  if (!hudController || !currentSector) return;
  hudController.render(buildHudSnapshot());
}

function rebuildRosterLists(): void {
  syncHud();
}

function syncRosterHighlight(): void {
  syncHud();
}

function getSelectedShips(): ShipEntity[] {
  return ships.filter((s) => s.selected && !s.dockedInId);
}

/** Returns either the active subgroup inside a mixed selection, or all selected ships. */
function getCommandTargets(): ShipEntity[] {
  const sel = getSelectedShips();
  if (activeSubgroup === 'all') return sel;
  const sub = sel.filter((s) => s.shipClass === activeSubgroup);
  return sub.length > 0 ? sub : sel;
}

function cycleSubgroup(): void {
  const sel = getSelectedShips();
  const classes = Array.from(new Set(sel.map((s) => s.shipClass)));
  if (classes.length <= 1) {
    activeSubgroup = 'all';
    return;
  }
  const order: Array<ShipClass | 'all'> = ['all', ...classes];
  const idx = order.indexOf(activeSubgroup);
  activeSubgroup = order[(idx + 1) % order.length];
  syncHud();
}

function getSelectionCentroid(selected: ShipEntity[]): Vec3d {
  if (selected.length === 0) return { ...tacticalCam.focus };
  let x = 0,
    y = 0,
    z = 0;
  for (const s of selected) {
    x += s.position.x;
    y += s.position.y;
    z += s.position.z;
  }
  return vec3d(x / selected.length, y / selected.length, z / selected.length);
}

function updateSelectionPanel(): void {
  syncHud();
  if (activeCic === 'refit') renderLabModal();
}

function getNearestAoiBody(refPos: Vec3d): CelestialBodyData | null {
  const nonStars = currentSector.bodies.filter((b) => b.kind !== 'star');
  if (nonStars.length === 0) return currentSector.bodies[0] ?? null;
  let best = nonStars[0];
  let bestD = distVec3d(refPos, best.position);
  for (const b of nonStars) {
    const d = distVec3d(refPos, b.position);
    if (d < bestD) {
      bestD = d;
      best = b;
    }
  }
  return best;
}

function stepUpFocusTier(): void {
  if (tacticalCam.sensorsMode) return;
  if (tacticalCam.distance < 250_000) {
    const aoi = getNearestAoiBody(tacticalCam.focus);
    if (aoi) {
      tacticalCam.focusOn(aoi.position, aoi.radius * 3.6, () => aoi.position);
      showToast(`AOI FRAME: ${aoi.name}`);
      return;
    }
  }
  toggleSensors();
}

function triggerActiveSensorPing(): void {
  const targets = getCommandTargets().filter((s) => s.pingCooldown <= 0);
  if (targets.length === 0) {
    showToast('ACTIVE SENSOR ARRAY RECHARGING');
    return;
  }
  const lead = targets.reduce((best, s) =>
    s.stats.lidarRange > best.stats.lidarRange ? s : best,
  );
  const ping = sensorSystem.triggerActivePing(lead);
  lead.pingCooldown = PING_COOLDOWN_SEC;
  sectorSwarm.broadcastActivePing(lead.position, ping.maxRadius, lead.id);
  showToast(`ACTIVE LIDAR PING: ${lead.callsign} (RNG ${formatDist(lead.stats.lidarRange * 3.2)})`);
}

// --- Command Helpers ---
function startMoveDisk(mode: 'move' | 'blink' | 'patrol'): void {
  const selected = getCommandTargets();
  if (selected.length === 0) {
    showToast('SELECT AT LEAST ONE SHIP FIRST');
    return;
  }
  const anchor = getSelectionCentroid(selected);
  moveDisk.active = true;
  moveDisk.mode = mode;
  moveDisk.anchor = anchor;
  moveDisk.planePos = { ...anchor };
  moveDisk.altitudeOffset = 0;
  moveDisk.adjustingAltitude = false;
  syncHud();
}

function cancelMoveDisk(): void {
  moveDisk.active = false;
  syncHud();
}

function orderAutoOrbitNearest(): void {
  const selected = getSelectedShips();
  if (selected.length === 0) {
    showToast('SELECT SHIPS TO ENTER ORBIT');
    return;
  }
  const nonStars = currentSector.bodies.filter((b) => b.kind !== 'star');
  if (nonStars.length === 0) {
    showToast('NO PLANETARY BODIES IN THIS SECTOR');
    return;
  }
  const centroid = getSelectionCentroid(selected);
  let nearest = nonStars[0];
  let bestDist = distVec3d(centroid, nearest.position);
  for (const b of nonStars) {
    const d = distVec3d(centroid, b.position);
    if (d < bestDist) {
      bestDist = d;
      nearest = b;
    }
  }
  issueOrbitOrder(selected, nearest);
  showToast(`AUTO-ORBIT INSERTION: ${nearest.name}`);
}

function selectAllOfClass(shipClass: ShipClass): void {
  let count = 0;
  for (const s of ships) {
    if (s.dockedInId) continue;
    const match = s.shipClass === shipClass;
    s.selected = match;
    if (match) count++;
  }
  activeSubgroup = 'all';
  syncRosterHighlight();
  updateSelectionPanel();
  showToast(`SELECTED ALL ${shipClass.toUpperCase()}S (${count} UNITS)`);
}

function focusSelected(): void {
  const selected = getCommandTargets();
  if (selected.length === 0) return;

  if (selected.length === 1) {
    const lead = selected[0];
    tacticalCam.focusOn(lead.position, Math.max(420, lead.stats.radius * 7), () => lead.position);
    return;
  }

  // Compute spread around centroid: if tightly grouped, frame the whole squad; if widely split, lock onto lead ship
  const centroid = getSelectionCentroid(selected);
  let maxSpread = 0;
  for (const s of selected) {
    maxSpread = Math.max(maxSpread, distVec3d(s.position, centroid));
  }

  if (maxSpread > 6_000) {
    const lead = selected[0];
    tacticalCam.focusOn(lead.position, Math.max(600, lead.stats.radius * 8), () => lead.position);
    showToast(`FRAME LOCKED: ${lead.callsign} (SQUAD SPREAD ${formatDist(maxSpread)})`);
  } else {
    const ids = new Set(selected.map((s) => s.id));
    const frameDist = Math.max(1_200, maxSpread * 2.6);
    tacticalCam.focusOn(centroid, frameDist, () => {
      const live = ships.filter((s) => ids.has(s.id) && !s.dockedInId);
      return live.length > 0 ? getSelectionCentroid(live) : null;
    });
  }
}

function cycleBarsMode(): void {
  barsMode = barsMode === 'selected' ? 'always' : barsMode === 'always' ? 'off' : 'selected';
  syncHud();
}

function toggleSensors(): void {
  const maxOrbit = currentSector.bodies.reduce((m, b) => Math.max(m, b.orbitRadius), 4e7);
  const starPos = currentSector.bodies[0]?.position;
  tacticalCam.toggleSensorsMode(maxOrbit, starPos);
  syncHud();
}

// --- Picking Helpers ---
function orderHarvestNearest(): void {
  const targets = getCommandTargets();
  const available = currentSector.asteroids.filter((a) => a.oreRemaining > 0.5);
  if (available.length === 0) {
    showToast('ALL ASTEROIDS IN THIS SECTOR ARE DEPLETED — JUMP SECTOR');
    return;
  }
  const centroid = getSelectionCentroid(targets);
  let nearest = available[0];
  let bestD = distVec3d(centroid, nearest.position);
  for (const a of available) {
    const d = distVec3d(centroid, a.position);
    if (d < bestD) {
      bestD = d;
      nearest = a;
    }
  }
  const n = issueHarvestOrder(targets, nearest);
  if (n > 0) {
    const tag = nearest.resourceType.slice(0, 3).toUpperCase();
    showToast(`MINING ORDER: ${n} RIG(S) → ${nearest.id} [${tag} ${Math.round(nearest.oreRemaining)}]`);
  } else {
    showToast('SELECT HARVESTERS OR MINING-EQUIPPED CRAFT');
  }
}

function openCic(tab: CicTab | null): void {
  hudController.setCic(tab);
}

function renderControlGroupChips(): void {
  syncHud();
}

function renderHangarBuildQueue(): void {
  const hulls = economy.getBuildableHulls();
  const q = economy.buildQueue;
  const activeJob = q[0] ?? null;

  const cardsHtml = hulls
    .map((h) => {
      const can = economy.canAffordCosmic(h.cost) && q.length < 4;
      const costStr = [
        h.cost.volatiles ? `${h.cost.volatiles}V` : '',
        h.cost.silicates ? `${h.cost.silicates}S` : '',
        h.cost.metals ? `${h.cost.metals}M` : '',
        h.cost.heavies ? `${h.cost.heavies}H` : '',
        h.cost.exotics ? `${h.cost.exotics}E` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      return `
        <div class="build-card${h.isSpeciesHull ? ' species' : ''}">
          <div class="build-card-top">
            <span>${h.name}</span>
            <span class="dim">${h.buildSeconds}s</span>
          </div>
          <div class="build-card-role">${h.role}</div>
          <div class="build-card-cost">${costStr}</div>
          <button class="hud-btn${can ? ' accent' : ''}" data-build-hull="${h.id}"${can ? '' : ' disabled'}>
            ${h.isSpeciesHull ? 'BUILD SPECIES HULL' : 'BUILD HULL'}
          </button>
        </div>
      `;
    })
    .join('');

  const queueHtml = activeJob
    ? `<div class="build-queue-bar">BUILDING: <strong>${activeJob.hull.name}</strong> — ${Math.min(100, Math.round((activeJob.elapsed / activeJob.duration) * 100))}% (${Math.max(0, Math.ceil(activeJob.duration - activeJob.elapsed))}s) ${q.length > 1 ? `· +${q.length - 1} QUEUED` : ''}</div>`
    : '';

  hangarBuildBody.innerHTML = `
    <div class="hangar-build-header">
      <span>MOTHERSHIP CONSTRUCTION BAY</span>
      <span class="dim">UNLOCK MORE HULLS IN [F3] R&amp;D · QUEUE ${q.length}/4</span>
    </div>
    <div class="hangar-build-grid">${cardsHtml}</div>
    ${queueHtml}
  `;

  hangarBuildBody.querySelectorAll<HTMLButtonElement>('[data-build-hull]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hullId = btn.dataset.buildHull!;
      const hull = economy.getBuildableHulls().find((x) => x.id === hullId);
      if (!hull) return;
      if (economy.startBuild(hull)) {
        showToast(`CONSTRUCTION QUEUED: ${hull.name} (${hull.buildSeconds}s)`);
        persistNow();
        renderHangarBuildQueue();
      } else {
        showToast('INSUFFICIENT RESOURCES OR QUEUE FULL');
      }
    });
  });
}

let starterToastShown = false;

function showFirstLaunchSpeciesModal(): void {
  let pickedId = economy.speciesTech.speciesId;
  const renderChoices = () => {
    speciesModalGrid.innerHTML = SPECIES_TREES.map((sp) => {
      const sel = sp.speciesId === pickedId;
      const sampleHulls = sp.hulls
        .slice(0, 3)
        .map((h) => h.name)
        .join(' · ');
      return `
        <button class="species-choice${sel ? ' selected' : ''}" data-pick-species="${sp.speciesId}">
          <div class="species-choice-name">${sp.speciesName.toUpperCase()}</div>
          <div class="species-choice-doc">${sp.doctrineSummary}</div>
          <div class="species-choice-hulls">HULLS: ${sampleHulls}</div>
        </button>
      `;
    }).join('');
    const picked = SPECIES_TREES.find((s) => s.speciesId === pickedId) ?? SPECIES_TREES[0];
    speciesModalPicked.textContent = `${picked.speciesName.toUpperCase()} · ${picked.epithet} · ${picked.nodes.length} TECH NODES`;
    speciesModalGrid.querySelectorAll<HTMLButtonElement>('[data-pick-species]').forEach((b) => {
      b.addEventListener('click', () => {
        pickedId = b.dataset.pickSpecies!;
        renderChoices();
      });
    });
  };
  renderChoices();
  speciesModal.classList.remove('hidden');
  btnSpeciesLaunch.onclick = () => {
    const hasResearchProgress =
      economy.speciesTech.researched.size > 0 || economy.speciesTech.active !== null;
    if (
      pickedId !== economy.speciesTech.speciesId &&
      hasResearchProgress &&
      !window.confirm('Switching species will permanently discard all current species research progress. Continue?')
    ) {
      return;
    }
    const wasFirstBoot = !hydrated;
    economy.speciesTech.setSpecies(pickedId);
    speciesModal.classList.add('hidden');
    hydrated = true;
    persistNow();
    showToast(`FLEET DOCTRINE LOCKED: ${economy.speciesTech.tree.speciesName.toUpperCase()}`);
    if (wasFirstBoot && !starterToastShown) {
      starterToastShown = true;
      window.setTimeout(() => {
        showToast('R-CLICK: MOVE/MINE · SPC: SENSORS · F2: BUILD · F3: R&D · ?: KEYS');
      }, 2500);
    }
    renderLabModal();
  };
}

function renderLabModal(): void {
  if (activeCic !== 'refit') {
    syncHud();
    return;
  }

  btnDeployShipyard.textContent = economy.shipyardDeployed
    ? 'DRYDOCK: DEPLOYED'
    : 'DEPLOY DRYDOCK (200 MET / 100 SIL)';
  btnDeployShipyard.classList.toggle('accent', economy.shipyardDeployed);

  btnUpgradeMoorage.textContent = economy.advancedMoorage
    ? 'ADV. MOORAGE: ONLINE'
    : 'ADV. MOORAGE (350 MET / 200 SIL / 120 EXO)';
  btnUpgradeMoorage.classList.toggle('accent', economy.advancedMoorage);

  btnRefitClass.classList.toggle('accent', refitMode === 'class');
  btnRefitBespoke.classList.toggle('accent', refitMode === 'bespoke');
  btnRefitBespoke.textContent = economy.advancedMoorage ? 'BESPOKE HULL' : 'BESPOKE HULL [LOCKED]';
  btnRefitBespoke.disabled = !economy.advancedMoorage;

  if (activeCic === 'refit') {
    renderHangarBuildQueue();
    const lead = getCommandTargets()[0] ?? ships[0];
    if (!lead) {
      labLoadoutBody.innerHTML = '<div class="dim">SELECT A SHIP TO REFIT</div>';
      return;
    }
    const c = lead.computed;
    const isCapital = lead.shipClass === 'mothership';
    const scopeLabel =
      refitMode === 'class'
        ? `CLASS BLUEPRINT: ${lead.shipClass.toUpperCase()}S`
        : `BESPOKE HULL: ${lead.callsign}`;
    const facLabel = economy.advancedMoorage
      ? 'ADV. MOORAGE (ALL CLASSES + BESPOKE)'
      : economy.shipyardDeployed
        ? 'MOBILE DRYDOCK (LIGHT/MEDIUM CLASSES)'
        : 'MOTHERSHIP BAY (WPN/EW + LIGHT ONLY)';

    const slots: Array<{ key: SlotKind; title: string; req: string }> = [
      { key: 'reactor', title: 'REACTOR CORE', req: isCapital ? 'ADV MOORAGE' : 'DRYDOCK' },
      { key: 'drive', title: 'PROPULSION DRIVE', req: isCapital ? 'ADV MOORAGE' : 'DRYDOCK' },
      { key: 'weapon', title: 'PRIMARY HARDPOINT', req: 'BAY REFIT' },
      { key: 'ew', title: 'SENSORS / EW / UTILITY', req: 'BAY REFIT' },
    ];

    const slotCards = slots
      .map((sl) => {
        const mods = Object.values(MODULE_CATALOG).filter((m) => m.slot === sl.key);
        const rows = mods
          .map((m) => {
            const equipped = lead.loadout[sl.key] === m.id;
            const needsCapitalMoorage = m.facility === 'shipyard' && isCapital && !economy.advancedMoorage;
            const needsShipyard = m.facility === 'shipyard' && !isCapital && !economy.shipyardDeployed;
            const testLoadout = { ...lead.loadout, [sl.key]: m.id };
            const testStats = computeLoadoutStats(lead.shipClass, testLoadout);
            const overPower = !testStats.powerValid;
            const costStr = `${m.cost.ferrite} MET / ${m.cost.silicate} SIL / ${m.cost.xenon} EXO`;
            const badge = equipped
              ? 'EQUIPPED'
              : needsCapitalMoorage
                ? 'REQ MOORAGE'
                : needsShipyard
                  ? 'REQ DRYDOCK'
                  : overPower
                    ? 'OVER MW'
                    : costStr;
            const locked = needsCapitalMoorage || needsShipyard || overPower;
            return `<div class="mod-option${equipped ? ' equipped' : ''}${locked ? ' locked' : ''}" data-slot="${sl.key}" data-mod="${m.id}" title="${m.desc}">
              <span>${m.name} <span class="dim">(${m.mass}t · ${m.powerOutput > 0 ? `+${m.powerOutput}MW` : `-${m.powerDraw}MW`})</span></span>
              <span class="tag">${badge}</span>
            </div>`;
          })
          .join('');
        return `<div class="slot-card"><div class="slot-title"><span>${sl.title}</span><span class="dim">${sl.req}</span></div>${rows}</div>`;
      })
      .join('');

    labLoadoutBody.innerHTML = `
      <div class="lab-stats-bar">
        <div><span class="dim">SCOPE</span> <span style="color:#72d6f5">${scopeLabel}</span></div>
        <div><span class="dim">FACILITY</span> <span style="color:#f0a848">${facLabel}</span></div>
        <div><span class="dim">POWER</span> <span style="color:${c.powerValid ? '#6be596' : '#f06050'}">${c.powerDraw}/${c.powerOutput} MW</span></div>
        <div><span class="dim">MASS</span> ${c.totalMass} t</div>
        <div><span class="dim">SPEED/ACC</span> ${lead.stats.maxSpeed}m/s · ${lead.stats.accel}m/s²</div>
        <div><span class="dim">DPS/RNG</span> ${Math.round(c.dps * economy.getMultiplier('ordnance'))} · ${formatDist(c.weaponRange * economy.getMultiplier('ordnance'))}</div>
        <div><span class="dim">OPT/LIDAR</span> ${formatDist(lead.stats.opticalRange)} / ${formatDist(lead.stats.lidarRange)}</div>
        <div><span class="dim">ECM/ECCM</span> ${c.ecmRating} / ${c.eccmRating}</div>
      </div>
      <div class="slot-grid">${slotCards}</div>
    `;

    labLoadoutBody.querySelectorAll<HTMLDivElement>('.mod-option').forEach((el) => {
      el.addEventListener('click', () => {
        const slot = el.dataset.slot as SlotKind;
        const modId = el.dataset.mod!;
        const mod = MODULE_CATALOG[modId];
        if (!mod || lead.loadout[slot] === modId) return;
        if (mod.facility === 'shipyard' && isCapital && !economy.advancedMoorage) {
          showToast('CAPITAL STRUCTURAL REFITS REQUIRE ADVANCED MOORAGE');
          return;
        }
        if (mod.facility === 'shipyard' && !isCapital && !economy.shipyardDeployed) {
          showToast('REQUIRES DEPLOYED MOBILE DRYDOCK');
          return;
        }
        const testStats = computeLoadoutStats(lead.shipClass, { ...lead.loadout, [slot]: modId });
        if (!testStats.powerValid) {
          showToast(`REACTOR OVERLOAD (${testStats.powerDraw}/${testStats.powerOutput} MW)`);
          return;
        }
        if (!economy.spend(mod.cost)) {
          showToast('INSUFFICIENT RESOURCES FOR REFIT');
          return;
        }
        const affected =
          refitMode === 'class' ? ships.filter((s) => s.shipClass === lead.shipClass) : [lead];
        for (const s of affected) {
          s.loadout[slot] = modId;
          recomputeShipStats(s, economy);
        }
        persistNow();
        showToast(
          refitMode === 'class'
            ? `CLASS REFIT (${affected.length} ${lead.shipClass.toUpperCase()}S) → ${mod.name}`
            : `BESPOKE REFIT: ${lead.id} → ${mod.name}`,
        );
        renderLabModal();
      });
    });
  }
}

function orderDockSelected(): void {
  const selected = getCommandTargets();
  const carrier = ships.find((s) => s.stats.baySlots > 0 && !s.dockedInId);
  if (!carrier) {
    showToast('NO CARRIER AVAILABLE FOR DOCKING');
    return;
  }
  const res = issueDockOrder(selected, ships, carrier);
  if (res.ordered > 0) {
    const rejTxt = res.rejected > 0 ? ` (${res.rejected} INCOMPATIBLE/BAY FULL)` : '';
    showToast(`DOCKING ${res.ordered} CRAFT ABOARD ${carrier.callsign}${rejTxt}`);
  } else {
    showToast('SELECTED CRAFT CANNOT DOCK (USE JUMP ENVELOPE OR SELECT INTERCEPTORS)');
  }
}

function orderLaunchDocked(): void {
  const selectedCarrier = getCommandTargets().find((s) => s.stats.baySlots > 0);
  const carrier = selectedCarrier ?? ships.find((s) => s.stats.baySlots > 0);
  if (!carrier) return;
  const launched = launchDockedShips(ships, carrier);
  if (launched.length > 0) {
    rebuildRosterLists();
    updateSelectionPanel();
    showToast(`LAUNCHED ${launched.length} CRAFT FROM ${carrier.callsign}`);
  } else {
    showToast(`NO CRAFT DOCKED ABOARD ${carrier.callsign}`);
  }
}

function pickShipAt(sx: number, sy: number, radiusPx = 22): ShipEntity | null {
  let best: ShipEntity | null = null;
  let bestDist = radiusPx * radiusPx;
  for (const ship of ships) {
    if (ship.dockedInId) continue;
    const p = projectWorldToScreen(ship.position, tacticalCam, hudCanvas.width, hudCanvas.height);
    if (p.behind) continue;
    const dx = p.x - sx;
    const dy = p.y - sy;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDist) {
      bestDist = d2;
      best = ship;
    }
  }
  return best;
}

function pickBodyAt(sx: number, sy: number, radiusPx = 26): CelestialBodyData | null {
  let best: CelestialBodyData | null = null;
  let bestDist = radiusPx * radiusPx;
  for (const body of currentSector.bodies) {
    const p = projectWorldToScreen(body.position, tacticalCam, hudCanvas.width, hudCanvas.height);
    if (p.behind) continue;
    const dx = p.x - sx;
    const dy = p.y - sy;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDist) {
      bestDist = d2;
      best = body;
    }
  }
  return best;
}

// --- Input Event Wiring ---
glCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

glCanvas.addEventListener('mousedown', (e) => {
  const rect = glCanvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  lastMouse = { x: sx, y: sy };

  if (e.button === 2 || e.button === 1) {
    // Always allow right-drag camera orbiting, even while Move Disk is active!
    isOrbitDragging = true;
    rightDownPos = { x: sx, y: sy };
    return;
  }

  if (e.button === 0) {
    // Confirm Move Disk / Blink Jump
    if (moveDisk.active) {
      const selected = getCommandTargets();
      const dest = vec3d(
        moveDisk.planePos.x,
        moveDisk.planePos.y + moveDisk.altitudeOffset,
        moveDisk.planePos.z,
      );
      if (moveDisk.mode === 'blink') {
        const res = executeBlinkJump(selected, ships, dest, currentSector.bodies);
        if (res.jumped > 0) {
          const piggyTxt = res.piggybacked > 0 ? ` (${res.piggybacked} IN CARRIER ENVELOPE)` : '';
          const deflectTxt = res.deflectedBy ? ` · DEFLECTED OUTSIDE ${res.deflectedBy}` : '';
          showToast(`BLINK JUMP EXECUTED: ${res.jumped} UNITS${piggyTxt}${deflectTxt}`);
          if (res.anchorDest) {
            const jumpMass = selected.reduce((sum, s) => sum + s.stats.radius, 0);
            sectorSwarm.broadcastJump(res.anchorDest, jumpMass, 'blink');
            tacticalCam.focusOn(res.anchorDest, undefined, () => {
              const live = getCommandTargets();
              return live[0]?.position ?? null;
            });
          }
        } else {
          showToast('BLINK DRIVE RECHARGING');
        }
      } else {
        const isPatrol = moveDisk.mode === 'patrol';
        issueMoveOrder(selected, dest, activeFormation, speedMatch, e.shiftKey, isPatrol);
        if (isPatrol) showToast(`PATROL LOOP ENGAGED (${selected.length} UNITS)`);
        else if (e.shiftKey) showToast('WAYPOINT QUEUED');
      }
      cancelMoveDisk();
      return;
    }

    // Start potential box select
    boxSelect.active = true;
    boxSelect.x0 = sx;
    boxSelect.y0 = sy;
    boxSelect.x1 = sx;
    boxSelect.y1 = sy;
  }
});

function pickAsteroidAt(sx: number, sy: number, minHitPx = 20): AsteroidData | null {
  let best: AsteroidData | null = null;
  let bestDist = Infinity;
  const fovRad = THREE.MathUtils.degToRad(tacticalCam.camera.fov);
  const focalPx = (hudCanvas.height * 0.5) / Math.tan(fovRad * 0.5);

  for (const ast of currentSector.asteroids) {
    if (ast.oreRemaining <= 0.5) continue;
    const tier = sensorSystem.asteroidTiers.get(ast.id) ?? 'none';
    const isMajor = ast.scaleClass === 'moonlet' || ast.scaleClass === 'planetoid';
    if (tier === 'none' && !isMajor) continue;

    const p = projectWorldToScreen(ast.position, tacticalCam, hudCanvas.width, hudCanvas.height);
    if (p.behind) continue;
    const camPos = tacticalCam.camera.position;
    const relX = ast.position.x - tacticalCam.focus.x - camPos.x;
    const relY = ast.position.y - tacticalCam.focus.y - camPos.y;
    const relZ = ast.position.z - tacticalCam.focus.z - camPos.z;
    const viewDist = Math.max(1, Math.hypot(relX, relY, relZ));
    const screenRad = Math.min(120, (ast.radius / viewDist) * focalPx);
    const hitR = Math.max(minHitPx, screenRad);
    const d = Math.hypot(p.x - sx, p.y - sy);
    if (d <= hitR && d < bestDist) {
      bestDist = d;
      best = ast;
    }
  }
  return best;
}

window.addEventListener('mousemove', (e) => {
  const rect = glCanvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const dx = sx - lastMouse.x;
  const dy = sy - lastMouse.y;
  lastMouse = { x: sx, y: sy };

  if (isOrbitDragging) {
    tacticalCam.orbit(dx, dy);
    return;
  }

  if (boxSelect.active) {
    boxSelect.x1 = sx;
    boxSelect.y1 = sy;
    return;
  }

  if (moveDisk.active) {
    if (shiftDown) {
      // Vertical Y-altitude adjustment scaled by camera distance
      moveDisk.altitudeOffset -= dy * tacticalCam.distance * 0.0028;
    } else {
      const ndcX = (sx / rect.width) * 2 - 1;
      const ndcY = -(sy / rect.height) * 2 + 1;
      const hit = tacticalCam.raycastHorizontalPlane(ndcX, ndcY, moveDisk.anchor.y);
      if (hit) {
        moveDisk.planePos = hit;
      }
    }
    return;
  }

  // Hover highlight for mineable asteroids/moonlets/planetoids & celestial bodies
  const ast = pickAsteroidAt(sx, sy, 20);
  hoveredAsteroidId = ast ? ast.id : null;
  const b = hoveredAsteroidId ? null : pickBodyAt(sx, sy, 22);
  hoveredBodyId = b ? b.id : null;
});

window.addEventListener('mouseup', (e) => {
  const rect = glCanvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;

  if ((e.button === 2 || e.button === 1) && isOrbitDragging) {
    isOrbitDragging = false;
    const moved = Math.hypot(sx - rightDownPos.x, sy - rightDownPos.y);
    // Short right-click (no orbit drag): cancel Move Disk if open, else Quick Order (Mine / Orbit / Move)
    if (e.button === 2 && moved < 5) {
      if (moveDisk.active) {
        cancelMoveDisk();
        return;
      }
      const selected = getCommandTargets();
      if (selected.length > 0) {
        const hitAst = pickAsteroidAt(sx, sy, 24);
        const canMine = selected.some(
          (s) => s.shipClass === 'harvester' || s.loadout.weapon === 'wpn-mining',
        );
        if (hitAst && canMine) {
          const n = issueHarvestOrder(selected, hitAst);
          if (n > 0) {
            const resTag = hitAst.resourceType.toUpperCase();
            showToast(
              `MINING ORDER: ${n} RIG(S) → ${hitAst.id} [${hitAst.richness.toUpperCase()} ${resTag}]`,
            );
            return;
          }
        }
        const hitBody = pickBodyAt(sx, sy, 28);
        if (hitBody && hitBody.kind !== 'star') {
          issueOrbitOrder(selected, hitBody);
          showToast(`AUTO-ORBIT: ${hitBody.name}`);
        } else {
          const anchor = getSelectionCentroid(selected);
          const ndcX = (sx / rect.width) * 2 - 1;
          const ndcY = -(sy / rect.height) * 2 + 1;
          const hit = tacticalCam.raycastHorizontalPlane(ndcX, ndcY, anchor.y);
          if (hit) {
            issueMoveOrder(selected, hit, activeFormation, speedMatch, e.shiftKey, false);
            if (e.shiftKey) showToast('WAYPOINT QUEUED');
          }
        }
      }
    }
    return;
  }

  if (e.button === 0 && boxSelect.active) {
    boxSelect.active = false;
    const w = Math.abs(boxSelect.x1 - boxSelect.x0);
    const h = Math.abs(boxSelect.y1 - boxSelect.y0);

    if (w < 6 && h < 6) {
      // Single click selection (double-click selects all visible units of that class)
      const hitShip = pickShipAt(sx, sy, 24);
      if (hitShip) {
        const now = performance.now();
        if (lastShipClick.id === hitShip.id && now - lastShipClick.time < 350) {
          selectAllOfClass(hitShip.shipClass);
          lastShipClick = { id: '', time: 0 };
        } else {
          if (!e.shiftKey) ships.forEach((s) => (s.selected = false));
          hitShip.selected = e.shiftKey ? !hitShip.selected : true;
          lastShipClick = { id: hitShip.id, time: now };
        }
      } else {
        const hitBody = pickBodyAt(sx, sy, 24);
        if (hitBody) {
          tacticalCam.focusOn(hitBody.position, hitBody.radius * 3.6, () => hitBody.position);
          showToast(`FRAME LOCKED: ${hitBody.name}`);
        } else if (!e.shiftKey) {
          ships.forEach((s) => (s.selected = false));
        }
      }
    } else {
      // Box selection
      const minX = Math.min(boxSelect.x0, boxSelect.x1);
      const maxX = Math.max(boxSelect.x0, boxSelect.x1);
      const minY = Math.min(boxSelect.y0, boxSelect.y1);
      const maxY = Math.max(boxSelect.y0, boxSelect.y1);
      if (!e.shiftKey) ships.forEach((s) => (s.selected = false));
      for (const ship of ships) {
        if (ship.dockedInId) continue;
        const p = projectWorldToScreen(ship.position, tacticalCam, hudCanvas.width, hudCanvas.height);
        if (!p.behind && p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) {
          ship.selected = true;
        }
      }
    }
    syncRosterHighlight();
    updateSelectionPanel();
  }
});

glCanvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    tacticalCam.zoom(e.deltaY);
  },
  { passive: false },
);

window.addEventListener('keydown', (e) => {
  const activeTag = document.activeElement?.tagName;
  if (activeTag === 'INPUT' || activeTag === 'SELECT' || activeTag === 'TEXTAREA') return;
  if (!speciesModal.classList.contains('hidden')) return;
  if (e.key === 'Shift') shiftDown = true;

  if (e.code === 'Escape' && galacticMap.isOpen()) {
    e.preventDefault();
    galacticMap.hide();
    return;
  }

  const overlayOpen = hudController.isOverlayOpen() || galacticMap.isOpen();

  // Control groups: Ctrl+1..9 assign (plain 1..9 recall is handled by HudController)
  if (e.code.startsWith('Digit') && (e.ctrlKey || e.metaKey)) {
    const num = parseInt(e.code.slice(5), 10);
    if (num >= 1 && num <= 9) {
      e.preventDefault();
      const sel = getSelectedShips();
      if (sel.length > 0) {
        controlGroups.set(num, sel.map((s) => s.id));
        renderControlGroupChips();
        showToast(`GROUP ${num} ASSIGNED (${sel.length} UNITS)`);
      }
      return;
    }
  }

  if (e.code === 'KeyA' && (e.ctrlKey || e.metaKey || e.shiftKey)) {
    e.preventDefault();
    const sel = getCommandTargets();
    if (sel.length > 0) {
      selectAllOfClass(sel[0].shipClass);
    } else {
      ships.forEach((s) => {
        if (!s.dockedInId) s.selected = true;
      });
      syncRosterHighlight();
      updateSelectionPanel();
      showToast('SELECTED ALL ACTIVE FLEET UNITS');
    }
    return;
  }

  // Never feed tactical pan keys into the camera while a HUD/menu or star map overlay is active.
  if (!overlayOpen) {
    tacticalCam.onKeyDown(e.code);
  }

  // Space, Backspace, Tab, V, F1-F3, ?, M/H/R/O/B/P/G/L/E, 1-9 recall, and overlay ESC are handled by HudController.
  if (overlayOpen) {
    return;
  }

  if (e.code === 'KeyU') {
    openCic('refit');
  } else if (e.code === 'KeyF') {
    focusSelected();
  } else if (e.code === 'Escape') {
    if (galacticMap.isOpen()) galacticMap.hide();
    else if (moveDisk.active) cancelMoveDisk();
  }
});

window.addEventListener('keyup', (e) => {
  if (e.key === 'Shift') shiftDown = false;
  tacticalCam.onKeyUp(e.code);
});

window.addEventListener('blur', () => {
  tacticalCam.clearKeys();
  shiftDown = false;
  isOrbitDragging = false;
  boxSelect.active = false;
});

// Mount 3rd Focus Tier: Interactive 3D Galactic Star Neighborhood Map
galacticMap = new GalacticMapOverlay(document.body, {
  onJumpToStar: (sx, sy, sz) => {
    loadSector(currentSector.universeKey, sx, sy, sz, true);
  },
  onClose: () => syncHud(),
});

// Mount Decoupled HudController (4-Surface HUD + 3x3 Command Card + Full-Screen 6-Branch R&D DAG)
hudController = new HudController(
  hudRoot,
  {
    onFocusTier: (tier) => {
      if (tier === 'galaxy') {
        if (galacticMap.isOpen()) galacticMap.hide();
        else
          galacticMap.show(
            currentSector.universeKey,
            currentSector.sx,
            currentSector.sy,
            currentSector.sz,
            visitedSectors,
          );
        syncHud();
        return;
      }
      if (galacticMap.isOpen()) galacticMap.hide();
      if (tier === 'sector') {
        if (!tacticalCam.sensorsMode) toggleSensors();
      } else if (tier === 'aoi') {
        const aoi = getNearestAoiBody(tacticalCam.focus);
        if (aoi) {
          tacticalCam.sensorsMode = false;
          tacticalCam.focusOn(aoi.position, aoi.radius * 3.6, () => aoi.position);
          syncHud();
        }
      } else {
        tacticalCam.sensorsMode = false;
        focusSelected();
        syncHud();
      }
    },
    onToggleSensors: () => toggleSensors(),
    onCycleBarsMode: () => cycleBarsMode(),
    onToggleScanlines: () => {
      scanlinesEnabled = !scanlinesEnabled;
      syncHud();
    },
    onSelectSubgroup: (sg) => {
      activeSubgroup = sg as ShipClass | 'all';
      syncHud();
      if (activeCic === 'refit') renderLabModal();
    },
    onRecallControlGroup: (slot, focus) => {
      const ids = controlGroups.get(slot);
      if (!ids || ids.length === 0) return;
      const set = new Set(ids);
      ships.forEach((s) => (s.selected = set.has(s.id) && !s.dockedInId));
      activeSubgroup = 'all';
      if (focus) focusSelected();
      syncHud();
      if (activeCic === 'refit') renderLabModal();
    },
    onSelectFleetItem: (shipId, selectAll) => {
      const ship = ships.find((s) => s.id === shipId);
      if (!ship) return;
      if (ship.dockedInId) {
        const carrier = ships.find((c) => c.id === ship.dockedInId);
        if (carrier) {
          tacticalCam.focusOn(carrier.position, Math.max(600, carrier.stats.radius * 7), () => carrier.position);
          showToast(`${ship.callsign} DOCKED ABOARD ${carrier.callsign} (PRESS L TO LAUNCH)`);
        }
        return;
      }
      if (selectAll) {
        selectAllOfClass(ship.shipClass);
      } else {
        ships.forEach((s) => (s.selected = s.id === ship.id));
        tacticalCam.focusOn(ship.position, Math.max(450, ship.stats.radius * 7), () => ship.position);
        syncHud();
        if (activeCic === 'refit') renderLabModal();
      }
    },
    onFocusContact: (contactId) => {
      const body = currentSector.bodies.find((b) => b.id === contactId);
      if (!body) return;
      tacticalCam.sensorsMode = false;
      tacticalCam.focusOn(body.position, body.radius * 3.8, () => body.position);
      showToast(`FRAME LOCKED: ${body.name} (R=${formatDist(body.radius)})`);
    },
    onFocusPlan: (shipId) => {
      const ship = ships.find((s) => s.id === shipId);
      if (!ship) return;
      tacticalCam.focusOn(ship.position, Math.max(480, ship.stats.radius * 7), () => ship.position);
    },
    onUnitCommand: (cmd) => {
      if (cmd === 'move') startMoveDisk('move');
      else if (cmd === 'patrol') startMoveDisk('patrol');
      else if (cmd === 'blink') startMoveDisk('blink');
      else if (cmd === 'ping') triggerActiveSensorPing();
      else if (cmd === 'orbit') orderAutoOrbitNearest();
      else if (cmd === 'dock') orderDockSelected();
      else if (cmd === 'launch') orderLaunchDocked();
      else if (cmd === 'mine') orderHarvestNearest();
      else if (cmd === 'halt') {
        getCommandTargets().forEach((s) => {
          s.order = { type: 'idle' };
          s.waypointQueue = [];
          s.patrolLoop = false;
        });
        showToast('ALL SELECTED UNITS HALTED');
      }
    },
    onSetFormation: (form) => {
      activeFormation = form as FormationType;
      showToast(`FORMATION: ${activeFormation.toUpperCase()}`);
    },
    onToggleSyncSpeed: () => {
      speedMatch = !speedMatch;
      syncHud();
    },
    onClickAlert: (id) => {
      const idx = hudAlerts.findIndex((a) => a.id === id);
      if (idx >= 0) hudAlerts.splice(idx, 1);
      syncHud();
    },
    onDismissAlert: (id) => {
      const idx = hudAlerts.findIndex((a) => a.id === id);
      if (idx >= 0) hudAlerts.splice(idx, 1);
      syncHud();
    },
    onOpenCic: (tab) => {
      activeCic = tab;
      if (activeCic === 'refit') renderLabModal();
      syncHud();
    },
    onStartResearch: (nodeId) => {
      if (economy.startSpeciesNode(nodeId)) {
        const n = economy.speciesTech.tree.nodes.find((x) => x.id === nodeId);
        showToast(`R&D STARTED: ${n?.name ?? nodeId}`);
        persistNow();
        syncHud();
      } else {
        showToast('INSUFFICIENT COSMIC RESOURCES OR PREREQ LOCKED');
      }
    },
    onCopyMagnetLink: async () => {
      const magnet = `magnet:?xt=urn:sector:${currentSector.seedHash}&dn=${encodeURIComponent(currentSector.systemName)}&key=${encodeURIComponent(currentSector.universeKey)}&xyz=${currentSector.sx},${currentSector.sy},${currentSector.sz}`;
      const shareUrl = window.location.href;
      try {
        await navigator.clipboard.writeText(`${shareUrl}\n${magnet}`);
        showToast('COPIED SECTOR URL + MAGNET LINK TO CLIPBOARD');
      } catch {
        showToast(magnet);
      }
    },
    onMenuAction: async (action) => {
      if (action === 'export-save') {
        const encoded = encodeSaveString(buildSaveSnapshot());
        try {
          await navigator.clipboard.writeText(encoded);
          showToast('NOMADIC FLEET SAVE COPIED TO CLIPBOARD');
        } catch {
          window.prompt('Copy your nomadic fleet save string:', encoded);
        }
      } else if (action === 'import-save') {
        const raw = window.prompt('Paste a nomadic fleet save string:');
        if (!raw) return;
        const parsed = decodeSaveString(raw);
        if (!parsed) {
          showToast('INVALID SAVE STRING');
          return;
        }
        applyLoadedSave(parsed);
        loadSector(parsed.universeKey, parsed.sector[0], parsed.sector[1], parsed.sector[2], true, true);
        showToast('NOMADIC FLEET SAVE IMPORTED');
      } else if (action === 'toggle-bloom') {
        bloomEnabled = !bloomEnabled;
        showToast(`SELECTIVE HDR BLOOM: ${bloomEnabled ? 'ON' : 'OFF'}`);
        syncHud();
      } else if (action === 'spawn-drones') {
        const anchor = ships[0]?.position ?? tacticalCam.focus;
        const spawned = spawnRogueDrones(anchor, sectorGroup, 5);
        drones.push(...spawned);
        hudController.toggleMenu(false);
        showToast(`HOSTILE ROGUE DRONE PATROL DETECTED (${spawned.length} CONTACTS)`);
      } else if (action === 'reset-save') {
        if (
          window.confirm(
            'RESET NOMADIC SAVE? This permanently deletes your local fleet, resources, and research, then reloads from starter defaults.',
          )
        ) {
          await clearNomadicState();
          window.location.reload();
        }
      } else if (action === 'new-fleet') {
        hudController.toggleMenu(false);
        showFirstLaunchSpeciesModal();
      } else if (action === 'open-help') {
        hudController.toggleHelp(true);
      }
    },
  },
  { nav: paneNav, refit: paneRefit },
);

hudController.onEscapeCancel = () => {
  if (!moveDisk.active) return false;
  cancelMoveDisk();
  return true;
};

btnRefitClass.addEventListener('click', () => {
  refitMode = 'class';
  renderLabModal();
});
btnRefitBespoke.addEventListener('click', () => {
  if (!economy.advancedMoorage) return;
  refitMode = 'bespoke';
  renderLabModal();
});
btnDeployShipyard.addEventListener('click', () => {
  if (economy.shipyardDeployed) return;
  if (!economy.spend({ ferrite: 200, silicate: 100, xenon: 0 })) {
    showToast('NEED 200 MET / 100 SIL TO DEPLOY DRYDOCK');
    return;
  }
  economy.shipyardDeployed = true;
  persistNow();
  showToast('MOBILE DRYDOCK DEPLOYED — MEDIUM CLASS BLUEPRINTS UNLOCKED');
  renderLabModal();
});
btnUpgradeMoorage.addEventListener('click', () => {
  if (economy.advancedMoorage) return;
  if (!economy.spend({ ferrite: 350, silicate: 200, xenon: 120 })) {
    showToast('NEED 350 MET / 200 SIL / 120 EXO FOR ADVANCED MOORAGE');
    return;
  }
  economy.shipyardDeployed = true;
  economy.advancedMoorage = true;
  persistNow();
  showToast('ADVANCED MOORAGE ONLINE — CAPITAL & BESPOKE HULL REFITS UNLOCKED');
  renderLabModal();
});

btnAddBeacon.addEventListener('click', () => {
  const exists = bookmarks.some(
    (b) =>
      b.universeKey === currentSector.universeKey &&
      b.sx === currentSector.sx &&
      b.sy === currentSector.sy &&
      b.sz === currentSector.sz,
  );
  if (exists) {
    showToast('SECTOR ALREADY BOOKMARKED');
    return;
  }
  bookmarks.unshift({
    id: `BM-${Date.now().toString(36)}`,
    name: currentSector.systemName,
    universeKey: currentSector.universeKey,
    sx: currentSector.sx,
    sy: currentSector.sy,
    sz: currentSector.sz,
    createdAt: Date.now(),
  });
  renderBeaconsList();
  persistNow();
  showToast(`NAV BEACON LOGGED: ${currentSector.systemName}`);
});

btnJump.addEventListener('click', () => {
  const key = inputKey.value.trim() || 'KADESH-09';
  const sx = parseInt(inputSx.value, 10) || 0;
  const sy = parseInt(inputSy.value, 10) || 0;
  const sz = parseInt(inputSz.value, 10) || 0;
  openCic(null);
  loadSector(key, sx, sy, sz, true);
});

btnScan.addEventListener('click', () => {
  const key = inputKey.value.trim() || 'KADESH-09';
  const curX = parseInt(inputSx.value, 10) || 0;
  const curY = parseInt(inputSy.value, 10) || 0;
  const curZ = parseInt(inputSz.value, 10) || 0;
  const [nx, ny, nz] = findNearestSystem(key, curX, curY, curZ, true);
  inputSx.value = String(nx);
  inputSy.value = String(ny);
  inputSz.value = String(nz);
  showToast(`STAR SYSTEM DETECTED AT [${nx}, ${ny}, ${nz}] — PRESS JUMP TO ENGAGE`);
});

btnMagnet.addEventListener('click', async () => {
  const magnet = `magnet:?xt=urn:sector:${currentSector.seedHash}&dn=${encodeURIComponent(currentSector.systemName)}&key=${encodeURIComponent(currentSector.universeKey)}&xyz=${currentSector.sx},${currentSector.sy},${currentSector.sz}`;
  const shareUrl = window.location.href;
  try {
    await navigator.clipboard.writeText(`${shareUrl}\n${magnet}`);
    showToast('COPIED SECTOR URL + MAGNET LINK TO CLIPBOARD');
  } catch {
    showToast(magnet);
  }
});

// --- Resize Handling ---
function handleResize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  hudCanvas.width = w;
  hudCanvas.height = h;
  tacticalCam.setAspect(w / h);
}
window.addEventListener('resize', handleResize);
handleResize();

// --- Boot from URL Hash (or default KADESH-09 [0,0,0]) ---
function parseInitialHash(): { key: string; sx: number; sy: number; sz: number } {
  const hash = window.location.hash.replace(/^#/, '');
  const params = new URLSearchParams(hash);
  const key = params.get('key') || 'KADESH-09';
  const sec = (params.get('sector') || '0,0,0').split(',').map((n) => parseInt(n, 10) || 0);
  return { key, sx: sec[0] ?? 0, sy: sec[1] ?? 0, sz: sec[2] ?? 0 };
}

function applyLoadedSave(saved: NomadicSaveData): void {
  economy.resources = { ...saved.resources };
  if (saved.cosmic) economy.cosmic = { ...saved.cosmic };
  if (saved.speciesId) economy.speciesTech.setSpecies(saved.speciesId);
  economy.speciesTech.researched = new Set(saved.researchedNodes ?? []);
  economy.activeResearch = saved.activeResearch ? { ...saved.activeResearch } : null;
  economy.speciesTech.active = saved.activeSpeciesResearch ? { ...saved.activeSpeciesResearch } : null;
  economy.techLevels = { ...saved.techLevels };
  economy.shipyardDeployed = saved.shipyardDeployed;
  economy.advancedMoorage = saved.advancedMoorage ?? false;
  economy.buildQueue = (saved.buildQueue ?? []).map((job) => ({
    hull: { ...job.hull },
    elapsed: job.elapsed,
    duration: job.duration,
  }));
  persistedShipStates = saved.ships ?? [];
  bookmarks = saved.bookmarks ?? [];
  visitedSectors.clear();
  for (const k of saved.visitedSectors ?? []) visitedSectors.add(k);
  for (const b of bookmarks) visitedSectors.add(`${b.universeKey}::${b.sx},${b.sy},${b.sz}`);
  renderBeaconsList();
}

const init = parseInitialHash();
const hasExplicitHash = window.location.hash.length > 1;
loadSector(init.key, init.sx, init.sy, init.sz, false);
renderBeaconsList();
renderControlGroupChips();

// Restore nomadic fleet state from IndexedDB on boot (URL hash coordinates take precedence if shared!)
const isDemoLaunch = new URLSearchParams(window.location.search).get('demo') === '1';
void loadNomadicState()
  .then((saved) => {
    if (saved) {
      applyLoadedSave(saved);
      if (!hasExplicitHash) {
        loadSector(saved.universeKey, saved.sector[0], saved.sector[1], saved.sector[2], false);
      } else {
        // Apply saved loadouts/tech onto current sector's fleet without overriding shared URL coords
        restorePersistedShips();
        ships.forEach((s) => recomputeShipStats(s, economy));
        rebuildRosterLists();
      }
      hydrated = true;
      persistNow();
      showToast('NOMADIC FLEET STATE RESTORED FROM LOCAL STORAGE');
    } else if (!isDemoLaunch) {
      // Defer hydrated=true & persistNow() until the player confirms their species doctrine.
      showFirstLaunchSpeciesModal();
    } else {
      hydrated = true;
      persistNow();
    }
  })
  .catch((err) => {
    console.warn('[Main] Nomadic state restore failed:', err);
    // Leave hydrated=false so a failed restore can never overwrite the on-disk save.
  });

// Periodic nomadic auto-save every 15 seconds
window.setInterval(() => persistNow(), 15_000);

// --- Main Simulation & Render Loop ---
let lastTime = performance.now();
let hudTick = 0;

function animate(now: number): void {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  // 1. Advance inclined elliptical orbital rails FIRST (64-bit world) & capture planetary deltas
  const bodyMap = new Map(currentSector.bodies.map((b) => [b.id, b]));
  const bodyDeltas = new Map<string, Vec3d>();
  for (const body of currentSector.bodies) {
    if (body.parentId && body.orbitRadius > 0) {
      const parent = bodyMap.get(body.parentId);
      if (parent) {
        const prev = body.position;
        body.orbitAngle += body.orbitSpeed * dt;
        const next = computeOrbitalPosition(parent.position, body, body.orbitAngle);
        bodyDeltas.set(body.id, subVec3d(next, prev));
        body.position = next;
      }
    }
  }

  // Co-move & Kepler-orbit ships + asteroids inside their dominant nested gravity-well SOI
  applyReferenceFrameDeltas(ships, currentSector.asteroids, bodyDeltas, currentSector.bodies, dt);

  // Co-move active Move Disk, unlocked camera focus, and combat drones in exact lockstep with the SOI!
  if (moveDisk.active) {
    const sel = getCommandTargets();
    const leadWell =
      sel[0]?.frameBodyId ? bodyMap.get(sel[0].frameBodyId) ?? null : findDominantGravityWell(moveDisk.anchor, currentSector.bodies);
    const refOmega = leadWell ? computeKeplerOmega(leadWell, distVec3d(moveDisk.anchor, leadWell.position)) : undefined;
    advancePointInGravityWell(moveDisk.anchor, bodyDeltas, currentSector.bodies, dt, leadWell, refOmega);
    advancePointInGravityWell(moveDisk.planePos, bodyDeltas, currentSector.bodies, dt, leadWell, refOmega);
  }
  if (!tacticalCam.sensorsMode && !tacticalCam.followGetter) {
    const camWell = findDominantGravityWell(tacticalCam.focus, currentSector.bodies);
    if (camWell && camWell.kind !== 'star') {
      const refOmega = computeKeplerOmega(camWell, distVec3d(tacticalCam.focus, camWell.position));
      advancePointInGravityWell(tacticalCam.focus, bodyDeltas, currentSector.bodies, dt, camWell, refOmega);
      advancePointInGravityWell(tacticalCam.targetFocus, bodyDeltas, currentSector.bodies, dt, camWell, refOmega);
    }
  }
  for (const dr of drones) {
    advancePointInGravityWell(dr.position, bodyDeltas, currentSector.bodies, dt);
  }
  for (const ping of sensorSystem.pings) {
    advancePointInGravityWell(ping.origin, bodyDeltas, currentSector.bodies, dt);
  }
  for (const bm of beams) {
    advancePointInGravityWell(bm.from, bodyDeltas, currentSector.bodies, dt);
    advancePointInGravityWell(bm.to, bodyDeltas, currentSector.bodies, dt);
  }
  for (const tr of sectorSwarm.jumpTransients) {
    advancePointInGravityWell(tr.origin, bodyDeltas, currentSector.bodies, dt);
  }

  // 2. Step fleet physics, economy/tech, P2P swarm & sensors BEFORE camera update (zero jitter!)
  const dockedBefore = ships.filter((s) => s.dockedInId !== null).length;
  stepShipsSimulation(ships, currentSector.bodies, currentSector.asteroids, drones, economy, beams, dt);
  const { legacyTech, speciesNode } = economy.update(dt);
  if (legacyTech) {
    ships.forEach((s) => recomputeShipStats(s, economy));
    showToast(`TECH COMPLETE: ${TECH_TREE[legacyTech].name} LVL ${economy.techLevels[legacyTech]}`);
    persistNow();
    renderLabModal();
  }
  if (speciesNode) {
    ships.forEach((s) => recomputeShipStats(s, economy));
    showToast(`R&D COMPLETE: ${speciesNode.name.toUpperCase()}`);
    persistNow();
    renderLabModal();
  }
  const builtHull = economy.tickBuildQueue(dt);
  if (builtHull) {
    const mothership = ships.find((s) => !s.dockedInId && s.stats.baySlots > 0) ?? ships[0];
    if (mothership) {
      const seq = ships.length + 1;
      const prefix = builtHull.baseClass.slice(0, 3).toUpperCase();
      const newShip = spawnBuiltShip(
        sectorGroup,
        builtHull.baseClass,
        `${prefix}-${String(seq).padStart(2, '0')} ${builtHull.name}`,
        mothership,
        `${prefix}-${String(seq).padStart(2, '0')}`,
      );
      recomputeShipStats(newShip, economy);
      ships.push(newShip);
      rebuildRosterLists();
      showToast(`HULL LAUNCHED: ${newShip.callsign}`);
      persistNow();
      if (activeCic === 'refit') renderHangarBuildQueue();
    }
  }
  if (activeCic === 'refit' && Math.floor(now / 500) !== Math.floor((now - dt * 1000) / 500)) {
    renderHangarBuildQueue();
  }
  sensorSystem.update(ships, currentSector.asteroids, dt);
  sectorSwarm.step(ships, sensorSystem, dt);
  const dockedAfter = ships.filter((s) => s.dockedInId !== null).length;
  if (dockedAfter !== dockedBefore) {
    rebuildRosterLists();
  }

  // 3. Update inertial-frame camera using exact current-frame target positions
  tacticalCam.update(dt);
  const origin = tacticalCam.focus;

  // Keep native-resolution crisp starfield locked to camera & hide local dust in strategic Sensors view
  if (crispStars) {
    crispStars.points.position.copy(tacticalCam.camera.position);
  }
  if (localDust) {
    localDust.group.visible = !tacticalCam.sensorsMode && tacticalCam.distance < 35_000;
    if (localDust.group.visible) {
      localDust.update(now * 0.001, sunLight.position);
    }
  }

  // Point directional sunlight from sector star toward current floating origin + per-body GLSL uniforms
  const star = currentSector.bodies.find((b) => b.kind === 'star');
  if (star) {
    const dirToStar = subVec3d(star.position, origin);
    const len = lenVec3d(dirToStar);
    if (len > 1) {
      sunLight.position.set(dirToStar.x / len, dirToStar.y / len, dirToStar.z / len);
    } else {
      sunLight.position.set(0.6, 0.5, 0.4).normalize();
    }
  } else {
    sunLight.position.set(0.6, 0.5, 0.4).normalize();
  }

  const shaderTime = now * 0.001;

  // 4. Sync all 3D meshes, upgraded film-lit planets, 3D stars & trails to the exact current-frame floating origin
  const tmpBodySunDir = new THREE.Vector3();
  const starColor = star?.colorPrimary ?? '#ffe6bc';
  for (const body of currentSector.bodies) {
    const obj = bodyMeshes.get(body.id);
    if (!obj) continue;
    worldToRender(body.position, origin, obj.position);

    const starH = starHandles.get(body.id);
    if (starH) {
      starH.update(shaderTime, dt);
    }
    const planetH = planetHandles.get(body.id);
    if (planetH) {
      planetH.setPosition(obj.position);
      if (star && body.id !== star.id) {
        const d = subVec3d(star.position, body.position);
        const l = lenVec3d(d) || 1;
        tmpBodySunDir.set(d.x / l, d.y / l, d.z / l);
        planetH.setSun(tmpBodySunDir, starColor);
      } else {
        planetH.setSun(sunLight.position, starColor);
      }
      planetH.update(shaderTime, dt);
      planetH.updateRingLod(tacticalCam.camera, hudCanvas.height, shaderTime);
    }

    if (body.kind === 'comet' && star) {
      // Orient comet ion tail radially away from the star
      const away = subVec3d(body.position, star.position);
      const len = lenVec3d(away) || 1;
      obj.lookAt(
        obj.position.x + away.x / len,
        obj.position.y + away.y / len,
        obj.position.z + away.z / len,
      );
    } else if (body.kind !== 'star' && !planetH) {
      obj.rotation.y += body.spinSpeed * dt;
    }
  }

  for (const ast of currentSector.asteroids) {
    const entry = asteroidMeshes.get(ast.id);
    if (!entry) continue;
    const tier = sensorSystem.asteroidTiers.get(ast.id) ?? 'none';
    const isMajor = ast.scaleClass === 'moonlet' || ast.scaleClass === 'planetoid';
    const depleted = ast.oreRemaining <= 0.5;
    entry.mesh.visible = (tier !== 'none' || isMajor) && !depleted;
    if (entry.mesh.visible) {
      const frac = Math.max(0.35, Math.cbrt(ast.oreRemaining / Math.max(1, ast.oreCapacity)));
      entry.mesh.scale.setScalar(frac);
      const wantMat = tier === 'optical' || isMajor ? entry.opticalMat : entry.wireMat;
      if (entry.mesh.material !== wantMat) entry.mesh.material = wantMat;
      worldToRender(ast.position, origin, entry.mesh.position);
      entry.mesh.rotation.x += ast.rotSpeed[0] * dt;
      entry.mesh.rotation.y += ast.rotSpeed[1] * dt;
      entry.mesh.rotation.z += ast.rotSpeed[2] * dt;
    }
  }

  syncShipsRender(ships, origin);
  sectorSwarm.syncRender(origin);
  for (const dr of drones) {
    worldToRender(dr.position, origin, dr.mesh.position);
    dr.mesh.lookAt(
      dr.mesh.position.x + dr.forward.x,
      dr.mesh.position.y + dr.forward.y,
      dr.mesh.position.z + dr.forward.z,
    );
  }

  // Update dual-color holographic wireframe resource cage around hovered (or actively mined) asteroid
  const harvestOrder = ships.find((s) => s.selected && s.order.type === 'harvest')?.order;
  const cageTargetId =
    hoveredAsteroidId ??
    (harvestOrder && harvestOrder.type === 'harvest' ? harvestOrder.asteroidId : null);
  const cageAst = cageTargetId
    ? currentSector.asteroids.find((a) => a.id === cageTargetId && a.oreRemaining > 0) ?? null
    : null;
  if (cageAst && !tacticalCam.sensorsMode) {
    resourceCageGroup.visible = true;
    worldToRender(cageAst.position, origin, resourceCageGroup.position);
    const pulse = 1.0 + Math.sin(now * 0.004) * 0.025;
    resourceCageGroup.scale.setScalar(cageAst.radius * pulse);
    cageInnerMesh.rotation.y = now * 0.00035;
    cageOuterMesh.rotation.y = -now * 0.00018;
    const isHighGrade =
      cageAst.richness === 'rich' ||
      cageAst.richness === 'pure' ||
      cageAst.scaleClass === 'moonlet' ||
      cageAst.scaleClass === 'planetoid';
    const cageHex = isHighGrade ? '#56e6ff' : '#ffb042';
    cageInnerMat.color.set(cageHex).multiplyScalar(1.38);
    cageOuterMat.color.set(cageHex).multiplyScalar(1.18);
  } else {
    resourceCageGroup.visible = false;
  }

  // 5. Render Three.js 3D scene (Selective HDR Bloom when enabled, direct zero-overhead render when OFF)
  if (bloomEnabled) {
    composer.render();
  } else {
    renderer.render(scene, tacticalCam.camera);
  }

  // 6. Render crisp 2D tactical HUD overlay
  renderTacticalHud(
    hudCtx,
    hudCanvas.width,
    hudCanvas.height,
    tacticalCam,
    ships,
    currentSector.bodies,
    currentSector.asteroids,
    moveDisk,
    boxSelect,
    hoveredBodyId,
    barsMode,
    sensorSystem,
    sectorSwarm.remoteShips.values(),
    sectorSwarm.jumpTransients,
    drones,
    beams,
    hoveredAsteroidId,
  );

  // 7. Throttled DOM telemetry readout (~10 Hz)
  hudTick += dt;
  if (hudTick >= 0.1) {
    for (let i = hudAlerts.length - 1; i >= 0; i--) {
      hudAlerts[i].ageSec += hudTick;
      if (hudAlerts[i].ageSec > 7.5) hudAlerts.splice(i, 1);
    }
    hudTick = 0;
    statOrigin.textContent = `${(origin.x / 1000).toFixed(0)}, ${(origin.y / 1000).toFixed(0)}, ${(origin.z / 1000).toFixed(0)} km`;
    syncHud();
  }
}

requestAnimationFrame(animate);

// Optional ?demo=1 cinematic autopilot for automated X/Twitter demo video capture
if (new URLSearchParams(window.location.search).get('demo') === '1') {
  let demoElapsed = 0;
  let phase = 0;
  const runDemoTick = () => {
    demoElapsed += 0.25;
    tacticalCam.orbit(8, 0);
    if (phase === 0 && demoElapsed >= 2.0) {
      phase = 1;
      ships.forEach((s) => {
        if (!s.dockedInId) s.selected = true;
      });
      const lead = ships[0];
      if (lead) {
        issueMoveOrder(
          ships,
          vec3d(lead.position.x + 2800, lead.position.y + 400, lead.position.z + 2400),
          'delta',
          true,
        );
      }
      triggerActiveSensorPing();
    } else if (phase === 1 && demoElapsed >= 6.5) {
      phase = 2;
      const anchor = ships[0]?.position ?? tacticalCam.focus;
      drones.push(...spawnRogueDrones(anchor, sectorGroup, 6));
      showToast('HOSTILE ROGUE DRONES ENGAGED');
    } else if (phase === 2 && demoElapsed >= 11.5) {
      phase = 3;
      toggleSensors();
    } else if (phase === 3 && demoElapsed >= 15.5) {
      phase = 4;
      toggleSensors();
      const bigPlanet =
        currentSector.bodies.find((b) => b.hasRings) ??
        currentSector.bodies.find((b) => b.kind === 'gas-giant') ??
        currentSector.bodies[1];
      if (bigPlanet) {
        tacticalCam.focusOn(bigPlanet.position, bigPlanet.radius * 3.1, () => bigPlanet.position);
      }
    }
    if (demoElapsed < 22) window.setTimeout(runDemoTick, 250);
  };
  window.setTimeout(runDemoTick, 500);
}
}

startApp();
