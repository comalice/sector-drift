import {
  SpeciesTechState,
  getCalibratedCost,
  getCalibratedSeconds,
} from './techEngine.ts';
import { CosmicCost, CosmicResource, StatKey, TechNode } from './techSchema.ts';
import type { ShipClass } from './ships.ts';

export interface SpeciesMiningProfile {
  /** Base + R&D extraction rate multiplier (ore/sec). */
  miningRateMul: number;
  /** Harvester cargo hold capacity (units per trip). */
  cargoCap: number;
  /** Autonomous harvester tether radius around Mothership/Carrier (meters). */
  tetherRadiusM: number;
  /** Refining yield multiplier applied when ore is deposited into Mothership refinery. */
  refiningYieldMul: number;
  /** Extraction efficiency on Monoliths/Moonlets/Planetoids (r >= 550m). */
  largeBodyBonus: number;
  /** Species-favored cosmic resource that gets an extra +20% refining yield. */
  favoredResource: CosmicResource;
  /** Mining beam color matching species visual language. */
  beamColor: string;
}

const SPECIES_MINING_DOCTRINES: Record<
  string,
  {
    rate: number;
    cargo: number;
    tetherM: number;
    refine: number;
    largeBody: number;
    favored: CosmicResource;
    beam: string;
  }
> = {
  'iron-concord': {
    rate: 1.05,
    cargo: 1.2,
    tetherM: 18_000,
    refine: 1.08,
    largeBody: 1.25,
    favored: 'metals',
    beam: '#f5a942',
  },
  'crucible-guild': {
    rate: 1.0,
    cargo: 1.1,
    tetherM: 16_000,
    refine: 1.28,
    largeBody: 1.2,
    favored: 'heavies',
    beam: '#ff7840',
  },
  'cold-iron-syndicate': {
    rate: 0.96,
    cargo: 0.95,
    tetherM: 28_000,
    refine: 1.15,
    largeBody: 1.05,
    favored: 'volatiles',
    beam: '#5eead4',
  },
  'ballistic-directorate': {
    rate: 1.08,
    cargo: 1.05,
    tetherM: 24_000,
    refine: 1.05,
    largeBody: 1.3,
    favored: 'metals',
    beam: '#ffd478',
  },
  'mycelium-brood': {
    rate: 1.18,
    cargo: 0.95,
    tetherM: 16_000,
    refine: 1.16,
    largeBody: 1.0,
    favored: 'silicates',
    beam: '#86efac',
  },
  'rift-weavers': {
    rate: 0.98,
    cargo: 1.0,
    tetherM: 26_000,
    refine: 1.2,
    largeBody: 1.1,
    favored: 'exotics',
    beam: '#c084fc',
  },
  'weld-clans': {
    rate: 1.24,
    cargo: 1.35,
    tetherM: 15_000,
    refine: 0.96,
    largeBody: 1.15,
    favored: 'metals',
    beam: '#fbbf24',
  },
};

export interface BuildableHull {
  id: string;
  name: string;
  baseClass: ShipClass;
  role: string;
  cost: CosmicCost;
  buildSeconds: number;
  /** True if unlocked from the active species tech tree rather than universal starter hulls. */
  isSpeciesHull: boolean;
}

export interface BuildJob {
  hull: BuildableHull;
  elapsed: number;
  duration: number;
}

export const STARTER_BUILD_HULLS: BuildableHull[] = [
  {
    id: 'starter-harvester',
    name: 'RESOURCE HARVESTER',
    baseClass: 'harvester',
    role: 'Autonomous orbital ore harvester (12 km tether)',
    cost: { volatiles: 55, silicates: 45, metals: 85, heavies: 10, exotics: 0 },
    buildSeconds: 9,
    isSpeciesHull: false,
  },
  {
    id: 'starter-interceptor',
    name: 'INTERCEPTOR SQUAD',
    baseClass: 'interceptor',
    role: 'High-thrust strike craft & escort screen',
    cost: { volatiles: 40, silicates: 25, metals: 65, heavies: 12, exotics: 0 },
    buildSeconds: 7,
    isSpeciesHull: false,
  },
  {
    id: 'starter-frigate',
    name: 'ASSAULT FRIGATE',
    baseClass: 'frigate',
    role: 'Armored escort & anti-drone warship',
    cost: { volatiles: 95, silicates: 85, metals: 170, heavies: 40, exotics: 5 },
    buildSeconds: 14,
    isSpeciesHull: false,
  },
];

export interface ResourcePool {
  ferrite: number;
  silicate: number;
  xenon: number;
}

export type TechId = 'propulsion' | 'astrometrics' | 'jumpPhysics' | 'metallurgy' | 'ordnance';

export interface TechDef {
  id: TechId;
  name: string;
  desc: string;
  /** Logarithmic gain coefficient: multiplier = 1 + k * ln(1 + level) */
  logK: number;
  baseCost: ResourcePool;
  baseSeconds: number;
}

export const TECH_TREE: Record<TechId, TechDef> = {
  propulsion: {
    id: 'propulsion',
    name: 'MAGNETO-PROPULSION',
    desc: 'Logarithmic gain to fleet max speed & thrust acceleration.',
    logK: 0.18,
    baseCost: { ferrite: 120, silicate: 60, xenon: 45 },
    baseSeconds: 18,
  },
  astrometrics: {
    id: 'astrometrics',
    name: 'DEEP ASTROMETRICS',
    desc: 'Logarithmic gain to Optical & Lidar sensor envelopes.',
    logK: 0.24,
    baseCost: { ferrite: 70, silicate: 140, xenon: 50 },
    baseSeconds: 16,
  },
  jumpPhysics: {
    id: 'jumpPhysics',
    name: 'HYPERSPACE ENVELOPES',
    desc: 'Expands carrier Jump Envelope radius & trims Blink cooldown.',
    logK: 0.22,
    baseCost: { ferrite: 80, silicate: 90, xenon: 120 },
    baseSeconds: 22,
  },
  metallurgy: {
    id: 'metallurgy',
    name: 'ABLATIVE METALLURGY',
    desc: 'Logarithmic gain to fleet hull structural integrity.',
    logK: 0.2,
    baseCost: { ferrite: 160, silicate: 50, xenon: 25 },
    baseSeconds: 18,
  },
  ordnance: {
    id: 'ordnance',
    name: 'KINETIC & ION ORDNANCE',
    desc: 'Logarithmic gain to weapon DPS & engagement range.',
    logK: 0.19,
    baseCost: { ferrite: 130, silicate: 85, xenon: 65 },
    baseSeconds: 20,
  },
};

export interface ActiveResearch {
  techId: TechId;
  elapsed: number;
  duration: number;
}

export class FleetEconomy {
  /** 5-Tier Cosmic Resource Ladder (Volatiles -> Silicates -> Metals -> Heavies -> Exotics). */
  public cosmic: CosmicCost = {
    volatiles: 520,
    silicates: 380,
    metals: 480,
    heavies: 140,
    exotics: 60,
  };

  /** Legacy 3-resource view kept in lockstep with cosmic (metals/silicates/exotics). */
  public get resources(): ResourcePool {
    return {
      ferrite: this.cosmic.metals,
      silicate: this.cosmic.silicates,
      xenon: this.cosmic.exotics,
    };
  }

  public set resources(pool: ResourcePool) {
    this.cosmic.metals = pool.ferrite;
    this.cosmic.silicates = pool.silicate;
    this.cosmic.exotics = pool.xenon;
  }

  public techLevels: Record<TechId, number> = {
    propulsion: 0,
    astrometrics: 0,
    jumpPhysics: 0,
    metallurgy: 0,
    ordnance: 0,
  };

  public activeResearch: ActiveResearch | null = null;
  public speciesTech = new SpeciesTechState();
  public buildQueue: BuildJob[] = [];

  /** Tier 1: Mobile Drydock gantry (unlocks Class Blueprint structural refits for Medium classes). */
  public shipyardDeployed = false;
  /** Tier 2: Advanced Moorage / Skunkworks Slipway (unlocks Capital structural refits & Bespoke ship-by-ship mods). */
  public advancedMoorage = false;

  /** Map species-native hull physical traits into an engine ShipClass & balanced 5-tier build cost. */
  public getBuildableHulls(): BuildableHull[] {
    const unlockedIds = this.speciesTech.getUnlockedHullIds();
    const list: BuildableHull[] = [...STARTER_BUILD_HULLS];

    const massScaleCost: Record<string, number> = {
      micro: 0.7,
      light: 1.0,
      medium: 1.7,
      heavy: 2.5,
      capital: 3.6,
      titan: 5.0,
    };

    for (const h of this.speciesTech.tree.hulls) {
      if (!unlockedIds.has(h.id)) continue;
      let baseClass: ShipClass = 'frigate';
      if (h.roleTags.includes('harvester') || h.roleTags.includes('skimmer') || h.roleTags.includes('refinery')) {
        baseClass = 'harvester';
      } else if (h.massScale === 'micro' || h.massScale === 'light') {
        baseClass = 'interceptor';
      } else {
        baseClass = 'frigate';
      }

      const scale = massScaleCost[h.massScale] ?? 1.5;
      list.push({
        id: h.id,
        name: h.name.toUpperCase(),
        baseClass,
        role: `${h.speciesTaxon} · ${h.roleTags.join(', ')}`,
        cost: {
          volatiles: Math.round(70 * scale),
          silicates: Math.round(65 * scale),
          metals: Math.round(135 * scale),
          heavies: Math.round(35 * scale),
          exotics: Math.round(12 * Math.max(0, scale - 0.8)),
        },
        buildSeconds: Math.round(10 + scale * 5),
        isSpeciesHull: true,
      });
    }
    return list;
  }

  public startBuild(hull: BuildableHull): boolean {
    if (this.buildQueue.length >= 4) return false;
    if (!this.spendCosmic(hull.cost)) return false;
    this.buildQueue.push({
      hull,
      elapsed: 0,
      duration: hull.buildSeconds,
    });
    return true;
  }

  public tickBuildQueue(dt: number): BuildableHull | null {
    if (this.buildQueue.length === 0) return null;
    const job = this.buildQueue[0];
    job.elapsed += dt;
    if (job.elapsed >= job.duration) {
      this.buildQueue.shift();
      return job.hull;
    }
    return null;
  }

  /**
   * Race-by-race mining & extraction progression profile:
   * Combines the active species' asymmetric extraction doctrine with researched
   * `logistics_hulls` nodes & `mining_rate` effects for grounded, steady R&D progression.
   */
  public getMiningProfile(): SpeciesMiningProfile {
    const st = this.speciesTech;
    const doc =
      SPECIES_MINING_DOCTRINES[st.speciesId] ?? SPECIES_MINING_DOCTRINES['iron-concord'];

    let logisticsNodes = 0;
    let highestLogisticsTranche = 1;
    for (const n of st.tree.nodes) {
      if (n.branch === 'logistics_hulls' && st.researched.has(n.id)) {
        logisticsNodes++;
        if (n.tranche > highestLogisticsTranche) highestLogisticsTranche = n.tranche;
      }
    }

    const statRate = st.getStatMultiplier('mining_rate');
    // Smooth logarithmic progression: 1.0x at start -> ~2.6x with deep Logistics R&D
    const prog = 1 + 0.34 * Math.log(1 + logisticsNodes);
    const miningRateMul = doc.rate * statRate * prog;
    const cargoCap = Math.round(120 * doc.cargo * (1 + 0.28 * Math.log(1 + logisticsNodes)));
    const tetherRadiusM = Math.round(
      doc.tetherM * (1 + 0.35 * (highestLogisticsTranche - 1) + 0.08 * Math.min(logisticsNodes, 10)),
    );
    const refiningYieldMul = doc.refine * (1 + 0.14 * Math.log(1 + logisticsNodes));
    const largeBodyBonus = doc.largeBody * (1 + 0.18 * (highestLogisticsTranche - 1));

    return {
      miningRateMul,
      cargoCap,
      tetherRadiusM,
      refiningYieldMul,
      largeBodyBonus,
      favoredResource: doc.favored,
      beamColor: doc.beam,
    };
  }

  public getMultiplier(id: TechId): number {
    const lvl = this.techLevels[id];
    const base = 1 + TECH_TREE[id].logK * Math.log(1 + lvl);
    const statMap: Record<TechId, 'speed' | 'optical_range' | 'jump_range' | 'hull_hp' | 'weapon_dps'> = {
      propulsion: 'speed',
      astrometrics: 'optical_range',
      jumpPhysics: 'jump_range',
      metallurgy: 'hull_hp',
      ordnance: 'weapon_dps',
    };
    const spMult = this.speciesTech.getStatMultiplier(statMap[id]);
    return base * spMult;
  }

  /** Species-tech multiplier for an arbitrary stat key (accel, turn_rate, armor, ...). */
  public getStatMultiplier(stat: StatKey): number {
    return this.speciesTech.getStatMultiplier(stat);
  }

  public getNextMultiplier(id: TechId): number {
    const lvl = this.techLevels[id] + 1;
    const base = 1 + TECH_TREE[id].logK * Math.log(1 + lvl);
    const statMap: Record<TechId, 'speed' | 'optical_range' | 'jump_range' | 'hull_hp' | 'weapon_dps'> = {
      propulsion: 'speed',
      astrometrics: 'optical_range',
      jumpPhysics: 'jump_range',
      metallurgy: 'hull_hp',
      ordnance: 'weapon_dps',
    };
    return base * this.speciesTech.getStatMultiplier(statMap[id]);
  }

  public getNextCost(id: TechId): ResourcePool {
    const lvl = this.techLevels[id];
    const scale = Math.pow(1.85, lvl);
    const b = TECH_TREE[id].baseCost;
    return {
      ferrite: Math.round(b.ferrite * scale),
      silicate: Math.round(b.silicate * scale),
      xenon: Math.round(b.xenon * scale),
    };
  }

  public getNextDuration(id: TechId): number {
    const lvl = this.techLevels[id];
    return Math.round(TECH_TREE[id].baseSeconds * Math.pow(1.55, lvl));
  }

  public canAfford(cost: ResourcePool): boolean {
    return (
      this.cosmic.metals >= cost.ferrite &&
      this.cosmic.silicates >= cost.silicate &&
      this.cosmic.exotics >= cost.xenon
    );
  }

  public spend(cost: ResourcePool): boolean {
    if (!this.canAfford(cost)) return false;
    this.cosmic.metals -= cost.ferrite;
    this.cosmic.silicates -= cost.silicate;
    this.cosmic.exotics -= cost.xenon;
    return true;
  }

  public canAffordCosmic(cost: CosmicCost): boolean {
    return (
      this.cosmic.volatiles >= cost.volatiles &&
      this.cosmic.silicates >= cost.silicates &&
      this.cosmic.metals >= cost.metals &&
      this.cosmic.heavies >= cost.heavies &&
      this.cosmic.exotics >= cost.exotics
    );
  }

  public spendCosmic(cost: CosmicCost): boolean {
    if (!this.canAffordCosmic(cost)) return false;
    this.cosmic.volatiles -= cost.volatiles;
    this.cosmic.silicates -= cost.silicates;
    this.cosmic.metals -= cost.metals;
    this.cosmic.heavies -= cost.heavies;
    this.cosmic.exotics -= cost.exotics;
    return true;
  }

  public addResource(type: keyof ResourcePool | CosmicResource, amount: number): void {
    if (type === 'ferrite') this.cosmic.metals += amount;
    else if (type === 'silicate') this.cosmic.silicates += amount;
    else if (type === 'xenon') this.cosmic.exotics += amount;
    else this.cosmic[type] += amount;
  }

  public addCosmic(resource: CosmicResource, amount: number): void {
    this.cosmic[resource] += amount;
  }

  public startResearch(id: TechId): boolean {
    if (this.activeResearch) return false;
    const cost = this.getNextCost(id);
    if (!this.spend(cost)) return false;
    this.activeResearch = {
      techId: id,
      elapsed: 0,
      duration: this.getNextDuration(id),
    };
    return true;
  }

  public startSpeciesNode(nodeId: string): boolean {
    if (this.speciesTech.active) return false;
    const node = this.speciesTech.tree.nodes.find((n) => n.id === nodeId);
    if (!node || !this.speciesTech.isAvailable(node)) return false;
    const cost = getCalibratedCost(node);
    if (!this.spendCosmic(cost)) return false;
    this.speciesTech.active = {
      nodeId,
      elapsed: 0,
      duration: getCalibratedSeconds(node),
    };
    return true;
  }

  public update(dt: number): { legacyTech: TechId | null; speciesNode: TechNode | null } {
    let legacyTech: TechId | null = null;
    if (this.activeResearch) {
      this.activeResearch.elapsed += dt;
      if (this.activeResearch.elapsed >= this.activeResearch.duration) {
        legacyTech = this.activeResearch.techId;
        this.techLevels[legacyTech] += 1;
        this.activeResearch = null;
      }
    }
    const speciesNode = this.speciesTech.update(dt);
    return { legacyTech, speciesNode };
  }
}
