import * as THREE from 'three';
import { TacticalCamera } from './camera.ts';
import { Vec3d, distVec3d, formatDist, vec3d, worldToRender } from './origin.ts';
import { JumpTransient, RemoteShipEntity } from './network.ts';
import { AsteroidData, CelestialBodyData, computeOrbitalPosition } from './rng.ts';
import { SensorSystem } from './sensors.ts';
import {
  BLINK_COOLDOWN_SEC,
  BeamVisual,
  HostileDrone,
  ShipEntity,
  estimateTravelSeconds,
  getBlinkEnvelopeReport,
} from './ships.ts';

export type StatusBarsMode = 'always' | 'selected' | 'off';

export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00';
  const s = Math.ceil(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export interface MoveDiskState {
  active: boolean;
  mode: 'move' | 'blink' | 'patrol';
  anchor: Vec3d; // fleet centroid
  planePos: Vec3d; // XZ point on anchor's horizontal plane
  altitudeOffset: number; // Y offset controlled via Shift + vertical mouse
  adjustingAltitude: boolean;
}

export interface BoxSelectState {
  active: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ProjectedHit {
  kind: 'ship' | 'body';
  id: string;
  sx: number;
  sy: number;
  distSq: number;
}

const _proj = new THREE.Vector3();

/** Project a 64-bit world position into 2D canvas pixel coordinates. Returns null if behind camera. */
export function projectWorldToScreen(
  world: Vec3d,
  cam: TacticalCamera,
  width: number,
  height: number,
): { x: number; y: number; behind: boolean } {
  worldToRender(world, cam.focus, _proj);
  _proj.project(cam.camera);
  const behind = _proj.z > 1.0;
  return {
    x: (_proj.x * 0.5 + 0.5) * width,
    y: (-_proj.y * 0.5 + 0.5) * height,
    behind,
  };
}

function formatOre(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(0)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function renderTacticalHud(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cam: TacticalCamera,
  ships: ShipEntity[],
  bodies: CelestialBodyData[],
  asteroids: AsteroidData[],
  moveDisk: MoveDiskState,
  boxSelect: BoxSelectState,
  hoveredBodyId: string | null,
  barsMode: StatusBarsMode,
  sensors: SensorSystem,
  remoteShips: Iterable<RemoteShipEntity>,
  jumpTransients: JumpTransient[],
  drones: HostileDrone[],
  beams: BeamVisual[],
  hoveredAsteroidId: string | null = null,
): void {
  ctx.clearRect(0, 0, width, height);

  const inSensors = cam.sensorsMode || cam.distance > 1.8e6;

  // 1. Subtle Sensors Manager ecliptic range rings centered on star / origin
  if (inSensors) {
    drawSensorsGrid(ctx, width, height, cam, bodies);
  }

  // 2. Orbital rings for planets & moons (always faint, brighter in Sensors mode)
  drawOrbitalPaths(ctx, width, height, cam, bodies, inSensors);

  // 2b. Expanding Active Sensor Ping rings
  for (const ping of sensors.pings) {
    const fade = Math.max(0, 1 - ping.age / ping.duration);
    ctx.save();
    ctx.strokeStyle = `rgba(114, 214, 245, ${(fade * 0.72).toFixed(3)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    let penDown = false;
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      const pt = vec3d(
        ping.origin.x + Math.cos(a) * ping.currentRadius,
        ping.origin.y,
        ping.origin.z + Math.sin(a) * ping.currentRadius,
      );
      const s = projectWorldToScreen(pt, cam, width, height);
      if (s.behind) {
        penDown = false;
        continue;
      }
      if (!penDown) {
        ctx.moveTo(s.x, s.y);
        penDown = true;
      } else {
        ctx.lineTo(s.x, s.y);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  // 3. Asteroid / Moonlet / Planetoid sensor blips + Hover Geological Readout
  const canMineSel = ships.some(
    (s) => s.selected && !s.dockedInId && (s.shipClass === 'harvester' || s.loadout.weapon === 'wpn-mining'),
  );
  for (const ast of asteroids) {
    if (ast.oreRemaining <= 0.5) continue;
    const tier = sensors.asteroidTiers.get(ast.id) ?? 'none';
    const isHovered = hoveredAsteroidId === ast.id;
    const isMajor = ast.scaleClass === 'moonlet' || ast.scaleClass === 'planetoid';
    if (tier === 'none' && !isHovered && !isMajor) continue;

    const p = projectWorldToScreen(ast.position, cam, width, height);
    if (p.behind || p.x < -30 || p.x > width + 30 || p.y < -30 || p.y > height + 30) continue;

    if (isHovered) {
      ctx.save();
      ctx.strokeStyle = '#f0a848';
      ctx.lineWidth = 1.4;
      const d = isMajor ? 11 : 8;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - d);
      ctx.lineTo(p.x + d, p.y);
      ctx.lineTo(p.x, p.y + d);
      ctx.lineTo(p.x - d, p.y);
      ctx.closePath();
      ctx.stroke();

      const resLabel = ast.resourceType.toUpperCase();
      const richLabel = ast.richness.toUpperCase();
      const scaleLabel = ast.scaleClass.toUpperCase();
      const line1 = `${ast.id} · ${richLabel} ${resLabel}`;
      const line2 = `${scaleLabel} (R ${formatDist(ast.radius)}) · ${formatOre(ast.oreRemaining)} ORE${canMineSel ? ' · [R-CLK: MINE]' : ''}`;
      ctx.font = '600 10px "JetBrains Mono", monospace';
      const wBox = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 14;
      const bx = p.x + d + 6;
      const by = p.y - 16;
      ctx.fillStyle = 'rgba(6, 12, 18, 0.86)';
      ctx.fillRect(bx, by, wBox, 30);
      ctx.strokeStyle = 'rgba(240, 168, 72, 0.55)';
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, wBox, 30);
      ctx.fillStyle = '#ffd699';
      ctx.fillText(line1, bx + 7, by + 12);
      ctx.fillStyle = '#8ecbe2';
      ctx.font = '500 9.5px "JetBrains Mono", monospace';
      ctx.fillText(line2, bx + 7, by + 24);
      ctx.restore();
    } else if (isMajor && cam.distance < 1.2e7) {
      ctx.save();
      ctx.strokeStyle = ast.scaleClass === 'planetoid' ? 'rgba(240, 168, 72, 0.72)' : 'rgba(114, 214, 245, 0.58)';
      ctx.lineWidth = 1;
      ctx.strokeRect(p.x - 4, p.y - 4, 8, 8);
      ctx.font = '500 9px "JetBrains Mono", monospace';
      ctx.fillStyle = 'rgba(210, 232, 245, 0.75)';
      ctx.fillText(`${ast.id} · ${ast.resourceType.slice(0, 3).toUpperCase()}`, p.x + 7, p.y + 3);
      ctx.restore();
    } else if (cam.distance > 1_200 && cam.distance < 3.5e6 && tier !== 'none') {
      ctx.fillStyle = tier === 'optical' ? 'rgba(240, 168, 72, 0.55)' : 'rgba(114, 214, 245, 0.35)';
      ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
    }
  }

  // 4. Celestial body tactical markers
  for (const body of bodies) {
    const p = projectWorldToScreen(body.position, cam, width, height);
    if (p.behind) continue;
    const isHovered = hoveredBodyId === body.id;
    const isStar = body.kind === 'star';

    // Only clutter screen with markers if hovered, in sensors mode, or body isn't filling whole screen
    const dist = distVec3d(body.position, cam.focus);
    if (!inSensors && !isHovered && dist < body.radius * 2.2) continue;

    ctx.save();
    ctx.strokeStyle = isHovered
      ? '#f0a848'
      : isStar
        ? 'rgba(255, 200, 110, 0.65)'
        : 'rgba(114, 214, 245, 0.45)';
    ctx.lineWidth = isHovered ? 1.5 : 1;

    const r = isStar ? 10 : body.kind === 'moon' ? 5 : 7;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.stroke();

    if (isHovered || inSensors || body.kind !== 'moon') {
      ctx.font = '10px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = isHovered ? '#f0a848' : isStar ? '#ffd896' : '#96cbe0';
      ctx.fillText(body.name, p.x + r + 5, p.y + 3);
      if (isHovered || inSensors) {
        ctx.fillStyle = 'rgba(150, 190, 210, 0.65)';
        ctx.fillText(`${formatDist(dist)}`, p.x + r + 5, p.y + 14);
      }
    }
    ctx.restore();
  }

  // 5. Active order lines, multi-waypoint queues & patrol loops for selected ships
  const bodyMap = new Map(bodies.map((b) => [b.id, b]));
  for (const ship of ships) {
    if (!ship.selected || ship.dockedInId) continue;
    if (ship.order.type === 'move') {
      const routePts: Vec3d[] = [ship.position, ship.order.target, ...ship.waypointQueue];
      const lineCol = ship.patrolLoop ? 'rgba(107, 229, 150, 0.65)' : 'rgba(114, 214, 245, 0.55)';
      const nodeCol = ship.patrolLoop ? '#6be596' : '#72d6f5';

      ctx.save();
      ctx.strokeStyle = lineCol;
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;

      for (let i = 0; i < routePts.length - 1; i++) {
        const a = projectWorldToScreen(routePts[i], cam, width, height);
        const b = projectWorldToScreen(routePts[i + 1], cam, width, height);
        if (a.behind || b.behind) continue;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        // Waypoint diamond
        ctx.setLineDash([]);
        ctx.strokeStyle = nodeCol;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y - 5);
        ctx.lineTo(b.x + 5, b.y);
        ctx.lineTo(b.x, b.y + 5);
        ctx.lineTo(b.x - 5, b.y);
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = lineCol;

        if (i === 0) {
          const dist = distVec3d(ship.position, ship.order.target);
          if (dist > 800 || ship.patrolLoop) {
            const eta = estimateTravelSeconds(ship, ship.order.target, ship.order.cruiseSpeedCap);
            ctx.font = '9.5px "JetBrains Mono", Consolas, monospace';
            ctx.fillStyle = nodeCol;
            const prefix = ship.patrolLoop ? 'PATROL · ' : '';
            ctx.fillText(`${prefix}ETA ${formatEta(eta)} · ${formatDist(dist)}`, b.x + 8, b.y + 3);
          }
        } else {
          ctx.font = '9px "JetBrains Mono", Consolas, monospace';
          ctx.fillStyle = nodeCol;
          ctx.fillText(`WP${i + 1}`, b.x + 7, b.y + 3);
        }
      }

      // Closing leg for patrol loop
      if (ship.patrolLoop && routePts.length >= 3) {
        const last = projectWorldToScreen(routePts[routePts.length - 1], cam, width, height);
        const first = projectWorldToScreen(routePts[1], cam, width, height);
        if (!last.behind && !first.behind) {
          ctx.strokeStyle = 'rgba(107, 229, 150, 0.35)';
          ctx.beginPath();
          ctx.moveTo(last.x, last.y);
          ctx.lineTo(first.x, first.y);
          ctx.stroke();
        }
      }
      ctx.restore();
    } else if (ship.order.type === 'orbit') {
      const targetBody = bodyMap.get(ship.order.bodyId);
      if (targetBody) {
        const a = projectWorldToScreen(ship.position, cam, width, height);
        const b = projectWorldToScreen(targetBody.position, cam, width, height);
        if (!a.behind && !b.behind) {
          ctx.save();
          ctx.strokeStyle = 'rgba(240, 168, 72, 0.5)';
          ctx.setLineDash([3, 5]);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          ctx.restore();
        }
      }
    }
  }

  // 6. Ship tactical brackets & Homeworld unit glyphs
  for (const ship of ships) {
    if (ship.dockedInId) continue;
    const p = projectWorldToScreen(ship.position, cam, width, height);
    if (p.behind || p.x < -40 || p.x > width + 40 || p.y < -40 || p.y > height + 40) continue;

    ctx.save();
    const sel = ship.selected;
    const color = sel ? '#72f5b4' : ship.shipClass === 'harvester' ? '#f0a848' : '#72d6f5';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = sel ? 1.5 : 1;

    // Draw classic HW2 unit icon
    const s = ship.shipClass === 'mothership' ? 9 : ship.shipClass === 'frigate' ? 7 : 5;
    if (ship.shipClass === 'interceptor') {
      // Triangle
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - s);
      ctx.lineTo(p.x + s * 0.9, p.y + s * 0.75);
      ctx.lineTo(p.x - s * 0.9, p.y + s * 0.75);
      ctx.closePath();
      ctx.stroke();
    } else if (ship.shipClass === 'frigate') {
      // Diamond
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - s);
      ctx.lineTo(p.x + s, p.y);
      ctx.lineTo(p.x, p.y + s);
      ctx.lineTo(p.x - s, p.y);
      ctx.closePath();
      ctx.stroke();
    } else if (ship.shipClass === 'mothership') {
      // Tall vertical rectangle
      ctx.strokeRect(p.x - s * 0.55, p.y - s * 1.1, s * 1.1, s * 2.2);
    } else {
      // Square for harvester
      ctx.strokeRect(p.x - s * 0.85, p.y - s * 0.85, s * 1.7, s * 1.7);
    }

    // Corner tactical brackets when selected
    if (sel) {
      const b = s + 7;
      const tick = 4;
      ctx.beginPath();
      // Top-left
      ctx.moveTo(p.x - b, p.y - b + tick);
      ctx.lineTo(p.x - b, p.y - b);
      ctx.lineTo(p.x - b + tick, p.y - b);
      // Top-right
      ctx.moveTo(p.x + b - tick, p.y - b);
      ctx.lineTo(p.x + b, p.y - b);
      ctx.lineTo(p.x + b, p.y - b + tick);
      // Bottom-right
      ctx.moveTo(p.x + b, p.y + b - tick);
      ctx.lineTo(p.x + b, p.y + b);
      ctx.lineTo(p.x + b - tick, p.y + b);
      // Bottom-left
      ctx.moveTo(p.x - b + tick, p.y + b);
      ctx.lineTo(p.x - b, p.y + b);
      ctx.lineTo(p.x - b, p.y + b - tick);
      ctx.stroke();

      // Callsign (+ docked count badge on carriers)
      ctx.font = '9.5px "JetBrains Mono", Consolas, monospace';
      const dockedCount =
        ship.stats.baySlots > 0
          ? ships.filter((other) => other.dockedInId === ship.id).length
          : 0;
      const label =
        dockedCount > 0 ? `${ship.id} [${dockedCount}/${ship.stats.baySlots} DOCKED]` : ship.id;
      ctx.fillText(label, p.x + b + 4, p.y - 2);
    }

    // SC2-style overhead status bars (Hull + Blink Drive Cooldown)
    const showBars = barsMode === 'always' || (barsMode === 'selected' && sel);
    if (showBars) {
      const barW = 30;
      const bx = p.x - barW / 2;
      const by = p.y - s - (sel ? 16 : 11);

      // Hull bar
      ctx.fillStyle = 'rgba(8, 16, 20, 0.82)';
      ctx.fillRect(bx, by, barW, 3);
      const hullFrac = Math.max(0, Math.min(1, ship.hull / ship.stats.maxHull));
      ctx.fillStyle = hullFrac > 0.4 ? '#6be596' : '#f06050';
      ctx.fillRect(bx, by, barW * hullFrac, 3);

      // Blink cooldown / readiness bar
      const chargeFrac = 1 - Math.max(0, Math.min(1, ship.blinkCooldown / BLINK_COOLDOWN_SEC));
      ctx.fillStyle = 'rgba(8, 16, 20, 0.82)';
      ctx.fillRect(bx, by + 4, barW, 2);
      ctx.fillStyle = chargeFrac >= 1 ? '#72d6f5' : '#f0a848';
      ctx.fillRect(bx, by + 4, barW * chargeFrac, 2);
    }
    ctx.restore();
  }

  // 6b. Remote P2P Fleet Contacts (sensor-gated: optical = full bracket, wireframe = lidar contact)
  for (const rship of remoteShips) {
    if (rship.resolution === 'none') continue;
    const p = projectWorldToScreen(rship.position, cam, width, height);
    if (p.behind || p.x < -40 || p.x > width + 40 || p.y < -40 || p.y > height + 40) continue;

    ctx.save();
    const isOptical = rship.resolution === 'optical';
    ctx.strokeStyle = isOptical ? '#f06050' : 'rgba(240, 140, 72, 0.75)';
    ctx.fillStyle = isOptical ? '#f06050' : 'rgba(240, 168, 72, 0.85)';
    ctx.lineWidth = isOptical ? 1.4 : 1;
    if (!isOptical) ctx.setLineDash([3, 3]);

    const s = rship.shipClass === 'mothership' ? 9 : rship.shipClass === 'frigate' ? 7 : 5;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - s);
    ctx.lineTo(p.x + s, p.y);
    ctx.lineTo(p.x, p.y + s);
    ctx.lineTo(p.x - s, p.y);
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = '9.5px "JetBrains Mono", Consolas, monospace';
    const label = isOptical ? rship.callsign : `LIDAR CONTACT [${rship.shipClass.slice(0, 3).toUpperCase()}]`;
    ctx.fillText(label, p.x + s + 5, p.y + 3);
    ctx.restore();
  }

  // 6c. Inverse-Cube Jump / Active Ping Transients (visible in Sensors Manager with T-age readout)
  for (const tr of jumpTransients) {
    const p = projectWorldToScreen(tr.origin, cam, width, height);
    if (p.behind) continue;
    const dist = distVec3d(tr.origin, cam.focus);
    // Inverse-cube falloff scaled by jump/emission mass
    const refDist = Math.max(8e8, tr.mass * 4e6);
    const signal = 1 / (1 + Math.pow(dist / refDist, 3));
    const fade = Math.max(0, 1 - tr.age / tr.duration);
    if (signal < 0.01 && !inSensors) continue;

    ctx.save();
    const isPing = tr.kind === 'active-ping';
    const alpha = Math.min(0.95, Math.max(0.22, fade) * (inSensors ? 0.9 : 0.35 + signal * 0.65));
    const pulseR = 9 + ((tr.age * 16) % 26);
    const strokeCol = isPing
      ? `rgba(114, 214, 245, ${alpha.toFixed(3)})`
      : `rgba(240, 110, 72, ${alpha.toFixed(3)})`;
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = inSensors ? 1.5 : 1.2;

    // Pulsing ring + crosshair
    ctx.beginPath();
    ctx.arc(p.x, p.y, pulseR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(p.x - 6, p.y);
    ctx.lineTo(p.x + 6, p.y);
    ctx.moveTo(p.x, p.y - 6);
    ctx.lineTo(p.x, p.y + 6);
    ctx.stroke();

    const ageSec = Math.floor(tr.age);
    const ageLabel = ageSec < 60 ? `T-${String(ageSec).padStart(2, '0')}s` : `T-${formatEta(ageSec)}`;
    const tag =
      tr.kind === 'sector-in'
        ? 'JUMP-IN'
        : tr.kind === 'blink'
          ? 'BLINK'
          : 'ACTIVE PING';

    ctx.font = '9.5px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = isPing
      ? `rgba(136, 232, 255, ${alpha.toFixed(3)})`
      : `rgba(240, 168, 72, ${alpha.toFixed(3)})`;
    ctx.fillText(
      `${tag} · ${ageLabel} · SIG ${Math.round(signal * 100)}% · ~${formatDist(dist)}`,
      p.x + pulseR + 6,
      p.y + 3,
    );
    ctx.restore();
  }

  // 6d. Weapon Beams & Mining Lasers VFX
  for (const beam of beams) {
    const a = projectWorldToScreen(beam.from, cam, width, height);
    const b = projectWorldToScreen(beam.to, cam, width, height);
    if (a.behind || b.behind) continue;
    ctx.save();
    ctx.strokeStyle = beam.color;
    ctx.lineWidth = beam.color === '#72e8ff' ? 2.6 : 1.6;
    ctx.globalAlpha = Math.min(1, beam.ttl * 8);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
  }

  // 6e. Hostile Drone Patrol Brackets
  for (const dr of drones) {
    const p = projectWorldToScreen(dr.position, cam, width, height);
    if (p.behind || p.x < -30 || p.x > width + 30 || p.y < -30 || p.y > height + 30) continue;
    ctx.save();
    ctx.strokeStyle = '#f05048';
    ctx.fillStyle = '#f05048';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - 6);
    ctx.lineTo(p.x + 6, p.y + 5);
    ctx.lineTo(p.x - 6, p.y + 5);
    ctx.closePath();
    ctx.stroke();
    // Mini hull bar
    const barW = 24;
    ctx.fillStyle = 'rgba(25, 10, 10, 0.8)';
    ctx.fillRect(p.x - barW / 2, p.y - 13, barW, 3);
    ctx.fillStyle = '#f05048';
    ctx.fillRect(p.x - barW / 2, p.y - 13, barW * (dr.hull / dr.maxHull), 3);
    ctx.restore();
  }

  // 7. Iconic Homeworld Move Disk + Vertical Y-Altitude Stem
  if (moveDisk.active) {
    drawMoveDisk(ctx, width, height, cam, moveDisk, ships);
  }

  // 8. Box selection rectangle
  if (boxSelect.active) {
    const x = Math.min(boxSelect.x0, boxSelect.x1);
    const y = Math.min(boxSelect.y0, boxSelect.y1);
    const w = Math.abs(boxSelect.x1 - boxSelect.x0);
    const h = Math.abs(boxSelect.y1 - boxSelect.y0);
    ctx.save();
    ctx.fillStyle = 'rgba(114, 214, 245, 0.12)';
    ctx.strokeStyle = '#72d6f5';
    ctx.lineWidth = 1;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }
}

function drawSensorsGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cam: TacticalCamera,
  bodies: CelestialBodyData[],
): void {
  const star = bodies.find((b) => b.kind === 'star');
  const center = star ? star.position : vec3d(0, 0, 0);
  const maxOrbit = bodies.reduce((m, b) => Math.max(m, b.orbitRadius), 2e9);

  ctx.save();
  ctx.strokeStyle = 'rgba(70, 150, 185, 0.16)';
  ctx.lineWidth = 1;

  // Radial spokes every 45 deg
  const cScreen = projectWorldToScreen(center, cam, width, height);
  if (!cScreen.behind) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const edge = vec3d(center.x + Math.cos(a) * maxOrbit * 1.15, center.y, center.z + Math.sin(a) * maxOrbit * 1.15);
      const eScreen = projectWorldToScreen(edge, cam, width, height);
      if (eScreen.behind) continue;
      ctx.beginPath();
      ctx.moveTo(cScreen.x, cScreen.y);
      ctx.lineTo(eScreen.x, eScreen.y);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawOrbitalPaths(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cam: TacticalCamera,
  bodies: CelestialBodyData[],
  inSensors: boolean,
): void {
  const bodyMap = new Map(bodies.map((b) => [b.id, b]));
  ctx.save();

  for (const body of bodies) {
    if (!body.parentId || body.orbitRadius <= 0) continue;
    if (body.kind === 'moon' && inSensors && cam.distance > 1.5e9) continue;

    const parent = bodyMap.get(body.parentId);
    if (!parent) continue;

    ctx.strokeStyle =
      body.kind === 'comet'
        ? inSensors
          ? 'rgba(136, 232, 255, 0.48)'
          : 'rgba(136, 232, 255, 0.16)'
        : body.kind === 'moon'
          ? 'rgba(130, 180, 200, 0.18)'
          : inSensors
            ? 'rgba(114, 214, 245, 0.34)'
            : 'rgba(114, 214, 245, 0.12)';
    ctx.lineWidth = inSensors && body.kind !== 'moon' ? 1.1 : 0.8;

    const segs = body.kind === 'comet' ? 80 : 64;
    ctx.beginPath();
    let penDown = false;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const pt = computeOrbitalPosition(parent.position, body, a);
      const s = projectWorldToScreen(pt, cam, width, height);
      if (s.behind) {
        penDown = false;
        continue;
      }
      if (!penDown) {
        ctx.moveTo(s.x, s.y);
        penDown = true;
      } else {
        ctx.lineTo(s.x, s.y);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawMoveDisk(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cam: TacticalCamera,
  disk: MoveDiskState,
  ships: ShipEntity[],
): void {
  const isBlink = disk.mode === 'blink';
  const isPatrol = disk.mode === 'patrol';
  const mainColor = isBlink ? '#f0a848' : isPatrol ? '#6be596' : '#72d6f5';
  const dimColor = isBlink
    ? 'rgba(240, 168, 72, 0.25)'
    : isPatrol
      ? 'rgba(107, 229, 150, 0.24)'
      : 'rgba(114, 214, 245, 0.24)';

  const horizDist = Math.hypot(disk.planePos.x - disk.anchor.x, disk.planePos.z - disk.anchor.z);
  const diskRadius = Math.max(400, horizDist);
  const finalTarget = vec3d(disk.planePos.x, disk.planePos.y + disk.altitudeOffset, disk.planePos.z);

  ctx.save();

  const selected = ships.filter((s) => s.selected && !s.dockedInId);
  const blinkReport = isBlink ? getBlinkEnvelopeReport(selected) : null;

  // Draw glowing Jump Envelope circles & piggyback tethers when in Blink mode
  if (isBlink && blinkReport) {
    for (const env of blinkReport.envelopes) {
      ctx.strokeStyle = 'rgba(240, 168, 72, 0.55)';
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      let penDown = false;
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        const pt = vec3d(
          env.carrier.position.x + Math.cos(a) * env.radius,
          env.carrier.position.y,
          env.carrier.position.z + Math.sin(a) * env.radius,
        );
        const s = projectWorldToScreen(pt, cam, width, height);
        if (s.behind) {
          penDown = false;
          continue;
        }
        if (!penDown) {
          ctx.moveTo(s.x, s.y);
          penDown = true;
        } else {
          ctx.lineTo(s.x, s.y);
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Piggyback tether lines from smaller ships inside carrier jump envelope
    for (const link of blinkReport.piggybackLinks) {
      const a = projectWorldToScreen(link.ship.position, cam, width, height);
      const b = projectWorldToScreen(link.carrier.position, cam, width, height);
      if (!a.behind && !b.behind) {
        ctx.strokeStyle = 'rgba(107, 229, 150, 0.7)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
  }

  // Draw concentric move disk rings on anchor's XZ plane
  for (const frac of [0.33, 0.66, 1.0]) {
    const r = diskRadius * frac;
    ctx.strokeStyle = frac === 1.0 ? mainColor : dimColor;
    ctx.lineWidth = frac === 1.0 ? 1.3 : 1;
    ctx.beginPath();
    let penDown = false;
    for (let i = 0; i <= 56; i++) {
      const a = (i / 56) * Math.PI * 2;
      const pt = vec3d(disk.anchor.x + Math.cos(a) * r, disk.anchor.y, disk.anchor.z + Math.sin(a) * r);
      const s = projectWorldToScreen(pt, cam, width, height);
      if (s.behind) {
        penDown = false;
        continue;
      }
      if (!penDown) {
        ctx.moveTo(s.x, s.y);
        penDown = true;
      } else {
        ctx.lineTo(s.x, s.y);
      }
    }
    ctx.stroke();
  }

  // Radial line from fleet anchor to plane point + vertical altitude stem
  const aS = projectWorldToScreen(disk.anchor, cam, width, height);
  const pS = projectWorldToScreen(disk.planePos, cam, width, height);
  const tS = projectWorldToScreen(finalTarget, cam, width, height);

  if (!aS.behind && !pS.behind) {
    ctx.strokeStyle = mainColor;
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(aS.x, aS.y);
    ctx.lineTo(pS.x, pS.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Vertical Y-altitude stem
  if (!pS.behind && !tS.behind) {
    ctx.strokeStyle = '#f0a848';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(pS.x, pS.y);
    ctx.lineTo(tS.x, tS.y);
    ctx.stroke();

    // Base crosshair on ecliptic plane
    ctx.strokeStyle = mainColor;
    ctx.beginPath();
    ctx.arc(pS.x, pS.y, 4, 0, Math.PI * 2);
    ctx.stroke();

    // Final 3D destination reticle
    ctx.strokeStyle = isBlink ? '#f0a848' : '#72f5b4';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(tS.x - 8, tS.y);
    ctx.lineTo(tS.x + 8, tS.y);
    ctx.moveTo(tS.x, tS.y - 8);
    ctx.lineTo(tS.x, tS.y + 8);
    ctx.stroke();

    // Distance, ETA & Altitude telemetry readout
    const totalDist = distVec3d(disk.anchor, finalTarget);
    const slowestEta =
      selected.length > 0
        ? Math.max(...selected.map((s) => estimateTravelSeconds(s, finalTarget)))
        : 0;
    ctx.font = '10.5px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = mainColor;
    if (isBlink && blinkReport) {
      const outOfRange = totalDist > blinkReport.maxRange;
      const piggyTag =
        blinkReport.piggybackLinks.length > 0
          ? `  +${blinkReport.piggybackLinks.length} IN ENVELOPE`
          : '';
      ctx.fillStyle = outOfRange ? '#f06050' : mainColor;
      ctx.fillText(
        `BLINK  RNG ${formatDist(totalDist)} / MAX ${formatDist(blinkReport.maxRange)}${piggyTag}`,
        tS.x + 12,
        tS.y - 4,
      );
    } else {
      ctx.fillText(
        `${isPatrol ? 'PATROL' : 'MOVE'}  RNG ${formatDist(totalDist)}  ETA ${formatEta(slowestEta)}`,
        tS.x + 12,
        tS.y - 4,
      );
    }
    ctx.fillStyle = '#f0a848';
    const altSign = disk.altitudeOffset >= 0 ? '+' : '';
    ctx.fillText(
      `Y-ALT ${altSign}${formatDist(disk.altitudeOffset)}  [SHIFT: ELEV · R-DRAG: ORBIT]`,
      tS.x + 12,
      tS.y + 10,
    );
  }

  ctx.restore();
}
