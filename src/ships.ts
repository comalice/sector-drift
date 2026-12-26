import * as THREE from 'three';
import {
  Vec3d,
  cloneVec3d,
  distVec3d,
  lenVec3d,
  normVec3d,
  subVec3d,
  vec3d,
  worldToRender,
} from './origin.ts';
import { FleetEconomy } from './economy.ts';
import { CosmicResource } from './techSchema.ts';
import {
  ComputedLoadoutStats,
  ShipLoadout,
  computeLoadoutStats,
  defaultLoadoutForClass,
} from './loadout.ts';
import { AsteroidData, CelestialBodyData } from './rng.ts';
import { createHullTexture } from './textures.ts';

export type ShipClass = 'mothership' | 'frigate' | 'interceptor' | 'harvester';
export type FormationType = 'free' | 'delta' | 'wall' | 'claw' | 'sphere' | 'escort';
export type DockClass = 'none' | 'light';

export type ShipOrder =
  | { type: 'idle' }
  | { type: 'move'; target: Vec3d; cruiseSpeedCap?: number; cruiseAccelCap?: number }
  | { type: 'orbit'; bodyId: string; altitude: number; yOffset: number; direction: 1 | -1 }
  | { type: 'dock'; carrierId: string }
  | { type: 'harvest'; asteroidId: string; returning?: boolean };

export interface ShipStats {
  label: string;
  maxSpeed: number; // m/s
  accel: number; // m/s^2
  turnRate: number; // rad/s
  radius: number; // meters bounding radius
  maxHull: number;
  trailColor: string;
  trailLength: number;
  liveryStripe: string;
  blinkRange: number; // max intrinsic blink/jump range in meters
  jumpEnvelopeRadius: number; // meters; smaller ships inside piggyback on this ship's blinkRange
  dockClass: DockClass; // what size berth this craft requires ('none' = cannot dock)
  baySlots: number; // how many craft this carrier can house
  maxDockClass: DockClass; // max craft class accepted by hangar bay
  opticalRange: number; // meters for full shaded 3D optical lock
  lidarRange: number; // meters for passive/lidar wireframe resolution
}

export const SHIP_SPECS: Record<ShipClass, ShipStats> = {
  mothership: {
    label: 'MOTHERSHIP',
    maxSpeed: 145,
    accel: 38,
    turnRate: 0.42,
    radius: 210,
    maxHull: 12000,
    trailColor: '#66d9ff',
    trailLength: 54,
    liveryStripe: '#e89535',
    blinkRange: 5e10, // 50M km — full star-system POI-to-POI jump
    jumpEnvelopeRadius: 2_500, // 2.5 km carrier jump field
    dockClass: 'none',
    baySlots: 6,
    maxDockClass: 'light',
    opticalRange: 5_200,
    lidarRange: 10_500,
  },
  frigate: {
    label: 'ION FRIGATE',
    maxSpeed: 340,
    accel: 125,
    turnRate: 1.05,
    radius: 62,
    maxHull: 2400,
    trailColor: '#72d6f5',
    trailLength: 48,
    liveryStripe: '#e89535',
    blinkRange: 250_000, // 250 km tactical jump
    jumpEnvelopeRadius: 850, // 850 m escort envelope
    dockClass: 'none',
    baySlots: 0,
    maxDockClass: 'none',
    opticalRange: 4_200,
    lidarRange: 8_200,
  },
  interceptor: {
    label: 'INTERCEPTOR',
    maxSpeed: 760,
    accel: 420,
    turnRate: 2.8,
    radius: 16,
    maxHull: 320,
    trailColor: '#88e8ff',
    trailLength: 42,
    liveryStripe: '#f0b048',
    blinkRange: 18_000, // 18 km short combat blink
    jumpEnvelopeRadius: 0,
    dockClass: 'light',
    baySlots: 0,
    maxDockClass: 'none',
    opticalRange: 3_400,
    lidarRange: 5_500,
  },
  harvester: {
    label: 'COLLECTOR',
    maxSpeed: 280,
    accel: 110,
    turnRate: 1.25,
    radius: 28,
    maxHull: 950,
    trailColor: '#f5a942',
    trailLength: 36,
    liveryStripe: '#d98a2b',
    blinkRange: 12_000, // 12 km short industrial blink
    jumpEnvelopeRadius: 0,
    dockClass: 'none', // Heavy industrial rig — cannot dock; rides via Jump Envelope
    baySlots: 0,
    maxDockClass: 'none',
    opticalRange: 3_200,
    lidarRange: 6_800,
  },
};

export interface ShipEntity {
  id: string;
  callsign: string;
  shipClass: ShipClass;
  stats: ShipStats;
  loadout: ShipLoadout;
  computed: ComputedLoadoutStats;
  position: Vec3d;
  velocity: Vec3d;
  forward: THREE.Vector3;
  bankAngle: number;
  hull: number;
  selected: boolean;
  dockedInId: string | null;
  frameBodyId: string | null;
  orbitalSpeed: number; // live Keplerian orbital speed (m/s) in current SOI
  order: ShipOrder;
  waypointQueue: Vec3d[];
  patrolLoop: boolean;
  mesh: THREE.Group;
  trailLine: THREE.Line;
  trailPoints: Vec3d[];
  trailTimer: number;
  blinkCooldown: number;
  pingCooldown: number;
  fireCooldown: number;
  miningTargetPos: Vec3d | null;
  cargoAmount: number;
  cargoResource: CosmicResource | null;
}

export const AUTONOMOUS_HARVEST_RADIUS = 12_000; // 12 km autonomous tether around drop-off Mothership/Carrier
export const HARVESTER_CARGO_CAP = 120;

export interface HostileDrone {
  id: string;
  position: Vec3d;
  velocity: Vec3d;
  forward: THREE.Vector3;
  hull: number;
  maxHull: number;
  fireCooldown: number;
  mesh: THREE.Group;
}

export interface BeamVisual {
  from: Vec3d;
  to: Vec3d;
  color: string;
  ttl: number;
}

/** Recompute a ship's live stats from its mech-style loadout + logarithmic tech multipliers. */
export function recomputeShipStats(ship: ShipEntity, economy: FleetEconomy): void {
  const base = SHIP_SPECS[ship.shipClass];
  const comp = computeLoadoutStats(ship.shipClass, ship.loadout);
  ship.computed = comp;

  const propMul = economy.getMultiplier('propulsion');
  const astroMul = economy.getMultiplier('astrometrics');
  const jumpMul = economy.getMultiplier('jumpPhysics');
  const hullMul = economy.getMultiplier('metallurgy');
  // Species-tech stats that were previously dropped on the floor: accel, turn
  // rate, and armor (folded into structural integrity, since hull is the only
  // damage pool the combat sim tracks).
  const accelMul = economy.getStatMultiplier('accel');
  const turnMul = economy.getStatMultiplier('turn_rate');
  const armorMul = economy.getStatMultiplier('armor');

  const prevMaxHull = ship.stats.maxHull || base.maxHull;
  const hullRatio = Math.min(1, ship.hull / prevMaxHull);
  const nextMaxHull = Math.round(base.maxHull * hullMul * armorMul);

  ship.stats = {
    ...base,
    maxSpeed: Math.round(base.maxSpeed * comp.speedScale * propMul),
    accel: Math.round(base.accel * comp.accelScale * propMul * accelMul),
    turnRate: base.turnRate * turnMul,
    maxHull: nextMaxHull,
    opticalRange: Math.round((base.opticalRange + comp.opticalBonus) * astroMul),
    lidarRange: Math.round((base.lidarRange + comp.lidarBonus) * astroMul),
    jumpEnvelopeRadius:
      base.jumpEnvelopeRadius > 0
        ? Math.round((base.jumpEnvelopeRadius + comp.envelopeBonus) * jumpMul)
        : 0,
  };
  ship.hull = Math.max(1, Math.round(nextMaxHull * hullRatio));
}

const hullMatCache = new Map<string, THREE.MeshStandardMaterial>();

/** Inject a lightweight grazing Fresnel rim term so dark industrial hulls detach cleanly from nebulae. */
function applyFresnelRim(mat: THREE.MeshStandardMaterial, rimHex: string, strength: number): void {
  const c = new THREE.Color(rimHex);
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `
      vec3 rimN = normalize(vNormal);
      vec3 rimV = normalize(vViewPosition);
      float rimF = pow(clamp(1.0 - max(dot(rimN, rimV), 0.0), 1e-4, 1.0), 3.0);
      gl_FragColor.rgb += vec3(${c.r.toFixed(3)}, ${c.g.toFixed(3)}, ${c.b.toFixed(3)}) * rimF * ${strength.toFixed(3)};
      #include <dithering_fragment>
      `,
    );
  };
  mat.customProgramCacheKey = () => `sd-hull-fresnel-${rimHex}-${strength}`;
}

function getHullMaterial(baseHex: string, stripeHex: string, seed: number): THREE.MeshStandardMaterial {
  const key = `${baseHex}:${stripeHex}:${seed}`;
  let mat = hullMatCache.get(key);
  if (!mat) {
    const tex = createHullTexture(baseHex, stripeHex, seed);
    mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.56,
      metalness: 0.62,
    });
    applyFresnelRim(mat, '#86c8ec', 0.42);
    // Cached hull materials may be referenced by many meshes: mark shared so
    // per-mesh disposal never frees the cache-owned material or its texture.
    mat.userData.shared = true;
    hullMatCache.set(key, mat);
  }
  return mat;
}

/** Build gritty 90s/00s Homeworld-inspired brutalist industrial ship meshes. */
export function buildShipMesh(shipClass: ShipClass, liveryOverride?: string): THREE.Group {
  const group = new THREE.Group();
  const spec = SHIP_SPECS[shipClass];

  const mainMat = getHullMaterial(
    liveryOverride ? '#6e5c5c' : '#7e8b94',
    liveryOverride ?? spec.liveryStripe,
    shipClass.length * 17 + (liveryOverride ? 7 : 0),
  );
  const darkMat = new THREE.MeshStandardMaterial({
    color: '#2c353d',
    roughness: 0.68,
    metalness: 0.72,
  });
  applyFresnelRim(darkMat, '#78b8dc', 0.34);
  const engineMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(spec.trailColor).multiplyScalar(1.65),
    toneMapped: false,
  });
  const bayGlowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ffb85c').multiplyScalar(1.45),
    toneMapped: false,
  });

  if (shipClass === 'mothership') {
    // Iconic vertical Kushan/Hiigaran slab carrier (~420m tall)
    const core = new THREE.Mesh(new THREE.BoxGeometry(92, 340, 150), mainMat);
    group.add(core);

    // Tapered upper and lower prows
    const upperCap = new THREE.Mesh(new THREE.BoxGeometry(74, 72, 124), mainMat);
    upperCap.position.set(0, 198, -10);
    upperCap.rotation.x = 0.14;
    group.add(upperCap);

    const lowerKeel = new THREE.Mesh(new THREE.BoxGeometry(76, 68, 120), darkMat);
    lowerKeel.position.set(0, -196, -14);
    lowerKeel.rotation.x = -0.14;
    group.add(lowerKeel);

    // Side armored ribs
    for (let i = -2; i <= 2; i++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(108, 22, 118), darkMat);
      rib.position.set(0, i * 60, 4);
      group.add(rib);
    }

    // Glowing forward launch hangar slit
    const bay = new THREE.Mesh(new THREE.BoxGeometry(36, 130, 14), bayGlowMat);
    bay.position.set(0, -15, 72);
    group.add(bay);

    // Bridge mast & comms antennae
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(32, 42, 54), darkMat);
    bridge.position.set(28, 125, 34);
    group.add(bridge);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 3, 95, 6), darkMat);
    mast.position.set(28, 215, 30);
    group.add(mast);

    // Twin massive stern drive blocks
    for (const yOff of [-85, 85]) {
      const nacelle = new THREE.Mesh(new THREE.BoxGeometry(58, 72, 52), darkMat);
      nacelle.position.set(0, yOff, -88);
      group.add(nacelle);

      const nozzle = new THREE.Mesh(new THREE.BoxGeometry(44, 52, 8), engineMat);
      nozzle.position.set(0, yOff, -114);
      group.add(nozzle);
    }
  } else if (shipClass === 'frigate') {
    // Heavy angular Ion/Rail Frigate (~115m long, +Z forward)
    const hull = new THREE.Mesh(new THREE.BoxGeometry(34, 24, 96), mainMat);
    group.add(hull);

    // Forward sloped armored prow
    const prow = new THREE.Mesh(new THREE.BoxGeometry(24, 18, 36), mainMat);
    prow.position.set(0, -2, 60);
    group.add(prow);

    // Twin forward heavy railgun barrels
    for (const xOff of [-7, 7]) {
      const barrel = new THREE.Mesh(new THREE.BoxGeometry(4.5, 4.5, 46), darkMat);
      barrel.position.set(xOff, 2, 72);
      group.add(barrel);
    }

    // Side weapon sponsons
    for (const side of [-1, 1]) {
      const sponson = new THREE.Mesh(new THREE.BoxGeometry(14, 14, 54), darkMat);
      sponson.position.set(side * 22, -2, -4);
      group.add(sponson);
    }

    // Dorsal command tower
    const tower = new THREE.Mesh(new THREE.BoxGeometry(14, 16, 26), darkMat);
    tower.position.set(0, 18, -14);
    group.add(tower);

    // Twin drive nozzles
    for (const xOff of [-9, 9]) {
      const engine = new THREE.Mesh(new THREE.BoxGeometry(10, 12, 6), engineMat);
      engine.position.set(xOff, 0, -50);
      group.add(engine);
    }
  } else if (shipClass === 'interceptor') {
    // Crisp dart-wing Homeworld strike craft (~26m long)
    const fuselage = new THREE.Mesh(new THREE.BoxGeometry(7, 5, 24), mainMat);
    group.add(fuselage);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(4.2, 12, 4), mainMat);
    nose.rotation.x = Math.PI / 2;
    nose.rotation.y = Math.PI / 4;
    nose.position.set(0, 0, 17);
    group.add(nose);

    // Swept angular wing slabs
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(13, 2, 14), darkMat);
      wing.position.set(side * 8.5, -1, -3);
      wing.rotation.y = side * -0.35;
      wing.rotation.z = side * -0.15;
      group.add(wing);
    }

    // Cockpit slit
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.5, 2.2, 6), bayGlowMat);
    canopy.position.set(0, 3.2, 4);
    group.add(canopy);

    // Bright ion thruster
    const thruster = new THREE.Mesh(new THREE.BoxGeometry(5, 3.5, 3), engineMat);
    thruster.position.set(0, 0, -13);
    group.add(thruster);
  } else {
    // Resource Collector: boxy industrial mining tug
    const body = new THREE.Mesh(new THREE.BoxGeometry(22, 16, 36), mainMat);
    group.add(body);

    // Forward mining claws
    for (const side of [-1, 1]) {
      const claw = new THREE.Mesh(new THREE.BoxGeometry(5, 8, 18), darkMat);
      claw.position.set(side * 9, -2, 24);
      group.add(claw);
    }

    const emitter = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 4), bayGlowMat);
    emitter.position.set(0, -1, 19);
    group.add(emitter);

    const thruster = new THREE.Mesh(new THREE.BoxGeometry(14, 9, 4), engineMat);
    thruster.position.set(0, 0, -19);
    group.add(thruster);
  }

  // Homeworld-style Fresnel-tapered additive plasma thruster exhaust plume (HDR for selective bloom)
  const plumeRadius =
    shipClass === 'mothership' ? 28 : shipClass === 'frigate' ? 9 : shipClass === 'harvester' ? 7 : 3.2;
  const plumeLen =
    shipClass === 'mothership' ? 220 : shipClass === 'frigate' ? 95 : shipClass === 'harvester' ? 60 : 42;
  const plumeZ =
    shipClass === 'mothership' ? -185 : shipClass === 'frigate' ? -52 : shipClass === 'harvester' ? -32 : -14;
  const plumeGeo = new THREE.ConeGeometry(plumeRadius, plumeLen, 14, 1, true);
  plumeGeo.translate(0, -plumeLen * 0.5, 0);
  plumeGeo.rotateX(Math.PI / 2);
  const plumeColor = new THREE.Color(liveryOverride ? '#f0a848' : '#72dcff');
  const plumeMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: plumeColor },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewV;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewV;
      void main() {
        // vUv.y = 0 at nozzle tip, 1 at trailing fade
        float axial = smoothstep(1.0, 0.05, vUv.y);
        float core = pow(max(abs(dot(normalize(vNormalV + vec3(1e-5)), normalize(vViewV + vec3(1e-5)))), 1e-4), 1.35);
        float hot = pow(max(axial, 1e-4), 2.6) * core;
        vec3 col = mix(uColor * 1.45, vec3(1.85, 2.0, 2.2), hot);
        float alpha = axial * axial * (0.28 + 0.72 * core) * 0.72;
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
  });
  const plume = new THREE.Mesh(plumeGeo, plumeMat);
  plume.position.set(0, 0, plumeZ);
  plume.name = 'ion-plume';
  group.add(plume);
  group.userData.plume = plume;

  return group;
}

export function createTrailLine(length: number, colorHex: string): THREE.Line {
  const positions = new Float32Array(length * 3);
  const colors = new Float32Array(length * 3);
  const c = new THREE.Color(colorHex);

  for (let i = 0; i < length; i++) {
    // 0 = newest (ship engine), length-1 = oldest (faded out)
    const fade = Math.pow(1 - i / (length - 1), 1.6);
    colors[i * 3] = c.r * fade;
    colors[i * 3 + 1] = c.g * fade;
    colors[i * 3 + 2] = c.b * fade;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const line = new THREE.Line(geo, mat);
  line.frustumCulled = false;
  return line;
}

/** Spawn the player's starter nomadic Homeworld fleet around a spawn point. */
export function createStarterFleet(spawnPoint: Vec3d, parent: THREE.Object3D): ShipEntity[] {
  const fleetSpec: Array<{ id: string; callsign: string; shipClass: ShipClass; offset: Vec3d }> = [
    { id: 'MTH-01', callsign: 'MTH-01 KADESH', shipClass: 'mothership', offset: vec3d(0, 0, 0) },
    { id: 'FRG-01', callsign: 'FRG-01 VANGUARD', shipClass: 'frigate', offset: vec3d(-420, 45, 360) },
    { id: 'FRG-02', callsign: 'FRG-02 BASTION', shipClass: 'frigate', offset: vec3d(420, -35, 360) },
    { id: 'INT-01', callsign: 'INT-01 TALON', shipClass: 'interceptor', offset: vec3d(-260, 120, 640) },
    { id: 'INT-02', callsign: 'INT-02 TALON', shipClass: 'interceptor', offset: vec3d(-140, 135, 680) },
    { id: 'INT-03', callsign: 'INT-03 TALON', shipClass: 'interceptor', offset: vec3d(0, 140, 710) },
    { id: 'INT-04', callsign: 'INT-04 TALON', shipClass: 'interceptor', offset: vec3d(140, 135, 680) },
    { id: 'INT-05', callsign: 'INT-05 TALON', shipClass: 'interceptor', offset: vec3d(260, 120, 640) },
    { id: 'HAR-01', callsign: 'HAR-01 DRUDGE', shipClass: 'harvester', offset: vec3d(-340, -110, -240) },
    { id: 'HAR-02', callsign: 'HAR-02 DRUDGE', shipClass: 'harvester', offset: vec3d(340, -110, -240) },
  ];

  return fleetSpec.map((item) => {
    const stats = SHIP_SPECS[item.shipClass];
    const pos = vec3d(
      spawnPoint.x + item.offset.x,
      spawnPoint.y + item.offset.y,
      spawnPoint.z + item.offset.z,
    );
    const mesh = buildShipMesh(item.shipClass);
    const trailLine = createTrailLine(stats.trailLength, stats.trailColor);
    const trailPoints: Vec3d[] = [];
    for (let i = 0; i < stats.trailLength; i++) {
      trailPoints.push(cloneVec3d(pos));
    }

    parent.add(mesh);
    parent.add(trailLine);

    const loadout = defaultLoadoutForClass(item.shipClass);
    const computed = computeLoadoutStats(item.shipClass, loadout);

    return {
      id: item.id,
      callsign: item.callsign,
      shipClass: item.shipClass,
      stats: { ...stats },
      loadout,
      computed,
      position: pos,
      velocity: vec3d(0, 0, 0),
      forward: new THREE.Vector3(0, 0, 1),
      bankAngle: 0,
      hull: stats.maxHull,
      selected: false,
      dockedInId: null,
      frameBodyId: null,
      orbitalSpeed: 0,
      order: { type: 'idle' },
      waypointQueue: [],
      patrolLoop: false,
      mesh,
      trailLine,
      trailPoints,
      trailTimer: 0,
      blinkCooldown: 0,
      pingCooldown: 0,
      fireCooldown: 0,
      miningTargetPos: null,
      cargoAmount: 0,
      cargoResource: null,
    };
  });
}

/** Construct & physically launch a newly built ship out of a Mothership/Carrier hangar bay. */
export function spawnBuiltShip(
  parent: THREE.Object3D,
  shipClass: ShipClass,
  callsign: string,
  carrier: ShipEntity,
  id: string,
): ShipEntity {
  const stats = SHIP_SPECS[shipClass];
  const launchOffset = carrier.stats.radius + stats.radius + 95;
  const pos = vec3d(
    carrier.position.x + carrier.forward.x * launchOffset,
    carrier.position.y + carrier.forward.y * launchOffset - 35,
    carrier.position.z + carrier.forward.z * launchOffset,
  );
  const mesh = buildShipMesh(shipClass);
  const trailLine = createTrailLine(stats.trailLength, stats.trailColor);
  const trailPoints: Vec3d[] = [];
  for (let i = 0; i < stats.trailLength; i++) trailPoints.push(cloneVec3d(pos));
  parent.add(mesh);
  parent.add(trailLine);

  const loadout = defaultLoadoutForClass(shipClass);
  const computed = computeLoadoutStats(shipClass, loadout);

  return {
    id,
    callsign,
    shipClass,
    stats: { ...stats },
    loadout,
    computed,
    position: pos,
    velocity: vec3d(carrier.forward.x * 160, carrier.forward.y * 160, carrier.forward.z * 160),
    forward: carrier.forward.clone(),
    bankAngle: 0,
    hull: stats.maxHull,
    selected: false,
    dockedInId: null,
    frameBodyId: carrier.frameBodyId,
    orbitalSpeed: carrier.orbitalSpeed,
    order: { type: 'idle' },
    waypointQueue: [],
    patrolLoop: false,
    mesh,
    trailLine,
    trailPoints,
    trailTimer: 0,
    blinkCooldown: 0,
    pingCooldown: 0,
    fireCooldown: 0,
    miningTargetPos: null,
    cargoAmount: 0,
    cargoResource: null,
  };
}

/** Compute 3D formation offset for index `idx` of `total` ships. */
function computeFormationOffset(idx: number, total: number, formation: FormationType): Vec3d {
  if (total <= 1) return vec3d(0, 0, 0);
  const spacing = 220;

  if (formation === 'delta') {
    if (idx === 0) return vec3d(0, 0, 0);
    const rank = Math.ceil(idx / 2);
    const side = idx % 2 === 1 ? -1 : 1;
    return vec3d(side * rank * spacing * 0.9, ((rank % 2) - 0.5) * 45, -rank * spacing * 1.15);
  }

  if (formation === 'wall') {
    const cols = Math.min(5, total);
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    return vec3d((col - (cols - 1) / 2) * spacing, (row - 0.5) * spacing * 0.85, 0);
  }

  if (formation === 'claw') {
    if (idx === 0) return vec3d(0, 0, -spacing * 0.6);
    const a = ((idx - 1) / Math.max(1, total - 1)) * Math.PI * 2;
    return vec3d(Math.cos(a) * spacing * 1.35, Math.sin(a) * spacing * 0.9, spacing * 0.75);
  }

  if (formation === 'sphere') {
    // Fibonacci sphere around target center
    const phi = Math.acos(1 - (2 * (idx + 0.5)) / total);
    const theta = Math.PI * (1 + Math.sqrt(5)) * idx;
    const r = spacing * 1.45;
    return vec3d(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
  }

  if (formation === 'escort') {
    if (idx === 0) return vec3d(0, 0, 0); // Capital / lead ship at center
    const a = ((idx - 1) / Math.max(1, total - 1)) * Math.PI * 2;
    return vec3d(Math.cos(a) * spacing * 1.85, ((idx % 3) - 1) * 90, Math.sin(a) * spacing * 1.85);
  }

  // Default 'free': loose grid
  const cols = Math.ceil(Math.sqrt(total));
  const row = Math.floor(idx / cols);
  const col = idx % cols;
  return vec3d(
    (col - (cols - 1) / 2) * spacing,
    ((idx % 3) - 1) * 35,
    (row - (Math.ceil(total / cols) - 1) / 2) * spacing,
  );
}

/**
 * Issue a formation move order with optional speed-matching, waypoint queuing (`append`),
 * and continuous patrol looping (`patrol`).
 */
export function issueMoveOrder(
  ships: ShipEntity[],
  target: Vec3d,
  formation: FormationType = 'delta',
  speedMatch = true,
  append = false,
  patrol = false,
): void {
  const active = ships.filter((s) => !s.dockedInId);
  if (active.length === 0) return;

  // Sort larger ships first so Mothership/Frigates take index 0 (lead/center in Escort/Delta)
  const ordered = [...active].sort((a, b) => b.stats.radius - a.stats.radius);

  // Heading basis from centroid (or last queued waypoint) to target
  let cx = 0,
    cy = 0,
    cz = 0;
  for (const s of ordered) {
    cx += s.position.x;
    cy += s.position.y;
    cz += s.position.z;
  }
  cx /= ordered.length;
  cy /= ordered.length;
  cz /= ordered.length;

  const dx = target.x - cx;
  const dz = target.z - cz;
  const hLen = Math.hypot(dx, dz);
  const fwdX = hLen > 1 ? dx / hLen : 0;
  const fwdZ = hLen > 1 ? dz / hLen : 1;
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const cruiseSpeedCap =
    speedMatch && ordered.length > 1
      ? Math.min(...ordered.map((s) => s.stats.maxSpeed))
      : undefined;
  const cruiseAccelCap =
    speedMatch && ordered.length > 1
      ? Math.min(...ordered.map((s) => s.stats.accel))
      : undefined;

  ordered.forEach((ship, idx) => {
    const local = computeFormationOffset(idx, ordered.length, formation);
    const worldOffX = rightX * local.x + fwdX * local.z;
    const worldOffZ = rightZ * local.x + fwdZ * local.z;
    const dest = vec3d(target.x + worldOffX, target.y + local.y, target.z + worldOffZ);

    if (patrol) {
      ship.patrolLoop = true;
      if (ship.order.type === 'move') {
        ship.waypointQueue.push(dest);
      } else {
        // Patrol between current position and destination
        ship.waypointQueue = [cloneVec3d(ship.position)];
        ship.order = { type: 'move', target: dest, cruiseSpeedCap, cruiseAccelCap };
      }
    } else if (append && ship.order.type === 'move') {
      ship.waypointQueue.push(dest);
    } else {
      ship.patrolLoop = false;
      ship.waypointQueue = [];
      ship.order = { type: 'move', target: dest, cruiseSpeedCap, cruiseAccelCap };
    }
  });
}

export const BLINK_COOLDOWN_SEC = 4.0;
export const PING_COOLDOWN_SEC = 5.0;

/** Estimate travel time in seconds for a ship to reach a target point. */
export function estimateTravelSeconds(ship: ShipEntity, target: Vec3d, speedCap?: number): number {
  const dist = distVec3d(ship.position, target);
  if (dist < 1) return 0;
  const transitBoost = dist > 80_000 ? Math.min(40, 1 + (dist - 80_000) / 120_000) : 1;
  const baseSpeed = speedCap ? Math.min(ship.stats.maxSpeed, speedCap) : ship.stats.maxSpeed;
  const cruiseSpeed = baseSpeed * transitBoost;
  return dist / Math.max(1, cruiseSpeed);
}

/** Issue an auto-orbital insertion order around a celestial body. */
export function issueOrbitOrder(ships: ShipEntity[], body: CelestialBodyData): void {
  const minAlt = body.hasRings ? body.ringOuter * 1.15 : body.radius * 1.25;
  const defaultAlt = body.hasRings ? body.ringOuter * 1.22 : body.radius * 1.48;
  ships.forEach((ship, idx) => {
    const rel = subVec3d(ship.position, body.position);
    const curHoriz = Math.hypot(rel.x, rel.z);
    // If already near the body, circularize at current orbital shell & inclination instead of snapping away
    const inLocalShell = curHoriz >= minAlt * 0.9 && curHoriz <= body.radius * 4.5;
    const altitude = inLocalShell ? Math.max(minAlt, curHoriz) : defaultAlt + idx * 1_200;
    const yOffset = inLocalShell ? rel.y : ((idx % 3) - 1) * 350;
    ship.order = {
      type: 'orbit',
      bodyId: body.id,
      altitude,
      yOffset,
      direction: 1,
    };
  });
}

/** Order dockable small craft to fly into a carrier's hangar bay, respecting dockClass & baySlots. */
export function issueDockOrder(
  ships: ShipEntity[],
  allShips: ShipEntity[],
  carrier: ShipEntity,
): { ordered: number; rejected: number } {
  if (carrier.stats.baySlots <= 0 || carrier.stats.maxDockClass === 'none') {
    return { ordered: 0, rejected: ships.length };
  }
  const currentlyOccupied = allShips.filter(
    (s) => s.dockedInId === carrier.id || (s.order.type === 'dock' && s.order.carrierId === carrier.id),
  ).length;
  let remainingBerths = Math.max(0, carrier.stats.baySlots - currentlyOccupied);
  let ordered = 0;
  let rejected = 0;

  for (const ship of ships) {
    if (ship.id === carrier.id || ship.dockedInId) continue;
    if (ship.stats.dockClass === 'none' || remainingBerths <= 0) {
      rejected++;
      continue;
    }
    ship.order = { type: 'dock', carrierId: carrier.id };
    remainingBerths--;
    ordered++;
  }
  return { ordered, rejected };
}

/** Launch all ships currently docked inside a carrier out of its forward hangar bay. */
export function launchDockedShips(allShips: ShipEntity[], carrier: ShipEntity): ShipEntity[] {
  const docked = allShips.filter((s) => s.dockedInId === carrier.id);
  const fwd = carrier.forward.clone().normalize();
  const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();

  docked.forEach((ship, idx) => {
    ship.dockedInId = null;
    ship.mesh.visible = true;
    ship.trailLine.visible = true;

    const lateral = (idx - (docked.length - 1) / 2) * 55;
    const vert = ((idx % 3) - 1) * 30;
    const bayDist = carrier.stats.radius + 75 + idx * 18;

    ship.position.x = carrier.position.x + fwd.x * bayDist + right.x * lateral;
    ship.position.y = carrier.position.y + fwd.y * bayDist + vert;
    ship.position.z = carrier.position.z + fwd.z * bayDist + right.z * lateral;

    const launchSpeed = ship.stats.maxSpeed * 0.65;
    ship.velocity.x = fwd.x * launchSpeed;
    ship.velocity.y = fwd.y * launchSpeed;
    ship.velocity.z = fwd.z * launchSpeed;
    ship.forward.copy(fwd);

    for (let i = 0; i < ship.trailPoints.length; i++) {
      ship.trailPoints[i].x = ship.position.x;
      ship.trailPoints[i].y = ship.position.y;
      ship.trailPoints[i].z = ship.position.z;
    }

    // Clear the hangar lane forward
    ship.order = {
      type: 'move',
      target: vec3d(
        ship.position.x + fwd.x * 480 + right.x * lateral * 1.4,
        ship.position.y + vert * 1.5,
        ship.position.z + fwd.z * 480 + right.z * lateral * 1.4,
      ),
    };
  });
  return docked;
}

export interface BlinkEnvelopeReport {
  maxRange: number;
  envelopes: Array<{ carrier: ShipEntity; radius: number }>;
  piggybackLinks: Array<{ ship: ShipEntity; carrier: ShipEntity }>;
}

/**
 * Compute jump-envelope piggybacking for a selected task group:
 * Smaller ships inside a larger selected ship's jumpEnvelopeRadius inherit its blinkRange.
 */
export function getBlinkEnvelopeReport(selected: ShipEntity[]): BlinkEnvelopeReport {
  const active = selected.filter((s) => !s.dockedInId);
  const envelopes = active
    .filter((s) => s.stats.jumpEnvelopeRadius > 0)
    .sort((a, b) => b.stats.blinkRange - a.stats.blinkRange)
    .map((carrier) => ({ carrier, radius: carrier.stats.jumpEnvelopeRadius }));

  const piggybackLinks: Array<{ ship: ShipEntity; carrier: ShipEntity }> = [];
  let maxRange = 0;

  for (const ship of active) {
    let effRange = ship.stats.blinkRange;
    for (const env of envelopes) {
      if (env.carrier.id === ship.id) continue;
      if (env.carrier.stats.blinkRange <= effRange) continue;
      if (distVec3d(ship.position, env.carrier.position) <= env.radius) {
        effRange = env.carrier.stats.blinkRange;
        piggybackLinks.push({ ship, carrier: env.carrier });
        break;
      }
    }
    if (effRange > maxRange) maxRange = effRange;
  }

  return { maxRange, envelopes, piggybackLinks };
}

/**
 * Clamp any 3D destination outside every star/planet/moon gravity exclusion shell
 * so ships can never Blink or spawn inside a celestial body.
 */
export function clampOutsideGravityWells(
  pos: Vec3d,
  clearance: number,
  bodies: CelestialBodyData[],
): { pos: Vec3d; deflectedBy: CelestialBodyData | null } {
  const out = cloneVec3d(pos);
  let deflectedBy: CelestialBodyData | null = null;
  for (const body of bodies) {
    if (body.kind === 'comet') continue;
    const minR = body.radius * 1.18 + clearance + 1_500;
    const dVec = subVec3d(out, body.position);
    const d = lenVec3d(dVec);
    if (d < minR) {
      const dir = d > 1 ? normVec3d(dVec) : vec3d(1, 0.15, 0);
      out.x = body.position.x + dir.x * minR;
      out.y = body.position.y + dir.y * minR;
      out.z = body.position.z + dir.z * minR;
      deflectedBy = body;
    }
  }
  return { pos: out, deflectedBy };
}

/**
 * Find the smallest nested Sphere of Influence (Moon < Planet/Gas Giant < Star) containing `pos`.
 */
export function findDominantGravityWell(
  pos: Vec3d,
  bodies: CelestialBodyData[],
): CelestialBodyData | null {
  let star: CelestialBodyData | null = null;
  let bestPlanet: CelestialBodyData | null = null;
  let bestMoon: CelestialBodyData | null = null;

  for (const b of bodies) {
    if (b.kind === 'comet') continue;
    if (b.kind === 'star') {
      star = b;
      continue;
    }
    const d = distVec3d(pos, b.position);
    if (b.kind === 'moon' && d < b.radius * 4.5) {
      bestMoon = b;
    } else if (b.kind !== 'moon' && d < b.radius * 6.5) {
      bestPlanet = b;
    }
  }
  return bestMoon ?? bestPlanet ?? star;
}

/**
 * Kepler's 3rd Law angular velocity ω(r) ∝ r^(-1.5):
 * closer orbits sweep faster, outer orbits sweep slower, interplanetary space
 * orbits the star at true planetary rates.
 */
export function computeKeplerOmega(body: CelestialBodyData, dist: number): number {
  const safeR = Math.max(dist, body.radius * 1.15);
  if (body.kind === 'star') {
    const refR = 1.1e10; // ~11M km inner-planet reference
    const refOmega = 0.000018;
    return refOmega * Math.pow(refR / safeR, 1.5);
  }
  const refR = body.radius * 1.5;
  // Cinematic Keplerian rate: visibly sweeps around the horizon (closer = faster, farther = slower)
  // without causing extreme multi-km/s tidal shear across a tactical battlefield.
  const refOmega = body.kind === 'gas-giant' ? 0.000032 : body.kind === 'moon' ? 0.000075 : 0.000048;
  return refOmega * Math.pow(refR / safeR, 1.5);
}

export function rotatePointAroundBodyY(pt: Vec3d, center: Vec3d, dTheta: number): void {
  const dx = pt.x - center.x;
  const dz = pt.z - center.z;
  const c = Math.cos(dTheta);
  const s = Math.sin(dTheta);
  pt.x = center.x + dx * c - dz * s;
  pt.z = center.z + dx * s + dz * c;
}

/**
 * Apply the exact same nested-SOI translation + Keplerian rotation to any auxiliary
 * world-space point (camera focus, Move Disk anchor/cursor, etc.) so UI commands stay
 * 100% locked to the active inertial reference frame!
 */
export function advancePointInGravityWell(
  pt: Vec3d,
  bodyDeltas: Map<string, Vec3d>,
  bodies: CelestialBodyData[],
  dt: number,
  refWell?: CelestialBodyData | null,
  refOmega?: number,
): void {
  const well = refWell ?? findDominantGravityWell(pt, bodies);
  if (!well) return;
  const delta = bodyDeltas.get(well.id);
  if (delta) {
    pt.x += delta.x;
    pt.y += delta.y;
    pt.z += delta.z;
  }
  const omega = refOmega ?? computeKeplerOmega(well, distVec3d(pt, well.position));
  rotatePointAroundBodyY(pt, well.position, omega * dt);
}

/**
 * Nested SOI Gravity-Well AOE:
 * - Translates ships & asteroids with their dominant gravity well's 64-bit orbital motion.
 * - Applies Keplerian circular orbital drift ω(r) so "resting" anywhere in a star system
 *   naturally orbits at altitude-accurate speed (closer = fast, farther = slow), while
 *   still allowing full arcade navigation out of orbit at any time.
 */
export function applyReferenceFrameDeltas(
  ships: ShipEntity[],
  asteroids: AsteroidData[],
  bodyDeltas: Map<string, Vec3d>,
  bodies: CelestialBodyData[],
  dt: number,
): void {
  const bodyMap = new Map(bodies.map((b) => [b.id, b]));

  // 1. Compute average radius per well for active ships so local fleets, asteroids & UI share a coherent orbital rate
  const wellShipRadii = new Map<string, { sum: number; count: number }>();
  for (const ship of ships) {
    if (ship.dockedInId) continue;
    const well =
      ship.order.type === 'orbit'
        ? bodyMap.get(ship.order.bodyId) ?? findDominantGravityWell(ship.position, bodies)
        : findDominantGravityWell(ship.position, bodies);
    ship.frameBodyId = well ? well.id : null;
    if (well) {
      const r = distVec3d(ship.position, well.position);
      const acc = wellShipRadii.get(well.id) ?? { sum: 0, count: 0 };
      acc.sum += r;
      acc.count += 1;
      wellShipRadii.set(well.id, acc);
    }
  }

  // 2. Co-move & Kepler-orbit asteroids in their dominant gravity well (synced to local fleet orbital band if nearby)
  for (const ast of asteroids) {
    const well =
      (ast.frameBodyId ? bodyMap.get(ast.frameBodyId) : null) ??
      findDominantGravityWell(ast.position, bodies);
    if (!well) continue;
    ast.frameBodyId = well.id;

    const delta = bodyDeltas.get(well.id);
    if (delta) {
      ast.position.x += delta.x;
      ast.position.y += delta.y;
      ast.position.z += delta.z;
    }

    const ownR = distVec3d(ast.position, well.position);
    const agg = wellShipRadii.get(well.id);
    const effR =
      agg && agg.count > 0 && Math.abs(ownR - agg.sum / agg.count) < 60_000
        ? agg.sum / agg.count
        : ownR;
    const omega = computeKeplerOmega(well, effR);
    rotatePointAroundBodyY(ast.position, well.position, omega * dt);
  }

  // 3. Apply nested SOI translation + Keplerian orbital rotation to every active ship
  for (const ship of ships) {
    if (ship.dockedInId || !ship.frameBodyId) {
      ship.orbitalSpeed = 0;
      continue;
    }
    const well = bodyMap.get(ship.frameBodyId);
    if (!well) {
      ship.orbitalSpeed = 0;
      continue;
    }

    const delta = bodyDeltas.get(well.id);
    if (delta) {
      ship.position.x += delta.x;
      ship.position.y += delta.y;
      ship.position.z += delta.z;
      if (ship.order.type === 'move') {
        ship.order.target.x += delta.x;
        ship.order.target.y += delta.y;
        ship.order.target.z += delta.z;
      }
      for (const wp of ship.waypointQueue) {
        wp.x += delta.x;
        wp.y += delta.y;
        wp.z += delta.z;
      }
      for (const tp of ship.trailPoints) {
        tp.x += delta.x;
        tp.y += delta.y;
        tp.z += delta.z;
      }
    }

    // Use local Keplerian ω(r) (formation-smoothed when multiple ships share a tight cluster)
    const ownR = distVec3d(ship.position, well.position);
    const agg = wellShipRadii.get(well.id);
    const effR =
      agg && agg.count > 1 && Math.abs(ownR - agg.sum / agg.count) < 25_000
        ? agg.sum / agg.count
        : ownR;
    const omega = computeKeplerOmega(well, effR);
    ship.orbitalSpeed = omega * ownR;

    // Skip extra Kepler rotation if ship is already executing explicit manual Orbit command
    if (ship.order.type === 'orbit') continue;

    const dTheta = omega * dt;
    rotatePointAroundBodyY(ship.position, well.position, dTheta);
    if (ship.order.type === 'move') {
      rotatePointAroundBodyY(ship.order.target, well.position, dTheta);
    }
    for (const wp of ship.waypointQueue) {
      rotatePointAroundBodyY(wp, well.position, dTheta);
    }
    for (const tp of ship.trailPoints) {
      rotatePointAroundBodyY(tp, well.position, dTheta);
    }

    // Keep parked/coasting ship attitude locked cleanly to the curving orbital horizon
    const c = Math.cos(dTheta);
    const s = Math.sin(dTheta);
    const fx = ship.forward.x;
    const fz = ship.forward.z;
    ship.forward.x = fx * c - fz * s;
    ship.forward.z = fx * s + fz * c;
  }
}

/**
 * Execute a Blink / System Jump for selected ships:
 * - Each ship jumps up to its own blinkRange, OR piggybacks on a selected larger ship's
 *   jumpEnvelopeRadius (preserving relative formation offset around the carrier).
 * - Clamps destinations safely outside every star/planet gravity well.
 * - Ships docked inside a jumping carrier ride along automatically.
 */
export function executeBlinkJump(
  selected: ShipEntity[],
  allShips: ShipEntity[],
  target: Vec3d,
  bodies: CelestialBodyData[] = [],
): { jumped: number; piggybacked: number; anchorDest: Vec3d | null; deflectedBy: string | null } {
  const active = selected.filter((s) => !s.dockedInId && s.blinkCooldown <= 0);
  if (active.length === 0) return { jumped: 0, piggybacked: 0, anchorDest: null, deflectedBy: null };

  const safeTarget = clampOutsideGravityWells(target, 600, bodies);
  const clampedTarget = safeTarget.pos;
  let deflectedBy: string | null = safeTarget.deflectedBy?.name ?? null;

  const report = getBlinkEnvelopeReport(active);
  const piggyMap = new Map(report.piggybackLinks.map((l) => [l.ship.id, l.carrier]));

  // Compute carrier jump deltas first so piggybacking ships preserve exact formation around their carrier
  const carrierDeltas = new Map<string, Vec3d>();
  let jumped = 0;
  let piggybacked = 0;
  let anchorDest: Vec3d | null = null;

  const resetTrail = (s: ShipEntity) => {
    for (let i = 0; i < s.trailPoints.length; i++) {
      s.trailPoints[i].x = s.position.x;
      s.trailPoints[i].y = s.position.y;
      s.trailPoints[i].z = s.position.z;
    }
  };

  // Pass 1: Non-piggybacking ships (carriers + independent jumpers)
  active.forEach((ship, idx) => {
    if (piggyMap.has(ship.id)) return;
    const delta = subVec3d(clampedTarget, ship.position);
    const d = lenVec3d(delta);
    const clamped = Math.min(d, ship.stats.blinkRange);
    const dir = d > 1 ? normVec3d(delta) : { x: ship.forward.x, y: ship.forward.y, z: ship.forward.z };

    const spreadAngle = (idx / Math.max(1, active.length)) * Math.PI * 2;
    const spreadR = active.length > 1 && ship.stats.baySlots === 0 ? 180 : 0;
    const rawDest = vec3d(
      ship.position.x + dir.x * clamped + Math.cos(spreadAngle) * spreadR,
      ship.position.y + dir.y * clamped,
      ship.position.z + dir.z * clamped + Math.sin(spreadAngle) * spreadR,
    );
    const safeShip = clampOutsideGravityWells(rawDest, ship.stats.radius, bodies);
    if (safeShip.deflectedBy && !deflectedBy) deflectedBy = safeShip.deflectedBy.name;
    const moveDelta = subVec3d(safeShip.pos, ship.position);

    ship.position.x = safeShip.pos.x;
    ship.position.y = safeShip.pos.y;
    ship.position.z = safeShip.pos.z;
    resetTrail(ship);
    ship.blinkCooldown = BLINK_COOLDOWN_SEC;
    ship.order = { type: 'idle' };

    if (ship.stats.jumpEnvelopeRadius > 0) {
      carrierDeltas.set(ship.id, moveDelta);
    }
    if (!anchorDest || ship.stats.baySlots > 0) {
      anchorDest = cloneVec3d(ship.position);
    }

    // Carry any ships docked inside this carrier
    for (const other of allShips) {
      if (other.dockedInId === ship.id) {
        other.position.x = ship.position.x;
        other.position.y = ship.position.y;
        other.position.z = ship.position.z;
      }
    }
    jumped++;
  });

  // Pass 2: Piggybacking ships inherit their carrier's exact jump vector!
  for (const ship of active) {
    const carrier = piggyMap.get(ship.id);
    if (!carrier) continue;
    const cDelta = carrierDeltas.get(carrier.id);
    if (!cDelta) continue;

    ship.position.x += cDelta.x;
    ship.position.y += cDelta.y;
    ship.position.z += cDelta.z;
    const safePiggy = clampOutsideGravityWells(ship.position, ship.stats.radius, bodies);
    ship.position.x = safePiggy.pos.x;
    ship.position.y = safePiggy.pos.y;
    ship.position.z = safePiggy.pos.z;
    resetTrail(ship);
    ship.blinkCooldown = BLINK_COOLDOWN_SEC;
    ship.order = { type: 'idle' };
    jumped++;
    piggybacked++;
  }

  return { jumped, piggybacked, anchorDest, deflectedBy };
}

const _tmpDesiredDir = new THREE.Vector3();
const _tmpUp = new THREE.Vector3(0, 1, 0);
const _tmpRight = new THREE.Vector3();
const _tmpLookMat = new THREE.Matrix4();
const _tmpTargetQuat = new THREE.Quaternion();
const _tmpBankQuat = new THREE.Quaternion();
const _tmpRenderPos = new THREE.Vector3();
const _tmpZero = new THREE.Vector3(0, 0, 0);
const _tmpNegForward = new THREE.Vector3();
const _tmpRollAxis = new THREE.Vector3(0, 0, 1);

/** Dispose a dead drone's GPU geometries & materials so they aren't leaked. */
function disposeDroneMesh(mesh: THREE.Group): void {
  mesh.traverse((node) => {
    const m = node as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material;
    if (Array.isArray(mat)) {
      for (const entry of mat) {
        if (entry.userData?.shared !== true) entry.dispose();
      }
    } else if (mat && mat.userData?.shared !== true) {
      mat.dispose();
    }
  });
}

/** Spawn a hostile rogue drone patrol near a reference position for live combat testing. */
export function spawnRogueDrones(
  anchor: Vec3d,
  parent: THREE.Object3D,
  count = 5,
): HostileDrone[] {
  const drones: HostileDrone[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + 0.4;
    const dist = 3_600 + (i % 2) * 650;
    const pos = vec3d(
      anchor.x + Math.cos(a) * dist,
      anchor.y + ((i % 3) - 1) * 240,
      anchor.z + Math.sin(a) * dist,
    );
    const mesh = buildShipMesh('interceptor', '#e8453c');
    parent.add(mesh);
    drones.push({
      id: `DRN-${Date.now().toString(36).slice(-3).toUpperCase()}-${i + 1}`,
      position: pos,
      velocity: vec3d(0, 0, 0),
      forward: new THREE.Vector3(0, 0, 1),
      hull: 380,
      maxHull: 380,
      fireCooldown: 0.5 + i * 0.25,
      mesh,
    });
  }
  return drones;
}

/** Order collectors (or mining-equipped ships) to harvest a target asteroid. */
export function issueHarvestOrder(ships: ShipEntity[], asteroid: AsteroidData): number {
  let count = 0;
  for (const s of ships) {
    if (s.dockedInId) continue;
    if (s.shipClass === 'harvester' || s.loadout.weapon === 'wpn-mining') {
      s.order = { type: 'harvest', asteroidId: asteroid.id };
      count++;
    }
  }
  return count;
}

/** Step 1: Advance fleet physics, harvesting, combat, auto-orbital insertion, banking, and trail sampling. */
export function stepShipsSimulation(
  ships: ShipEntity[],
  bodies: CelestialBodyData[],
  asteroids: AsteroidData[],
  drones: HostileDrone[],
  economy: FleetEconomy,
  beams: BeamVisual[],
  dt: number,
): void {
  const bodyMap = new Map(bodies.map((b) => [b.id, b]));
  const shipMap = new Map(ships.map((s) => [s.id, s]));
  const astMap = new Map(asteroids.map((a) => [a.id, a]));
  const ordnanceMul = economy.getMultiplier('ordnance');

  // Age temporary weapon beams
  for (let i = beams.length - 1; i >= 0; i--) {
    beams[i].ttl -= dt;
    if (beams[i].ttl <= 0) beams.splice(i, 1);
  }

  for (const ship of ships) {
    if (ship.blinkCooldown > 0) {
      ship.blinkCooldown = Math.max(0, ship.blinkCooldown - dt);
    }
    if (ship.pingCooldown > 0) {
      ship.pingCooldown = Math.max(0, ship.pingCooldown - dt);
    }
    if (ship.fireCooldown > 0) {
      ship.fireCooldown = Math.max(0, ship.fireCooldown - dt);
    }
    ship.miningTargetPos = null;

    // Docked ships ride inside their carrier and slowly repair
    if (ship.dockedInId) {
      const carrier = shipMap.get(ship.dockedInId);
      if (carrier) {
        ship.position.x = carrier.position.x;
        ship.position.y = carrier.position.y;
        ship.position.z = carrier.position.z;
        ship.hull = Math.min(ship.stats.maxHull, ship.hull + ship.stats.maxHull * 0.04 * dt);
      }
      ship.mesh.visible = false;
      ship.trailLine.visible = false;
      continue;
    }

    let desiredVel = vec3d(0, 0, 0);
    let activeTransitBoost = 1;
    let effAccel = ship.stats.accel;

    if (ship.order.type === 'harvest') {
      const mining = economy.getMiningProfile();
      const tetherRadius = Math.max(AUTONOMOUS_HARVEST_RADIUS, mining.tetherRadiusM);
      // Find nearest active drop-off Mothership/Carrier
      const dropoff =
        ships
          .filter((s) => !s.dockedInId && s.stats.baySlots > 0)
          .sort((a, b) => distVec3d(ship.position, a.position) - distVec3d(ship.position, b.position))[0] ??
        null;

      const pickNextInRadius = (anchor: Vec3d): AsteroidData | null => {
        let best: AsteroidData | null = null;
        let bestD = tetherRadius;
        for (const cand of asteroids) {
          if (cand.oreRemaining <= 0.5) continue;
          const dAnchor = distVec3d(cand.position, anchor);
          if (dAnchor > tetherRadius) continue;
          const dShip = distVec3d(cand.position, ship.position);
          if (dShip < bestD) {
            bestD = dShip;
            best = cand;
          }
        }
        return best;
      };

      if (ship.order.returning && dropoff) {
        const toDrop = subVec3d(dropoff.position, ship.position);
        const dist = lenVec3d(toDrop);
        const dropDist = dropoff.stats.radius + 240;
        if (dist <= dropDist) {
          if (ship.cargoAmount > 0 && ship.cargoResource) {
            const favoredBonus = ship.cargoResource === mining.favoredResource ? 1.2 : 1.0;
            const refined = ship.cargoAmount * mining.refiningYieldMul * favoredBonus;
            economy.addCosmic(ship.cargoResource, refined);
            beams.push({
              from: cloneVec3d(ship.position),
              to: cloneVec3d(dropoff.position),
              color: '#4de8a8',
              ttl: 0.14,
            });
            ship.cargoAmount = 0;
            ship.cargoResource = null;
          }
          // Autonomously resume mining within the species' researched tether radius
          const curAst = astMap.get(ship.order.asteroidId);
          if (
            curAst &&
            curAst.oreRemaining > 0.5 &&
            distVec3d(curAst.position, dropoff.position) <= tetherRadius
          ) {
            ship.order = { type: 'harvest', asteroidId: curAst.id, returning: false };
          } else {
            const nextAst = pickNextInRadius(dropoff.position);
            if (nextAst) {
              ship.order = { type: 'harvest', asteroidId: nextAst.id, returning: false };
            } else {
              ship.order = { type: 'idle' };
            }
          }
        } else {
          const dir = normVec3d(toDrop);
          const speed = ship.stats.maxSpeed;
          desiredVel = vec3d(dir.x * speed, dir.y * speed, dir.z * speed);
        }
      } else {
        const ast = astMap.get(ship.order.asteroidId);
        if (!ast || ast.oreRemaining <= 0.5) {
          if (ship.cargoAmount > 0 && dropoff) {
            ship.order = { type: 'harvest', asteroidId: ship.order.asteroidId, returning: true };
          } else {
            const nextAst = dropoff ? pickNextInRadius(dropoff.position) : null;
            ship.order = nextAst
              ? { type: 'harvest', asteroidId: nextAst.id, returning: false }
              : { type: 'idle' };
          }
        } else {
          const toAst = subVec3d(ast.position, ship.position);
          const dist = lenVec3d(toAst);
          const mineDist = ast.radius + 260;
          if (dist <= mineDist * 1.15) {
            // Hover & fire species mining beam to extract asteroid/moonlet/planetoid ore
            ship.miningTargetPos = cloneVec3d(ast.position);
            const largeMul =
              ast.scaleClass === 'monolith' ||
              ast.scaleClass === 'moonlet' ||
              ast.scaleClass === 'planetoid'
                ? mining.largeBodyBonus
                : 1.0;
            const cargoCap = Math.max(HARVESTER_CARGO_CAP, mining.cargoCap);
            const extracted = Math.min(
              ast.oreRemaining,
              cargoCap - ship.cargoAmount,
              22 * mining.miningRateMul * largeMul * dt,
            );
            ast.oreRemaining = Math.max(0, ast.oreRemaining - extracted);
            ship.cargoResource = ast.resourceType;
            ship.cargoAmount += extracted;

            beams.push({
              from: cloneVec3d(ship.position),
              to: cloneVec3d(ast.position),
              color: mining.beamColor,
              ttl: 0.05,
            });

            if (ship.cargoAmount >= cargoCap - 0.5 || ast.oreRemaining <= 0.5) {
              if (dropoff) {
                ship.order = { type: 'harvest', asteroidId: ast.id, returning: true };
              } else if (ship.cargoAmount > 0 && ship.cargoResource) {
                const favoredBonus = ship.cargoResource === mining.favoredResource ? 1.2 : 1.0;
                economy.addCosmic(
                  ship.cargoResource,
                  ship.cargoAmount * mining.refiningYieldMul * favoredBonus,
                );
                ship.cargoAmount = 0;
                ship.cargoResource = null;
              }
            }
          } else {
            const dir = normVec3d(toAst);
            const speed = ship.stats.maxSpeed;
            desiredVel = vec3d(dir.x * speed, dir.y * speed, dir.z * speed);
          }
        }
      }
    } else if (ship.order.type === 'dock') {
      const carrier = shipMap.get(ship.order.carrierId);
      if (!carrier || carrier.dockedInId) {
        ship.order = { type: 'idle' };
      } else {
        // Approach the carrier's forward hangar bay
        const bayPos = vec3d(
          carrier.position.x + carrier.forward.x * (carrier.stats.radius * 0.6),
          carrier.position.y + carrier.forward.y * (carrier.stats.radius * 0.6),
          carrier.position.z + carrier.forward.z * (carrier.stats.radius * 0.6),
        );
        const toBay = subVec3d(bayPos, ship.position);
        const dist = lenVec3d(toBay);
        if (dist < carrier.stats.radius * 0.85) {
          ship.dockedInId = carrier.id;
          ship.selected = false;
          ship.order = { type: 'idle' };
          ship.velocity = vec3d(0, 0, 0);
          ship.mesh.visible = false;
          ship.trailLine.visible = false;
          continue;
        }
        const dir = normVec3d(toBay);
        const speed = ship.stats.maxSpeed * (dist < 400 ? Math.max(0.25, dist / 400) : 1);
        desiredVel = vec3d(
          carrier.velocity.x + dir.x * speed,
          carrier.velocity.y + dir.y * speed,
          carrier.velocity.z + dir.z * speed,
        );
      }
    } else if (ship.order.type === 'move') {
      const toTarget = subVec3d(ship.order.target, ship.position);
      const dist = lenVec3d(toTarget);
      if (dist < Math.max(45, ship.stats.radius * 0.65)) {
        if (ship.waypointQueue.length > 0) {
          const finished = ship.order.target;
          const nextTarget = ship.waypointQueue.shift()!;
          if (ship.patrolLoop) {
            ship.waypointQueue.push(cloneVec3d(finished));
          }
          ship.order = {
            type: 'move',
            target: nextTarget,
            cruiseSpeedCap: ship.order.cruiseSpeedCap,
            cruiseAccelCap: ship.order.cruiseAccelCap,
          };
        } else {
          ship.patrolLoop = false;
          ship.order = { type: 'idle' };
        }
      } else {
        const effMax = ship.order.cruiseSpeedCap
          ? Math.min(ship.stats.maxSpeed, ship.order.cruiseSpeedCap)
          : ship.stats.maxSpeed;
        if (ship.order.cruiseAccelCap) {
          effAccel = Math.min(effAccel, ship.order.cruiseAccelCap);
        }
        // Braking envelope
        const stopDist = (effMax * effMax) / (2 * effAccel);
        const speedFactor = dist < stopDist * 1.5 ? Math.max(0.08, dist / (stopDist * 1.5)) : 1.0;
        const dir = normVec3d(toTarget);
        // Gentle interplanetary cruise boost only for distances > 80 km
        activeTransitBoost = dist > 80_000 ? Math.min(40, 1 + (dist - 80_000) / 120_000) : 1;
        const speed = effMax * speedFactor * activeTransitBoost;
        desiredVel = vec3d(dir.x * speed, dir.y * speed, dir.z * speed);
      }
    } else if (ship.order.type === 'orbit') {
      const body = bodyMap.get(ship.order.bodyId);
      if (!body) {
        ship.order = { type: 'idle' };
      } else {
        // Radial vector from body to ship on XZ plane
        const rel = subVec3d(ship.position, body.position);
        const horizDist = Math.hypot(rel.x, rel.z);
        const radialX = horizDist > 1 ? rel.x / horizDist : 1;
        const radialZ = horizDist > 1 ? rel.z / horizDist : 0;

        // Tangent vector for circular orbit
        const tangX = -radialZ * ship.order.direction;
        const tangZ = radialX * ship.order.direction;

        // Smoothly pull toward orbital altitude + target inclination plane while cruising along tangent
        const altError = ship.order.altitude - horizDist;
        const yError = ship.order.yOffset - rel.y;
        const distFromOrbit = Math.hypot(altError, yError);

        if (distFromOrbit > 45_000) {
          // Approach phase: fly smoothly toward nearest orbital insertion point
          const entry = vec3d(
            body.position.x + radialX * ship.order.altitude,
            body.position.y + ship.order.yOffset,
            body.position.z + radialZ * ship.order.altitude,
          );
          const toEntry = subVec3d(entry, ship.position);
          const d = lenVec3d(toEntry);
          const dir = normVec3d(toEntry);
          activeTransitBoost = d > 80_000 ? Math.min(40, 1 + (d - 80_000) / 120_000) : 1;
          const speed = ship.stats.maxSpeed * activeTransitBoost;
          desiredVel = vec3d(dir.x * speed, dir.y * speed, dir.z * speed);
        } else {
          // Locked in smooth cinema orbit at normal sub-light speed
          const orbitSpeed = ship.stats.maxSpeed * 0.72;
          const corrGain = 0.25;
          desiredVel = vec3d(
            tangX * orbitSpeed + radialX * Math.max(-orbitSpeed * 0.5, Math.min(orbitSpeed * 0.5, altError * corrGain)),
            Math.max(-orbitSpeed * 0.35, Math.min(orbitSpeed * 0.35, yError * corrGain)),
            tangZ * orbitSpeed + radialZ * Math.max(-orbitSpeed * 0.5, Math.min(orbitSpeed * 0.5, altError * corrGain)),
          );
        }
      }
    }

    // Smooth acceleration / inertial damping (respects ship accel so nothing ever snaps)
    const dvx = desiredVel.x - ship.velocity.x;
    const dvy = desiredVel.y - ship.velocity.y;
    const dvz = desiredVel.z - ship.velocity.z;
    const dvLen = Math.hypot(dvx, dvy, dvz);
    const maxDelta = effAccel * activeTransitBoost * dt;

    if (dvLen > 1e-4) {
      const k = Math.min(1, maxDelta / dvLen);
      ship.velocity.x += dvx * k;
      ship.velocity.y += dvy * k;
      ship.velocity.z += dvz * k;
    }

    // Integrate 64-bit world position
    ship.position.x += ship.velocity.x * dt;
    ship.position.y += ship.velocity.y * dt;
    ship.position.z += ship.velocity.z * dt;

    // Orientation & banking into turns
    const speed = lenVec3d(ship.velocity);
    if (speed > 4) {
      _tmpDesiredDir.set(ship.velocity.x / speed, ship.velocity.y / speed, ship.velocity.z / speed);
      _tmpRight.crossVectors(ship.forward, _tmpUp).normalize();
      const lateralTurn = _tmpDesiredDir.dot(_tmpRight);
      const targetBank = Math.max(-0.55, Math.min(0.55, lateralTurn * 2.2));
      ship.bankAngle += (targetBank - ship.bankAngle) * Math.min(1, dt * 4.5);

      ship.forward.lerp(_tmpDesiredDir, Math.min(1, dt * ship.stats.turnRate * 2.5)).normalize();
    } else {
      ship.bankAngle *= Math.max(0, 1 - dt * 3);
    }

    // Update glowing ion engine trail ring buffer in 64-bit world space
    ship.trailTimer += dt;
    const sampleInterval = speed > 1000 ? 0.04 : 0.07;
    if (ship.trailTimer >= sampleInterval) {
      ship.trailTimer = 0;
      for (let i = ship.trailPoints.length - 1; i > 0; i--) {
        ship.trailPoints[i].x = ship.trailPoints[i - 1].x;
        ship.trailPoints[i].y = ship.trailPoints[i - 1].y;
        ship.trailPoints[i].z = ship.trailPoints[i - 1].z;
      }
      ship.trailPoints[0].x = ship.position.x;
      ship.trailPoints[0].y = ship.position.y;
      ship.trailPoints[0].z = ship.position.z;
    }

    // Auto-engage nearby hostile drones within weapon range (scaled by Ordnance tech)
    if (drones.length > 0 && ship.fireCooldown <= 0 && ship.computed.dps > 0) {
      const wRange = ship.computed.weaponRange * ordnanceMul;
      let targetDrone: HostileDrone | null = null;
      let bestD = wRange;
      for (const dr of drones) {
        if (dr.hull <= 0) continue;
        const d = distVec3d(ship.position, dr.position);
        if (d < bestD) {
          bestD = d;
          targetDrone = dr;
        }
      }
      if (targetDrone) {
        const dmg = ship.computed.dps * ordnanceMul * 0.55;
        targetDrone.hull -= dmg;
        ship.fireCooldown = 0.55;
        const beamColor =
          ship.loadout.weapon === 'wpn-ion-beam'
            ? '#72e8ff'
            : ship.loadout.weapon === 'wpn-railgun'
              ? '#ffd078'
              : '#a8f0c0';
        beams.push({
          from: cloneVec3d(ship.position),
          to: cloneVec3d(targetDrone.position),
          color: beamColor,
          ttl: 0.16,
        });
      }
    }
  }

  // Advance hostile drone AI & return fire
  const activeFriendly = ships.filter((s) => !s.dockedInId && s.hull > 0);
  for (let i = drones.length - 1; i >= 0; i--) {
    const dr = drones[i];
    if (dr.hull <= 0) {
      disposeDroneMesh(dr.mesh);
      dr.mesh.parent?.remove(dr.mesh);
      drones.splice(i, 1);
      // Cosmic salvage drop on Rogue Drone kill (Metals + Heavies + rare Exotics!)
      economy.addCosmic('metals', 35);
      economy.addCosmic('heavies', 24);
      economy.addCosmic('exotics', 8);
      continue;
    }

    dr.fireCooldown = Math.max(0, dr.fireCooldown - dt);
    if (activeFriendly.length === 0) continue;

    // Pick nearest friendly ship and strafe-orbit around it
    let target = activeFriendly[0];
    let bestD = distVec3d(dr.position, target.position);
    for (const f of activeFriendly) {
      const d = distVec3d(dr.position, f.position);
      if (d < bestD) {
        bestD = d;
        target = f;
      }
    }

    const toT = subVec3d(target.position, dr.position);
    const dir = normVec3d(toT);
    const speed = 340;
    let desX = dir.x * speed;
    let desY = dir.y * speed;
    let desZ = dir.z * speed;
    if (bestD < 1_100) {
      // Strafe laterally around target
      desX = -dir.z * speed;
      desZ = dir.x * speed;
    }
    dr.velocity.x += (desX - dr.velocity.x) * Math.min(1, dt * 2.5);
    dr.velocity.y += (desY - dr.velocity.y) * Math.min(1, dt * 2.5);
    dr.velocity.z += (desZ - dr.velocity.z) * Math.min(1, dt * 2.5);
    dr.position.x += dr.velocity.x * dt;
    dr.position.y += dr.velocity.y * dt;
    dr.position.z += dr.velocity.z * dt;

    const vLen = lenVec3d(dr.velocity);
    if (vLen > 4) {
      dr.forward.set(dr.velocity.x / vLen, dr.velocity.y / vLen, dr.velocity.z / vLen);
    }

    if (bestD < 2_200 && dr.fireCooldown <= 0) {
      target.hull = Math.max(10, target.hull - 14);
      dr.fireCooldown = 1.1;
      beams.push({
        from: cloneVec3d(dr.position),
        to: cloneVec3d(target.position),
        color: '#f05048',
        ttl: 0.14,
      });
    }
  }
}

/** Step 2: Sync 3D meshes & trails to the current-frame floating origin (zero phase jitter!). */
export function syncShipsRender(ships: ShipEntity[], origin: Vec3d): void {
  for (const ship of ships) {
    if (ship.dockedInId) continue;

    worldToRender(ship.position, origin, ship.mesh.position);
    _tmpNegForward.set(-ship.forward.x, -ship.forward.y, -ship.forward.z);
    _tmpLookMat.lookAt(_tmpZero, _tmpNegForward, _tmpUp);
    _tmpTargetQuat.setFromRotationMatrix(_tmpLookMat);
    _tmpBankQuat.setFromAxisAngle(_tmpRollAxis, ship.bankAngle);
    ship.mesh.quaternion.copy(_tmpTargetQuat).multiply(_tmpBankQuat);

    // Dynamically scale glowing ion thruster plume with current speed
    const plume = ship.mesh.userData.plume as THREE.Mesh | undefined;
    if (plume) {
      const spd = lenVec3d(ship.velocity);
      const ratio = Math.min(1.4, spd / Math.max(1, ship.stats.maxSpeed));
      plume.scale.set(0.65 + ratio * 0.45, 0.65 + ratio * 0.45, 0.18 + ratio * 1.15);
    }

    const posAttr = ship.trailLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    worldToRender(ship.position, origin, _tmpRenderPos);
    arr[0] = _tmpRenderPos.x;
    arr[1] = _tmpRenderPos.y;
    arr[2] = _tmpRenderPos.z;
    for (let i = 1; i < ship.trailPoints.length; i++) {
      const p = ship.trailPoints[i];
      arr[i * 3] = p.x - origin.x;
      arr[i * 3 + 1] = p.y - origin.y;
      arr[i * 3 + 2] = p.z - origin.z;
    }
    posAttr.needsUpdate = true;
  }
}
