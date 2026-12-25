import {
  CicTab,
  FormationKind,
  HudActions,
  HudSnapshot,
  RailTab,
  UnitCommandId,
} from './hudTypes.ts';
import { RndOverlay } from './rndOverlay.ts';

interface CommandSpec {
  id: UnitCommandId;
  key: string;
  label: string;
  roleSpecific?: boolean;
}

const COMMAND_GRID: CommandSpec[] = [
  { id: 'move', key: 'M', label: 'MOVE' },
  { id: 'halt', key: 'H', label: 'HALT' },
  { id: 'patrol', key: 'R', label: 'PATROL' },
  { id: 'orbit', key: 'O', label: 'ORBIT' },
  { id: 'blink', key: 'B', label: 'BLINK' },
  { id: 'ping', key: 'P', label: 'PING' },
  { id: 'dock', key: 'G', label: 'DOCK', roleSpecific: true },
  { id: 'launch', key: 'L', label: 'LAUNCH', roleSpecific: true },
  { id: 'mine', key: 'E', label: 'MINE', roleSpecific: true },
];

const FORMATIONS: FormationKind[] = ['delta', 'wall', 'claw', 'sphere', 'escort', 'free'];

// Gameplay input that must be swallowed while a HUD overlay or the galactic
// map owns the screen, so it never leaks to the world or the tactical camera.
const CAMERA_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);
const UNIT_COMMAND_KEYS = new Set(['KeyM', 'KeyH', 'KeyR', 'KeyO', 'KeyB', 'KeyP', 'KeyG', 'KeyL', 'KeyE']);
// Main-handled world shortcuts that are not unit commands but still leak
// through when the galactic map is focused (isOverlayOpen() is false there).
const WORLD_KEYS = new Set(['KeyU', 'KeyF']);

const CIC_META: Record<CicTab, { title: string; sub: string }> = {
  nav: { title: 'F1 // ASTROMETRICS & SECTOR NAV', sub: 'SHARE KEY == RNG KEY' },
  refit: { title: 'F2 // HANGAR & REFIT BAY', sub: 'BUILD · CLASS BLUEPRINTS · MOORAGE' },
  tech: { title: 'F3 // LOGARITHMIC R&D MATRIX', sub: 'SPECIES TRANCHE TECH TREE' },
};

export interface ExternalCicPanes {
  nav?: HTMLElement;
  refit?: HTMLElement;
}

export class HudController {
  private root: HTMLElement;
  private actions: HudActions;
  private externalPanes: ExternalCicPanes;
  private lastSnapshot: HudSnapshot | null = null;

  // Local UI state
  private railTab: RailTab = 'fleet';
  private railCollapsed = false;
  private activeCic: CicTab | null = null;
  private menuOpen = false;
  private helpOpen = false;
  private formPopoverOpen = false;
  private lastCgTap: { slot: number; time: number } = { slot: -1, time: 0 };

  // Render signatures: skip destructive DOM rebuilds when nothing changed so
  // scroll position, focus and click targets survive the 10 Hz HUD tick.
  private railSig = '';
  private alertSig = '';
  private cgSig = '';
  private selSig = '';
  private cicBodySig = '';

  // Cached DOM references
  private scanlinesEl!: HTMLDivElement;
  private bcGalaxy!: HTMLButtonElement;
  private bcSector!: HTMLButtonElement;
  private bcAoi!: HTMLButtonElement;
  private bcFleet!: HTMLButtonElement;
  private btnSensors!: HTMLButtonElement;
  private emconPill!: HTMLSpanElement;

  private resVol!: HTMLElement;
  private resSil!: HTMLElement;
  private resMet!: HTMLElement;
  private resHvy!: HTMLElement;
  private resExo!: HTMLElement;
  private buildPill!: HTMLButtonElement;
  private researchPill!: HTMLButtonElement;

  private cicBtns!: Record<CicTab, HTMLButtonElement>;
  private peerPill!: HTMLButtonElement;
  private btnMenu!: HTMLButtonElement;

  private leftRail!: HTMLElement;
  private railReopenBtn!: HTMLButtonElement;
  private railTabBtns!: Record<RailTab, HTMLButtonElement>;
  private plansBadge!: HTMLSpanElement;
  private railMetaLeft!: HTMLSpanElement;
  private railMetaRight!: HTMLSpanElement;
  private railList!: HTMLDivElement;

  private alertStack!: HTMLDivElement;
  private cgStrip!: HTMLDivElement;
  private cgChipsWrap!: HTMLDivElement;

  private selCard!: HTMLDivElement;
  private bottomRight!: HTMLDivElement;
  private formBar!: HTMLDivElement;
  private formToggleBtn!: HTMLButtonElement;
  private formPopover!: HTMLDivElement;
  private syncBtn!: HTMLButtonElement;
  private cmdCard!: HTMLDivElement;
  private cmdButtons = new Map<UnitCommandId, HTMLButtonElement>();

  private cicDrawer!: HTMLElement;
  private cicTitle!: HTMLSpanElement;
  private cicSub!: HTMLSpanElement;
  private cicBody!: HTMLDivElement;
  private rndSlot!: HTMLDivElement;
  private rndOverlay!: RndOverlay;

  private menuBackdrop!: HTMLDivElement;
  private menuBarsBtn!: HTMLButtonElement;
  private menuScanlinesBtn!: HTMLButtonElement;
  private menuBloomBtn!: HTMLButtonElement;
  private helpBackdrop!: HTMLDivElement;

  private onKeyDownBound: (e: KeyboardEvent) => void;
  /** Optional hook to cancel a modal world command (e.g. Move Disk) on ESC before opening the System Menu. */
  public onEscapeCancel: (() => boolean) | null = null;

  constructor(root: HTMLElement, actions: HudActions, externalPanes: ExternalCicPanes = {}) {
    this.root = root;
    this.actions = actions;
    this.externalPanes = externalPanes;
    this.mount();
    // Capture phase so the galactic-map Escape is observed before main's
    // bubble-phase handler closes the map and re-renders the snapshot.
    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    window.addEventListener('keydown', this.onKeyDownBound, true);
  }

  public isOverlayOpen(): boolean {
    return this.activeCic !== null || this.menuOpen || this.helpOpen;
  }

  public getActiveCic(): CicTab | null {
    return this.activeCic;
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.onKeyDownBound, true);
    this.root.innerHTML = '';
  }

  public setCic(tab: CicTab | null): void {
    this.activeCic = this.activeCic === tab ? null : tab;
    if (this.activeCic) {
      this.menuOpen = false;
      this.helpOpen = false;
    }
    this.actions.onOpenCic(this.activeCic);
    this.syncOverlays();
  }

  public toggleMenu(force?: boolean): void {
    this.menuOpen = force !== undefined ? force : !this.menuOpen;
    if (this.menuOpen) {
      this.activeCic = null;
      this.helpOpen = false;
      this.actions.onOpenCic(null);
    }
    this.syncOverlays();
  }

  public toggleHelp(force?: boolean): void {
    this.helpOpen = force !== undefined ? force : !this.helpOpen;
    if (this.helpOpen) {
      this.menuOpen = false;
    }
    this.syncOverlays();
  }

  public render(snap: HudSnapshot): void {
    this.lastSnapshot = snap;

    this.scanlinesEl.classList.toggle('sd-hidden', !snap.scanlinesEnabled);

    // 1. Top Bar — Left (Focus Breadcrumb + Sensors + EMCON)
    this.bcSector.textContent = snap.sectorName;
    this.bcAoi.textContent = snap.aoiName;
    this.bcGalaxy.classList.toggle('active', snap.focusTier === 'galaxy');
    this.bcSector.classList.toggle('active', snap.focusTier === 'sector');
    this.bcAoi.classList.toggle('active', snap.focusTier === 'aoi');
    this.bcFleet.classList.toggle('active', snap.focusTier === 'fleet');

    this.btnSensors.classList.toggle('active', snap.sensorsActive);
    this.emconPill.textContent = snap.emconActivePing ? 'PING TX' : 'COLD';
    this.emconPill.classList.toggle('active-ping', snap.emconActivePing);

    // 1. Top Bar — Center (5-Tier Resources + Build/R&D Pills)
    this.resVol.textContent = String(Math.floor(snap.resources.vol));
    this.resSil.textContent = String(Math.floor(snap.resources.sil));
    this.resMet.textContent = String(Math.floor(snap.resources.met));
    this.resHvy.textContent = String(Math.floor(snap.resources.hvy));
    this.resExo.textContent = String(Math.floor(snap.resources.exo));

    this.renderTimerPill(this.buildPill, snap.activeBuild, 'BLD');
    this.renderTimerPill(this.researchPill, snap.activeResearch, 'R&D');

    // 1. Top Bar — Right (Peers)
    this.peerPill.classList.toggle('online', snap.peerCount > 0);
    this.peerPill.innerHTML = `<span class="sd-peer-dot"></span>${snap.peerCount} ${snap.peerCount === 1 ? 'PEER' : 'PEERS'}`;

    // 2. Left Tactical Rail
    this.plansBadge.textContent = String(snap.plans.length);
    this.renderRailList(snap);

    // 3. Clickable Tactical Event Stack
    this.renderAlerts(snap);

    // 4. Persistent Control Groups
    this.renderControlGroups(snap);

    // 5. Zero-State-Aware Selection Panel + Command Card + Formation Bar
    this.renderSelectionAndCommands(snap);

    // 6. Menu live settings labels
    this.menuBarsBtn.textContent = `STATUS BARS [V]: ${snap.barsMode.toUpperCase()}`;
    this.menuScanlinesBtn.textContent = `CRT SCANLINES: ${snap.scanlinesEnabled ? 'ON' : 'OFF'}`;
    this.menuBloomBtn.textContent = `HDR BLOOM: ${snap.bloomEnabled !== false ? 'ON' : 'OFF'}`;

    this.syncOverlays();
  }

  private renderTimerPill(
    btn: HTMLButtonElement,
    pill: { label: string; progress: number; etaText: string } | null,
    prefix: string,
  ): void {
    if (!pill) {
      btn.classList.add('sd-hidden');
      return;
    }
    btn.classList.remove('sd-hidden');
    const pct = Math.max(0, Math.min(100, Math.round(pill.progress * 100)));
    const fill = document.createElement('div');
    fill.className = 'sd-timer-fill';
    fill.style.width = `${pct}%`;
    const span = document.createElement('span');
    span.textContent = `${prefix} ${pill.label} · ${pill.etaText}`;
    btn.replaceChildren(fill, span);
  }

  private renderRailList(snap: HudSnapshot): void {
    // Cheap structural signature: rebuild only when the visible row content
    // actually changes so rail scroll position, focus and click targets survive.
    const sig =
      this.railTab === 'fleet'
        ? `fleet|${snap.sectorClass}|${snap.fleet
            .map(
              (s) =>
                `${s.id}:${s.callsign}:${s.shipClass}:${Math.round(s.hullFrac * 100)}:${s.hullFrac > 0.4}:${s.orderLabel}:${s.selected}:${s.docked ? 1 : 0}`,
            )
            .join(';')}`
        : this.railTab === 'contacts'
          ? `contacts|${snap.contacts.map((c) => `${c.id}:${c.name}:${c.kind}:${c.meta}:${c.distText}`).join(';')}`
          : `plans|${snap.plans.map((p) => `${p.id}:${p.shipCallsign}:${p.kind}:${p.etaText}:${p.distText}`).join(';')}`;
    if (sig === this.railSig) return;
    this.railSig = sig;

    this.railList.replaceChildren();
    if (this.railTab === 'fleet') {
      this.railMetaLeft.textContent = snap.sectorClass;
      this.railMetaRight.textContent = `${snap.fleet.length} UNITS`;
      for (const ship of snap.fleet) {
        const row = document.createElement('div');
        row.className = `sd-list-row${ship.selected ? ' selected' : ''}`;
        const hullPct = Math.round(ship.hullFrac * 100);
        const hullColor = ship.hullFrac > 0.4 ? 'var(--sd-green)' : 'var(--sd-red)';

        const main = document.createElement('div');
        main.className = 'sd-row-main';
        const title = document.createElement('span');
        title.className = 'sd-row-title';
        title.textContent = `${ship.callsign}${ship.docked ? ' [DOCKED]' : ''}`;
        const sub = document.createElement('span');
        sub.className = 'sd-row-sub';
        sub.textContent = `${ship.shipClass.toUpperCase()} · ${ship.orderLabel}`;
        main.append(title, sub);

        const hullMini = document.createElement('div');
        hullMini.className = 'sd-hull-mini';
        const bar = document.createElement('i');
        bar.style.width = `${hullPct}%`;
        bar.style.background = hullColor;
        hullMini.appendChild(bar);

        row.append(main, hullMini);
        row.addEventListener('click', () => this.actions.onSelectFleetItem(ship.id, false));
        row.addEventListener('dblclick', () => this.actions.onSelectFleetItem(ship.id, true));
        this.railList.appendChild(row);
      }
    } else if (this.railTab === 'contacts') {
      this.railMetaLeft.textContent = 'CELESTIAL & SWARM';
      this.railMetaRight.textContent = `${snap.contacts.length} CONTACTS`;
      for (const c of snap.contacts) {
        const row = document.createElement('div');
        row.className = 'sd-list-row';

        const main = document.createElement('div');
        main.className = 'sd-row-main';
        const title = document.createElement('span');
        title.className = 'sd-row-title';
        title.textContent = c.name;
        const sub = document.createElement('span');
        sub.className = 'sd-row-sub';
        sub.textContent = `${c.kind.toUpperCase()} · ${c.meta}`;
        main.append(title, sub);

        const dist = document.createElement('span');
        dist.className = 'sd-dim';
        dist.style.fontSize = '9.5px';
        dist.textContent = c.distText;

        row.append(main, dist);
        row.addEventListener('click', () => this.actions.onFocusContact(c.id));
        this.railList.appendChild(row);
      }
    } else {
      this.railMetaLeft.textContent = 'ACTIVE TRANSITS';
      this.railMetaRight.textContent = `${snap.plans.length} PLANS`;
      if (snap.plans.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'sd-dim';
        empty.style.padding = '10px 6px';
        empty.style.fontSize = '9.5px';
        empty.textContent = 'NO ACTIVE FLIGHT PLANS';
        this.railList.appendChild(empty);
      } else {
        for (const p of snap.plans) {
          const row = document.createElement('div');
          row.className = 'sd-list-row';

          const main = document.createElement('div');
          main.className = 'sd-row-main';
          const title = document.createElement('span');
          title.className = 'sd-row-title';
          title.textContent = p.shipCallsign;
          const sub = document.createElement('span');
          sub.className = 'sd-row-sub';
          sub.textContent = `${p.kind.toUpperCase()} · ${p.distText}`;
          main.append(title, sub);

          const eta = document.createElement('span');
          eta.style.color = 'var(--sd-cyan)';
          eta.style.fontSize = '9.5px';
          eta.style.fontWeight = '700';
          eta.textContent = p.etaText;

          row.append(main, eta);
          row.addEventListener('click', () => this.actions.onFocusPlan(p.id));
          this.railList.appendChild(row);
        }
      }
    }
  }

  private renderAlerts(snap: HudSnapshot): void {
    const visible = snap.alerts.slice(0, 3);
    const sig = visible.map((al) => `${al.id}:${al.tag}:${al.detail}:${al.severity}`).join('|');
    if (sig === this.alertSig) return;
    this.alertSig = sig;

    this.alertStack.replaceChildren();
    for (const al of visible) {
      const item = document.createElement('div');
      item.className = `sd-alert-item ${al.severity}`;

      const main = document.createElement('div');
      main.className = 'sd-row-main';
      const tagEl = document.createElement('span');
      tagEl.className = 'sd-alert-tag';
      tagEl.textContent = al.tag;
      const detailEl = document.createElement('span');
      detailEl.className = 'sd-alert-detail';
      detailEl.textContent = al.detail;
      main.append(tagEl, detailEl);
      item.appendChild(main);

      item.addEventListener('click', () => this.actions.onClickAlert(al.id));

      const dismiss = document.createElement('button');
      dismiss.className = 'sd-alert-dismiss';
      dismiss.textContent = '✕';
      dismiss.title = 'Dismiss alert';
      dismiss.addEventListener('click', (e) => {
        e.stopPropagation();
        this.actions.onDismissAlert(al.id);
      });
      item.appendChild(dismiss);
      this.alertStack.appendChild(item);
    }
  }

  private renderControlGroups(snap: HudSnapshot): void {
    if (snap.controlGroups.length === 0) {
      if (this.cgSig === 'empty') return;
      this.cgSig = 'empty';
      this.cgChipsWrap.innerHTML = '';
      this.cgStrip.classList.add('sd-hidden');
      return;
    }
    const sig = snap.controlGroups
      .map((cg) => `${cg.slot}:${cg.count}:${cg.leadClass}:${cg.active}:${cg.underFire ? 1 : 0}`)
      .join('|');
    if (sig === this.cgSig) return;
    this.cgSig = sig;

    this.cgStrip.classList.remove('sd-hidden');
    this.cgChipsWrap.innerHTML = '';
    for (const cg of snap.controlGroups) {
      const btn = document.createElement('button');
      btn.className = `sd-cg-chip${cg.active ? ' active' : ''}${cg.underFire ? ' under-fire' : ''}`;
      btn.title = `Group ${cg.slot}: ${cg.count}× ${cg.leadClass} (double-click to focus)`;
      btn.innerHTML = `${cg.slot}<span class="sd-cg-count">${cg.count}</span>`;
      btn.addEventListener('click', () => {
        const now = performance.now();
        const isDouble = this.lastCgTap.slot === cg.slot && now - this.lastCgTap.time < 320;
        this.lastCgTap = { slot: cg.slot, time: now };
        this.actions.onRecallControlGroup(cg.slot, isDouble);
      });
      this.cgChipsWrap.appendChild(btn);
    }
  }

  private renderSelectionAndCommands(snap: HudSnapshot): void {
    const sel = snap.selection;

    // Zero-state: collapse command card + formation bar, slim selection hint
    if (sel.totalCount === 0) {
      this.selCard.classList.add('empty');
      this.bottomRight.classList.add('sd-hidden');
      this.formPopoverOpen = false;
      if (this.selSig !== 'empty') {
        this.selSig = 'empty';
        this.selCard.innerHTML = `<span class="sd-empty-hint">NO SELECTION · L-CLICK / DRAG TO SELECT · <b style="color:var(--sd-amber)">SPC</b> SENSORS</span>`;
      }
      return;
    }

    this.selCard.classList.remove('empty');
    this.bottomRight.classList.remove('sd-hidden');

    // Signature of everything rendered into the selection card. Rebuild only
    // when it changes so scroll position, focus and click targets survive.
    const selSig = [
      sel.totalCount,
      sel.title,
      sel.subtitle,
      sel.velocityText,
      sel.orderText,
      sel.altitudeText,
      sel.hullText,
      sel.hullFrac > 0.4 ? 'ok' : 'low',
      sel.badgeText ?? '',
      sel.subgroups.map((sg) => `${sg.id}:${sg.label}:${sg.count}:${sg.active}`).join(';'),
    ].join('|');

    if (selSig !== this.selSig) {
      this.selSig = selSig;

      const frag = document.createDocumentFragment();

      if (sel.subgroups.length > 1) {
        const sgWrap = document.createElement('div');
        sgWrap.className = 'sd-subgroups';
        for (const sg of sel.subgroups) {
          const btn = document.createElement('button');
          btn.className = `sd-sg-tab${sg.active ? ' active' : ''}`;
          btn.textContent = `${sg.label} ×${sg.count}`;
          btn.addEventListener('click', () => this.actions.onSelectSubgroup(sg.id));
          sgWrap.appendChild(btn);
        }
        frag.appendChild(sgWrap);
      }

      const head = document.createElement('div');
      head.className = 'sd-sel-head';
      const titleEl = document.createElement('span');
      titleEl.className = 'sd-sel-title';
      titleEl.textContent = sel.title;
      if (sel.badgeText) {
        const badgeEl = document.createElement('span');
        badgeEl.style.color = 'var(--sd-green)';
        badgeEl.style.fontSize = '9px';
        badgeEl.style.marginLeft = '6px';
        badgeEl.textContent = sel.badgeText;
        titleEl.appendChild(badgeEl);
      }
      const subEl = document.createElement('span');
      subEl.className = 'sd-sel-sub';
      subEl.textContent = sel.subtitle;
      head.append(titleEl, subEl);
      frag.appendChild(head);

      const telemetry = document.createElement('div');
      telemetry.className = 'sd-telemetry';
      const cells: Array<{ label: string; value: string; color?: string }> = [
        { label: 'VEL', value: sel.velocityText },
        { label: 'ORD', value: sel.orderText },
        { label: 'ALT', value: sel.altitudeText },
        {
          label: 'HULL',
          value: sel.hullText,
          color: sel.hullFrac > 0.4 ? 'var(--sd-green)' : 'var(--sd-red)',
        },
      ];
      for (const cell of cells) {
        const cellEl = document.createElement('div');
        cellEl.className = 'sd-telemetry-cell';
        const lbl = document.createElement('span');
        lbl.className = 'sd-dim';
        lbl.textContent = cell.label;
        const val = document.createElement('span');
        if (cell.color) val.style.color = cell.color;
        val.textContent = cell.value;
        cellEl.append(lbl, val);
        telemetry.appendChild(cellEl);
      }
      frag.appendChild(telemetry);

      this.selCard.replaceChildren(frag);
    }

    // Formation bar: only visible for multi-ship selection (>= 2)
    if (sel.totalCount >= 2) {
      this.formBar.classList.remove('sd-hidden');
      this.formToggleBtn.textContent = `FORM: ${snap.formation.toUpperCase()} ▾`;
      this.syncBtn.textContent = `SYNC: ${snap.syncSpeed ? 'ON' : 'OFF'}`;
      this.syncBtn.classList.toggle('active', snap.syncSpeed);
      this.formPopover.classList.toggle('sd-hidden', !this.formPopoverOpen);
      this.formPopover.querySelectorAll<HTMLButtonElement>('[data-form]').forEach((b) => {
        b.classList.toggle('active', b.dataset.form === snap.formation);
      });
    } else {
      this.formBar.classList.add('sd-hidden');
      this.formPopoverOpen = false;
    }

    // 3x3 Context-Gated SC2 Unit Command Card
    const allowed = new Set(sel.availableCommands);
    for (const spec of COMMAND_GRID) {
      const btn = this.cmdButtons.get(spec.id)!;
      const isAvail = allowed.has(spec.id);
      btn.disabled = !isAvail;
      btn.classList.toggle('inactive-slot', !isAvail);
      btn.classList.toggle('active', sel.activeCommand === spec.id);
      btn.classList.toggle('role', Boolean(spec.roleSpecific && isAvail));
    }
  }

  private syncOverlays(): void {
    // CIC tabs highlight
    (Object.keys(this.cicBtns) as CicTab[]).forEach((k) => {
      this.cicBtns[k].classList.toggle('active', this.activeCic === k);
    });

    // CIC drawer visibility (F1/F2) vs Full-Screen R&D Overlay (F3)
    if (this.activeCic === 'tech' && this.lastSnapshot?.techState) {
      this.cicDrawer.classList.add('sd-hidden');
      this.rndSlot.classList.remove('sd-hidden');
      this.rndOverlay.render(this.lastSnapshot.techState, this.lastSnapshot.resources);
    } else if (this.activeCic) {
      this.rndSlot.classList.add('sd-hidden');
      const meta = CIC_META[this.activeCic];
      this.cicTitle.textContent = meta.title;
      this.cicSub.textContent = meta.sub;
      this.renderCicBody(this.activeCic);
      this.cicDrawer.classList.remove('sd-hidden');
    } else {
      this.cicDrawer.classList.add('sd-hidden');
      this.rndSlot.classList.add('sd-hidden');
    }

    this.menuBackdrop.classList.toggle('sd-hidden', !this.menuOpen);
    this.helpBackdrop.classList.toggle('sd-hidden', !this.helpOpen);
    this.btnMenu.classList.toggle('active', this.menuOpen);
  }

  private renderCicBody(tab: CicTab): void {
    const ext = tab === 'nav' ? this.externalPanes.nav : tab === 'refit' ? this.externalPanes.refit : undefined;
    if (ext) {
      // External live panes (F1/F2) own their DOM state. Mount them only once;
      // re-appending here would destroy scroll position, focus and listeners.
      this.cicBody.style.display = 'block';
      ext.classList.remove('hidden', 'sd-hidden');
      if (ext.parentElement !== this.cicBody) {
        this.cicBody.innerHTML = '';
        this.cicBody.appendChild(ext);
      }
      this.cicBodySig = '';
      return;
    }
    this.cicBody.style.display = '';
    if (this.cicBodySig === tab) return;
    this.cicBodySig = tab;
    if (tab === 'nav') {
      this.cicBody.innerHTML = `
        <div class="sd-card">
          <div class="sd-card-title"><span>SECTOR JUMP PLOTTER</span><span class="sd-dim">F1 NAV</span></div>
          <div class="sd-dim" style="line-height:1.5">Deterministic fractal coordinates &amp; BitTorrent sector-per-swarm discovery.</div>
          <div class="sd-menu-row">
            <button class="sd-btn accent" data-cic-act="jump">ENGAGE JUMP</button>
            <button class="sd-btn" data-cic-act="scan">SCAN 1% SYS</button>
            <button class="sd-btn cyan" data-cic-act="magnet">COPY MAGNET</button>
          </div>
        </div>
        <div class="sd-card">
          <div class="sd-card-title"><span>NAV BEACONS</span><span class="sd-dim">BOOKMARKS</span></div>
          <div class="sd-dim">• KADESH-09 [0, 0, 0] — Home Star</div>
          <div class="sd-dim">• KHARA-BELT [2, 0, -1] — Rich HVY/EXO</div>
        </div>
      `;
      this.cicBody.querySelector('[data-cic-act="magnet"]')?.addEventListener('click', () => {
        this.actions.onCopyMagnetLink();
      });
    } else if (tab === 'refit') {
      this.cicBody.innerHTML = `
        <div class="sd-card">
          <div class="sd-card-title"><span>HANGAR BUILD QUEUE</span><span class="sd-dim">MOTHERSHIP BAY</span></div>
          <div class="sd-dim" style="line-height:1.5">Queue Interceptors, Harvesters, and Frigates. Active jobs surface as a green Read+Write pill in the top bar.</div>
        </div>
        <div class="sd-card">
          <div class="sd-card-title"><span>CLASS BLUEPRINT / MOORAGE</span><span class="sd-dim">REFIT LAB</span></div>
          <div class="sd-dim" style="line-height:1.5">Standardized class refits via Mobile Drydock; bespoke hero hulls unlocked via Advanced Moorage.</div>
        </div>
      `;
    } else {
      this.cicBody.innerHTML = `
        <div class="sd-card">
          <div class="sd-card-title"><span>LOGARITHMIC TECH MATRIX</span><span class="sd-dim">F3 R&amp;D</span></div>
          <div class="sd-dim" style="line-height:1.5">Diminishing-returns upgrades across 7 asymmetric species tech trees. Active research surfaces as an amber Read+Write pill in the top bar.</div>
        </div>
      `;
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'SELECT' || activeTag === 'TEXTAREA') return;

    const speciesModal = document.getElementById('species-modal');
    if (speciesModal && !speciesModal.classList.contains('hidden')) return;

    const focusTier = this.lastSnapshot?.focusTier ?? null;
    const overlayActive =
      this.activeCic !== null || this.helpOpen || this.menuOpen || focusTier === 'galaxy';

    if (e.code === 'Escape') {
      // The galactic map owns the screen: let main's own handler close it
      // cleanly instead of toggling the Menu here as well.
      if (focusTier === 'galaxy' && !this.helpOpen && this.activeCic === null && !this.menuOpen) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (this.helpOpen) this.toggleHelp(false);
      else if (this.activeCic) this.setCic(null);
      else if (this.menuOpen) this.toggleMenu(false);
      else if (this.onEscapeCancel?.()) {
        // Canceled active modal unit command (e.g. Move Disk)
      } else this.toggleMenu();
      return;
    }

    if (this.menuOpen) {
      this.swallowGameplayKey(e);
      return;
    }

    if (e.code === 'F1') {
      e.preventDefault();
      this.setCic('nav');
    } else if (e.code === 'F2') {
      e.preventDefault();
      this.setCic('refit');
    } else if (e.code === 'F3') {
      e.preventDefault();
      this.setCic('tech');
    } else if (e.key === '?') {
      this.toggleHelp();
    } else if (overlayActive) {
      // CIC / Help / Galactic Map owns gameplay input: swallow unit, camera,
      // Space and Digit hotkeys so they cannot fire underneath the overlay.
      this.swallowGameplayKey(e);
    } else if (e.code === 'Space') {
      e.preventDefault();
      this.actions.onToggleSensors();
    } else if (e.code === 'Backspace') {
      e.preventDefault();
      const cur = this.lastSnapshot?.focusTier ?? 'fleet';
      this.actions.onFocusTier(cur === 'fleet' ? 'aoi' : cur === 'aoi' ? 'sector' : 'galaxy');
    } else if (e.code === 'KeyV') {
      this.actions.onCycleBarsMode();
    } else if (e.code === 'Tab' && this.lastSnapshot && this.lastSnapshot.selection.subgroups.length > 1) {
      e.preventDefault();
      const sgs = this.lastSnapshot.selection.subgroups;
      const idx = sgs.findIndex((s) => s.active);
      const next = sgs[(idx + 1) % sgs.length];
      this.actions.onSelectSubgroup(next.id);
    } else if (e.code.startsWith('Digit') && !e.ctrlKey && !e.metaKey) {
      const slot = Number(e.code.replace('Digit', ''));
      if (slot >= 1 && slot <= 9) {
        const now = performance.now();
        const isDouble = this.lastCgTap.slot === slot && now - this.lastCgTap.time < 320;
        this.lastCgTap = { slot, time: now };
        this.actions.onRecallControlGroup(slot, isDouble);
      }
    } else {
      const keyMap: Record<string, UnitCommandId> = {
        KeyM: 'move',
        KeyH: 'halt',
        KeyR: 'patrol',
        KeyO: 'orbit',
        KeyB: 'blink',
        KeyP: 'ping',
        KeyG: 'dock',
        KeyL: 'launch',
        KeyE: 'mine',
      };
      const cmd = keyMap[e.code];
      if (cmd && this.lastSnapshot?.selection.availableCommands.includes(cmd)) {
        this.actions.onUnitCommand(cmd);
      }
    }
  }

  /**
   * Consume gameplay keys (unit commands, camera pan, Space, Digit groups)
   * while a HUD overlay or the galactic map owns input. Called during the
   * capture phase so the key never reaches the world or the tactical camera.
   */
  private swallowGameplayKey(e: KeyboardEvent): void {
    const isCamera = CAMERA_KEYS.has(e.code);
    const isGameplay =
      e.code === 'Space' ||
      e.code === 'Backspace' ||
      e.code === 'Tab' ||
      e.code === 'KeyV' ||
      e.code.startsWith('Digit') ||
      isCamera ||
      UNIT_COMMAND_KEYS.has(e.code) ||
      WORLD_KEYS.has(e.code);
    if (!isGameplay) return;
    e.stopPropagation();
    if (isCamera || e.code === 'Space' || e.code === 'Backspace') {
      e.preventDefault();
    }
  }

  private mount(): void {
    this.root.innerHTML = `
      <div class="sd-scanlines" id="sd-scanlines"></div>

      <!-- 1. SLIM 3-ZONE TOP BAR -->
      <header class="sd-top-bar sd-panel">
        <div class="sd-top-left">
          <nav class="sd-breadcrumbs" aria-label="Focus Hierarchy">
            <button class="sd-bc" id="sd-bc-galaxy" title="Open 3D Galactic Star Neighborhood Map">GALAXY</button>
            <span class="sd-dim">▸</span>
            <button class="sd-bc" id="sd-bc-sector">KADESH-09 [0,0,0]</button>
            <span class="sd-dim">▸</span>
            <button class="sd-bc" id="sd-bc-aoi">AOI</button>
            <span class="sd-dim">▸</span>
            <button class="sd-bc active" id="sd-bc-fleet">FLEET</button>
          </nav>
          <span class="sd-sep">|</span>
          <button class="sd-btn sd-sensors-btn" id="sd-btn-sensors" title="Toggle Sensors Manager [Space]">
            <span class="sd-k">SPC</span>SENSORS
          </button>
          <span class="sd-emcon-pill" id="sd-emcon" title="Emission Control state: COLD (passive) vs PING TX (active lidar)">COLD</span>
        </div>

        <div class="sd-top-center">
          <div class="sd-res-strip" title="5-Tier Cosmic Resources: Volatiles / Silicates / Metals / Heavies / Exotics">
            <span class="sd-res-item" title="Volatiles (VOL)"><i class="sd-res-dot" style="background:#50f0d8"></i><span class="sd-res-val" id="sd-res-vol">0</span></span>
            <span class="sd-res-item" title="Silicates (SIL)"><i class="sd-res-dot" style="background:#72d6f5"></i><span class="sd-res-val" id="sd-res-sil">0</span></span>
            <span class="sd-res-item" title="Metals (MET)"><i class="sd-res-dot" style="background:#c9985a"></i><span class="sd-res-val" id="sd-res-met">0</span></span>
            <span class="sd-res-item" title="Heavies (HVY)"><i class="sd-res-dot" style="background:#f06050"></i><span class="sd-res-val" id="sd-res-hvy">0</span></span>
            <span class="sd-res-item" title="Exotics (EXO)"><i class="sd-res-dot" style="background:#c59bff"></i><span class="sd-res-val" id="sd-res-exo">0</span></span>
          </div>
          <button class="sd-timer-pill build sd-hidden" id="sd-pill-build" title="Active Hangar construction — click to open F2 REFIT"></button>
          <button class="sd-timer-pill sd-hidden" id="sd-pill-rd" title="Active R&D — click to open F3 R&D"></button>
        </div>

        <div class="sd-top-right">
          <div class="sd-cic-group">
            <button class="sd-btn" id="sd-cic-nav"><span class="sd-k">F1</span>NAV</button>
            <button class="sd-btn" id="sd-cic-refit"><span class="sd-k">F2</span>REFIT</button>
            <button class="sd-btn" id="sd-cic-tech"><span class="sd-k">F3</span>R&amp;D</button>
          </div>
          <span class="sd-sep">|</span>
          <button class="sd-peer-pill" id="sd-peer-pill" title="BitTorrent WebRTC sector peers — click to copy magnet link"></button>
          <button class="sd-btn" id="sd-btn-menu" title="Main Menu [ESC]">MENU</button>
        </div>
      </header>

      <!-- 2. COLLAPSIBLE LEFT TACTICAL RAIL -->
      <button class="sd-btn sd-panel sd-rail-reopen sd-hidden" id="sd-rail-reopen" title="Expand Tactical Rail">▸ RAIL</button>
      <aside class="sd-left-rail sd-panel" id="sd-left-rail">
        <div class="sd-rail-header">
          <div class="sd-rail-tabs">
            <button class="sd-rail-tab active" id="sd-tab-fleet">FLEET</button>
            <button class="sd-rail-tab" id="sd-tab-contacts">CONTACTS</button>
            <button class="sd-rail-tab" id="sd-tab-plans">PLANS<span class="sd-badge" id="sd-plans-badge">0</span></button>
          </div>
          <button class="sd-btn" id="sd-rail-collapse" style="padding:2px 6px" title="Collapse Tactical Rail">◂</button>
        </div>
        <div class="sd-rail-meta">
          <span id="sd-rail-meta-l">--</span>
          <span id="sd-rail-meta-r">--</span>
        </div>
        <div class="sd-rail-list" id="sd-rail-list"></div>
      </aside>

      <!-- 3. CLICKABLE TACTICAL EVENT STACK -->
      <div class="sd-alert-stack" id="sd-alert-stack"></div>

      <!-- 4A. BOTTOM-LEFT: PERSISTENT CONTROL GROUPS + SELECTION CARD -->
      <div class="sd-bottom-left">
        <div class="sd-cg-strip sd-panel sd-hidden" id="sd-cg-strip">
          <span class="sd-cg-label">GRP</span>
          <div id="sd-cg-chips" style="display:flex;gap:4px"></div>
        </div>
        <div class="sd-selection-card sd-panel empty" id="sd-sel-card"></div>
      </div>

      <!-- 4B. BOTTOM-RIGHT: COMPACT FORMATION BAR + 3x3 SC2 COMMAND CARD -->
      <div class="sd-bottom-right sd-hidden" id="sd-bottom-right">
        <div class="sd-formation-bar sd-panel sd-hidden" id="sd-form-bar">
          <button class="sd-btn" id="sd-form-toggle">FORM: DELTA ▾</button>
          <button class="sd-btn active" id="sd-sync-btn" title="Throttle faster ships to match slowest unit in formation">SYNC: ON</button>
          <div class="sd-form-popover sd-panel sd-hidden" id="sd-form-popover"></div>
        </div>
        <div class="sd-cmd-card sd-panel" id="sd-cmd-card"></div>
      </div>

      <!-- 5. CIC WORKSTATION DRAWER (F1 - F3) -->
      <section class="sd-cic-drawer sd-panel sd-hidden" id="sd-cic-drawer">
        <div class="sd-drawer-head">
          <div>
            <span class="sd-drawer-title" id="sd-cic-title">CIC</span>
            <span class="sd-dim" id="sd-cic-sub" style="margin-left:8px;font-size:9.5px"></span>
          </div>
          <button class="sd-btn" id="sd-cic-close">CLOSE [ESC]</button>
        </div>
        <div class="sd-drawer-body" id="sd-cic-body"></div>
      </section>

      <!-- 5B. FULL-SCREEN R&D TECH TREE OVERLAY (F3) -->
      <div id="sd-rnd-slot" class="sd-rnd-slot sd-hidden"></div>

      <!-- 6. MAIN MENU MODAL [ESC] -->
      <div class="sd-modal-backdrop sd-hidden" id="sd-menu-backdrop">
        <div class="sd-menu-card sd-panel">
          <div class="sd-drawer-head" style="padding:0 0 8px 0">
            <span class="sd-drawer-title">SECTOR DRIFT // SYSTEM MENU</span>
            <button class="sd-btn" id="sd-menu-close">ESC</button>
          </div>
          <button class="sd-btn accent" id="sd-menu-resume">RESUME COMMAND</button>

          <div class="sd-menu-section">
            <span class="sd-menu-label">NOMADIC FLEET &amp; PERSISTENCE</span>
            <div class="sd-menu-row">
              <button class="sd-btn" id="sd-menu-export">EXPORT SAVE</button>
              <button class="sd-btn" id="sd-menu-import">IMPORT SAVE</button>
            </div>
            <div class="sd-menu-row">
              <button class="sd-btn" id="sd-menu-new">CHANGE SPECIES</button>
              <button class="sd-btn danger" id="sd-menu-reset">RESET SAVE</button>
            </div>
          </div>

          <div class="sd-menu-section">
            <span class="sd-menu-label">SECTOR &amp; DISPLAY</span>
            <button class="sd-btn cyan" id="sd-menu-magnet">COPY SECTOR MAGNET LINK</button>
            <button class="sd-btn" id="sd-menu-bars">STATUS BARS [V]: SELECTED</button>
            <button class="sd-btn" id="sd-menu-scanlines">CRT SCANLINES: ON</button>
            <button class="sd-btn" id="sd-menu-bloom">HDR BLOOM: ON</button>
            <button class="sd-btn" id="sd-menu-help">FLIGHT &amp; CIC KEYBINDS [?]</button>
          </div>

          <div class="sd-menu-section">
            <span class="sd-menu-label">TACTICAL SANDBOX</span>
            <button class="sd-btn" id="sd-menu-drones">SPAWN ROGUE DRONES</button>
          </div>
        </div>
      </div>

      <!-- 7. KEYBINDS OVERLAY [?] -->
      <div class="sd-modal-backdrop sd-hidden" id="sd-help-backdrop">
        <div class="sd-help-card sd-panel">
          <div class="sd-drawer-head" style="padding:0 0 8px 0">
            <span class="sd-drawer-title">FLIGHT &amp; CIC KEYBINDS</span>
            <button class="sd-btn" id="sd-help-close">CLOSE</button>
          </div>
          <div class="sd-help-grid">
            <div><kbd>WASD</kbd> Pan Camera</div>
            <div><kbd>L-DRAG</kbd> Box Select</div>
            <div><kbd>2x CLICK</kbd> Select Class</div>
            <div><kbd>R-DRAG</kbd> Orbit Camera</div>
            <div><kbd>SCROLL</kbd> Exp Zoom</div>
            <div><kbd>R-CLICK</kbd> Quick Move / Mine / Orbit</div>
            <div><kbd>M</kbd> Move Disk (+<kbd>SHIFT</kbd> Alt)</div>
            <div><kbd>H</kbd> Halt Fleet</div>
            <div><kbd>R</kbd> Patrol Loop</div>
            <div><kbd>O</kbd> Auto-Orbit</div>
            <div><kbd>B</kbd> Blink / Jump Envelope</div>
            <div><kbd>P</kbd> Active Lidar Ping</div>
            <div><kbd>G</kbd> / <kbd>L</kbd> Dock / Launch</div>
            <div><kbd>E</kbd> Mine Asteroid</div>
            <div><kbd>F</kbd> Focus Selection</div>
            <div><kbd>U</kbd> Refit Bay (F2)</div>
            <div><kbd>TAB</kbd> Cycle Subgroup</div>
            <div><kbd>1–9</kbd> Recall Control Group</div>
            <div><kbd>CTRL+1–9</kbd> Assign Control Group</div>
            <div><kbd>SPC</kbd> Sensors Manager</div>
            <div><kbd>BKSP</kbd> Focus Up: AOI → Sector → Galaxy Map</div>
            <div><kbd>F1–F3</kbd> CIC Workstations</div>
            <div><kbd>ESC</kbd> System Menu / Close</div>
          </div>
        </div>
      </div>
    `;

    // Bind cached DOM nodes
    const q = <T extends HTMLElement>(sel: string) => this.root.querySelector(sel) as T;
    this.scanlinesEl = q('#sd-scanlines');
    this.bcGalaxy = q('#sd-bc-galaxy');
    this.bcSector = q('#sd-bc-sector');
    this.bcAoi = q('#sd-bc-aoi');
    this.bcFleet = q('#sd-bc-fleet');
    this.btnSensors = q('#sd-btn-sensors');
    this.emconPill = q('#sd-emcon');

    this.resVol = q('#sd-res-vol');
    this.resSil = q('#sd-res-sil');
    this.resMet = q('#sd-res-met');
    this.resHvy = q('#sd-res-hvy');
    this.resExo = q('#sd-res-exo');
    this.buildPill = q('#sd-pill-build');
    this.researchPill = q('#sd-pill-rd');

    this.cicBtns = {
      nav: q('#sd-cic-nav'),
      refit: q('#sd-cic-refit'),
      tech: q('#sd-cic-tech'),
    };
    this.peerPill = q('#sd-peer-pill');
    this.btnMenu = q('#sd-btn-menu');

    this.leftRail = q('#sd-left-rail');
    this.railReopenBtn = q('#sd-rail-reopen');
    this.railTabBtns = {
      fleet: q('#sd-tab-fleet'),
      contacts: q('#sd-tab-contacts'),
      plans: q('#sd-tab-plans'),
    };
    this.plansBadge = q('#sd-plans-badge');
    this.railMetaLeft = q('#sd-rail-meta-l');
    this.railMetaRight = q('#sd-rail-meta-r');
    this.railList = q('#sd-rail-list');

    this.alertStack = q('#sd-alert-stack');
    this.cgStrip = q('#sd-cg-strip');
    this.cgChipsWrap = q('#sd-cg-chips');

    this.selCard = q('#sd-sel-card');
    this.bottomRight = q('#sd-bottom-right');
    this.formBar = q('#sd-form-bar');
    this.formToggleBtn = q('#sd-form-toggle');
    this.formPopover = q('#sd-form-popover');
    this.syncBtn = q('#sd-sync-btn');
    this.cmdCard = q('#sd-cmd-card');

    this.cicDrawer = q('#sd-cic-drawer');
    this.cicTitle = q('#sd-cic-title');
    this.cicSub = q('#sd-cic-sub');
    this.cicBody = q('#sd-cic-body');
    this.rndSlot = q('#sd-rnd-slot');
    this.rndOverlay = new RndOverlay(this.rndSlot, {
      onStartResearch: (nodeId) => this.actions.onStartResearch(nodeId),
      onClose: () => this.setCic(null),
    });

    this.menuBackdrop = q('#sd-menu-backdrop');
    this.menuBarsBtn = q('#sd-menu-bars');
    this.menuScanlinesBtn = q('#sd-menu-scanlines');
    this.menuBloomBtn = q('#sd-menu-bloom');
    this.helpBackdrop = q('#sd-help-backdrop');

    // Build Formation Popover buttons
    for (const form of FORMATIONS) {
      const btn = document.createElement('button');
      btn.className = 'sd-btn';
      btn.dataset.form = form;
      btn.textContent = form.toUpperCase();
      btn.addEventListener('click', () => {
        this.formPopoverOpen = false;
        this.formPopover.classList.add('sd-hidden');
        this.actions.onSetFormation(form);
      });
      this.formPopover.appendChild(btn);
    }

    // Build 3x3 SC2 Unit Command Card
    for (const spec of COMMAND_GRID) {
      const btn = document.createElement('button');
      btn.className = 'sd-cmd-cell';
      btn.innerHTML = `<span class="sd-cmd-key">${spec.key}</span><span class="sd-cmd-label">${spec.label}</span>`;
      btn.addEventListener('click', () => this.actions.onUnitCommand(spec.id));
      this.cmdButtons.set(spec.id, btn);
      this.cmdCard.appendChild(btn);
    }

    // Wire events
    this.bcGalaxy.addEventListener('click', () => this.actions.onFocusTier('galaxy'));
    this.bcSector.addEventListener('click', () => this.actions.onFocusTier('sector'));
    this.bcAoi.addEventListener('click', () => this.actions.onFocusTier('aoi'));
    this.bcFleet.addEventListener('click', () => this.actions.onFocusTier('fleet'));
    this.btnSensors.addEventListener('click', () => this.actions.onToggleSensors());

    this.buildPill.addEventListener('click', () => this.setCic('refit'));
    this.researchPill.addEventListener('click', () => this.setCic('tech'));
    this.cicBtns.nav.addEventListener('click', () => this.setCic('nav'));
    this.cicBtns.refit.addEventListener('click', () => this.setCic('refit'));
    this.cicBtns.tech.addEventListener('click', () => this.setCic('tech'));
    this.peerPill.addEventListener('click', () => this.actions.onCopyMagnetLink());
    this.btnMenu.addEventListener('click', () => this.toggleMenu());

    (Object.keys(this.railTabBtns) as RailTab[]).forEach((tab) => {
      this.railTabBtns[tab].addEventListener('click', () => {
        this.railTab = tab;
        (Object.keys(this.railTabBtns) as RailTab[]).forEach((k) => {
          this.railTabBtns[k].classList.toggle('active', k === tab);
        });
        if (this.lastSnapshot) this.renderRailList(this.lastSnapshot);
      });
    });

    q('#sd-rail-collapse').addEventListener('click', () => {
      this.railCollapsed = true;
      this.leftRail.classList.add('collapsed');
      this.railReopenBtn.classList.remove('sd-hidden');
    });
    this.railReopenBtn.addEventListener('click', () => {
      this.railCollapsed = false;
      this.leftRail.classList.remove('collapsed');
      this.railReopenBtn.classList.add('sd-hidden');
    });

    this.formToggleBtn.addEventListener('click', () => {
      this.formPopoverOpen = !this.formPopoverOpen;
      this.formPopover.classList.toggle('sd-hidden', !this.formPopoverOpen);
    });
    this.syncBtn.addEventListener('click', () => this.actions.onToggleSyncSpeed());

    q('#sd-cic-close').addEventListener('click', () => this.setCic(null));
    q('#sd-menu-close').addEventListener('click', () => this.toggleMenu(false));
    q('#sd-menu-resume').addEventListener('click', () => this.toggleMenu(false));
    this.menuBackdrop.addEventListener('click', (e) => {
      if (e.target === this.menuBackdrop) this.toggleMenu(false);
    });

    q('#sd-menu-export').addEventListener('click', () => this.actions.onMenuAction('export-save'));
    q('#sd-menu-import').addEventListener('click', () => this.actions.onMenuAction('import-save'));
    q('#sd-menu-new').addEventListener('click', () => this.actions.onMenuAction('new-fleet'));
    q('#sd-menu-reset').addEventListener('click', () => this.actions.onMenuAction('reset-save'));
    q('#sd-menu-magnet').addEventListener('click', () => this.actions.onCopyMagnetLink());
    this.menuBarsBtn.addEventListener('click', () => this.actions.onCycleBarsMode());
    this.menuScanlinesBtn.addEventListener('click', () => this.actions.onToggleScanlines());
    this.menuBloomBtn.addEventListener('click', () => this.actions.onMenuAction('toggle-bloom'));
    q('#sd-menu-help').addEventListener('click', () => {
      this.toggleHelp(true);
      this.actions.onMenuAction('open-help');
    });
    q('#sd-menu-drones').addEventListener('click', () => this.actions.onMenuAction('spawn-drones'));

    q('#sd-help-close').addEventListener('click', () => this.toggleHelp(false));
    this.helpBackdrop.addEventListener('click', (e) => {
      if (e.target === this.helpBackdrop) this.toggleHelp(false);
    });
  }
}
