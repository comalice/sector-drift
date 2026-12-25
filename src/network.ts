import { joinRoom } from '@trystero-p2p/torrent';
import type { MessageAction, Room } from '@trystero-p2p/torrent';
import * as THREE from 'three';
import { Vec3d, cloneVec3d, distVec3d, vec3d, worldToRender } from './origin.ts';
import { ResolutionTier, SensorSystem } from './sensors.ts';
import { SHIP_SPECS, ShipClass, ShipEntity, buildShipMesh, createTrailLine } from './ships.ts';

interface WireShipState {
  id: string;
  cs: string;
  cls: ShipClass;
  p: [number, number, number];
  v: [number, number, number];
  f: [number, number, number];
  h: number;
  d: boolean;
}

interface FleetPacket {
  ships: WireShipState[];
}

interface PingPacket {
  o: [number, number, number];
  r: number;
  id: string;
}

interface JumpPacket {
  o: [number, number, number];
  mass: number;
  kind: 'sector-in' | 'blink';
}

export interface RemoteShipEntity {
  key: string; // `${peerId}:${shipId}`
  peerId: string;
  id: string;
  callsign: string;
  shipClass: ShipClass;
  position: Vec3d;
  targetPosition: Vec3d;
  velocity: Vec3d;
  forward: THREE.Vector3;
  hull: number;
  maxHull: number;
  docked: boolean;
  resolution: ResolutionTier;
  opticalMesh: THREE.Group;
  wireMesh: THREE.Group;
  trailLine: THREE.Line;
  trailPoints: Vec3d[];
  trailTimer: number;
  lastSeenAt: number;
}

export interface JumpTransient {
  id: number;
  peerId: string;
  origin: Vec3d;
  mass: number;
  kind: 'sector-in' | 'blink' | 'active-ping';
  age: number;
  duration: number;
}

function makeWireframeClone(source: THREE.Group, colorHex: string): THREE.Group {
  const clone = source.clone(true);
  const wireMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    wireframe: true,
    transparent: true,
    opacity: 0.55,
  });
  clone.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      (child as THREE.Mesh).material = wireMat;
    }
  });
  return clone;
}

const MAX_SHIPS_PER_PEER = 24;
const MAX_TOTAL_REMOTE_SHIPS = 256;
const MAX_JUMP_TRANSIENTS = 24;
const PING_RATE_LIMIT_MS = 500;
const MAX_PING_RADIUS = 2e7;
const WIRE_POSITION_LIMIT = 1e11;
const WIRE_VELOCITY_LIMIT = 1e8;
const WIRE_HULL_LIMIT = 1e9;
const WIRE_TEXT_MAX = 24;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isFiniteVec3(value: unknown): value is [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    isFiniteNumber(value[0]) &&
    isFiniteNumber(value[1]) &&
    isFiniteNumber(value[2])
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Strip markup/quote characters and cap length on untrusted wire text. */
function sanitizeWireText(value: unknown, maxLen = WIRE_TEXT_MAX): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[<>&"']/g, '').slice(0, maxLen);
}

/** Whitelist a ping callsign/id to the safe ID alphabet (max 16 chars). */
function sanitizePingId(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16);
}

/** Strictly validate & clamp an untrusted wire ship before it touches the scene graph. */
function parseWireShip(raw: unknown): WireShipState | null {
  if (!raw || typeof raw !== 'object') return null;
  const ws = raw as Record<string, unknown>;
  const cls = ws.cls;
  const p = ws.p;
  const v = ws.v;
  const f = ws.f;
  const h = ws.h;
  const id = sanitizeWireText(ws.id);
  if (id.length === 0) return null;
  if (!isFiniteVec3(p) || !isFiniteVec3(v) || !isFiniteVec3(f)) return null;
  if (!isFiniteNumber(h)) return null;
  return {
    id,
    cs: sanitizeWireText(ws.cs) || 'UNKNOWN',
    cls: typeof cls === 'string' && cls in SHIP_SPECS ? (cls as ShipClass) : 'interceptor',
    p: [
      clamp(p[0], -WIRE_POSITION_LIMIT, WIRE_POSITION_LIMIT),
      clamp(p[1], -WIRE_POSITION_LIMIT, WIRE_POSITION_LIMIT),
      clamp(p[2], -WIRE_POSITION_LIMIT, WIRE_POSITION_LIMIT),
    ],
    v: [
      clamp(v[0], -WIRE_VELOCITY_LIMIT, WIRE_VELOCITY_LIMIT),
      clamp(v[1], -WIRE_VELOCITY_LIMIT, WIRE_VELOCITY_LIMIT),
      clamp(v[2], -WIRE_VELOCITY_LIMIT, WIRE_VELOCITY_LIMIT),
    ],
    f,
    h: clamp(h, 0, WIRE_HULL_LIMIT),
    d: ws.d === true,
  };
}

function parsePingPacket(raw: unknown): PingPacket | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (!isFiniteVec3(p.o) || !isFiniteNumber(p.r)) return null;
  const id = sanitizePingId(p.id);
  return {
    o: p.o,
    r: clamp(p.r, 0, MAX_PING_RADIUS),
    id: id.length > 0 ? id : '?',
  };
}

function parseJumpPacket(raw: unknown): JumpPacket | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (!isFiniteVec3(p.o) || !isFiniteNumber(p.mass)) return null;
  return {
    o: p.o,
    mass: Math.min(Math.max(p.mass, 0), 1e7),
    kind: p.kind === 'blink' ? 'blink' : 'sector-in',
  };
}

function disposeMaterial(material: THREE.Material): void {
  // Cached/shared materials (e.g. hullMatCache) are owned by their cache, not this object.
  if (material.userData?.shared === true) return;
  const record = material as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (value instanceof THREE.Texture) {
      value.dispose();
    }
  }
  material.dispose();
}

/** Recursively release every GPU geometry/material/texture owned by an object. */
function disposeObject3D(object: THREE.Object3D): void {
  object.traverse((child) => {
    const renderable = child as THREE.Mesh;
    if (renderable.geometry) {
      renderable.geometry.dispose();
    }
    const material = renderable.material;
    if (Array.isArray(material)) {
      for (const entry of material) disposeMaterial(entry);
    } else if (material) {
      disposeMaterial(material);
    }
  });
}

const _tmpUp = new THREE.Vector3(0, 1, 0);
const _tmpLookMat = new THREE.Matrix4();
const _tmpRenderPos = new THREE.Vector3();
const _tmpLookEye = new THREE.Vector3();
const _tmpLookTarget = new THREE.Vector3();

/**
 * Layer 2: BitTorrent-style Sector-per-Swarm P2P Multiplayer via Trystero WebTorrent trackers.
 * Every sector coordinate hash maps to its own isolated WebRTC swarm — zero backend servers.
 */
export class SectorSwarm {
  private room: Room | null = null;
  private fleetAction: MessageAction<FleetPacket> | null = null;
  private pingAction: MessageAction<PingPacket> | null = null;
  private jumpAction: MessageAction<JumpPacket> | null = null;

  private parentGroup: THREE.Object3D;
  private peerIds = new Set<string>();
  private pingTimes = new Map<string, number>();
  public remoteShips = new Map<string, RemoteShipEntity>();
  public jumpTransients: JumpTransient[] = [];
  private nextTransientId = 1;
  private sendTimer = 0;

  public onPeerCountChange: ((count: number) => void) | null = null;
  public onToast: ((msg: string) => void) | null = null;
  public onRemotePing: ((origin: Vec3d, maxRadius: number, sourceId: string) => void) | null = null;

  constructor(parentGroup: THREE.Object3D) {
    this.parentGroup = parentGroup;
  }

  public get peerCount(): number {
    return this.peerIds.size;
  }

  public joinSector(seedHash: string, arrivalPos: Vec3d, totalMass: number): void {
    this.leave();

    const roomId = `sector-${seedHash}`;
    try {
      const room = joinRoom({ appId: 'sector-drift-v1' }, roomId);
      this.room = room;

      const fleetAction = room.makeAction<FleetPacket>('fleet');
      const pingAction = room.makeAction<PingPacket>('ping');
      const jumpAction = room.makeAction<JumpPacket>('jump');
      this.fleetAction = fleetAction;
      this.pingAction = pingAction;
      this.jumpAction = jumpAction;

      room.onPeerJoin(({ peerId }) => {
        this.peerIds.add(peerId);
        this.onPeerCountChange?.(this.peerIds.size);
        this.onToast?.(`SWARM CONTACT: PEER ${peerId.slice(0, 6).toUpperCase()} ENTERED SECTOR`);
        // Announce our jump-in signature to the newly connected peer
        this.broadcastJump(arrivalPos, totalMass, 'sector-in');
      });

      room.onPeerLeave(({ peerId }) => {
        this.peerIds.delete(peerId);
        this.pingTimes.delete(peerId);
        this.removePeerShips(peerId);
        this.onPeerCountChange?.(this.peerIds.size);
      });

      fleetAction.onMessage((packet, { peerId }) => {
        try {
          this.handleFleetPacket(peerId, packet);
        } catch (err) {
          console.warn('[SectorSwarm] fleet packet error:', err);
        }
      });

      pingAction.onMessage((packet, { peerId }) => {
        try {
          const parsed = parsePingPacket(packet);
          if (!parsed) return;
          const now = performance.now();
          const lastPing = this.pingTimes.get(peerId) ?? -Infinity;
          if (now - lastPing < PING_RATE_LIMIT_MS) return;
          this.pingTimes.set(peerId, now);
          const origin = vec3d(parsed.o[0], parsed.o[1], parsed.o[2]);
          this.pushJumpTransient({
            peerId,
            origin,
            mass: 400,
            kind: 'active-ping',
            duration: 35.0,
          });
          this.onRemotePing?.(
            origin,
            parsed.r,
            `${peerId.slice(0, 4)}:${parsed.id}`,
          );
        } catch (err) {
          console.warn('[SectorSwarm] ping packet error:', err);
        }
      });

      jumpAction.onMessage((packet, { peerId }) => {
        try {
          const parsed = parseJumpPacket(packet);
          if (!parsed) return;
          this.pushJumpTransient({
            peerId,
            origin: vec3d(parsed.o[0], parsed.o[1], parsed.o[2]),
            mass: parsed.mass,
            kind: parsed.kind,
            duration: 45.0,
          });
        } catch (err) {
          console.warn('[SectorSwarm] jump packet error:', err);
        }
      });
    } catch (err) {
      console.warn('[SectorSwarm] WebTorrent room init error:', err);
    }
  }

  public leave(): void {
    if (this.room) {
      const room = this.room;
      this.room = null;
      try {
        void room.leave().catch((err) => {
          console.warn('[SectorSwarm] room leave failed:', err);
        });
      } catch (err) {
        console.warn('[SectorSwarm] room leave threw:', err);
      }
    }
    this.fleetAction = null;
    this.pingAction = null;
    this.jumpAction = null;
    this.peerIds.clear();
    this.pingTimes.clear();
    for (const key of Array.from(this.remoteShips.keys())) {
      this.disposeRemoteShip(key);
    }
    this.jumpTransients = [];
    this.onPeerCountChange?.(0);
  }

  /** Fire-and-forget packet send that never throws into the game loop. */
  private sendPacket<T>(action: MessageAction<T> | null, packet: T): void {
    if (!action) return;
    try {
      void action.send(packet).catch((err) => {
        console.warn('[SectorSwarm] packet send failed:', err);
      });
    } catch (err) {
      console.warn('[SectorSwarm] packet send threw:', err);
    }
  }

  /** Enqueue a jump transient while enforcing a hard per-sector cap. */
  private pushJumpTransient(transient: Omit<JumpTransient, 'id' | 'age'>): void {
    while (this.jumpTransients.length >= MAX_JUMP_TRANSIENTS) {
      this.jumpTransients.shift();
    }
    this.jumpTransients.push({ id: this.nextTransientId++, age: 0, ...transient });
  }

  public broadcastActivePing(origin: Vec3d, maxRadius: number, shipId: string): void {
    if (!this.pingAction || this.peerIds.size === 0) return;
    this.sendPacket<PingPacket>(this.pingAction, {
      o: [origin.x, origin.y, origin.z],
      r: maxRadius,
      id: shipId,
    });
  }

  public broadcastJump(origin: Vec3d, mass: number, kind: 'sector-in' | 'blink'): void {
    if (!this.jumpAction || this.peerIds.size === 0) return;
    this.sendPacket<JumpPacket>(this.jumpAction, {
      o: [origin.x, origin.y, origin.z],
      mass,
      kind,
    });
  }

  private removePeerShips(peerId: string): void {
    for (const [key, ship] of this.remoteShips.entries()) {
      if (ship.peerId === peerId) {
        this.disposeRemoteShip(key);
      }
    }
  }

  private disposeRemoteShip(key: string): void {
    const ship = this.remoteShips.get(key);
    if (!ship) return;
    // Release all GPU resources held by the three remote meshes before detaching them.
    disposeObject3D(ship.opticalMesh);
    disposeObject3D(ship.wireMesh);
    disposeObject3D(ship.trailLine);
    this.parentGroup.remove(ship.opticalMesh);
    this.parentGroup.remove(ship.wireMesh);
    this.parentGroup.remove(ship.trailLine);
    this.remoteShips.delete(key);
  }

  private handleFleetPacket(peerId: string, packet: unknown): void {
    const rawShips = (packet as { ships?: unknown } | null)?.ships;
    if (!Array.isArray(rawShips)) return;
    const now = performance.now();

    // Enforce hard per-peer and global mesh caps across packets: a peer can only
    // ever allocate MAX_SHIPS_PER_PEER meshes, and the sector is capped at
    // MAX_TOTAL_REMOTE_SHIPS. Unknown IDs beyond the cap are dropped, never built.
    let peerShipCount = 0;
    for (const ship of this.remoteShips.values()) {
      if (ship.peerId === peerId) peerShipCount++;
    }
    let totalShipCount = this.remoteShips.size;

    const shipCeiling = Math.min(rawShips.length, MAX_SHIPS_PER_PEER);
    for (let i = 0; i < shipCeiling; i++) {
      const ws = parseWireShip(rawShips[i]);
      if (!ws) continue;
      const key = `${peerId}:${ws.id}`;
      let entity = this.remoteShips.get(key);
      if (!entity) {
        if (peerShipCount >= MAX_SHIPS_PER_PEER || totalShipCount >= MAX_TOTAL_REMOTE_SHIPS) {
          continue;
        }
        const spec = SHIP_SPECS[ws.cls] ?? SHIP_SPECS.interceptor;
        const opticalMesh = buildShipMesh(ws.cls, '#e05248');
        const wireMesh = makeWireframeClone(opticalMesh, '#f06050');
        const trailLine = createTrailLine(spec.trailLength, '#f07850');
        const pos = vec3d(ws.p[0], ws.p[1], ws.p[2]);
        const trailPoints: Vec3d[] = [];
        for (let i = 0; i < spec.trailLength; i++) trailPoints.push(cloneVec3d(pos));

        this.parentGroup.add(opticalMesh);
        this.parentGroup.add(wireMesh);
        this.parentGroup.add(trailLine);

        entity = {
          key,
          peerId,
          id: ws.id,
          callsign: `[${peerId.slice(0, 4).toUpperCase()}] ${ws.cs}`,
          shipClass: ws.cls,
          position: pos,
          targetPosition: cloneVec3d(pos),
          velocity: vec3d(ws.v[0], ws.v[1], ws.v[2]),
          forward: new THREE.Vector3(ws.f[0], ws.f[1], ws.f[2]).normalize(),
          hull: ws.h,
          maxHull: spec.maxHull,
          docked: ws.d,
          resolution: 'none',
          opticalMesh,
          wireMesh,
          trailLine,
          trailPoints,
          trailTimer: 0,
          lastSeenAt: now,
        };
        this.remoteShips.set(key, entity);
        peerShipCount++;
        totalShipCount++;
      } else {
        entity.targetPosition.x = ws.p[0];
        entity.targetPosition.y = ws.p[1];
        entity.targetPosition.z = ws.p[2];
        entity.velocity.x = ws.v[0];
        entity.velocity.y = ws.v[1];
        entity.velocity.z = ws.v[2];
        entity.forward.set(ws.f[0], ws.f[1], ws.f[2]).normalize();
        entity.hull = ws.h;
        entity.docked = ws.d;
        entity.lastSeenAt = now;
      }
    }
  }

  /** Step 1: Broadcast local fleet (~10 Hz), interpolate remote ships, evaluate sensor resolution. */
  public step(localShips: ShipEntity[], sensors: SensorSystem, dt: number): void {
    // Periodic broadcast to peers in this sector swarm
    if (this.fleetAction && this.peerIds.size > 0) {
      this.sendTimer += dt;
      if (this.sendTimer >= 0.1) {
        this.sendTimer = 0;
        const payload: FleetPacket = {
          ships: localShips.map((s) => ({
            id: s.id,
            cs: s.callsign,
            cls: s.shipClass,
            p: [s.position.x, s.position.y, s.position.z],
            v: [s.velocity.x, s.velocity.y, s.velocity.z],
            f: [s.forward.x, s.forward.y, s.forward.z],
            h: Math.round(s.hull),
            d: s.dockedInId !== null,
          })),
        };
        this.sendPacket(this.fleetAction, payload);
      }
    }

    // Age jump transients
    for (let i = this.jumpTransients.length - 1; i >= 0; i--) {
      this.jumpTransients[i].age += dt;
      if (this.jumpTransients[i].age >= this.jumpTransients[i].duration) {
        this.jumpTransients.splice(i, 1);
      }
    }

    const activeFriendly = localShips.filter((s) => !s.dockedInId);
    const now = performance.now();

    for (const [key, rship] of this.remoteShips.entries()) {
      // Prune stale ghost ships if peer went silent for >12s
      if (now - rship.lastSeenAt > 12_000) {
        this.disposeRemoteShip(key);
        continue;
      }

      // Dead-reckoning + smooth interpolation
      const jumpDist = distVec3d(rship.position, rship.targetPosition);
      if (jumpDist > 12_000) {
        // Remote ship executed a Blink Jump — snap cleanly & reset trail
        rship.position.x = rship.targetPosition.x;
        rship.position.y = rship.targetPosition.y;
        rship.position.z = rship.targetPosition.z;
        for (const tp of rship.trailPoints) {
          tp.x = rship.position.x;
          tp.y = rship.position.y;
          tp.z = rship.position.z;
        }
      } else {
        rship.targetPosition.x += rship.velocity.x * dt;
        rship.targetPosition.y += rship.velocity.y * dt;
        rship.targetPosition.z += rship.velocity.z * dt;
        const k = 1 - Math.exp(-10 * dt);
        rship.position.x += (rship.targetPosition.x - rship.position.x) * k;
        rship.position.y += (rship.targetPosition.y - rship.position.y) * k;
        rship.position.z += (rship.targetPosition.z - rship.position.z) * k;
      }

      // Trail ring buffer
      rship.trailTimer += dt;
      if (rship.trailTimer >= 0.08) {
        rship.trailTimer = 0;
        for (let i = rship.trailPoints.length - 1; i > 0; i--) {
          rship.trailPoints[i].x = rship.trailPoints[i - 1].x;
          rship.trailPoints[i].y = rship.trailPoints[i - 1].y;
          rship.trailPoints[i].z = rship.trailPoints[i - 1].z;
        }
        rship.trailPoints[0].x = rship.position.x;
        rship.trailPoints[0].y = rship.position.y;
        rship.trailPoints[0].z = rship.position.z;
      }

      // Evaluate sensor resolution tier against friendly fleet + active pings
      if (rship.docked) {
        rship.resolution = 'none';
        continue;
      }

      let tier: ResolutionTier = 'none';
      for (const fship of activeFriendly) {
        const d = distVec3d(fship.position, rship.position);
        if (d <= fship.stats.opticalRange * 1.4) {
          tier = 'optical';
          break;
        }
        if (d <= fship.stats.lidarRange * 1.8) {
          tier = 'wireframe';
        }
      }
      if (tier === 'none') {
        for (const ping of sensors.pings) {
          if (distVec3d(ping.origin, rship.position) <= ping.currentRadius) {
            tier = 'wireframe';
            break;
          }
        }
      }
      rship.resolution = tier;
    }
  }

  /** Step 2: Sync remote 3D meshes & trails to the current-frame floating origin. */
  public syncRender(origin: Vec3d): void {
    for (const rship of this.remoteShips.values()) {
      const showOptical = rship.resolution === 'optical';
      const showWire = rship.resolution === 'wireframe';
      rship.opticalMesh.visible = showOptical;
      rship.wireMesh.visible = showWire;
      rship.trailLine.visible = showOptical || showWire;

      if (!showOptical && !showWire) continue;

      const activeMesh = showOptical ? rship.opticalMesh : rship.wireMesh;
      worldToRender(rship.position, origin, activeMesh.position);
      _tmpLookEye.set(0, 0, 0);
      _tmpLookTarget.set(-rship.forward.x, -rship.forward.y, -rship.forward.z);
      _tmpLookMat.lookAt(_tmpLookEye, _tmpLookTarget, _tmpUp);
      activeMesh.quaternion.setFromRotationMatrix(_tmpLookMat);

      const posAttr = rship.trailLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      worldToRender(rship.position, origin, _tmpRenderPos);
      arr[0] = _tmpRenderPos.x;
      arr[1] = _tmpRenderPos.y;
      arr[2] = _tmpRenderPos.z;
      for (let i = 1; i < rship.trailPoints.length; i++) {
        const p = rship.trailPoints[i];
        arr[i * 3] = p.x - origin.x;
        arr[i * 3 + 1] = p.y - origin.y;
        arr[i * 3 + 2] = p.z - origin.z;
      }
      posAttr.needsUpdate = true;
    }
  }
}
