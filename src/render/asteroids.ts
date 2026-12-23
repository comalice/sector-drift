import * as THREE from 'three';
import { SeededRNG } from '../rng.ts';

export type ResourceVeinType = 'vol' | 'sil' | 'met' | 'hvy' | 'exo';

const VEIN_HEX: Record<ResourceVeinType, string> = {
  vol: '#50f0d8',
  sil: '#72d6f5',
  met: '#c9985a',
  hvy: '#f06050',
  exo: '#c59bff',
};

function hash3(x: number, y: number, z: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453;
  return n - Math.floor(n);
}

function noise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3(ix, iy, iz, seed);
  const n100 = hash3(ix + 1, iy, iz, seed);
  const n010 = hash3(ix, iy + 1, iz, seed);
  const n110 = hash3(ix + 1, iy + 1, iz, seed);
  const n001 = hash3(ix, iy, iz + 1, seed);
  const n101 = hash3(ix + 1, iy, iz + 1, seed);
  const n011 = hash3(ix, iy + 1, iz + 1, seed);
  const n111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;

  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;
  return nxy0 + (nxy1 - nxy0) * uz;
}

function ridgedRockNoise(x: number, y: number, z: number, seed: number): number {
  let v = 0;
  let amp = 0.55;
  let freq = 1.45;
  for (let i = 0; i < 4; i++) {
    const n = 1 - Math.abs(noise3(x * freq, y * freq, z * freq, seed + i * 7.3) * 2 - 1);
    v += amp * n * n;
    freq *= 2.1;
    amp *= 0.48;
  }
  return v;
}

/**
 * Builds a craggy, angular basalt rock geometry with flat fracture planes
 * and vertex-baked crevice AO (plus optional glowing mineral-vein vertex mask).
 */
export function buildCraggyRockGeometry(
  radius: number,
  detail: number,
  seed: number,
  stretch: [number, number, number] = [1.0, 0.78, 1.15],
  veinHex?: string,
): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(radius, detail);
  const geo = base.index ? base.toNonIndexed() : base;
  if (geo !== base) base.dispose();

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  const baseDark = new THREE.Color('#1d2126');
  const baseLit = new THREE.Color('#5b5852');
  const veinColor = veinHex ? new THREE.Color(veinHex) : null;
  const tmpColor = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const dir = v.clone().normalize();

    const ridge = ridgedRockNoise(dir.x, dir.y, dir.z, seed);
    const terraced = (Math.floor(ridge * 7) / 7) * 0.25 + ridge * 0.75;
    const disp = 0.68 + terraced * 0.54;

    v.set(dir.x * stretch[0], dir.y * stretch[1], dir.z * stretch[2]).multiplyScalar(radius * disp);
    pos.setXYZ(i, v.x, v.y, v.z);

    const ao = THREE.MathUtils.clamp((disp - 0.7) / 0.48, 0, 1);
    tmpColor.copy(baseDark).lerp(baseLit, ao * 0.85);

    if (veinColor) {
      const crack = ridgedRockNoise(
        dir.x * 2.8 + 4.1,
        dir.y * 2.8 - 2.3,
        dir.z * 2.8 + 1.9,
        seed + 33,
      );
      if (crack > 0.78 && ao < 0.55) {
        const veinMix = THREE.MathUtils.clamp((crack - 0.78) * 5.0, 0, 1);
        tmpColor.lerp(veinColor, veinMix * 0.85);
      }
    }

    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

interface BeltAsteroidEntity {
  x: number;
  y: number;
  z: number;
  radius: number;
  tone: number;
  was3D: boolean;
  matrix: THREE.Matrix4;
}

export interface MidgroundFieldHandle {
  group: THREE.Group;
  stats: { lod0Hero: number; lod1Mesh: number; lod2Pixel: number };
  setSun: (sunDir: THREE.Vector3, sunColor?: THREE.ColorRepresentation) => void;
  update: (dt: number, camera: THREE.PerspectiveCamera, viewportHeight: number) => void;
  dispose: () => void;
}

/**
 * Final LOD "N-pixel" 2D impostor shader:
 * - Zero fuzzy spheres! Sharp 1px–6px angular rock pixels.
 * - Either reflects crisp sunlight (near-pure solar glint with subtle basalt hue)
 *   OR cleanly occludes the background nebula/stars as a dark silhouette when backlit.
 */
const NPIXEL_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  attribute float aPxSize;
  attribute float aTone;

  varying float vTone;
  varying float vPhase;

  uniform vec3 uSunDir;
  uniform float uPixelRatio;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec4 mvPos = viewMatrix * wp;

    // Solar phase angle: +1 = camera looking with sunlight (bright reflection),
    // -1 = camera looking into the sun (dark occluding silhouette)
    vec3 toCam = normalize(cameraPosition - wp.xyz);
    vPhase = dot(toCam, normalize(uSunDir)) * 0.5 + 0.5;
    vTone = aTone;

    gl_PointSize = clamp(aPxSize, 1.0, 4.5) * uPixelRatio;
    gl_Position = projectionMatrix * mvPos;
    #include <logdepthbuf_vertex>
  }
`;

const NPIXEL_FRAG = /* glsl */ `
  precision mediump float;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  varying float vTone;
  varying float vPhase;

  uniform vec3 uSunColor;

  void main() {
    // Crisp faceted angular silhouette (diamond/hex-cut rock chip, not a fuzzy ball)
    vec2 p = abs(gl_PointCoord * 2.0 - 1.0);
    if (p.x + p.y > 1.38) discard;

    // Match 3D basalt rock albedo (#1d2126 -> #5b5852) so LOD1 <-> LOD2 never pops bright!
    vec3 basalt = mix(vec3(0.14, 0.16, 0.18), vec3(0.36, 0.33, 0.29), vTone);

    // Backlit rocks occlude background as dark silhouettes; sunlit rocks match 3D lit basalt
    float lit = smoothstep(0.18, 0.82, vPhase);
    vec3 darkOccluder = vec3(0.022, 0.028, 0.036);
    vec3 litBasalt = basalt * mix(vec3(0.92), uSunColor, 0.55) * 1.15;

    // Only rare high-albedo metallic/ice facets (top ~8%) catch a crisp brighter solar glint
    float rareGlint = smoothstep(0.91, 0.99, vTone) * smoothstep(0.68, 0.95, vPhase);
    vec3 col = mix(darkOccluder, litBasalt, lit) + uSunColor * rareGlint * 0.45;
    gl_FragColor = vec4(col, 1.0);
    #include <logdepthbuf_fragment>
  }
`;

/**
 * Unified Screen-Space-Pixel Asteroid LOD System + Far-System Landmarks:
 * Every belt asteroid is ONE real entity that seamlessly transitions at ~6.5px screen diameter:
 * - Close (>= 6.5px on screen): Rendered as a real 3D craggy InstancedMesh at its exact position.
 * - Far   (<  6.5px on screen): Rendered as a crisp 2D N-pixel occluder/sunlit glint.
 * Flying up to ANY distant glint seamlessly resolves it into a 3D rock—nothing ever vanishes!
 */
export function createSolarMidground(
  seed: string,
  sunDir: THREE.Vector3,
  pixelRatio = 1.0,
): MidgroundFieldHandle {
  const rng = new SeededRNG(`MIDGROUND::${seed}`);
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const slowSpinners: Array<{ obj: THREE.Object3D; axis: THREE.Vector3; speed: number }> = [];

  const rockMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.14,
    flatShading: true,
  });
  materials.push(rockMat);

  // 1. LOD 0 HERO ASTEROIDS WITH GLOWING RESOURCE VEINS (always 3D, 25m–80m)
  const veinOrder: ResourceVeinType[] = ['vol', 'met', 'hvy', 'sil', 'exo', 'met', 'vol'];
  for (let i = 0; i < veinOrder.length; i++) {
    const vein = veinOrder[i];
    const radius = rng.range(26, 78);
    const geo = buildCraggyRockGeometry(
      radius,
      3,
      40 + i * 17.3,
      [rng.range(0.85, 1.35), rng.range(0.68, 1.0), rng.range(0.85, 1.3)],
      VEIN_HEX[vein],
    );
    geometries.push(geo);

    const mesh = new THREE.Mesh(geo, rockMat);
    const ang = (i / veinOrder.length) * Math.PI * 2 + rng.range(-0.25, 0.25);
    const dist = rng.range(265, 680);
    mesh.position.set(Math.cos(ang) * dist, rng.range(-85, 95), Math.sin(ang) * dist);
    mesh.rotation.set(rng.range(0, 6.28), rng.range(0, 6.28), rng.range(0, 6.28));
    group.add(mesh);

    slowSpinners.push({
      obj: mesh,
      axis: new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize(),
      speed: rng.range(0.015, 0.045),
    });
  }

  // 2. UNIFIED BELT ASTEROID ENTITIES (2,400 rocks from 40m out to 13km!)
  // Each entity transitions seamlessly between 3D InstancedMesh (LOD 1) and 2D N-Pixel (LOD 2).
  const totalBelt = 2400;
  const entities: BeltAsteroidEntity[] = [];
  const dummy = new THREE.Object3D();

  for (let i = 0; i < totalBelt; i++) {
    let x: number;
    let y: number;
    let z: number;
    let radius: number;

    if (i < 220) {
      // Local foreground micro-asteroids around the ship & dust cloud (40m – 420m)
      const ang = rng.range(0, Math.PI * 2);
      const r = rng.range(40, 420);
      x = Math.cos(ang) * r;
      y = rng.range(-100, 100);
      z = Math.sin(ang) * r;
      radius = rng.range(1.2, 6.5);
    } else if (i < 1750) {
      // Main solar-system asteroid belt ring (900m – 5,500m)
      const ang = rng.range(0, Math.PI * 2);
      const r = rng.range(900, 5500);
      x = Math.cos(ang) * r;
      y = Math.sin(ang * 2.0 + 0.5) * 180 + (rng.next() - 0.5) * (r * 0.14);
      z = Math.sin(ang) * r;
      const u = rng.next();
      radius = u > 0.93 ? rng.range(55, 130) : u > 0.65 ? rng.range(18, 52) : rng.range(5, 18);
    } else {
      // Far outer-rim asteroid hulks (5,500m – 13,500m)
      const ang = rng.range(0, Math.PI * 2);
      const r = rng.range(5500, 13500);
      x = Math.cos(ang) * r;
      y = Math.sin(ang * 1.5 - 0.3) * 260 + (rng.next() - 0.5) * (r * 0.12);
      z = Math.sin(ang) * r;
      const u = rng.next();
      radius = u > 0.9 ? rng.range(85, 195) : rng.range(22, 80);
    }

    dummy.position.set(x, y, z);
    dummy.rotation.set(rng.range(0, 6.28), rng.range(0, 6.28), rng.range(0, 6.28));
    dummy.scale.set(
      radius * rng.range(0.78, 1.32),
      radius * rng.range(0.65, 1.12),
      radius * rng.range(0.8, 1.28),
    );
    dummy.updateMatrix();

    entities.push({
      x,
      y,
      z,
      radius,
      tone: rng.next(),
      was3D: false,
      matrix: dummy.matrix.clone(),
    });
  }

  // LOD 1: Dynamic 3D InstancedMesh pool (holds whichever belt rocks are >= 3px on screen)
  const maxLod1 = 1400;
  const lod1Geo = buildCraggyRockGeometry(1.0, 1, 19.7, [1.15, 0.78, 0.98]);
  geometries.push(lod1Geo);
  const lod1Inst = new THREE.InstancedMesh(lod1Geo, rockMat, maxLod1);
  lod1Inst.frustumCulled = false;
  lod1Inst.count = 0;
  group.add(lod1Inst);

  // LOD 2: Dynamic 2D N-Pixel Occluder/Glint buffer (holds whichever belt rocks are < 6.5px)
  const pxPos = new Float32Array(totalBelt * 3);
  const pxSizes = new Float32Array(totalBelt);
  const pxTones = new Float32Array(totalBelt);

  const lod2Geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(pxPos, 3);
  const sizeAttr = new THREE.BufferAttribute(pxSizes, 1);
  const toneAttr = new THREE.BufferAttribute(pxTones, 1);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  sizeAttr.setUsage(THREE.DynamicDrawUsage);
  toneAttr.setUsage(THREE.DynamicDrawUsage);
  lod2Geo.setAttribute('position', posAttr);
  lod2Geo.setAttribute('aPxSize', sizeAttr);
  lod2Geo.setAttribute('aTone', toneAttr);
  geometries.push(lod2Geo);

  const lod2Mat = new THREE.ShaderMaterial({
    vertexShader: NPIXEL_VERT,
    fragmentShader: NPIXEL_FRAG,
    transparent: false,
    depthTest: true,
    depthWrite: true,
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uSunColor: { value: new THREE.Color('#ffdfa8') },
      uPixelRatio: { value: pixelRatio },
    },
  });
  materials.push(lod2Mat);

  const lod2Points = new THREE.Points(lod2Geo, lod2Mat);
  lod2Points.frustumCulled = false;
  group.add(lod2Points);

  // 3. FAR-SYSTEM ANCHORABLE MOONLET (210m craggy basalt body at ~1,850m)
  const moonletGeo = buildCraggyRockGeometry(210, 3, 203.1, [1.18, 0.86, 0.96], VEIN_HEX.hvy);
  geometries.push(moonletGeo);
  const moonlet = new THREE.Mesh(moonletGeo, rockMat);
  moonlet.position.set(1420, 190, -1350);
  group.add(moonlet);
  slowSpinners.push({
    obj: moonlet,
    axis: new THREE.Vector3(0.2, 0.95, 0.1).normalize(),
    speed: 0.008,
  });

  const stats = {
    lod0Hero: veinOrder.length + 1,
    lod1Mesh: 0,
    lod2Pixel: 0,
  };

  let lodTimer = 1; // Trigger immediate bucket on frame 0
  // Switch at ~3px diameter where 3D mesh & 2D pixel are visually identical,
  // with hysteresis (2.6px <-> 3.2px) so rocks on the boundary never flicker.
  const LOD_PROMOTE_PX = 3.2;
  const LOD_DEMOTE_PX = 2.6;

  function rebuildLodBuckets(camera: THREE.PerspectiveCamera, viewportHeight: number): void {
    const camPos = camera.position;
    const focalPx = viewportHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)));

    let mCount = 0;
    let pCount = 0;

    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      const dx = e.x - camPos.x;
      const dy = e.y - camPos.y;
      const dz = e.z - camPos.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const pxDiam = (2 * e.radius * focalPx) / dist;

      const want3D = e.was3D ? pxDiam >= LOD_DEMOTE_PX : pxDiam >= LOD_PROMOTE_PX;

      if (want3D && mCount < maxLod1) {
        e.was3D = true;
        lod1Inst.setMatrixAt(mCount++, e.matrix);
      } else {
        e.was3D = false;
        if (pxDiam >= 0.55) {
          pxPos[pCount * 3] = e.x;
          pxPos[pCount * 3 + 1] = e.y;
          pxPos[pCount * 3 + 2] = e.z;
          // Slight 1.15x compensation for diamond-clip edge so 3px 2D matches 3px 3D width
          pxSizes[pCount] = Math.max(1.0, Math.min(4.0, pxDiam * 1.15));
          pxTones[pCount] = e.tone;
          pCount++;
        }
      }
    }

    lod1Inst.count = mCount;
    lod1Inst.instanceMatrix.needsUpdate = true;

    lod2Geo.setDrawRange(0, pCount);
    posAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    toneAttr.needsUpdate = true;

    stats.lod1Mesh = mCount;
    stats.lod2Pixel = pCount;
  }

  return {
    group,
    stats,
    setSun(nextSunDir: THREE.Vector3, nextSunColor?: THREE.ColorRepresentation) {
      const n = nextSunDir.clone().normalize();
      lod2Mat.uniforms.uSunDir.value.copy(n);
      if (nextSunColor !== undefined) {
        lod2Mat.uniforms.uSunColor.value.set(nextSunColor);
      }
    },
    update(dt: number, camera: THREE.PerspectiveCamera, viewportHeight: number) {
      for (const s of slowSpinners) {
        s.obj.rotateOnAxis(s.axis, s.speed * dt);
      }
      // Re-bucket LODs at ~25Hz (<0.15ms in JS)
      lodTimer += dt;
      if (lodTimer >= 0.04) {
        lodTimer = 0;
        rebuildLodBuckets(camera, viewportHeight);
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
