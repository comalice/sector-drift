import { ShipClass } from './ships.ts';

export type SlotKind = 'reactor' | 'drive' | 'weapon' | 'ew';
export type FacilityTier = 'mothership-bay' | 'shipyard';

export interface ModuleDef {
  id: string;
  name: string;
  slot: SlotKind;
  facility: FacilityTier;
  mass: number; // metric tons
  powerOutput: number; // MW produced (reactors)
  powerDraw: number; // MW consumed
  thrust: number; // kN (drives)
  dps: number; // weapon damage per second
  weaponRange: number; // meters
  opticalBonus: number; // additive meters
  lidarBonus: number; // additive meters
  envelopeBonus: number; // additive meters
  ecmRating: number; // stealth / jamming
  eccmRating: number; // burn-through
  cost: { ferrite: number; silicate: number; xenon: number };
  desc: string;
}

export interface ShipLoadout {
  reactor: string;
  drive: string;
  weapon: string;
  ew: string;
}

export const MODULE_CATALOG: Record<string, ModuleDef> = {
  // --- REACTORS (Require Shipyard) ---
  'rct-fission': {
    id: 'rct-fission',
    name: 'K-12 FISSION PILE',
    slot: 'reactor',
    facility: 'shipyard',
    mass: 40,
    powerOutput: 120,
    powerDraw: 0,
    thrust: 0,
    dps: 0,
    weaponRange: 0,
    opticalBonus: 0,
    lidarBonus: 0,
    envelopeBonus: 0,
    ecmRating: 0,
    eccmRating: 0,
    cost: { ferrite: 60, silicate: 20, xenon: 15 },
    desc: 'Rugged 80s industrial fission core. Low cost, modest MW.',
  },
  'rct-fusion': {
    id: 'rct-fusion',
    name: 'TOKAMAK MK-IV FUSION',
    slot: 'reactor',
    facility: 'shipyard',
    mass: 58,
    powerOutput: 220,
    powerDraw: 0,
    thrust: 0,
    dps: 0,
    weaponRange: 0,
    opticalBonus: 0,
    lidarBonus: 0,
    envelopeBonus: 0,
    ecmRating: 0,
    eccmRating: 0,
    cost: { ferrite: 110, silicate: 65, xenon: 55 },
    desc: 'High-output military fusion bottle. Supports heavy weapons & EW.',
  },
  'rct-alien-zp': {
    id: 'rct-alien-zp',
    name: 'PROGENITOR ZERO-POINT',
    slot: 'reactor',
    facility: 'shipyard',
    mass: 32,
    powerOutput: 340,
    powerDraw: 0,
    thrust: 0,
    dps: 0,
    weaponRange: 0,
    opticalBonus: 0,
    lidarBonus: 0,
    envelopeBonus: 400,
    ecmRating: 10,
    eccmRating: 0,
    cost: { ferrite: 80, silicate: 140, xenon: 180 },
    desc: 'Recovered alien core. Featherweight, massive MW, cold thermal sig.',
  },

  // --- DRIVES (Require Shipyard) ---
  'drv-ion': {
    id: 'drv-ion',
    name: 'STANDARD ION CLUSTER',
    slot: 'drive',
    facility: 'shipyard',
    mass: 35,
    powerOutput: 0,
    powerDraw: 35,
    thrust: 140,
    dps: 0,
    weaponRange: 0,
    opticalBonus: 0,
    lidarBonus: 0,
    envelopeBonus: 0,
    ecmRating: 0,
    eccmRating: 0,
    cost: { ferrite: 50, silicate: 30, xenon: 20 },
    desc: 'Reliable blue-plume ion drive. Balanced thrust-to-mass.',
  },
  'drv-magneto': {
    id: 'drv-magneto',
    name: 'HIGH-BURN MAGNETO',
    slot: 'drive',
    facility: 'shipyard',
    mass: 52,
    powerOutput: 0,
    powerDraw: 75,
    thrust: 245,
    dps: 0,
    weaponRange: 0,
    opticalBonus: 0,
    lidarBonus: 0,
    envelopeBonus: 0,
    ecmRating: -10,
    eccmRating: 0,
    cost: { ferrite: 95, silicate: 55, xenon: 60 },
    desc: 'Brutal acceleration & top speed, but hot exhaust signature.',
  },
  'drv-cold': {
    id: 'drv-cold',
    name: 'BAFFLED COLD-GAS DRIVE',
    slot: 'drive',
    facility: 'shipyard',
    mass: 30,
    powerOutput: 0,
    powerDraw: 25,
    thrust: 110,
    dps: 0,
    weaponRange: 0,
    opticalBonus: 0,
    lidarBonus: 0,
    envelopeBonus: 0,
    ecmRating: 25,
    eccmRating: 0,
    cost: { ferrite: 70, silicate: 80, xenon: 45 },
    desc: 'Low-emission thruster for silent running past enemy arrays.',
  },

  // --- WEAPONS (Field / Mothership Bay Refit) ---
  'wpn-autocannon': {
    id: 'wpn-autocannon',
    name: '30MM KINETIC AUTOCANNON',
    slot: 'weapon',
    facility: 'mothership-bay',
    mass: 18,
    powerOutput: 0,
    powerDraw: 20,
    thrust: 0,
    dps: 28,
    weaponRange: 2_600,
    opticalBonus: 0,
    lidarBonus: 0,
    envelopeBonus: 0,
    ecmRating: 0,
    eccmRating: 0,
    cost: { ferrite: 40, silicate: 10, xenon: 5 },
    desc: 'Rapid-fire tungsten slugger. Low power draw, short range.',
  },
  'wpn-railgun': {
    id: 'wpn-railgun',
    name: 'TWIN MASS-DRIVER RAIL',
    slot: 'weapon',
    facility: 'mothership-bay',
    mass: 36,
    powerOutput: 0,
    powerDraw: 65,
    thrust: 0,
    dps: 64,
    weaponRange: 4_800,
    opticalBonus: 0,
    lidarBonus: 0,
    envelopeBonus: 0,
    ecmRating: 0,
    eccmRating: 0,
    cost: { ferrite: 85, silicate: 45, xenon: 25 },
    desc: 'Long-range hypervelocity penetrator. Heavy mass & MW load.',
  },
  'wpn-ion-beam': {
    id: 'wpn-ion-beam',
    name: 'HIIGARAN ION CANNON',
    slot: 'weapon',
    facility: 'mothership-bay',
    mass: 48,
    powerOutput: 0,
    powerDraw: 110,
    thrust: 0,
    dps: 115,
    weaponRange: 5_600,
    opticalBonus: 0,
    lidarBonus: 0,
    envelopeBonus: 0,
    ecmRating: 0,
    eccmRating: 0,
    cost: { ferrite: 110, silicate: 90, xenon: 75 },
    desc: 'Capital-grade plasma beam. Melts armor; requires Fusion+ core.',
  },
  'wpn-mining': {
    id: 'wpn-mining',
    name: 'INDUSTRIAL EXCAVATOR',
    slot: 'weapon',
    facility: 'mothership-bay',
    mass: 22,
    powerOutput: 0,
    powerDraw: 25,
    thrust: 0,
    dps: 12,
    weaponRange: 1_600,
    opticalBonus: 0,
    lidarBonus: 800,
    envelopeBonus: 0,
    ecmRating: 0,
    eccmRating: 0,
    cost: { ferrite: 35, silicate: 25, xenon: 10 },
    desc: 'Ore-cutting thermal lance for asteroid harvesting.',
  },

  // --- SENSORS / EW / UTILITY (Field / Mothership Bay Refit) ---
  'ew-passive': {
    id: 'ew-passive',
    name: 'PASSIVE IR/EM ARRAY',
    slot: 'ew',
    facility: 'mothership-bay',
    mass: 12,
    powerOutput: 0,
    powerDraw: 15,
    thrust: 0,
    dps: 0,
    weaponRange: 0,
    opticalBonus: 1_200,
    lidarBonus: 2_800,
    envelopeBonus: 0,
    ecmRating: 10,
    eccmRating: 15,
    cost: { ferrite: 25, silicate: 55, xenon: 15 },
    desc: 'Silent deep-space listening dish. Boosts optical & lidar range.',
  },
  'ew-lidar': {
    id: 'ew-lidar',
    name: 'WIDE-BAND LIDAR SUITE',
    slot: 'ew',
    facility: 'mothership-bay',
    mass: 18,
    powerOutput: 0,
    powerDraw: 40,
    thrust: 0,
    dps: 0,
    weaponRange: 0,
    opticalBonus: 600,
    lidarBonus: 6_500,
    envelopeBonus: 0,
    ecmRating: -5,
    eccmRating: 35,
    cost: { ferrite: 40, silicate: 85, xenon: 35 },
    desc: 'Massive lidar resolution & ECCM burn-through against jamming.',
  },
  'ew-ecm': {
    id: 'ew-ecm',
    name: 'GHOST-FIELD ECM JAMMER',
    slot: 'ew',
    facility: 'mothership-bay',
    mass: 16,
    powerOutput: 0,
    powerDraw: 45,
    thrust: 0,
    dps: 0,
    weaponRange: 0,
    opticalBonus: 0,
    lidarBonus: 0,
    envelopeBonus: 0,
    ecmRating: 45,
    eccmRating: 5,
    cost: { ferrite: 35, silicate: 95, xenon: 50 },
    desc: 'Masks hull return & disrupts hostile tracking locks.',
  },
  'ew-envelope': {
    id: 'ew-envelope',
    name: 'HYPERSPACE FIELD AMP',
    slot: 'ew',
    facility: 'mothership-bay',
    mass: 28,
    powerOutput: 0,
    powerDraw: 60,
    thrust: 0,
    dps: 0,
    weaponRange: 0,
    opticalBonus: 0,
    lidarBonus: 0,
    envelopeBonus: 1_800,
    ecmRating: 0,
    eccmRating: 0,
    cost: { ferrite: 60, silicate: 70, xenon: 90 },
    desc: 'Expands carrier Jump Envelope radius for piggybacking escorts.',
  },
};

export function defaultLoadoutForClass(shipClass: ShipClass): ShipLoadout {
  if (shipClass === 'mothership') {
    return { reactor: 'rct-fusion', drive: 'drv-ion', weapon: 'wpn-railgun', ew: 'ew-envelope' };
  }
  if (shipClass === 'frigate') {
    return { reactor: 'rct-fusion', drive: 'drv-ion', weapon: 'wpn-ion-beam', ew: 'ew-lidar' };
  }
  if (shipClass === 'harvester') {
    return { reactor: 'rct-fission', drive: 'drv-ion', weapon: 'wpn-mining', ew: 'ew-passive' };
  }
  return { reactor: 'rct-fission', drive: 'drv-magneto', weapon: 'wpn-autocannon', ew: 'ew-passive' };
}

export interface ComputedLoadoutStats {
  totalMass: number;
  powerOutput: number;
  powerDraw: number;
  powerValid: boolean;
  speedScale: number;
  accelScale: number;
  dps: number;
  weaponRange: number;
  opticalBonus: number;
  lidarBonus: number;
  envelopeBonus: number;
  ecmRating: number;
  eccmRating: number;
}

const CHASSIS_BASE_MASS: Record<ShipClass, number> = {
  mothership: 320,
  frigate: 140,
  harvester: 85,
  interceptor: 42,
};

/** Mech-style loadout derivation: mass, power budget, thrust-to-weight, weapons, and EW. */
export function computeLoadoutStats(shipClass: ShipClass, loadout: ShipLoadout): ComputedLoadoutStats {
  const mods = [
    MODULE_CATALOG[loadout.reactor],
    MODULE_CATALOG[loadout.drive],
    MODULE_CATALOG[loadout.weapon],
    MODULE_CATALOG[loadout.ew],
  ].filter(Boolean);

  const baseMass = CHASSIS_BASE_MASS[shipClass];
  let modMass = 0;
  let powerOutput = 0;
  let powerDraw = 0;
  let thrust = 140;
  let dps = 0;
  let weaponRange = 0;
  let opticalBonus = 0;
  let lidarBonus = 0;
  let envelopeBonus = 0;
  let ecmRating = 0;
  let eccmRating = 0;

  for (const m of mods) {
    modMass += m.mass;
    powerOutput += m.powerOutput;
    powerDraw += m.powerDraw;
    if (m.slot === 'drive') thrust = m.thrust;
    dps += m.dps;
    weaponRange = Math.max(weaponRange, m.weaponRange);
    opticalBonus += m.opticalBonus;
    lidarBonus += m.lidarBonus;
    envelopeBonus += m.envelopeBonus;
    ecmRating += m.ecmRating;
    eccmRating += m.eccmRating;
  }

  const totalMass = baseMass + modMass;
  const refMass = baseMass + 100;
  // Thrust-to-weight ratio drives real acceleration and speed tradeoffs!
  const twr = (thrust / 140) * (refMass / totalMass);
  const accelScale = Math.max(0.45, Math.min(2.2, twr));
  const speedScale = Math.max(0.6, Math.min(1.65, Math.sqrt(twr)));

  return {
    totalMass,
    powerOutput,
    powerDraw,
    powerValid: powerDraw <= powerOutput,
    speedScale,
    accelScale,
    dps,
    weaponRange,
    opticalBonus,
    lidarBonus,
    envelopeBonus,
    ecmRating,
    eccmRating,
  };
}
