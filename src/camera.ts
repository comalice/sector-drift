import * as THREE from 'three';
import { Vec3d, cloneVec3d, vec3d } from './origin.ts';

export class TacticalCamera {
  public readonly camera: THREE.PerspectiveCamera;
  /** The 64-bit world coordinate that serves as both camera look-at target AND floating origin! */
  public readonly focus: Vec3d = vec3d(0, 0, 0);
  public targetFocus: Vec3d = vec3d(0, 0, 0);

  public yaw = 0.65;
  public pitch = 0.36;
  public distance = 2_400; // meters
  public targetDistance = 2_400;

  public sensorsMode = false;
  private savedDistance = 2_400;
  private savedFocus: Vec3d | null = null;
  private savedFollowGetter: (() => Vec3d | null) | null = null;
  private focusChangedInSensors = false;

  public readonly minDistance = 65;
  public readonly maxDistance = 1.5e12; // 1.5B km (~10 AU — full outer-system & comet view)

  private keys = new Set<string>();
  public followGetter: (() => Vec3d | null) | null = null;
  private lastFollowPos: Vec3d | null = null;

  constructor(aspect: number) {
    // Logarithmic depth buffer lets near=2m and far=1e14m (~668 AU) coexist cleanly!
    this.camera = new THREE.PerspectiveCamera(52, aspect, 2, 1e14);
    this.updateCameraTransform();
  }

  public setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  public onKeyDown(code: string): void {
    this.keys.add(code);
  }

  public onKeyUp(code: string): void {
    this.keys.delete(code);
  }

  public clearKeys(): void {
    this.keys.clear();
  }

  public orbit(dx: number, dy: number): void {
    this.yaw -= dx * 0.0055;
    this.pitch = Math.max(-1.48, Math.min(1.48, this.pitch + dy * 0.0055));
  }

  public zoom(deltaY: number): void {
    const factor = Math.exp(deltaY * 0.0014);
    this.targetDistance = Math.max(this.minDistance, Math.min(this.maxDistance, this.targetDistance * factor));
    // Auto-flip sensors indicator if user zooms way out or way in
    if (this.targetDistance > 2.5e7 && !this.sensorsMode) {
      this.sensorsMode = true;
    } else if (this.targetDistance < 1.2e6 && this.sensorsMode) {
      this.sensorsMode = false;
    }
  }

  public snapTo(pos: Vec3d, dist?: number): void {
    this.focus.x = pos.x;
    this.focus.y = pos.y;
    this.focus.z = pos.z;
    this.targetFocus = cloneVec3d(pos);
    this.lastFollowPos = null;
    if (dist !== undefined) {
      this.distance = dist;
      this.targetDistance = dist;
    }
    this.updateCameraTransform();
  }

  public focusOn(pos: Vec3d, dist?: number, follow?: () => Vec3d | null): void {
    this.targetFocus = cloneVec3d(pos);
    this.followGetter = follow ?? null;
    this.lastFollowPos = follow ? cloneVec3d(pos) : null;
    if (this.sensorsMode) {
      this.focusChangedInSensors = true;
    }
    if (dist !== undefined) {
      this.targetDistance = Math.max(this.minDistance, Math.min(this.maxDistance, dist));
    }
  }

  public toggleSensorsMode(systemSpanMeters: number, systemCenter?: Vec3d): boolean {
    this.sensorsMode = !this.sensorsMode;
    if (this.sensorsMode) {
      this.savedDistance = Math.min(this.targetDistance, 250_000);
      this.savedFocus = cloneVec3d(this.targetFocus);
      this.savedFollowGetter = this.followGetter;
      this.focusChangedInSensors = false;

      if (systemCenter) {
        this.targetFocus = cloneVec3d(systemCenter);
        this.followGetter = null;
        this.lastFollowPos = null;
      }
      this.targetDistance = Math.max(8e6, Math.min(this.maxDistance * 0.85, systemSpanMeters * 2.1));
      this.pitch = Math.max(this.pitch, 0.72);
    } else {
      // Restore prior focus & follow target unless user picked a new focus while in Sensors
      if (!this.focusChangedInSensors && this.savedFocus) {
        const live = this.savedFollowGetter?.();
        const restorePos = live ?? this.savedFocus;
        this.targetFocus = cloneVec3d(restorePos);
        this.followGetter = this.savedFollowGetter;
        this.lastFollowPos = this.savedFollowGetter ? cloneVec3d(restorePos) : null;
      }
      this.targetDistance = Math.max(350, this.savedDistance);
      this.pitch = Math.min(this.pitch, 0.48);
    }
    return this.sensorsMode;
  }

  public update(dt: number): void {
    // WASD panning breaks follow lock and moves targetFocus along local ecliptic plane
    let panForward = 0;
    let panRight = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) panForward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) panForward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) panRight += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) panRight -= 1;

    if (panForward !== 0 || panRight !== 0) {
      this.followGetter = null;
      this.lastFollowPos = null;
      const panSpeed = this.distance * 0.85 * dt;
      const fwdX = -Math.sin(this.yaw);
      const fwdZ = -Math.cos(this.yaw);
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);

      this.targetFocus.x += (fwdX * panForward + rightX * panRight) * panSpeed;
      this.targetFocus.z += (fwdZ * panForward + rightZ * panRight) * panSpeed;
    }

    if (this.followGetter) {
      const live = this.followGetter();
      if (live) {
        // Carry the inertial frame along with the target's per-frame velocity (zero steady-state lag)
        if (this.lastFollowPos) {
          this.focus.x += live.x - this.lastFollowPos.x;
          this.focus.y += live.y - this.lastFollowPos.y;
          this.focus.z += live.z - this.lastFollowPos.z;
        }
        this.lastFollowPos = cloneVec3d(live);
        this.targetFocus.x = live.x;
        this.targetFocus.y = live.y;
        this.targetFocus.z = live.z;
      } else {
        this.followGetter = null;
        this.lastFollowPos = null;
      }
    }

    // Smoothly interpolate focus (floating origin) and exponential distance
    const k = 1 - Math.exp(-8.5 * dt);
    this.focus.x += (this.targetFocus.x - this.focus.x) * k;
    this.focus.y += (this.targetFocus.y - this.focus.y) * k;
    this.focus.z += (this.targetFocus.z - this.focus.z) * k;

    // Log-space zoom smoothing feels silky across 9 orders of magnitude
    const logCur = Math.log(this.distance);
    const logTgt = Math.log(this.targetDistance);
    this.distance = Math.exp(logCur + (logTgt - logCur) * k);

    this.updateCameraTransform();
  }

  /**
   * Because `this.focus` IS the floating origin, the camera always orbits around (0, 0, 0)
   * in render space at `this.distance`. Zero 32-bit float jitter anywhere in the solar system!
   */
  private updateCameraTransform(): void {
    const cosPitch = Math.cos(this.pitch);
    const cx = Math.sin(this.yaw) * cosPitch * this.distance;
    const cy = Math.sin(this.pitch) * this.distance;
    const cz = Math.cos(this.yaw) * cosPitch * this.distance;

    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
  }

  /**
   * Raycast mouse NDC (-1..1) onto a horizontal plane at `planeWorldY` (in 64-bit world meters).
   */
  public raycastHorizontalPlane(ndcX: number, ndcY: number, planeWorldY: number): Vec3d | null {
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const relY = planeWorldY - this.focus.y;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -relY);
    const hit = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(plane, hit)) return null;
    return vec3d(hit.x + this.focus.x, planeWorldY, hit.z + this.focus.z);
  }
}
