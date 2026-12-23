export type CosmicResource = 'volatiles' | 'silicates' | 'metals' | 'heavies' | 'exotics';

export type CosmicCost = Record<CosmicResource, number>;

export type MassScale = 'micro' | 'light' | 'medium' | 'heavy' | 'capital' | 'titan';
export type DockClass = 'none' | 'micro' | 'light' | 'medium';
export type FacilityTier = 'none' | 'light_bay' | 'class_drydock' | 'bespoke_moorage';

export type RoleTag =
  | 'flagship'
  | 'carrier'
  | 'combat'
  | 'harvester'
  | 'skimmer'
  | 'drydock'
  | 'moorage'
  | 'gate_layer'
  | 'scout'
  | 'ew'
  | 'artillery'
  | 'stealth'
  | 'refinery';

export type HardpointSize = 'S' | 'M' | 'L' | 'X' | 'U';

export interface SpeciesHull {
  id: string;
  name: string;
  speciesTaxon: string;
  massScale: MassScale;
  roleTags: RoleTag[];
  dockClass: DockClass;
  baySlots: number;
  maxDockClass: DockClass;
  facilityTier: FacilityTier;
  jumpEnvelopeKm: number;
  commandWeight: number;
  hardpoints: Partial<Record<HardpointSize, number>>;
  unlockedByTechId: string | null;
  desc: string;
}

export type TechBranch =
  | 'propulsion'
  | 'hull_armor'
  | 'ordnance'
  | 'sensors_ew'
  | 'logistics_hulls'
  | 'jump_exotics';

export type TechNodeKind =
  | 'multiplier'
  | 'tranche_gate'
  | 'hull_unlock'
  | 'hardpoint_variant'
  | 'subsystem_unlock'
  | 'capability_gate';

export type StatKey =
  | 'speed'
  | 'accel'
  | 'turn_rate'
  | 'armor'
  | 'hull_hp'
  | 'reactor_mw'
  | 'weapon_dps'
  | 'weapon_range'
  | 'optical_range'
  | 'lidar_range'
  | 'ecm'
  | 'eccm'
  | 'signature_reduction'
  | 'jump_range'
  | 'jump_envelope'
  | 'mining_rate'
  | 'hangar_capacity'
  | 'command_capacity';

export type CapabilityKey =
  | 'volatiles_skimming'
  | 'comet_harvesting'
  | 'deep_core_mining'
  | 'exotic_salvage'
  | 'class_drydock_refit'
  | 'bespoke_hull_refit'
  | 'capital_construction'
  | 'active_lidar_ping'
  | 'cold_running_stealth'
  | 'eccm_burnthrough'
  | 'jump_envelope_piggyback'
  | 'micro_blink_combat'
  | 'nav_beacon_network'
  | 'wormhole_gate_construction'
  | 'alien_tech_integration';

export type TechEffect =
  | { type: 'stat_mult'; stat: StatKey; scope: string; value: number }
  | {
      type: 'tranche_reset';
      discipline: 'propulsion' | 'armor' | 'weapons' | 'sensors' | 'jump' | 'mining';
      newBase: number;
      newK: number;
    }
  | { type: 'unlock_hull'; hullId: string }
  | {
      type: 'unlock_hardpoint_variant';
      hullId: string;
      variantName: string;
      delta: Partial<Record<HardpointSize, number>>;
    }
  | {
      type: 'unlock_subsystem';
      slot: 'reactor' | 'drive' | 'weapon' | 'ew' | 'utility';
      moduleId: string;
      name: string;
    }
  | { type: 'capability_gate'; capability: CapabilityKey };

export interface TrancheDef {
  index: number;
  name: string;
  theme: string;
  logReset: {
    baseMultiplier: number;
    logK: number;
  };
}

export interface TechNode {
  id: string;
  name: string;
  tranche: number;
  branch: TechBranch;
  kind: TechNodeKind;
  prereqs: string[];
  cost: CosmicCost;
  researchSeconds: number;
  effects: TechEffect[];
  desc: string;
}

export interface SpeciesTechTree {
  speciesId: string;
  speciesName: string;
  epithet: string;
  accentColor: string;
  doctrineSummary: string;
  taxonomyNotes: string;
  hulls: SpeciesHull[];
  tranches: TrancheDef[];
  nodes: TechNode[];
}
