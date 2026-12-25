import { ActiveResearch, BuildJob, ResourcePool, TechId } from './economy.ts';
import { ShipLoadout } from './loadout.ts';
import { ActiveNodeResearch } from './techEngine.ts';
import { CosmicCost } from './techSchema.ts';
import type { ShipClass } from './ships.ts';

export interface SavedShipState {
  id: string;
  callsign: string;
  shipClass: ShipClass;
  hull: number;
  dockedInId: string | null;
  loadout: ShipLoadout;
}

export interface SectorBookmark {
  id: string;
  name: string;
  universeKey: string;
  sx: number;
  sy: number;
  sz: number;
  createdAt: number;
}

export interface NomadicSaveData {
  version: 1;
  savedAt: number;
  universeKey: string;
  sector: [number, number, number];
  resources: ResourcePool;
  cosmic?: CosmicCost;
  speciesId?: string;
  researchedNodes?: string[];
  activeResearch?: ActiveResearch | null;
  activeSpeciesResearch?: ActiveNodeResearch | null;
  techLevels: Record<TechId, number>;
  shipyardDeployed: boolean;
  advancedMoorage?: boolean;
  ships: SavedShipState[];
  buildQueue?: BuildJob[];
  bookmarks: SectorBookmark[];
  visitedSectors?: string[];
}

const DB_NAME = 'sector-drift-db';
const STORE_NAME = 'nomadic_saves';
const SAVE_KEY = 'primary';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveNomadicState(data: NomadicSaveData): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(data, SAVE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[Persistence] IndexedDB save failed:', err);
  }
}

export async function clearNomadicState(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(SAVE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[Persistence] IndexedDB clear failed:', err);
  }
}

export async function loadNomadicState(): Promise<NomadicSaveData | null> {
  try {
    const db = await openDb();
    const result = await new Promise<NomadicSaveData | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(SAVE_KEY);
      req.onsuccess = () => resolve((req.result as NomadicSaveData | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch (err) {
    console.warn('[Persistence] IndexedDB load failed:', err);
    return null;
  }
}

export function encodeSaveString(data: NomadicSaveData): string {
  const json = JSON.stringify(data);
  return btoa(unescape(encodeURIComponent(json)));
}

const TECH_IDS: readonly TechId[] = [
  'propulsion',
  'astrometrics',
  'jumpPhysics',
  'metallurgy',
  'ordnance',
];

/** Coerce an untrusted save value to a finite non-negative number (else fallback). */
function finiteNonNegative(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function normalizeTechLevels(raw: unknown): Record<TechId, number> {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = {} as Record<TechId, number>;
  for (const id of TECH_IDS) out[id] = finiteNonNegative(src[id]);
  return out;
}

function normalizeResourcePool(raw: unknown): ResourcePool {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    ferrite: finiteNonNegative(src.ferrite),
    silicate: finiteNonNegative(src.silicate),
    xenon: finiteNonNegative(src.xenon),
  };
}

function normalizeCosmicCost(raw: unknown): CosmicCost {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    volatiles: finiteNonNegative(src.volatiles),
    silicates: finiteNonNegative(src.silicates),
    metals: finiteNonNegative(src.metals),
    heavies: finiteNonNegative(src.heavies),
    exotics: finiteNonNegative(src.exotics),
  };
}

export function decodeSaveString(raw: string): NomadicSaveData | null {
  try {
    const trimmed = raw.trim();
    const json = trimmed.startsWith('{') ? trimmed : decodeURIComponent(escape(atob(trimmed)));
    const parsed = JSON.parse(json) as NomadicSaveData;
    if (
      !parsed ||
      parsed.version !== 1 ||
      typeof parsed.universeKey !== 'string' ||
      !Array.isArray(parsed.sector) ||
      parsed.sector.length !== 3 ||
      !parsed.resources ||
      !parsed.techLevels
    ) {
      return null;
    }
    // Never let a malformed import propagate NaN/undefined into sim state.
    parsed.techLevels = normalizeTechLevels(parsed.techLevels);
    parsed.resources = normalizeResourcePool(parsed.resources);
    if (parsed.cosmic) parsed.cosmic = normalizeCosmicCost(parsed.cosmic);
    return parsed;
  } catch {
    return null;
  }
}
