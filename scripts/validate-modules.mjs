#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const racesDir = path.resolve('src/data/races');
const modulesPath = path.resolve('src/data/modules.json');

if (!fs.existsSync(modulesPath)) {
  console.error(`Missing ${modulesPath}`);
  process.exit(1);
}

const catalog = JSON.parse(fs.readFileSync(modulesPath, 'utf8'));
if (!Array.isArray(catalog.modules)) {
  console.error('modules.json must have a top-level "modules" array');
  process.exit(1);
}

const VALID_SLOTS = new Set(['reactor', 'drive', 'weapon', 'ew', 'utility']);
const VALID_HP = new Set(['S', 'M', 'L', 'X', 'U', 'CORE']);
const VALID_FAC = new Set(['light_bay', 'class_drydock', 'bespoke_moorage']);
const RESOURCES = ['volatiles', 'silicates', 'metals', 'heavies', 'exotics'];

const modMap = new Map();
const errors = [];

for (const m of catalog.modules) {
  if (!m.id || modMap.has(m.id)) errors.push(`Duplicate or missing module id: ${m.id}`);
  modMap.set(m.id, m);
  if (!VALID_SLOTS.has(m.slot)) errors.push(`Module ${m.id}: invalid slot ${m.slot}`);
  if (!VALID_HP.has(m.hardpointSize)) errors.push(`Module ${m.id}: invalid hardpointSize ${m.hardpointSize}`);
  if (!VALID_FAC.has(m.facilityTier)) errors.push(`Module ${m.id}: invalid facilityTier ${m.facilityTier}`);
  if (typeof m.mass !== 'number' || m.mass <= 0) errors.push(`Module ${m.id}: invalid mass`);
  if (typeof m.powerOutput !== 'number' || typeof m.powerDraw !== 'number') {
    errors.push(`Module ${m.id}: invalid powerOutput/powerDraw`);
  }
  if (!m.cost || typeof m.cost !== 'object') {
    errors.push(`Module ${m.id}: missing cost`);
  } else {
    for (const r of RESOURCES) {
      if (typeof m.cost[r] !== 'number' || m.cost[r] < 0) errors.push(`Module ${m.id}: invalid cost.${r}`);
    }
  }
}

// Verify 100% of unlock_subsystem refs across all 7 species exist in modules.json
let totalRefs = 0;
for (const f of fs.readdirSync(racesDir).filter((x) => x.endsWith('.json')).sort()) {
  const d = JSON.parse(fs.readFileSync(path.join(racesDir, f), 'utf8'));
  for (const n of d.nodes) {
    for (const ef of n.effects) {
      if (ef.type === 'unlock_subsystem') {
        totalRefs++;
        if (!modMap.has(ef.moduleId)) {
          errors.push(`Missing module '${ef.moduleId}' referenced by ${d.speciesId}:${n.id}`);
        }
      }
    }
  }
}

if (errors.length > 0) {
  console.log(`FAIL  modules.json (${errors.length} errors)`);
  for (const e of errors.slice(0, 25)) console.log(`      - ${e}`);
  process.exit(1);
}

console.log(`PASS  modules.json (${catalog.modules.length} total modules, 100% coverage of all ${totalRefs} species unlock_subsystem refs)`);
