import {
  getCalibratedCost,
  getCalibratedSeconds,
  SPECIES_TREES,
  SpeciesTechState,
} from '../techEngine.ts';
import { HudController } from './hudController.ts';
import {
  FormationKind,
  HudActions,
  HudSelection,
  HudSnapshot,
  StatusBarsMode,
  UnitCommandId,
} from './hudTypes.ts';

type PresetId = 'empty' | 'harvester' | 'carrier' | 'mixed';

const UNIVERSAL_CMDS: UnitCommandId[] = ['move', 'halt', 'patrol', 'orbit', 'blink', 'ping'];

function makeSelection(preset: PresetId, activeSubgroup = 'interceptor'): HudSelection {
  if (preset === 'empty') {
    return {
      totalCount: 0,
      title: 'NO SELECTION',
      subtitle: '--',
      velocityText: '--',
      orderText: '--',
      altitudeText: '--',
      hullText: '--',
      hullFrac: 1,
      subgroups: [],
      availableCommands: [],
      activeCommand: null,
    };
  }
  if (preset === 'harvester') {
    return {
      totalCount: 1,
      title: 'HV-02 KILN',
      subtitle: 'HARVESTER',
      velocityText: '142 m/s',
      orderText: 'MINING',
      altitudeText: '+0.4 km',
      hullText: '820 / 900',
      hullFrac: 820 / 900,
      subgroups: [{ id: 'harvester', label: 'HARV', count: 1, active: true }],
      availableCommands: [...UNIVERSAL_CMDS, 'mine', 'dock'],
      activeCommand: null,
    };
  }
  if (preset === 'carrier') {
    return {
      totalCount: 1,
      title: 'MS-01 VALKYRIE',
      subtitle: 'MOTHERSHIP',
      badgeText: '2/6 DOCKED',
      velocityText: '38 m/s',
      orderText: 'ORBITING',
      altitudeText: '+0.0 km',
      hullText: '4850 / 5000',
      hullFrac: 4850 / 5000,
      subgroups: [{ id: 'mothership', label: 'MS', count: 1, active: true }],
      availableCommands: [...UNIVERSAL_CMDS, 'launch'],
      activeCommand: null,
    };
  }

  // Mixed fleet (3 subgroups: Interceptors, Frigates, Harvesters)
  const sgCommands: Record<string, UnitCommandId[]> = {
    interceptor: [...UNIVERSAL_CMDS, 'dock'],
    frigate: [...UNIVERSAL_CMDS],
    harvester: [...UNIVERSAL_CMDS, 'mine', 'dock'],
  };
  return {
    totalCount: 7,
    title: '7 UNITS SELECTED',
    subtitle: 'MIXED FLEET · 3 CLASSES',
    velocityText: '215 m/s (SYNC)',
    orderText: 'PATROL',
    altitudeText: '+1.8 km',
    hullText: '91% AVG',
    hullFrac: 0.91,
    subgroups: [
      { id: 'interceptor', label: 'INT', count: 4, active: activeSubgroup === 'interceptor' },
      { id: 'frigate', label: 'FRIG', count: 2, active: activeSubgroup === 'frigate' },
      { id: 'harvester', label: 'HARV', count: 1, active: activeSubgroup === 'harvester' },
    ],
    availableCommands: sgCommands[activeSubgroup] ?? UNIVERSAL_CMDS,
    activeCommand: null,
  };
}

let currentPreset: PresetId = 'mixed';
let currentSubgroup = 'interceptor';
let alertSeq = 1;
let pingTimeout: number | null = null;

const techState = new SpeciesTechState();
techState.setSpecies('iron-concord');

function syncResearchPill(): void {
  if (!techState.active) {
    state.activeResearch = null;
    return;
  }
  const node = techState.tree.nodes.find((n) => n.id === techState.active!.nodeId);
  const rem = Math.max(0, Math.ceil(techState.active.duration - techState.active.elapsed));
  const m = Math.floor(rem / 60);
  const s = rem % 60;
  state.activeResearch = {
    label: (node?.name ?? techState.active.nodeId).slice(0, 18).toUpperCase(),
    progress: Math.min(1, techState.active.elapsed / techState.active.duration),
    etaText: `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
  };
}

const state: HudSnapshot = {
  sectorName: 'KADESH-09 [0,0,0]',
  sectorClass: '1% STAR SYSTEM · G2V',
  aoiName: 'AOI: KHARA-IV',
  focusTier: 'fleet',
  sensorsActive: false,
  emconActivePing: false,
  barsMode: 'selected',
  scanlinesEnabled: true,

  resources: { vol: 520, sil: 380, met: 480, hvy: 140, exo: 60 },
  activeBuild: null,
  activeResearch: null,
  techState,

  peerCount: 0,
  selection: makeSelection(currentPreset, currentSubgroup),
  formation: 'delta',
  syncSpeed: true,

  controlGroups: [
    { slot: 1, count: 4, leadClass: 'INTERCEPTOR', active: true },
    { slot: 2, count: 2, leadClass: 'FRIGATE', active: false },
    { slot: 3, count: 1, leadClass: 'HARVESTER', active: false },
    { slot: 9, count: 1, leadClass: 'MOTHERSHIP', active: false },
  ],
  fleet: [
    { id: 'ms-1', callsign: 'MS-01 VALKYRIE', shipClass: 'mothership', hullFrac: 0.97, orderLabel: 'ORBIT', selected: false },
    { id: 'fr-1', callsign: 'FR-01 AEGIS', shipClass: 'frigate', hullFrac: 0.88, orderLabel: 'PATROL', selected: true },
    { id: 'fr-2', callsign: 'FR-02 BASTION', shipClass: 'frigate', hullFrac: 0.94, orderLabel: 'PATROL', selected: true },
    { id: 'in-1', callsign: 'SQ-ALPHA 1', shipClass: 'interceptor', hullFrac: 1.0, orderLabel: 'PATROL', selected: true },
    { id: 'in-2', callsign: 'SQ-ALPHA 2', shipClass: 'interceptor', hullFrac: 0.72, orderLabel: 'PATROL', selected: true },
    { id: 'in-3', callsign: 'SQ-ALPHA 3', shipClass: 'interceptor', hullFrac: 0.91, orderLabel: 'DOCKED', selected: false, docked: true },
    { id: 'hv-1', callsign: 'HV-02 KILN', shipClass: 'harvester', hullFrac: 0.91, orderLabel: 'MINING', selected: true },
  ],
  contacts: [
    { id: 'star-0', name: 'KADESH PRIMARY', kind: 'star', distText: '1.42 AU', meta: 'G2V YELLOW DWARF' },
    { id: 'pl-4', name: 'KHARA-IV', kind: 'planet', distText: '42,000 km', meta: 'RINGED GAS GIANT' },
    { id: 'cm-1', name: 'C/88-VESPERS', kind: 'comet', distText: '0.38 AU', meta: 'ECCENTRIC VOL/EXO' },
    { id: 'peer-1', name: 'LIDAR CONTACT [FRIG]', kind: 'peer', distText: '185 km', meta: 'WIREFRAME · T-04s' },
  ],
  plans: [
    { id: 'pl-a', shipCallsign: 'FR-01 AEGIS', kind: 'patrol', etaText: '00:44', distText: '18.4 km' },
    { id: 'pl-b', shipCallsign: 'HV-02 KILN', kind: 'mine', etaText: '00:19', distText: '6.2 km' },
  ],
  alerts: [
    {
      id: 'al-init-1',
      tag: 'JUMP-IN TRANSIENT',
      detail: 'SIG 64% · ~210 km · CLICK TO SNAP',
      severity: 'ew',
      ageSec: 3,
    },
  ],
};

// Action log for dev harness
const logEl = document.getElementById('dev-log') as HTMLDivElement;
function logAction(msg: string): void {
  const line = document.createElement('div');
  const ts = new Date().toLocaleTimeString([], { hour12: false, minute: '2-digit', second: '2-digit' });
  line.textContent = `[${ts}] ${msg}`;
  logEl.prepend(line);
  while (logEl.children.length > 30) logEl.lastChild?.remove();
}

const actions: HudActions = {
  onFocusTier(tier) {
    state.focusTier = tier;
    state.sensorsActive = tier === 'sector';
    logAction(`focusTier -> ${tier}`);
    hud.render(state);
  },
  onToggleSensors() {
    state.sensorsActive = !state.sensorsActive;
    state.focusTier = state.sensorsActive ? 'sector' : 'fleet';
    logAction(`sensors -> ${state.sensorsActive ? 'ON' : 'OFF'}`);
    hud.render(state);
  },
  onCycleBarsMode() {
    const order: StatusBarsMode[] = ['selected', 'always', 'off'];
    state.barsMode = order[(order.indexOf(state.barsMode) + 1) % order.length];
    logAction(`barsMode -> ${state.barsMode}`);
    hud.render(state);
  },
  onToggleScanlines() {
    state.scanlinesEnabled = !state.scanlinesEnabled;
    logAction(`scanlines -> ${state.scanlinesEnabled}`);
    hud.render(state);
  },
  onSelectSubgroup(subgroupId) {
    currentSubgroup = subgroupId;
    state.selection = makeSelection(currentPreset, currentSubgroup);
    logAction(`subgroup -> ${subgroupId}`);
    hud.render(state);
  },
  onRecallControlGroup(slot, focus) {
    state.controlGroups.forEach((cg) => (cg.active = cg.slot === slot));
    if (slot === 3) applyPreset('harvester');
    else if (slot === 9) applyPreset('carrier');
    else applyPreset('mixed');
    logAction(`controlGroup ${slot}${focus ? ' (FOCUS)' : ''}`);
  },
  onSelectFleetItem(shipId, allOfClass) {
    state.fleet.forEach((f) => (f.selected = f.id === shipId));
    const picked = state.fleet.find((f) => f.id === shipId);
    if (picked?.shipClass === 'harvester') applyPreset('harvester');
    else if (picked?.shipClass === 'mothership') applyPreset('carrier');
    else applyPreset('mixed');
    logAction(`selectFleet ${shipId}${allOfClass ? ' (ALL CLASS)' : ''}`);
  },
  onFocusContact(contactId) {
    state.focusTier = 'aoi';
    logAction(`focusContact -> ${contactId}`);
    hud.render(state);
  },
  onFocusPlan(planId) {
    logAction(`focusPlan -> ${planId}`);
  },
  onUnitCommand(cmd) {
    if (cmd === 'ping') {
      triggerPing();
      return;
    }
    const modalCmds: UnitCommandId[] = ['move', 'patrol', 'blink'];
    if (modalCmds.includes(cmd)) {
      state.selection.activeCommand = state.selection.activeCommand === cmd ? null : cmd;
    } else {
      state.selection.activeCommand = null;
    }
    logAction(`unitCommand -> ${cmd.toUpperCase()}`);
    hud.render(state);
  },
  onSetFormation(form: FormationKind) {
    state.formation = form;
    logAction(`formation -> ${form.toUpperCase()}`);
    hud.render(state);
  },
  onToggleSyncSpeed() {
    state.syncSpeed = !state.syncSpeed;
    logAction(`syncSpeed -> ${state.syncSpeed ? 'ON' : 'OFF'}`);
    hud.render(state);
  },
  onClickAlert(alertId) {
    const al = state.alerts.find((a) => a.id === alertId);
    logAction(`clickAlert -> ${al?.tag ?? alertId} (SNAP CAM)`);
    state.alerts = state.alerts.filter((a) => a.id !== alertId);
    hud.render(state);
  },
  onDismissAlert(alertId) {
    state.alerts = state.alerts.filter((a) => a.id !== alertId);
    hud.render(state);
  },
  onOpenCic(tab) {
    logAction(`cicDrawer -> ${tab ?? 'CLOSED'}`);
  },
  onStartResearch(nodeId) {
    const node = techState.tree.nodes.find((n) => n.id === nodeId);
    if (!node || !techState.isAvailable(node) || techState.active) return;
    const cost = getCalibratedCost(node);
    if (
      state.resources.vol < cost.volatiles ||
      state.resources.sil < cost.silicates ||
      state.resources.met < cost.metals ||
      state.resources.hvy < cost.heavies ||
      state.resources.exo < cost.exotics
    ) {
      logAction(`insufficient resources for ${node.name}`);
      return;
    }
    state.resources.vol -= cost.volatiles;
    state.resources.sil -= cost.silicates;
    state.resources.met -= cost.metals;
    state.resources.hvy -= cost.heavies;
    state.resources.exo -= cost.exotics;
    techState.active = {
      nodeId: node.id,
      elapsed: 0,
      duration: getCalibratedSeconds(node),
    };
    syncResearchPill();
    logAction(`startResearch -> ${node.name} (${techState.active.duration}s)`);
    hud.render(state);
  },
  onCopyMagnetLink() {
    logAction(`copyMagnetLink -> magnet:?xt=urn:btih:kadesh09`);
  },
  onMenuAction(action) {
    logAction(`menuAction -> ${action}`);
  },
};

const hudRoot = document.getElementById('hud-root') as HTMLDivElement;
const hud = new HudController(hudRoot, actions);

function applyPreset(preset: PresetId): void {
  currentPreset = preset;
  state.selection = makeSelection(preset, currentSubgroup);
  hud.render(state);
}

function triggerPing(): void {
  state.emconActivePing = true;
  if (pingTimeout) window.clearTimeout(pingTimeout);
  pingTimeout = window.setTimeout(() => {
    state.emconActivePing = false;
    hud.render(state);
  }, 4000);
  logAction('ACTIVE LIDAR PING TX (4s)');
  hud.render(state);
}

// Wire Dev Harness Buttons
const devBody = document.getElementById('dev-body') as HTMLDivElement;
document.getElementById('dev-collapse')?.addEventListener('click', (e) => {
  const hidden = devBody.classList.toggle('sd-hidden');
  (e.currentTarget as HTMLButtonElement).textContent = hidden ? '+' : '−';
});

document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const p = btn.dataset.preset as PresetId;
    applyPreset(p);
    logAction(`preset -> ${p}`);
  });
});

document.getElementById('dev-toggle-sensors')?.addEventListener('click', () => actions.onToggleSensors());
document.getElementById('dev-trigger-ping')?.addEventListener('click', () => triggerPing());
document.getElementById('dev-cycle-peers')?.addEventListener('click', () => {
  state.peerCount = state.peerCount === 0 ? 4 : 0;
  logAction(`peers -> ${state.peerCount}`);
  hud.render(state);
});

document.getElementById('dev-toggle-build')?.addEventListener('click', () => {
  state.activeBuild = state.activeBuild
    ? null
    : { label: 'INTERCEPTOR', progress: 0.15, etaText: '00:22' };
  hud.render(state);
});

// Wire Live Tech Tree Dev Controls
const speciesSelect = document.getElementById('dev-species-select') as HTMLSelectElement;
for (const sp of SPECIES_TREES) {
  const opt = document.createElement('option');
  opt.value = sp.speciesId;
  opt.textContent = `${sp.speciesName} (${sp.nodes.length})`;
  speciesSelect.appendChild(opt);
}
speciesSelect.value = techState.speciesId;
speciesSelect.addEventListener('change', () => {
  techState.setSpecies(speciesSelect.value);
  syncResearchPill();
  logAction(`species -> ${techState.tree.speciesName}`);
  hud.render(state);
});

document.getElementById('dev-open-rnd')?.addEventListener('click', () => {
  hud.setCic('tech');
});

document.getElementById('dev-finish-rd')?.addEventListener('click', () => {
  if (!techState.active) {
    logAction('no active research to finish');
    return;
  }
  const done = techState.update(techState.active.duration + 1);
  if (done) {
    syncResearchPill();
    state.alerts.unshift({
      id: `al-${alertSeq++}`,
      tag: 'R&D COMPLETE',
      detail: `${done.name} · NEXT TIER DISCLOSED`,
      severity: 'info',
      ageSec: 0,
    });
    logAction(`completed R&D -> ${done.name}`);
    hud.render(state);
  }
});

document.getElementById('dev-add-res')?.addEventListener('click', () => {
  state.resources.vol += 1000;
  state.resources.sil += 1000;
  state.resources.met += 1000;
  state.resources.hvy += 1000;
  state.resources.exo += 1000;
  logAction('+1000 all 5 cosmic resources');
  hud.render(state);
});

document.getElementById('dev-reset-rd')?.addEventListener('click', () => {
  techState.researched.clear();
  techState.active = null;
  syncResearchPill();
  logAction('reset species tech tree');
  hud.render(state);
});

document.getElementById('dev-push-jump')?.addEventListener('click', () => {
  state.alerts.unshift({
    id: `al-${alertSeq++}`,
    tag: 'JUMP-IN TRANSIENT',
    detail: `SIG ${40 + Math.floor(Math.random() * 55)}% · ~${120 + Math.floor(Math.random() * 400)} km`,
    severity: 'ew',
    ageSec: 0,
  });
  hud.render(state);
});

document.getElementById('dev-push-fire')?.addEventListener('click', () => {
  state.controlGroups[0].underFire = !state.controlGroups[0].underFire;
  state.alerts.unshift({
    id: `al-${alertSeq++}`,
    tag: 'UNIT UNDER FIRE',
    detail: 'SQ-ALPHA 2 · HULL 72% · CLICK TO FOCUS',
    severity: 'danger',
    ageSec: 0,
  });
  hud.render(state);
});

// Subtle animated progress timers for Build / R&D pills
window.setInterval(() => {
  let dirty = false;
  if (state.activeBuild) {
    state.activeBuild.progress += 0.02;
    if (state.activeBuild.progress >= 1) {
      state.activeBuild = null;
      state.alerts.unshift({
        id: `al-${alertSeq++}`,
        tag: 'HULL LAUNCHED',
        detail: 'SQ-BETA 1 READY AT MOTHERSHIP BAY',
        severity: 'info',
        ageSec: 0,
      });
    } else {
      const rem = Math.ceil((1 - state.activeBuild.progress) * 25);
      state.activeBuild.etaText = `00:${String(rem).padStart(2, '0')}`;
    }
    dirty = true;
  }
  if (techState.active) {
    const done = techState.update(0.5);
    if (done) {
      state.alerts.unshift({
        id: `al-${alertSeq++}`,
        tag: 'R&D COMPLETE',
        detail: `${done.name} · NEXT TIER DISCLOSED`,
        severity: 'info',
        ageSec: 0,
      });
      logAction(`completed R&D -> ${done.name}`);
    }
    syncResearchPill();
    dirty = true;
  }
  if (dirty) hud.render(state);
}, 500);

// Initial render
hud.render(state);

// ============================================================================
// Subtle animated deep-space + Sensors grid backdrop so HUD contrast is real
// ============================================================================
const canvas = document.getElementById('dev-space-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const stars = Array.from({ length: 220 }, () => ({
  x: Math.random(),
  y: Math.random(),
  r: Math.random() * 1.3 + 0.3,
  a: Math.random() * 0.65 + 0.2,
}));

function resizeCanvas(): void {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

let t = 0;
function drawBackdrop(): void {
  t += 0.004;
  const w = canvas.width;
  const h = canvas.height;

  // Deep space gradient
  const grad = ctx.createRadialGradient(w * 0.62, h * 0.44, 40, w * 0.5, h * 0.5, Math.max(w, h) * 0.8);
  grad.addColorStop(0, state.sensorsActive ? '#0a1c28' : '#101824');
  grad.addColorStop(0.55, '#070c12');
  grad.addColorStop(1, '#030508');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Stars
  for (const s of stars) {
    ctx.fillStyle = `rgba(210, 232, 248, ${s.a.toFixed(2)})`;
    ctx.fillRect(s.x * w, s.y * h, s.r, s.r);
  }

  // Stylized planet silhouette in center-right
  const px = w * 0.58;
  const py = h * 0.48;
  const pr = Math.min(w, h) * 0.14;
  const pGrad = ctx.createRadialGradient(px - pr * 0.35, py - pr * 0.3, pr * 0.1, px, py, pr);
  pGrad.addColorStop(0, 'rgba(210, 155, 95, 0.45)');
  pGrad.addColorStop(0.55, 'rgba(72, 92, 118, 0.28)');
  pGrad.addColorStop(1, 'rgba(8, 12, 18, 0.05)');
  ctx.fillStyle = pGrad;
  ctx.beginPath();
  ctx.arc(px, py, pr, 0, Math.PI * 2);
  ctx.fill();

  // Sensors grid rings when Sensors Manager is active
  if (state.sensorsActive) {
    ctx.save();
    ctx.strokeStyle = 'rgba(114, 214, 245, 0.16)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      ctx.beginPath();
      ctx.ellipse(w * 0.5, h * 0.52, i * 130, i * 52, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Expanding lidar ping ring visual when active ping is transmitting
  if (state.emconActivePing) {
    const r = ((t * 420) % 340) + 20;
    ctx.save();
    ctx.strokeStyle = `rgba(114, 214, 245, ${(1 - r / 360).toFixed(2)})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.52, r, r * 0.42, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  requestAnimationFrame(drawBackdrop);
}
drawBackdrop();
