import { SpeciesTechState } from '../techEngine.ts';

export type FocusTier = 'galaxy' | 'sector' | 'aoi' | 'fleet';
export type CicTab = 'nav' | 'refit' | 'tech';
export type RailTab = 'fleet' | 'contacts' | 'plans';
export type FormationKind = 'delta' | 'wall' | 'claw' | 'sphere' | 'escort' | 'free';
export type StatusBarsMode = 'selected' | 'always' | 'off';

export type UnitCommandId =
  | 'move'
  | 'patrol'
  | 'orbit'
  | 'blink'
  | 'ping'
  | 'halt'
  | 'dock'
  | 'launch'
  | 'mine';

export type AlertSeverity = 'info' | 'warn' | 'danger' | 'ew';

export interface HudAlert {
  id: string;
  tag: string; // e.g. "JUMP-IN", "UNDER FIRE", "R&D DONE", "LAUNCHED"
  detail: string;
  severity: AlertSeverity;
  ageSec: number;
}

export interface HudResources {
  vol: number;
  sil: number;
  met: number;
  hvy: number;
  exo: number;
}

export interface HudTimerPill {
  label: string;
  progress: number; // 0..1
  etaText: string;
}

export interface HudSubgroup {
  id: string;
  label: string;
  count: number;
  active: boolean;
}

export interface HudSelection {
  totalCount: number;
  title: string; // e.g. "MS-01 VALKYRIE" or "7 UNITS SELECTED"
  subtitle: string; // e.g. "MOTHERSHIP" or "MIXED FLEET · 3 CLASSES"
  velocityText: string;
  orderText: string;
  altitudeText: string;
  hullText: string;
  hullFrac: number; // 0..1
  subgroups: HudSubgroup[];
  /** Unit commands valid for the active subgroup/selection. */
  availableCommands: UnitCommandId[];
  /** Currently active modal order mode (e.g. move disk open). */
  activeCommand: UnitCommandId | null;
  /** Role-specific context hints (e.g. "2/4 DOCKED"). */
  badgeText?: string;
}

export interface HudControlGroup {
  slot: number; // 1..9
  count: number;
  leadClass: string;
  active: boolean;
  underFire?: boolean;
}

export interface HudFleetItem {
  id: string;
  callsign: string;
  shipClass: string;
  hullFrac: number;
  orderLabel: string;
  selected: boolean;
  docked?: boolean;
}

export interface HudContactItem {
  id: string;
  name: string;
  kind: 'star' | 'planet' | 'moon' | 'comet' | 'peer' | 'transient';
  distText: string;
  meta: string;
}

export interface HudPlanItem {
  id: string;
  shipCallsign: string;
  kind: 'move' | 'patrol' | 'orbit' | 'mine';
  etaText: string;
  distText: string;
}

export interface HudSnapshot {
  sectorName: string; // e.g. "KADESH-09 [0,0,0]"
  sectorClass: string; // e.g. "1% STAR SYSTEM · G2V"
  aoiName: string; // e.g. "AOI: KHARA-IV"
  focusTier: FocusTier;
  sensorsActive: boolean;
  emconActivePing: boolean;
  barsMode: StatusBarsMode;
  scanlinesEnabled: boolean;
  bloomEnabled?: boolean;

  resources: HudResources;
  activeBuild: HudTimerPill | null;
  activeResearch: HudTimerPill | null;

  peerCount: number;
  selection: HudSelection;
  formation: FormationKind;
  syncSpeed: boolean;

  controlGroups: HudControlGroup[];
  fleet: HudFleetItem[];
  contacts: HudContactItem[];
  plans: HudPlanItem[];
  alerts: HudAlert[];
  techState?: SpeciesTechState;
}

export interface HudActions {
  // View & Spatial Nav
  onFocusTier: (tier: FocusTier) => void;
  onToggleSensors: () => void;
  onCycleBarsMode: () => void;
  onToggleScanlines: () => void;

  // Selection & Grouping
  onSelectSubgroup: (subgroupId: string) => void;
  onRecallControlGroup: (slot: number, focus: boolean) => void;
  onSelectFleetItem: (shipId: string, selectAllOfClass: boolean) => void;
  onFocusContact: (contactId: string) => void;
  onFocusPlan: (planId: string) => void;

  // Unit Micro
  onUnitCommand: (cmd: UnitCommandId) => void;
  onSetFormation: (form: FormationKind) => void;
  onToggleSyncSpeed: () => void;

  // Alerts
  onClickAlert: (alertId: string) => void;
  onDismissAlert: (alertId: string) => void;

  // Macro & System
  onOpenCic: (tab: CicTab | null) => void;
  onStartResearch: (nodeId: string) => void;
  onCopyMagnetLink: () => void;
  onMenuAction: (
    action:
      | 'new-fleet'
      | 'export-save'
      | 'import-save'
      | 'reset-save'
      | 'toggle-bloom'
      | 'spawn-drones'
      | 'open-help',
  ) => void;
}
