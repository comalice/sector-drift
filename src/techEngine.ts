import ballisticData from './data/races/ballistic-directorate.json';
import coldIronData from './data/races/cold-iron-syndicate.json';
import crucibleData from './data/races/crucible-guild.json';
import ironConcordData from './data/races/iron-concord.json';
import myceliumData from './data/races/mycelium-brood.json';
import riftWeaversData from './data/races/rift-weavers.json';
import weldClansData from './data/races/weld-clans.json';
import { CapabilityKey, CosmicCost, SpeciesTechTree, StatKey, TechNode } from './techSchema.ts';

export const SPECIES_TREES: SpeciesTechTree[] = [
  ironConcordData as unknown as SpeciesTechTree,
  myceliumData as unknown as SpeciesTechTree,
  crucibleData as unknown as SpeciesTechTree,
  coldIronData as unknown as SpeciesTechTree,
  weldClansData as unknown as SpeciesTechTree,
  ballisticData as unknown as SpeciesTechTree,
  riftWeaversData as unknown as SpeciesTechTree,
];

export function getSpeciesTree(speciesId: string): SpeciesTechTree {
  return SPECIES_TREES.find((s) => s.speciesId === speciesId) ?? SPECIES_TREES[0];
}

/** Playable real-time calibration scale (keeps relative tranche ratios intact while playable in one session). */
export const RESEARCH_TIME_SCALE = 0.18;
export const RESEARCH_COST_SCALE = 0.25;

export function getCalibratedCost(node: TechNode): CosmicCost {
  return {
    volatiles: Math.round(node.cost.volatiles * RESEARCH_COST_SCALE),
    silicates: Math.round(node.cost.silicates * RESEARCH_COST_SCALE),
    metals: Math.round(node.cost.metals * RESEARCH_COST_SCALE),
    heavies: Math.round(node.cost.heavies * RESEARCH_COST_SCALE),
    exotics: Math.round(node.cost.exotics * RESEARCH_COST_SCALE),
  };
}

export function getCalibratedSeconds(node: TechNode): number {
  return Math.max(5, Math.round(node.researchSeconds * RESEARCH_TIME_SCALE));
}

export interface ActiveNodeResearch {
  nodeId: string;
  elapsed: number;
  duration: number;
}

/**
 * Evaluates a species' researched DAG, tranche log-resets, capabilities, and stat multipliers.
 */
export class SpeciesTechState {
  public speciesId: string = 'iron-concord';
  public researched = new Set<string>();
  public active: ActiveNodeResearch | null = null;

  public get tree(): SpeciesTechTree {
    return getSpeciesTree(this.speciesId);
  }

  public setSpecies(speciesId: string): void {
    const resolved = getSpeciesTree(speciesId).speciesId;
    if (this.speciesId === resolved) return;
    this.speciesId = resolved;
    this.researched.clear();
    this.active = null;
  }

  public isAvailable(node: TechNode): boolean {
    if (this.researched.has(node.id)) return false;
    return node.prereqs.every((p) => this.researched.has(p));
  }

  public getHighestTranche(): number {
    let maxT = 1;
    for (const n of this.tree.nodes) {
      if (this.researched.has(n.id) && n.tranche > maxT) maxT = n.tranche;
    }
    return maxT;
  }

  public hasCapability(cap: CapabilityKey): boolean {
    for (const n of this.tree.nodes) {
      if (!this.researched.has(n.id)) continue;
      if (n.effects.some((ef) => ef.type === 'capability_gate' && ef.capability === cap)) {
        return true;
      }
    }
    return false;
  }

  /** Return all species-native hull IDs unlocked via researched `unlock_hull` tech nodes. */
  public getUnlockedHullIds(): Set<string> {
    const unlocked = new Set<string>();
    for (const n of this.tree.nodes) {
      if (!this.researched.has(n.id)) continue;
      for (const ef of n.effects) {
        if (ef.type === 'unlock_hull') unlocked.add(ef.hullId);
      }
    }
    return unlocked;
  }

  /**
   * Computes a strictly monotonic tranche-reset logarithmic multiplier for any StatKey:
   * each tranche evaluates its own curve from nodes researched in that tranche, and
   * higher tranches never regress stats below earlier unlocked tranches.
   */
  public getStatMultiplier(stat: StatKey): number {
    const maxT = this.getHighestTranche();
    let best = 1.0;

    for (let t = 1; t <= maxT; t++) {
      const trDef = this.tree.tranches.find((tr) => tr.index === t);
      const base = trDef?.logReset.baseMultiplier ?? 1.0;
      const k = trDef?.logReset.logK ?? 0.25;

      let pointsInTranche = 0;
      for (const n of this.tree.nodes) {
        if (n.tranche !== t || !this.researched.has(n.id)) continue;
        for (const ef of n.effects) {
          if (ef.type !== 'stat_mult' || ef.stat !== stat) continue;
          if (!Number.isFinite(ef.value)) continue;
          // `stat_mult.value` is normally a 1-based multiplier (1.05 => +5%),
          // but some species trees (e.g. mycelium-brood) encode small bonuses
          // as a bare fraction (0.08 => +8%). Only a sizeable sub-1 value is a
          // true "×<1" reduction (0.9 => -10%); those must not be misread as a
          // +90% bonus, so they are treated as a non-positive delta and dropped.
          const delta = ef.value >= 0.5 ? ef.value - 1.0 : ef.value;
          if (delta > 0) pointsInTranche += Math.max(0.05, delta) * 4.0;
        }
      }
      const trancheVal = base + k * Math.log(1 + pointsInTranche);
      best = Math.max(best, trancheVal);
    }

    return best;
  }

  public update(dt: number): TechNode | null {
    if (!this.active) return null;
    this.active.elapsed += dt;
    if (this.active.elapsed >= this.active.duration) {
      const doneId = this.active.nodeId;
      this.researched.add(doneId);
      this.active = null;
      return this.tree.nodes.find((n) => n.id === doneId) ?? null;
    }
    return null;
  }
}
