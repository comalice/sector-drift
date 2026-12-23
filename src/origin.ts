import * as THREE from 'three';

/** High-precision 64-bit world coordinate in meters within the active sector. */
export interface Vec3d {
  x: number;
  y: number;
  z: number;
}

export function vec3d(x = 0, y = 0, z = 0): Vec3d {
  return { x, y, z };
}

export function cloneVec3d(v: Vec3d): Vec3d {
  return { x: v.x, y: v.y, z: v.z };
}

export function copyVec3d(dst: Vec3d, src: Vec3d): Vec3d {
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
  return dst;
}

export function addVec3d(a: Vec3d, b: Vec3d): Vec3d {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function subVec3d(a: Vec3d, b: Vec3d): Vec3d {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scaleVec3d(v: Vec3d, s: number): Vec3d {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function lenVec3d(v: Vec3d): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function distVec3d(a: Vec3d, b: Vec3d): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function normVec3d(v: Vec3d): Vec3d {
  const l = Math.hypot(v.x, v.y, v.z);
  if (l < 1e-12) return { x: 0, y: 0, z: 0 };
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

/**
 * Floating Origin (Inertial Frame of Reference):
 * Translates a 64-bit world position into camera-origin-relative 32-bit render space.
 */
export function worldToRender(world: Vec3d, origin: Vec3d, out = new THREE.Vector3()): THREE.Vector3 {
  out.set(world.x - origin.x, world.y - origin.y, world.z - origin.z);
  return out;
}

/** Format a distance in meters into readable sci-fi units (m / km / Mm / AU). */
export function formatDist(meters: number): string {
  const abs = Math.abs(meters);
  if (abs < 1_000) return `${meters.toFixed(0)} m`;
  if (abs < 1_000_000) return `${(meters / 1_000).toFixed(1)} km`;
  if (abs < 1_000_000_000) return `${(meters / 1_000_000).toFixed(2)} Mm`;
  return `${(meters / 149_597_870_700).toFixed(3)} AU`;
}
