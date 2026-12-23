#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const VALID_BRANCHES = new Set([
  'propulsion',
  'hull_armor',
  'ordnance',
  'sensors_ew',
  'logistics_hulls',
  'jump_exotics',
]);

const VALID_KINDS = new Set([
  'multiplier',
  'tranche_gate',
  'hull_unlock',
  'hardpoint_variant',
  'subsystem_unlock',
  'capability_gate',
]);

const VALID_STATS = new Set([
  'speed',
  'accel',
  'turn_rate',
  'armor',
  'hull_hp',
  'reactor_mw',
  'weapon_dps',
  'weapon_range',
  'optical_range',
  'lidar_range',
  'ecm',
  'eccm',
  'signature_reduction',
  'jump_range',
  'jump_envelope',
  'mining_rate',
  'hangar_capacity',
  'command_capacity',
]);

const VALID_CAPS = new Set([
  'volatiles_skimming',
  'comet_harvesting',
  'deep_core_mining',
  'exotic_salvage',
  'class_drydock_refit',
  'bespoke_hull_refit',
  'capital_construction',
  'active_lidar_ping',
  'cold_running_stealth',
  'eccm_burnthrough',
  'jump_envelope_piggyback',
  'micro_blink_combat',
  'nav_beacon_network',
  'wormhole_gate_construction',
  'alien_tech_integration',
]);

const VALID_SCALES = new Set(['micro', 'light', 'medium', 'heavy', 'capital', 'titan']);
const VALID_DOCKS = new Set(['none', 'micro', 'light', 'medium']);
const VALID_FAC = new Set(['none', 'light_bay', 'class_drydock', 'bespoke_moorage']);
const RESOURCES = ['volatiles', 'silicates', 'metals', 'heavies', 'exotics'];

function validateFile(filePath) {
  const errors = [];
  let data;
  try {
    data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    return { ok: false, errors: [`Invalid JSON: ${err.message}`], stats: null };
  }

  for (const field of ['speciesId', 'speciesName', 'epithet', 'accentColor', 'doctrineSummary', 'taxonomyNotes']) {
    if (typeof data[field] !== 'string' || !data[field].trim()) {
      errors.push(`Missing or empty string field: ${field}`);
    }
  }

  if (!Array.isArray(data.tranches) || data.tranches.length < 4 || data.tranches.length > 6) {
    errors.push(`Expected 4..6 tranches, got ${data.tranches?.length}`);
  }

  if (!Array.isArray(data.hulls) || data.hulls.length < 6) {
    errors.push(`Expected at least 6 hulls, got ${data.hulls?.length}`);
  }

  const hullIds = new Set();
  for (const h of data.hulls ?? []) {
    if (!h.id || hullIds.has(h.id)) errors.push(`Duplicate or missing hull id: ${h.id}`);
    hullIds.add(h.id);
    if (!VALID_SCALES.has(h.massScale)) errors.push(`Hull ${h.id}: invalid massScale ${h.massScale}`);
    if (!VALID_DOCKS.has(h.dockClass)) errors.push(`Hull ${h.id}: invalid dockClass ${h.dockClass}`);
    if (!VALID_DOCKS.has(h.maxDockClass)) errors.push(`Hull ${h.id}: invalid maxDockClass ${h.maxDockClass}`);
    if (!VALID_FAC.has(h.facilityTier)) errors.push(`Hull ${h.id}: invalid facilityTier ${h.facilityTier}`);
  }

  const nodeMap = new Map();
  const perTranche = new Map();

  for (const n of data.nodes ?? []) {
    if (!n.id || nodeMap.has(n.id)) errors.push(`Duplicate or missing node id: ${n.id}`);
    nodeMap.set(n.id, n);
    perTranche.set(n.tranche, (perTranche.get(n.tranche) ?? 0) + 1);

    if (!VALID_BRANCHES.has(n.branch)) errors.push(`Node ${n.id}: invalid branch ${n.branch}`);
    if (!VALID_KINDS.has(n.kind)) errors.push(`Node ${n.id}: invalid kind ${n.kind}`);
    if (!Array.isArray(n.prereqs)) errors.push(`Node ${n.id}: prereqs must be array`);
    if (!n.cost || typeof n.cost !== 'object') {
      errors.push(`Node ${n.id}: missing cost`);
    } else {
      for (const r of RESOURCES) {
        if (typeof n.cost[r] !== 'number' || n.cost[r] < 0) {
          errors.push(`Node ${n.id}: invalid cost.${r}`);
        }
      }
    }
    if (!Array.isArray(n.effects) || n.effects.length === 0) {
      errors.push(`Node ${n.id}: must have at least 1 effect`);
    } else {
      for (const ef of n.effects) {
        if (ef.type === 'stat_mult' && !VALID_STATS.has(ef.stat)) {
          errors.push(`Node ${n.id}: invalid stat_mult stat ${ef.stat}`);
        } else if (ef.type === 'capability_gate' && !VALID_CAPS.has(ef.capability)) {
          errors.push(`Node ${n.id}: invalid capability ${ef.capability}`);
        } else if ((ef.type === 'unlock_hull' || ef.type === 'unlock_hardpoint_variant') && !hullIds.has(ef.hullId)) {
          errors.push(`Node ${n.id}: references unknown hullId ${ef.hullId}`);
        }
      }
    }
  }

  // Check tranche counts (12..20 per tranche)
  for (const tr of data.tranches ?? []) {
    const count = perTranche.get(tr.index) ?? 0;
    if (count < 12 || count > 20) {
      errors.push(`Tranche ${tr.index} has ${count} nodes (expected 12..20)`);
    }
  }

  // Check hull unlockedByTechId references
  for (const h of data.hulls ?? []) {
    if (h.unlockedByTechId !== null && !nodeMap.has(h.unlockedByTechId)) {
      errors.push(`Hull ${h.id}: unlockedByTechId '${h.unlockedByTechId}' not found in nodes`);
    }
  }

  // Check prereqs exist, monotonic tranche, and DAG acyclicity
  const visiting = new Set();
  const visited = new Set();

  function dfs(id, stack) {
    if (visiting.has(id)) {
      errors.push(`Cycle detected: ${[...stack, id].join(' -> ')}`);
      return;
    }
    if (visited.has(id)) return;
    visiting.add(id);
    const node = nodeMap.get(id);
    for (const p of node?.prereqs ?? []) {
      if (!nodeMap.has(p)) {
        errors.push(`Node ${id}: missing prereq '${p}'`);
      } else {
        const pNode = nodeMap.get(p);
        if (pNode.tranche > node.tranche) {
          errors.push(`Node ${id} (T${node.tranche}) depends on later tranche node ${p} (T${pNode.tranche})`);
        }
        dfs(p, [...stack, id]);
      }
    }
    visiting.delete(id);
    visited.add(id);
  }

  for (const id of nodeMap.keys()) dfs(id, []);

  return {
    ok: errors.length === 0,
    errors,
    stats: {
      speciesId: data.speciesId,
      speciesName: data.speciesName,
      hulls: data.hulls?.length ?? 0,
      tranches: data.tranches?.length ?? 0,
      nodes: data.nodes?.length ?? 0,
      perTranche: Object.fromEntries([...perTranche.entries()].sort((a, b) => a[0] - b[0])),
    },
  };
}

const dir = process.argv[2] || path.resolve('src/data/races');
if (!fs.existsSync(dir)) {
  console.error(`Directory not found: ${dir}`);
  process.exit(1);
}

const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
if (files.length === 0) {
  console.error(`No .json files in ${dir}`);
  process.exit(1);
}

let allOk = true;
for (const f of files) {
  const full = path.join(dir, f);
  const res = validateFile(full);
  if (res.ok) {
    console.log(`PASS  ${f}  (${res.stats.speciesName} | ${res.stats.hulls} hulls | ${res.stats.tranches} tranches | ${res.stats.nodes} nodes | ${JSON.stringify(res.stats.perTranche)})`);
  } else {
    allOk = false;
    console.log(`FAIL  ${f}  (${res.errors.length} errors)`);
    for (const e of res.errors.slice(0, 15)) console.log(`      - ${e}`);
    if (res.errors.length > 15) console.log(`      ... and ${res.errors.length - 15} more`);
  }
}

process.exit(allOk ? 0 : 1);
