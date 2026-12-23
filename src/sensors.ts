import { Vec3d, distVec3d } from './origin.ts';
import { AsteroidData } from './rng.ts';
import { ShipEntity } from './ships.ts';

export type ResolutionTier = 'none' | 'wireframe' | 'optical';

export interface SensorPing {
  id: number;
  origin: Vec3d;
  sourceShipId: string;
  currentRadius: number;
  maxRadius: number;
  speed: number; // m/s expansion speed
  age: number;
  duration: number;
}

export class SensorSystem {
  private nextPingId = 1;
  public pings: SensorPing[] = [];
  /** IDs of asteroids/contacts previously resolved — remain as stale memory wireframes. */
  public seenMemory = new Set<string>();
  /** Current per-asteroid resolution tier. */
  public asteroidTiers = new Map<string, ResolutionTier>();

  public reset(): void {
    this.pings = [];
    this.seenMemory.clear();
    this.asteroidTiers.clear();
  }

  public triggerActivePing(ship: ShipEntity): SensorPing {
    const maxRadius = ship.stats.lidarRange * 3.2;
    const duration = 3.2;
    const ping: SensorPing = {
      id: this.nextPingId++,
      origin: { ...ship.position },
      sourceShipId: ship.id,
      currentRadius: 0,
      maxRadius,
      speed: maxRadius / duration,
      age: 0,
      duration,
    };
    this.pings.push(ping);
    return ping;
  }

  public update(ships: ShipEntity[], asteroids: AsteroidData[], dt: number): void {
    // Advance expanding active pings
    for (let i = this.pings.length - 1; i >= 0; i--) {
      const p = this.pings[i];
      p.age += dt;
      p.currentRadius = Math.min(p.maxRadius, p.currentRadius + p.speed * dt);
      if (p.age >= p.duration) {
        this.pings.splice(i, 1);
      }
    }

    const activeShips = ships.filter((s) => !s.dockedInId);

    // Evaluate resolution tier for each asteroid against friendly optical/lidar envelopes + active pings
    for (const ast of asteroids) {
      let tier: ResolutionTier = this.seenMemory.has(ast.id) ? 'wireframe' : 'none';

      for (const ship of activeShips) {
        const d = distVec3d(ship.position, ast.position);
        if (d <= ship.stats.opticalRange) {
          tier = 'optical';
          this.seenMemory.add(ast.id);
          break;
        }
        if (d <= ship.stats.lidarRange) {
          tier = 'wireframe';
          this.seenMemory.add(ast.id);
        }
      }

      // Check if an expanding active ping wave has swept over this asteroid
      if (tier === 'none') {
        for (const ping of this.pings) {
          const d = distVec3d(ping.origin, ast.position);
          if (d <= ping.currentRadius) {
            tier = 'wireframe';
            this.seenMemory.add(ast.id);
            break;
          }
        }
      }

      this.asteroidTiers.set(ast.id, tier);
    }
  }
}
