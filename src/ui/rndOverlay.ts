import {
  getCalibratedCost,
  getCalibratedSeconds,
  SpeciesTechState,
} from '../techEngine.ts';
import {
  CosmicCost,
  TechBranch,
  TechEffect,
  TechNode,
  TechNodeKind,
} from '../techSchema.ts';
import { HudResources } from './hudTypes.ts';

type NodeVisibility = 'researched' | 'active' | 'available' | 'next' | 'hidden';

const BRANCH_ORDER: TechBranch[] = [
  'hull_armor',
  'ordnance',
  'propulsion',
  'sensors_ew',
  'logistics_hulls',
  'jump_exotics',
];

const BRANCH_LABELS: Record<TechBranch, string> = {
  propulsion: 'PROPULSION',
  hull_armor: 'HULL & ARMOR',
  ordnance: 'ORDNANCE',
  sensors_ew: 'SENSORS / EW',
  logistics_hulls: 'LOGISTICS',
  jump_exotics: 'JUMP / EXO',
};

const KIND_BADGE: Record<TechNodeKind, { label: string; cls: string }> = {
  tranche_gate: { label: 'GATE', cls: 'gate' },
  hull_unlock: { label: 'HULL', cls: 'hull' },
  capability_gate: { label: 'CAP', cls: 'cap' },
  subsystem_unlock: { label: 'MOD', cls: 'mod' },
  hardpoint_variant: { label: 'VAR', cls: 'mod' },
  multiplier: { label: 'STAT', cls: 'stat' },
};

const RES_META: Array<{
  key: keyof CosmicCost;
  hudKey: keyof HudResources;
  short: string;
  color: string;
}> = [
  { key: 'volatiles', hudKey: 'vol', short: 'VOL', color: '#50f0d8' },
  { key: 'silicates', hudKey: 'sil', short: 'SIL', color: '#72d6f5' },
  { key: 'metals', hudKey: 'met', short: 'MET', color: '#c9985a' },
  { key: 'heavies', hudKey: 'hvy', short: 'HVY', color: '#f06050' },
  { key: 'exotics', hudKey: 'exo', short: 'EXO', color: '#c59bff' },
];

export interface RndOverlayCallbacks {
  onStartResearch: (nodeId: string) => void;
  onClose: () => void;
}

interface DagColumn {
  tranche: number;
  localDepth: number;
}

function canAfford(cost: CosmicCost, res: HudResources): boolean {
  return (
    res.vol >= cost.volatiles &&
    res.sil >= cost.silicates &&
    res.met >= cost.metals &&
    res.hvy >= cost.heavies &&
    res.exo >= cost.exotics
  );
}

function formatEffect(ef: TechEffect): { tag: string; text: string; isCapability: boolean } {
  switch (ef.type) {
    case 'unlock_hull':
      return { tag: 'BUILD HULL', text: ef.hullId.toUpperCase(), isCapability: true };
    case 'capability_gate':
      return {
        tag: 'CAPABILITY',
        text: ef.capability.replace(/_/g, ' ').toUpperCase(),
        isCapability: true,
      };
    case 'unlock_subsystem':
      return { tag: `${ef.slot.toUpperCase()} MOD`, text: ef.name, isCapability: true };
    case 'unlock_hardpoint_variant':
      return { tag: 'HULL VARIANT', text: ef.variantName, isCapability: true };
    case 'tranche_reset':
      return {
        tag: 'TRANCHE RESET',
        text: `${ef.discipline.toUpperCase()} (×${ef.newBase.toFixed(2)})`,
        isCapability: true,
      };
    case 'stat_mult': {
      const pct = ef.value >= 1 ? Math.round((ef.value - 1) * 100) : Math.round(ef.value * 100);
      return {
        tag: 'STAT',
        text: `+${pct}% ${ef.stat.replace(/_/g, ' ').toUpperCase()}`,
        isCapability: false,
      };
    }
  }
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export class RndOverlay {
  private el: HTMLElement;
  private callbacks: RndOverlayCallbacks;
  private selectedNodeId: string | null = null;
  private lastSpeciesId: string | null = null;
  private lastSig = '';

  constructor(container: HTMLElement, callbacks: RndOverlayCallbacks) {
    this.el = container;
    this.callbacks = callbacks;
  }

  public render(tech: SpeciesTechState, resources: HudResources): void {
    const tree = tech.tree;
    if (this.lastSpeciesId !== tree.speciesId) {
      this.lastSpeciesId = tree.speciesId;
      this.selectedNodeId = null;
    }

    // Preserve scroll position across live timer ticks
    const prevViewport = this.el.querySelector<HTMLDivElement>('.rnd-dag-viewport');
    const prevScrollLeft = prevViewport?.scrollLeft ?? 0;
    const prevScrollTop = prevViewport?.scrollTop ?? 0;
    const prevInspector = this.el.querySelector<HTMLElement>('.rnd-inspector');
    const prevInspectorScrollTop = prevInspector?.scrollTop ?? 0;

    const visibility = this.computeVisibility(tech);
    const nodeById = new Map(tree.nodes.map((n) => [n.id, n]));

    // Ensure a sensible default selection (active node, or first available)
    if (!this.selectedNodeId || !nodeById.has(this.selectedNodeId)) {
      if (tech.active) {
        this.selectedNodeId = tech.active.nodeId;
      } else {
        const firstAvail = tree.nodes.find((n) => visibility.get(n.id) === 'available');
        this.selectedNodeId = firstAvail?.id ?? tree.nodes[0]?.id ?? null;
      }
    }

    // Cheap structural signature: skip the destructive innerHTML rebuild (and
    // the expensive DAG layout pass) when nothing visible has actually changed.
    // Active research is quantised to whole seconds so timers still tick.
    const active = tech.active;
    const sig = [
      tree.speciesId,
      [...tech.researched].sort().join(','),
      active ? `${active.nodeId}:${active.duration}:${Math.floor(active.elapsed)}` : 'none',
      this.selectedNodeId ?? '',
      resources.vol,
      resources.sil,
      resources.met,
      resources.hvy,
      resources.exo,
    ].join('|');
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    // Build reverse dependency map ("opens up")
    const childrenMap = new Map<string, TechNode[]>();
    for (const n of tree.nodes) {
      for (const p of n.prereqs) {
        const list = childrenMap.get(p) ?? [];
        list.push(n);
        childrenMap.set(p, list);
      }
    }

    // Compute tranche-wide topological columns across ALL branches so every
    // upstream dependency is strictly to the left of its downstream dependents.
    const nodeColIndex = new Map<string, number>();
    const columns: DagColumn[] = [];
    const trancheSpans: Array<{ tranche: number; name: string; span: number; isOpen: boolean }> = [];

    for (const tr of tree.tranches) {
      const trNodes = tree.nodes.filter((n) => n.tranche === tr.index);
      const memo = new Map<string, number>();

      const getDepth = (n: TechNode, guard = 0): number => {
        if (memo.has(n.id)) return memo.get(n.id)!;
        if (guard > 10) return 0;
        let d = 0;
        for (const pid of n.prereqs) {
          const p = nodeById.get(pid);
          if (p && p.tranche === tr.index) {
            d = Math.max(d, getDepth(p, guard + 1) + 1);
          }
        }
        memo.set(n.id, d);
        return d;
      };

      let maxDepth = 0;
      for (const n of trNodes) {
        maxDepth = Math.max(maxDepth, getDepth(n));
      }

      const startCol = columns.length;
      const colCount = maxDepth + 1;
      for (let d = 0; d < colCount; d++) {
        columns.push({ tranche: tr.index, localDepth: d });
      }
      for (const n of trNodes) {
        nodeColIndex.set(n.id, startCol + getDepth(n));
      }

      // A tranche is "open" if it has at least one researched, active, or available node
      const isOpen = trNodes.some((n) => {
        const v = visibility.get(n.id);
        return v === 'researched' || v === 'active' || v === 'available';
      });

      trancheSpans.push({
        tranche: tr.index,
        name: tr.name,
        span: colCount,
        isOpen,
      });
    }

    // Active research banner
    const activeNode = tech.active ? nodeById.get(tech.active.nodeId) ?? null : null;
    const activeBannerHtml =
      activeNode && tech.active
        ? (() => {
            const pct = Math.min(100, Math.round((tech.active.elapsed / tech.active.duration) * 100));
            const rem = formatTime(tech.active.duration - tech.active.elapsed);
            return `
              <div class="rnd-active-banner" data-select-node="${activeNode.id}">
                <div class="rnd-active-fill" style="width:${pct}%"></div>
                <div class="rnd-active-content">
                  <div>
                    <span class="rnd-active-tag">RESEARCHING</span>
                    <b>${activeNode.name}</b>
                    <span class="sd-dim"> · ${BRANCH_LABELS[activeNode.branch]} · T${activeNode.tranche}</span>
                  </div>
                  <div class="rnd-active-eta">${pct}% · ETA ${rem}</div>
                </div>
              </div>
            `;
          })()
        : '';

    const gridColsCss = `124px repeat(${columns.length}, 224px)`;

    // Tranche headers: only open tranches display their title
    const trancheHeadersHtml = trancheSpans
      .map((ts) =>
        ts.isOpen
          ? `
            <div class="rnd-dag-col-head open" style="grid-column: span ${ts.span}">
              <span class="rnd-tranche-idx">T${ts.tranche}</span>
              <span class="rnd-tranche-name">${ts.name}</span>
            </div>
          `
          : `
            <div class="rnd-dag-col-head locked" style="grid-column: span ${ts.span}">
              <span class="rnd-tranche-idx dim">T${ts.tranche}</span>
            </div>
          `,
      )
      .join('');

    // Build 6 Branch swimlane rows x global topological columns
    const swimlanesHtml = BRANCH_ORDER.map((branch) => {
      const cellsHtml = columns
        .map((col, colIdx) => {
          const cellNodes = tree.nodes.filter(
            (n) => n.branch === branch && nodeColIndex.get(n.id) === colIdx,
          );
          const isTrancheStart =
            colIdx > 0 && columns[colIdx - 1].tranche !== col.tranche;

          return `
            <div class="rnd-dag-cell${isTrancheStart ? ' tranche-sep' : ''}">
              ${cellNodes
                .map((n) =>
                  this.renderDagNode(n, visibility.get(n.id) ?? 'hidden', tech, resources),
                )
                .join('')}
            </div>
          `;
        })
        .join('');

      return `
        <div class="rnd-dag-row" style="grid-template-columns:${gridColsCss}">
          <div class="rnd-dag-branch-label">${BRANCH_LABELS[branch]}</div>
          ${cellsHtml}
        </div>
      `;
    }).join('');

    // Right-side Inspector for selected node
    const selectedNode = this.selectedNodeId ? nodeById.get(this.selectedNodeId) ?? null : null;
    const inspectorHtml = selectedNode
      ? this.renderInspector(
          selectedNode,
          visibility.get(selectedNode.id) ?? 'hidden',
          tech,
          resources,
          nodeById,
          childrenMap,
          visibility,
        )
      : `<div class="rnd-inspector-empty sd-dim">SELECT A NODE TO INSPECT</div>`;

    this.el.innerHTML = `
      <div class="rnd-fullscreen sd-panel" style="--species-accent:${tree.accentColor}">
        <div class="rnd-header">
          <div class="rnd-header-left">
            <span class="rnd-species-dot"></span>
            <div>
              <div class="rnd-title">${tree.speciesName.toUpperCase()} // R&amp;D DEPENDENCY MATRIX</div>
              <div class="rnd-sub">${tree.epithet} · ${tech.researched.size}/${tree.nodes.length} COMPLETED · CURRENT TRANCHE T${tech.getHighestTranche()}</div>
            </div>
          </div>
          <div class="rnd-header-right">
            <div class="rnd-legend">
              <span class="rnd-leg done"><i></i>DONE</span>
              <span class="rnd-leg avail"><i></i>AVAILABLE</span>
              <span class="rnd-leg next"><i></i>NEXT TIER</span>
              <span class="rnd-leg fog"><i></i>UNKNOWN</span>
            </div>
            <button class="sd-btn" id="rnd-close-btn">CLOSE [ESC]</button>
          </div>
        </div>

        ${activeBannerHtml}

        <div class="rnd-workspace">
          <div class="rnd-dag-viewport">
            <div class="rnd-dag-canvas">
              <svg class="rnd-dag-svg" id="rnd-dag-svg"></svg>
              <div class="rnd-dag-head-row" style="grid-template-columns:${gridColsCss}">
                <div class="rnd-dag-corner">BRANCH \\ TRANCHE</div>
                ${trancheHeadersHtml}
              </div>
              ${swimlanesHtml}
            </div>
          </div>

          <aside class="rnd-inspector">
            ${inspectorHtml}
          </aside>
        </div>
      </div>
    `;

    // Restore scroll position
    const viewport = this.el.querySelector<HTMLDivElement>('.rnd-dag-viewport');
    if (viewport) {
      viewport.scrollLeft = prevScrollLeft;
      viewport.scrollTop = prevScrollTop;
    }
    const inspector = this.el.querySelector<HTMLElement>('.rnd-inspector');
    if (inspector) {
      inspector.scrollTop = prevInspectorScrollTop;
    }

    // Draw SVG dependency edges between rendered node rects
    this.drawEdges(tree.nodes, visibility);

    // Wire events
    this.el.querySelector('#rnd-close-btn')?.addEventListener('click', () => {
      this.callbacks.onClose();
    });
    this.el.querySelectorAll<HTMLElement>('[data-select-node]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.dataset.selectNode;
        if (!id) return;
        this.selectedNodeId = id;
        this.render(tech, resources);
      });
    });
    this.el.querySelectorAll<HTMLButtonElement>('[data-start-node]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.startNode) this.callbacks.onStartResearch(btn.dataset.startNode);
      });
    });
  }

  private renderDagNode(
    node: TechNode,
    vis: NodeVisibility,
    tech: SpeciesTechState,
    resources: HudResources,
  ): string {
    const isSelected = this.selectedNodeId === node.id;

    // 4. Unknown future -> blank fog tile
    if (vis === 'hidden') {
      return `
        <div
          class="rnd-node fog${isSelected ? ' selected' : ''}"
          data-node-id="${node.id}"
          data-select-node="${node.id}"
          title="Unknown technology — advance prerequisites to disclose"
        ></div>
      `;
    }

    // 3. Next tier -> greyed out, title only
    if (vis === 'next') {
      return `
        <div
          class="rnd-node next${isSelected ? ' selected' : ''}"
          data-node-id="${node.id}"
          data-select-node="${node.id}"
          title="${node.name} (Locked — complete prerequisites)"
        >
          <span class="rnd-node-title">${node.name}</span>
        </div>
      `;
    }

    const badge = KIND_BADGE[node.kind];

    // 1. Completed -> permanently visible & inspectable
    if (vis === 'researched') {
      return `
        <div
          class="rnd-node done${isSelected ? ' selected' : ''}"
          data-node-id="${node.id}"
          data-select-node="${node.id}"
        >
          <div class="rnd-node-top">
            <span class="rnd-done-check">✓</span>
            <span class="rnd-kind ${badge.cls}">${badge.label}</span>
          </div>
          <span class="rnd-node-title">${node.name}</span>
        </div>
      `;
    }

    // 2. Current tier (available or active) -> full selectable tile
    const isActive = vis === 'active';
    const cost = getCalibratedCost(node);
    const affordable = canAfford(cost, resources);
    const pct =
      isActive && tech.active
        ? Math.min(100, Math.round((tech.active.elapsed / tech.active.duration) * 100))
        : 0;

    const costDots = RES_META.filter((r) => cost[r.key] > 0)
      .map((r) => {
        const short = resources[r.hudKey] < cost[r.key];
        return `<span class="rnd-mini-cost${short ? ' short' : ''}"><i style="background:${r.color}"></i>${cost[r.key]}</span>`;
      })
      .join('');

    return `
      <div
        class="rnd-node ${isActive ? 'active' : 'avail'}${node.kind === 'tranche_gate' ? ' keystone' : ''}${isSelected ? ' selected' : ''}${!affordable && !isActive ? ' unaffordable' : ''}"
        data-node-id="${node.id}"
        data-select-node="${node.id}"
      >
        ${isActive ? `<div class="rnd-node-prog" style="width:${pct}%"></div>` : ''}
        <div class="rnd-node-top">
          <span class="rnd-kind ${badge.cls}">${badge.label}</span>
          <span class="rnd-node-time">${isActive ? `${pct}%` : formatTime(getCalibratedSeconds(node))}</span>
        </div>
        <span class="rnd-node-title">${node.name}</span>
        <div class="rnd-node-costs">${costDots}</div>
      </div>
    `;
  }

  private renderInspector(
    node: TechNode,
    vis: NodeVisibility,
    tech: SpeciesTechState,
    resources: HudResources,
    nodeById: Map<string, TechNode>,
    childrenMap: Map<string, TechNode[]>,
    visibility: Map<string, NodeVisibility>,
  ): string {
    // Unknown fog tile -> non-spoiling
    if (vis === 'hidden') {
      return `
        <div class="rnd-insp-block">
          <span class="rnd-kind stat">UNKNOWN // T${node.tranche}</span>
          <h3 class="rnd-insp-title sd-dim">CLASSIFIED TECHNOLOGY</h3>
          <p class="rnd-insp-desc sd-dim">Advance earlier research in the dependency graph to disclose this project and its capabilities.</p>
        </div>
      `;
    }

    const prereqChips = node.prereqs.length
      ? node.prereqs
          .map((pid) => {
            const p = nodeById.get(pid);
            if (!p) return '';
            const pVis = visibility.get(pid) ?? 'hidden';
            const done = pVis === 'researched';
            const label = pVis === 'hidden' ? 'UNKNOWN' : p.name;
            return `<button class="rnd-link-chip${done ? ' done' : ''}" data-select-node="${pid}">${done ? '✓ ' : ''}${label}</button>`;
          })
          .join('')
      : `<span class="sd-dim" style="font-size:9.5px">NONE (ROOT NODE)</span>`;

    // Next tier -> title only + prerequisites
    if (vis === 'next') {
      return `
        <div class="rnd-insp-block">
          <span class="rnd-kind stat">NEXT TIER · LOCKED</span>
          <h3 class="rnd-insp-title">${node.name}</h3>
          <p class="rnd-insp-desc sd-dim">Complete prerequisite research to reveal full specifications, capabilities, and resource requirements.</p>
        </div>
        <div class="rnd-insp-section">
          <div class="rnd-insp-label">REQUIRES</div>
          <div class="rnd-chip-wrap">${prereqChips}</div>
        </div>
      `;
    }

    // Completed, Active, or Available -> full description, capabilities, prereqs, opens-up
    const badge = KIND_BADGE[node.kind];
    const cost = getCalibratedCost(node);
    const secs = getCalibratedSeconds(node);
    const affordable = canAfford(cost, resources);
    const isDone = vis === 'researched';
    const isActive = vis === 'active';
    const busy = tech.active !== null && !isActive;

    const effectsHtml = node.effects
      .map((ef) => {
        const f = formatEffect(ef);
        return `
          <div class="rnd-insp-effect${f.isCapability ? ' cap' : ''}">
            <span class="rnd-ef-tag">${f.tag}</span>
            <span class="rnd-ef-text">${f.text}</span>
          </div>
        `;
      })
      .join('');

    const children = childrenMap.get(node.id) ?? [];
    const opensUpHtml = children.length
      ? children
          .map((ch) => {
            const cVis = visibility.get(ch.id) ?? 'hidden';
            const label = cVis === 'hidden' ? 'UNKNOWN NODE' : ch.name;
            return `<button class="rnd-link-chip${cVis === 'researched' ? ' done' : ''}" data-select-node="${ch.id}">▸ ${label}</button>`;
          })
          .join('')
      : `<span class="sd-dim" style="font-size:9.5px">TERMINAL NODE</span>`;

    const costHtml = RES_META.filter((r) => cost[r.key] > 0)
      .map((r) => {
        const short = !isDone && resources[r.hudKey] < cost[r.key];
        return `<span class="rnd-cost-chip${short ? ' short' : ''}"><i style="background:${r.color}"></i>${cost[r.key]} ${r.short}</span>`;
      })
      .join('');

    let actionHtml = '';
    if (isDone) {
      actionHtml = `<div class="rnd-insp-done-banner">✓ RESEARCH COMPLETED</div>`;
    } else if (isActive) {
      const pct = tech.active
        ? Math.min(100, Math.round((tech.active.elapsed / tech.active.duration) * 100))
        : 0;
      actionHtml = `<div class="rnd-insp-active-banner">RESEARCHING · ${pct}%</div>`;
    } else {
      const btnLabel = busy
        ? 'LAB BUSY'
        : !affordable
          ? 'INSUFFICIENT RESOURCES'
          : `START RESEARCH (${formatTime(secs)})`;
      actionHtml = `
        <div class="rnd-insp-costs">${costHtml}</div>
        <button
          class="sd-btn${affordable && !busy ? ' accent' : ''}"
          style="width:100%;padding:8px"
          data-start-node="${node.id}"
          ${!affordable || busy ? 'disabled' : ''}
        >${btnLabel}</button>
      `;
    }

    return `
      <div class="rnd-insp-block">
        <div class="rnd-card-top">
          <span class="rnd-kind ${badge.cls}">${badge.label}</span>
          <span class="rnd-branch-tag">T${node.tranche} · ${BRANCH_LABELS[node.branch]}</span>
        </div>
        <h3 class="rnd-insp-title">${node.name}</h3>
        <p class="rnd-insp-desc">${node.desc}</p>
      </div>

      <div class="rnd-insp-section">
        <div class="rnd-insp-label">CAPABILITIES &amp; EFFECTS</div>
        <div class="rnd-insp-effects">${effectsHtml}</div>
      </div>

      <div class="rnd-insp-section">
        <div class="rnd-insp-label">REQUIRES</div>
        <div class="rnd-chip-wrap">${prereqChips}</div>
      </div>

      <div class="rnd-insp-section">
        <div class="rnd-insp-label">OPENS UP</div>
        <div class="rnd-chip-wrap">${opensUpHtml}</div>
      </div>

      <div class="rnd-insp-footer">
        ${actionHtml}
      </div>
    `;
  }

  private drawEdges(nodes: TechNode[], visibility: Map<string, NodeVisibility>): void {
    const svg = this.el.querySelector<SVGSVGElement>('#rnd-dag-svg');
    const canvas = this.el.querySelector<HTMLDivElement>('.rnd-dag-canvas');
    if (!svg || !canvas) return;

    const canvasRect = canvas.getBoundingClientRect();
    const w = canvas.scrollWidth;
    const h = canvas.scrollHeight;
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const rects = new Map<string, { x: number; y: number; w: number; h: number }>();
    canvas.querySelectorAll<HTMLElement>('[data-node-id]').forEach((el) => {
      const r = el.getBoundingClientRect();
      rects.set(el.dataset.nodeId!, {
        x: r.left - canvasRect.left,
        y: r.top - canvasRect.top,
        w: r.width,
        h: r.height,
      });
    });

    // Render dim edges first, highlighted edges on top
    const dimPaths: string[] = [];
    const hiPaths: string[] = [];

    for (const dst of nodes) {
      const dr = rects.get(dst.id);
      if (!dr) continue;
      const dVis = visibility.get(dst.id) ?? 'hidden';

      for (const pid of dst.prereqs) {
        const sr = rects.get(pid);
        if (!sr) continue;
        const sVis = visibility.get(pid) ?? 'hidden';

        const x1 = sr.x + sr.w;
        const y1 = sr.y + sr.h / 2;
        const x2 = dr.x;
        const y2 = dr.y + dr.h / 2;
        const dx = Math.max(28, Math.abs(x2 - x1) * 0.45);
        const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

        if (dst.id === this.selectedNodeId) {
          hiPaths.push(`<path class="rnd-edge hi-in" d="${d}" />`);
        } else if (pid === this.selectedNodeId) {
          hiPaths.push(`<path class="rnd-edge hi-out" d="${d}" />`);
        } else if (
          sVis === 'researched' &&
          (dVis === 'researched' || dVis === 'available' || dVis === 'active')
        ) {
          dimPaths.push(`<path class="rnd-edge done" d="${d}" />`);
        } else if (dVis === 'next') {
          dimPaths.push(`<path class="rnd-edge next" d="${d}" />`);
        } else {
          dimPaths.push(`<path class="rnd-edge fog" d="${d}" />`);
        }
      }
    }

    svg.innerHTML = [...dimPaths, ...hiPaths].join('');
  }

  private computeVisibility(tech: SpeciesTechState): Map<string, NodeVisibility> {
    const map = new Map<string, NodeVisibility>();
    const frontier = new Set<string>();

    for (const n of tech.tree.nodes) {
      if (tech.researched.has(n.id)) {
        map.set(n.id, 'researched');
        frontier.add(n.id);
      } else if (tech.active?.nodeId === n.id) {
        map.set(n.id, 'active');
        frontier.add(n.id);
      } else if (tech.isAvailable(n)) {
        map.set(n.id, 'available');
        frontier.add(n.id);
      }
    }

    for (const n of tech.tree.nodes) {
      if (map.has(n.id)) continue;
      const isOneHopAway = n.prereqs.length > 0 && n.prereqs.some((p) => frontier.has(p));
      map.set(n.id, isOneHopAway ? 'next' : 'hidden');
    }

    return map;
  }
}
