#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const racesDir = path.resolve('src/data/races');
const outPath = path.resolve('tech-trees.html');

const files = fs.readdirSync(racesDir).filter((f) => f.endsWith('.json')).sort();
const races = files.map((f) => JSON.parse(fs.readFileSync(path.join(racesDir, f), 'utf8')));

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SECTOR DRIFT // SPECIES TECH TREES &amp; HULL TAXONOMIES</title>
  <style>
    :root {
      --bg: #05080b;
      --panel: #0b1218;
      --panel2: #0f1820;
      --border: rgba(114, 190, 218, 0.24);
      --text: #d6e6ee;
      --dim: #738d9c;
      --amber: #f0a848;
      --cyan: #72d6f5;
      --green: #6be596;
      --red: #f06050;
      --purple: #c59bff;
      --font: 'JetBrains Mono', 'Fira Code', Consolas, monospace;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: var(--font);
      font-size: 11px;
      line-height: 1.4;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 20;
      background: rgba(7, 11, 15, 0.96);
      border-bottom: 1px solid var(--border);
      padding: 10px 16px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .brand { font-weight: 700; font-size: 13px; letter-spacing: 0.14em; color: var(--amber); }
    .tabs { display: flex; flex-wrap: wrap; gap: 6px; }
    .tab {
      background: var(--panel);
      border: 1px solid var(--border);
      color: var(--text);
      font-family: var(--font);
      font-size: 10.5px;
      font-weight: 700;
      padding: 5px 10px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .tab .sw { width: 7px; height: 7px; display: inline-block; }
    .tab.active { background: rgba(240, 168, 72, 0.15); border-color: var(--amber); color: #fff; }
    .meta-strip {
      display: grid;
      grid-template-columns: 1.4fr 1fr;
      gap: 12px;
      padding: 12px 16px;
      background: var(--panel);
      border-bottom: 1px solid var(--border);
    }
    .species-title { font-size: 16px; font-weight: 700; letter-spacing: 0.08em; }
    .epithet { color: var(--dim); font-size: 11px; margin-left: 8px; }
    .doctrine { margin-top: 4px; color: #b8cdd8; }
    .tax-box { background: var(--panel2); border: 1px solid var(--border); padding: 8px 10px; }
    .section-bar {
      padding: 8px 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid var(--border);
      background: rgba(11, 18, 24, 0.8);
    }
    .legend { display: flex; flex-wrap: wrap; gap: 10px; font-size: 10px; color: var(--dim); }
    .legend span { display: inline-flex; align-items: center; gap: 4px; }
    .legend i { width: 8px; height: 8px; display: inline-block; border: 1px solid rgba(255,255,255,0.25); }
    .workspace {
      display: grid;
      grid-template-columns: 1fr 310px;
      min-height: 760px;
    }
    .canvas-wrap {
      overflow: auto;
      position: relative;
      background:
        radial-gradient(circle at 20% 20%, rgba(114, 214, 245, 0.04), transparent 50%),
        linear-gradient(rgba(114, 190, 218, 0.035) 1px, transparent 1px),
        linear-gradient(90deg, rgba(114, 190, 218, 0.035) 1px, transparent 1px);
      background-size: 100% 100%, 40px 40px, 40px 40px;
      padding: 14px;
    }
    .tree-stage { position: relative; }
    svg.edges {
      position: absolute;
      top: 0;
      left: 0;
      pointer-events: none;
      overflow: visible;
    }
    .tranche-hdr {
      position: absolute;
      top: 0;
      background: rgba(14, 24, 32, 0.92);
      border: 1px solid var(--border);
      padding: 6px 8px;
    }
    .tranche-hdr .t-idx { color: var(--amber); font-weight: 700; font-size: 10.5px; }
    .tranche-hdr .t-theme { color: var(--dim); font-size: 9.5px; margin-top: 2px; }
    .tranche-hdr .t-log { color: var(--green); font-size: 9px; margin-top: 2px; }
    .node-card {
      position: absolute;
      width: 214px;
      min-height: 62px;
      background: rgba(10, 17, 23, 0.95);
      border: 1px solid var(--border);
      padding: 5px 7px;
      cursor: pointer;
      transition: border-color 0.12s, transform 0.12s, opacity 0.12s;
    }
    .node-card:hover { border-color: #fff; transform: translateY(-1px); z-index: 5; }
    .node-card.selected { border-color: #fff; box-shadow: 0 0 12px rgba(114, 214, 245, 0.45); z-index: 6; }
    .node-card.dimmed { opacity: 0.22; }
    .node-card.hl-pre { border-color: var(--amber); box-shadow: 0 0 8px rgba(240, 168, 72, 0.4); z-index: 5; }
    .node-card.hl-post { border-color: var(--cyan); box-shadow: 0 0 8px rgba(114, 214, 245, 0.4); z-index: 5; }
    .node-card.kind-tranche_gate { border-left: 3px solid var(--amber); }
    .node-card.kind-hull_unlock { border-left: 3px solid var(--cyan); }
    .node-card.kind-hardpoint_variant { border-left: 3px solid #e87848; }
    .node-card.kind-subsystem_unlock { border-left: 3px solid var(--purple); }
    .node-card.kind-capability_gate { border-left: 3px solid var(--green); }
    .node-card.kind-multiplier { border-left: 3px solid #6b8899; }
    .n-top { display: flex; justify-content: space-between; gap: 4px; font-size: 9px; color: var(--dim); text-transform: uppercase; }
    .n-name { font-weight: 700; font-size: 10.5px; color: #eef7fb; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .n-eff { font-size: 9px; color: #9bc0d1; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .inspector {
      border-left: 1px solid var(--border);
      background: var(--panel);
      padding: 12px;
      position: sticky;
      top: 49px;
      height: calc(100vh - 49px);
      overflow-y: auto;
    }
    .insp-h { color: var(--amber); font-weight: 700; font-size: 11px; letter-spacing: 0.1em; border-bottom: 1px solid var(--border); padding-bottom: 5px; margin-bottom: 8px; }
    .kv { display: flex; justify-content: space-between; padding: 3px 0; border-bottom: 1px solid rgba(114, 190, 218, 0.08); font-size: 10px; }
    .pill { display: inline-block; padding: 1px 5px; font-size: 9px; border: 1px solid var(--border); background: var(--panel2); margin: 2px 3px 2px 0; }
    .eff-item { padding: 4px 6px; background: var(--panel2); border-left: 2px solid var(--cyan); margin-top: 4px; font-size: 10px; }
    .hulls-wrap { padding: 14px 16px 28px; border-top: 1px solid var(--border); background: #070c10; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 10px; }
    th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid rgba(114, 190, 218, 0.14); }
    th { color: var(--amber); font-size: 9.5px; letter-spacing: 0.08em; background: var(--panel); }
    tr:hover td { background: rgba(114, 214, 245, 0.06); }
  </style>
</head>
<body>
  <header>
    <div class="brand">SECTOR DRIFT // 7-SPECIES TECH TREE &amp; HULL TAXONOMY ATLAS</div>
    <div id="tabs" class="tabs"></div>
  </header>

  <section id="meta" class="meta-strip"></section>

  <div class="section-bar">
    <div class="legend">
      <span><i style="background:#f0a848"></i>Tranche Reset Gate</span>
      <span><i style="background:#72d6f5"></i>Hull Unlock</span>
      <span><i style="background:#e87848"></i>Hardpoint Variant</span>
      <span><i style="background:#c59bff"></i>Subsystem</span>
      <span><i style="background:#6be596"></i>Capability Gate</span>
      <span><i style="background:#6b8899"></i>Log Multiplier</span>
    </div>
    <div style="color:var(--dim);font-size:10px">Click any node to highlight prerequisite ancestry (amber) &amp; downstream unlocks (cyan)</div>
  </div>

  <div class="workspace">
    <div class="canvas-wrap"><div id="stage" class="tree-stage"></div></div>
    <aside id="inspector" class="inspector"></aside>
  </div>

  <section id="hulls" class="hulls-wrap"></section>

  <script>
    const RACES = ${JSON.stringify(races)};
    const BRANCH_ORDER = ['propulsion', 'hull_armor', 'ordnance', 'sensors_ew', 'logistics_hulls', 'jump_exotics'];
    let activeIdx = 0;
    let selectedNodeId = null;

    const tabsEl = document.getElementById('tabs');
    const metaEl = document.getElementById('meta');
    const stageEl = document.getElementById('stage');
    const inspEl = document.getElementById('inspector');
    const hullsEl = document.getElementById('hulls');

    function summarizeEffect(ef) {
      if (ef.type === 'stat_mult') return \`\${ef.stat} ×\${ef.value} (\${ef.scope})\`;
      if (ef.type === 'tranche_reset') return \`RESET \${ef.discipline}: base \${ef.newBase}, k=\${ef.newK}\`;
      if (ef.type === 'unlock_hull') return \`HULL: \${ef.hullId}\`;
      if (ef.type === 'unlock_hardpoint_variant') return \`REFIT: \${ef.variantName} (\${ef.hullId})\`;
      if (ef.type === 'unlock_subsystem') return \`MOD [\${ef.slot}]: \${ef.name}\`;
      if (ef.type === 'capability_gate') return \`CAP: \${ef.capability}\`;
      return JSON.stringify(ef);
    }

    function renderTabs() {
      tabsEl.innerHTML = RACES.map((r, i) => \`
        <button class="tab \${i === activeIdx ? 'active' : ''}" data-i="\${i}">
          <span class="sw" style="background:\${r.accentColor}"></span>\${r.speciesName}
        </button>
      \`).join('');
      tabsEl.querySelectorAll('.tab').forEach((b) => {
        b.onclick = () => {
          activeIdx = Number(b.dataset.i);
          selectedNodeId = null;
          renderAll();
        };
      });
    }

    function renderAll() {
      renderTabs();
      const race = RACES[activeIdx];
      metaEl.innerHTML = \`
        <div>
          <div class="species-title" style="color:\${race.accentColor}">\${race.speciesName}<span class="epithet">// \${race.epithet}</span></div>
          <div class="doctrine">\${race.doctrineSummary}</div>
        </div>
        <div class="tax-box">
          <div style="color:var(--amber);font-weight:700;font-size:10px;margin-bottom:3px">SPECIES-NATIVE HULL TAXONOMY (\${race.hulls.length} HULLS · \${race.nodes.length} NODES)</div>
          <div style="color:#a9c2cf">\${race.taxonomyNotes}</div>
        </div>
      \`;

      // Layout: 5 columns (Tranches 1..5), sorted cleanly by branch within each tranche
      const COL_W = 268;
      const CARD_W = 214;
      const CARD_H = 66;
      const ROW_GAP = 10;
      const HDR_H = 74;

      const byTranche = new Map();
      for (const n of race.nodes) {
        if (!byTranche.has(n.tranche)) byTranche.set(n.tranche, []);
        byTranche.get(n.tranche).push(n);
      }

      const pos = new Map();
      let maxRows = 0;
      for (const tr of race.tranches) {
        const list = (byTranche.get(tr.index) || []).slice().sort((a, b) => {
          const ba = BRANCH_ORDER.indexOf(a.branch);
          const bb = BRANCH_ORDER.indexOf(b.branch);
          if (ba !== bb) return ba - bb;
          return a.id.localeCompare(b.id);
        });
        maxRows = Math.max(maxRows, list.length);
        list.forEach((n, rowIdx) => {
          const x = (tr.index - 1) * COL_W;
          const y = HDR_H + rowIdx * (CARD_H + ROW_GAP);
          pos.set(n.id, { x, y, node: n });
        });
      }

      const totalW = race.tranches.length * COL_W;
      const totalH = HDR_H + maxRows * (CARD_H + ROW_GAP) + 24;
      stageEl.style.width = totalW + 'px';
      stageEl.style.height = totalH + 'px';

      // Build ancestry & descendants for highlight
      const nodeMap = new Map(race.nodes.map((n) => [n.id, n]));
      const childrenMap = new Map();
      for (const n of race.nodes) {
        for (const p of n.prereqs) {
          if (!childrenMap.has(p)) childrenMap.set(p, []);
          childrenMap.get(p).push(n.id);
        }
      }

      const ancestors = new Set();
      const descendants = new Set();
      if (selectedNodeId && nodeMap.has(selectedNodeId)) {
        const walkUp = (id) => {
          for (const p of nodeMap.get(id)?.prereqs || []) {
            if (!ancestors.has(p)) { ancestors.add(p); walkUp(p); }
          }
        };
        const walkDown = (id) => {
          for (const c of childrenMap.get(id) || []) {
            if (!descendants.has(c)) { descendants.add(c); walkDown(c); }
          }
        };
        walkUp(selectedNodeId);
        walkDown(selectedNodeId);
      }

      // SVG Edges
      let svgPaths = '';
      for (const n of race.nodes) {
        const to = pos.get(n.id);
        for (const pId of n.prereqs) {
          const from = pos.get(pId);
          if (!from || !to) continue;
          const sameCol = from.x === to.x;
          const x1 = sameCol ? from.x + CARD_W : from.x + CARD_W;
          const y1 = from.y + CARD_H / 2;
          const x2 = sameCol ? to.x + CARD_W : to.x;
          const y2 = to.y + CARD_H / 2;
          const d = sameCol
            ? \`M \${x1} \${y1} C \${x1 + 26} \${y1}, \${x2 + 26} \${y2}, \${x2} \${y2}\`
            : \`M \${x1} \${y1} C \${x1 + 32} \${y1}, \${x2 - 32} \${y2}, \${x2} \${y2}\`;

          let stroke = 'rgba(114, 190, 218, 0.22)';
          let sw = 1.1;
          if (selectedNodeId) {
            if ((n.id === selectedNodeId || ancestors.has(n.id)) && (pId === selectedNodeId || ancestors.has(pId))) {
              stroke = '#f0a848'; sw = 2.1;
            } else if ((pId === selectedNodeId || descendants.has(pId)) && (n.id === selectedNodeId || descendants.has(n.id))) {
              stroke = '#72d6f5'; sw = 2.1;
            } else {
              stroke = 'rgba(114, 190, 218, 0.05)';
            }
          }
          svgPaths += \`<path d="\${d}" fill="none" stroke="\${stroke}" stroke-width="\${sw}" />\`;
        }
      }

      const headersHtml = race.tranches.map((tr) => \`
        <div class="tranche-hdr" style="left:\${(tr.index - 1) * COL_W}px;width:\${CARD_W}px">
          <div class="t-idx">T\${tr.index} · \${tr.name}</div>
          <div class="t-theme">\${tr.theme}</div>
          <div class="t-log">LOG RESET: base \${tr.logReset.baseMultiplier}× · k=\${tr.logReset.logK}</div>
        </div>
      \`).join('');

      const cardsHtml = race.nodes.map((n) => {
        const p = pos.get(n.id);
        let cls = \`node-card kind-\${n.kind}\`;
        if (selectedNodeId) {
          if (n.id === selectedNodeId) cls += ' selected';
          else if (ancestors.has(n.id)) cls += ' hl-pre';
          else if (descendants.has(n.id)) cls += ' hl-post';
          else cls += ' dimmed';
        }
        return \`
          <div class="\${cls}" data-id="\${n.id}" style="left:\${p.x}px;top:\${p.y}px">
            <div class="n-top"><span>\${n.branch.replace('_', ' ')}</span><span>\${n.kind.replace('_', ' ')}</span></div>
            <div class="n-name">\${n.name}</div>
            <div class="n-eff">\${summarizeEffect(n.effects[0])}</div>
          </div>
        \`;
      }).join('');

      stageEl.innerHTML = \`<svg class="edges" width="\${totalW}" height="\${totalH}">\${svgPaths}</svg>\${headersHtml}\${cardsHtml}\`;
      stageEl.querySelectorAll('.node-card').forEach((el) => {
        el.onclick = () => {
          selectedNodeId = selectedNodeId === el.dataset.id ? null : el.dataset.id;
          renderAll();
        };
      });

      // Inspector
      const sel = selectedNodeId ? nodeMap.get(selectedNodeId) : race.nodes[0];
      if (sel) {
        const c = sel.cost;
        inspEl.innerHTML = \`
          <div class="insp-h">NODE INSPECTOR</div>
          <div style="font-size:13px;font-weight:700;color:\${race.accentColor}">\${sel.name}</div>
          <div style="color:var(--dim);font-size:10px;margin:2px 0 8px">\${sel.id} · Tranche \${sel.tranche} · \${sel.branch}</div>
          <div style="margin-bottom:10px;color:#c2d6e0">\${sel.desc}</div>
          <div class="kv"><span style="color:var(--dim)">KIND</span><span>\${sel.kind}</span></div>
          <div class="kv"><span style="color:var(--dim)">RESEARCH TIME</span><span>\${sel.researchSeconds}s</span></div>
          <div class="kv"><span style="color:var(--dim)">VOLATILES</span><span>\${c.volatiles}</span></div>
          <div class="kv"><span style="color:var(--dim)">SILICATES</span><span>\${c.silicates}</span></div>
          <div class="kv"><span style="color:var(--dim)">METALS</span><span>\${c.metals}</span></div>
          <div class="kv"><span style="color:var(--dim)">HEAVIES</span><span>\${c.heavies}</span></div>
          <div class="kv"><span style="color:var(--dim)">EXOTICS</span><span>\${c.exotics}</span></div>
          <div style="margin-top:10px;color:var(--amber);font-weight:700;font-size:10px">PREREQUISITES (\${sel.prereqs.length})</div>
          <div style="margin-top:4px">\${sel.prereqs.length ? sel.prereqs.map((p) => \`<span class="pill">\${nodeMap.get(p)?.name || p}</span>\`).join('') : '<span style="color:var(--dim)">Starter Root</span>'}</div>
          <div style="margin-top:10px;color:var(--amber);font-weight:700;font-size:10px">ENGINE EFFECTS</div>
          \${sel.effects.map((ef) => \`<div class="eff-item">\${summarizeEffect(ef)}</div>\`).join('')}
        \`;
      }

      // Hull Taxonomy Table
      hullsEl.innerHTML = \`
        <div style="color:\${race.accentColor};font-weight:700;font-size:12px;letter-spacing:0.1em">\${race.speciesName.toUpperCase()} // BUILDABLE HULL TAXONOMY (\${race.hulls.length} HULLS)</div>
        <table>
          <thead>
            <tr>
              <th>HULL NAME</th>
              <th>SPECIES TAXON</th>
              <th>SCALE</th>
              <th>ROLES</th>
              <th>DOCK / BAYS</th>
              <th>FACILITY TIER</th>
              <th>JUMP ENV</th>
              <th>HARDPOINTS</th>
              <th>UNLOCK TECH</th>
            </tr>
          </thead>
          <tbody>
            \${race.hulls.map((h) => \`
              <tr>
                <td><strong>\${h.name}</strong><div style="color:var(--dim);font-size:9.5px">\${h.desc}</div></td>
                <td style="color:var(--cyan)">\${h.speciesTaxon}</td>
                <td>\${h.massScale}</td>
                <td>\${h.roleTags.join(', ')}</td>
                <td>dock:\${h.dockClass} / bays:\${h.baySlots} (\${h.maxDockClass})</td>
                <td style="color:var(--amber)">\${h.facilityTier}</td>
                <td>\${h.jumpEnvelopeKm} km</td>
                <td>\${Object.entries(h.hardpoints || {}).map(([k, v]) => \`\${v}×\${k}\`).join(' ')}</td>
                <td>\${h.unlockedByTechId ? (nodeMap.get(h.unlockedByTechId)?.name || h.unlockedByTechId) : '<span style="color:var(--green)">STARTER</span>'}</td>
              </tr>
            \`).join('')}
          </tbody>
        </table>
      \`;
    }

    renderAll();
  </script>
</body>
</html>
`;

fs.writeFileSync(outPath, html, 'utf8');
console.log(`Generated ${outPath} with ${races.length} species (${races.reduce((s, r) => s + r.nodes.length, 0)} total tech nodes, ${races.reduce((s, r) => s + r.hulls.length, 0)} unique hulls).`);
