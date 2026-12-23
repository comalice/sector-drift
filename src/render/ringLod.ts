import * as THREE from 'three';

/**
 * 6-Level Screen-Space-Pixel Planetary Ring LOD (`createPlanetaryRingLod`):
 * Breaks planetary rings out of a flat 2D plane into a living 3D volume of ice & basalt
 * chunks as the camera approaches, using a camera-local grid-snapped toroidal bubble
 * (only 4 GPU draw calls total — potato-GPU friendly!).
 *
 * LOD 5 (< 0.5 px):  Pure analytic shader ring plane (0 extra draw calls)
 * LOD 4 (0.5–1.8px): Ring plane + 3D vertical micro-dust haze points
 * LOD 3 (1.8–5.0px): Crisp 2D N-pixel sunlit/shadowed ice & basalt chips (THREE.Points)
 * LOD 2 (5.0–14px):  Low-poly 3D tumbling InstancedMesh boulders (Icosahedron detail 0)
 * LOD 1 (14–42px):   Mid-poly faceted 3D InstancedMesh shards (Icosahedron detail 1)
 * LOD 0 (>= 42px):   Hero ridged-multifractal close-up icebergs/boulders (detail 3)
 */

const CHIP_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  attribute float aRadius;
  attribute vec3 aAlbedo;
  attribute float aSeed;

  varying vec3 vColor;
  varying float vSeed;

  uniform float uFocalPx;
  uniform float uPixelRatio;
  uniform vec3 uSunDir;
  uniform vec3 uPlanetPos;
  uniform float uPlanetRadius;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec4 mv = viewMatrix * wp;
    float dist = max(1.0, -mv.z);

    // Analytic planet shadow test so ring chips darken cleanly inside the planet's umbra!
    vec3 rel = wp.xyz - uPlanetPos;
    float proj = dot(rel, uSunDir);
    float shadow = 1.0;
    if (proj < 0.0) {
      float perp2 = dot(rel, rel) - proj * proj;
      float r2 = uPlanetRadius * uPlanetRadius;
      shadow = smoothstep(r2 * 0.96, r2 * 1.06, perp2);
    }

    float px = clamp((aRadius * 2.0 / dist) * uFocalPx, 1.2, 6.5);
    gl_PointSize = px * uPixelRatio;
    vColor = aAlbedo * mix(0.08, 1.15, shadow);
    vSeed = aSeed;

    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }
`;

const CHIP_FRAG = /* glsl */ `
  precision mediump float;
  #include <common>
  #include <logdepthbuf_pars_fragment>

  varying vec3 vColor;
  varying float vSeed;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    // Crisp jagged rocky silhouette (NOT a soft round fuzzy dot!)
    float ang = atan(p.y, p.x);
    float edge = 0.78 + 0.18 * sin(ang * 3.0 + vSeed * 12.0) + 0.10 * cos(ang * 5.0 - vSeed * 7.0);
    if (length(p) > edge) discard;
    float lit = 0.72 + 0.28 * clamp(-p.x * 0.6 - p.y * 0.5 + 0.5, 0.0, 1.0);
    gl_FragColor = vec4(vColor * lit, 1.0);
    #include <logdepthbuf_fragment>
  }
`;

const HAZE_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  attribute float aSize;
  varying float vAlpha;

  uniform float uFocalPx;
  uniform float uPixelRatio;
  uniform float uOpacity;

  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float dist = max(1.0, -mv.z);
    gl_PointSize = clamp((aSize / dist) * uFocalPx * uPixelRatio, 4.0, 48.0);
    vAlpha = uOpacity * smoothstep(200.0, 1800.0, dist);
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }
`;

const HAZE_FRAG = /* glsl */ `
  precision mediump float;
  #include <common>
  #include <logdepthbuf_pars_fragment>

  varying float vAlpha;
  uniform vec3 uColor;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float a = exp(-r2 * 3.8) * vAlpha;
    if (a < 0.005) discard;
    gl_FragColor = vec4(uColor, a);
    #include <logdepthbuf_fragment>
  }
`;

function hash3(x: number, y: number, z: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function makeRidgedGeometry(detail: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n1 = Math.abs(Math.sin(v.x * 3.7 + v.y * 2.3) * Math.cos(v.z * 3.1 - v.x * 1.9));
    const n2 = Math.abs(Math.sin(v.y * 7.1 - v.z * 5.3) * Math.cos(v.x * 6.4));
    const disp = 0.78 + (1.0 - n1) * 0.28 + (1.0 - n2) * 0.10;
    v.multiplyScalar(disp);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

export interface PlanetaryRingLodHandle {
  group: THREE.Group;
  /** Current active highest LOD level (5 = far flat plane, 0 = close-up hero icebergs). */
  getActiveLod: () => number;
  update: (
    camera: THREE.PerspectiveCamera,
    viewportHeightPx: number,
    planetWorldPos: THREE.Vector3,
    planetQuaternion: THREE.Quaternion,
    sunDir: THREE.Vector3,
    timeSec: number,
  ) => void;
  dispose: () => void;
}

export function createPlanetaryRingLod(
  planetRadiusM: number,
  ringInnerM: number,
  ringOuterM: number,
  baseColorHex: string,
): PlanetaryRingLodHandle {
  const group = new THREE.Group();
  const baseCol = new THREE.Color(baseColorHex);

  const MAX_CHIPS = 1100;
  const MAX_LOD2 = 220;
  const MAX_LOD1 = 96;
  const MAX_LOD0 = 24;
  const MAX_HAZE = 140;

  // LOD 4: Volumetric micro-dust haze points
  const hazePos = new Float32Array(MAX_HAZE * 3);
  const hazeSize = new Float32Array(MAX_HAZE);
  const hazeGeo = new THREE.BufferGeometry();
  hazeGeo.setAttribute('position', new THREE.BufferAttribute(hazePos, 3));
  hazeGeo.setAttribute('aSize', new THREE.BufferAttribute(hazeSize, 1));
  const hazeMat = new THREE.ShaderMaterial({
    vertexShader: HAZE_VERT,
    fragmentShader: HAZE_FRAG,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uFocalPx: { value: 600 },
      uPixelRatio: { value: 1 },
      uOpacity: { value: 0.16 },
      uColor: { value: baseCol.clone().multiplyScalar(0.85) },
    },
  });
  const hazePoints = new THREE.Points(hazeGeo, hazeMat);
  hazePoints.frustumCulled = false;
  group.add(hazePoints);

  // LOD 3: Crisp 2D N-pixel ice & basalt chips
  const chipPos = new Float32Array(MAX_CHIPS * 3);
  const chipRad = new Float32Array(MAX_CHIPS);
  const chipAlb = new Float32Array(MAX_CHIPS * 3);
  const chipSeed = new Float32Array(MAX_CHIPS);
  const chipGeo = new THREE.BufferGeometry();
  chipGeo.setAttribute('position', new THREE.BufferAttribute(chipPos, 3));
  chipGeo.setAttribute('aRadius', new THREE.BufferAttribute(chipRad, 1));
  chipGeo.setAttribute('aAlbedo', new THREE.BufferAttribute(chipAlb, 3));
  chipGeo.setAttribute('aSeed', new THREE.BufferAttribute(chipSeed, 1));
  const chipMat = new THREE.ShaderMaterial({
    vertexShader: CHIP_VERT,
    fragmentShader: CHIP_FRAG,
    transparent: false,
    depthWrite: true,
    uniforms: {
      uFocalPx: { value: 600 },
      uPixelRatio: { value: 1 },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uPlanetPos: { value: new THREE.Vector3() },
      uPlanetRadius: { value: planetRadiusM },
    },
  });
  const chipPoints = new THREE.Points(chipGeo, chipMat);
  chipPoints.frustumCulled = false;
  group.add(chipPoints);

  // LOD 2 / LOD 1 / LOD 0: 3D InstancedMesh boulders (progressive vertex detail!)
  const rockMat = new THREE.MeshStandardMaterial({
    color: baseCol.clone().lerp(new THREE.Color('#c8d4dc'), 0.35),
    roughness: 0.84,
    metalness: 0.14,
    flatShading: true,
  });

  const geoLod2 = makeRidgedGeometry(0);
  const geoLod1 = makeRidgedGeometry(1);
  const geoLod0 = makeRidgedGeometry(3);

  const meshLod2 = new THREE.InstancedMesh(geoLod2, rockMat, MAX_LOD2);
  const meshLod1 = new THREE.InstancedMesh(geoLod1, rockMat, MAX_LOD1);
  const meshLod0 = new THREE.InstancedMesh(geoLod0, rockMat, MAX_LOD0);
  meshLod2.frustumCulled = false;
  meshLod1.frustumCulled = false;
  meshLod0.frustumCulled = false;
  group.add(meshLod2, meshLod1, meshLod0);

  let activeLod = 5;
  const invQuat = new THREE.Quaternion();
  const camLocal = new THREE.Vector3();
  const worldPt = new THREE.Vector3();
  const tmpMat = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpScale = new THREE.Vector3();
  const tmpCol = new THREE.Color();
  const tmpRockPos = new THREE.Vector3();

  // Precomputed stable local entity offsets inside a 7x3x7 spatial hash bubble
  let lastCellKey = '';
  let lastTumbleSec = -Infinity;

  return {
    group,
    getActiveLod: () => activeLod,
    update(camera, viewportHeightPx, planetWorldPos, planetQuaternion, sunDir, timeSec) {
      // Transform camera into planet's tilted ring-plane local frame (ring lies in local y = 0!)
      invQuat.copy(planetQuaternion).invert();
      camLocal.copy(camera.position).sub(planetWorldPos).applyQuaternion(invQuat);

      const radial = Math.hypot(camLocal.x, camLocal.z);
      const clampedR = THREE.MathUtils.clamp(radial, ringInnerM, ringOuterM);
      const dRadial = radial - clampedR;
      const dRing = Math.hypot(dRadial, camLocal.y);

      const fovRad = THREE.MathUtils.degToRad(camera.fov);
      const focalPx = (viewportHeightPx * 0.5) / Math.tan(fovRad * 0.5);
      // Reference 120m ring boulder diameter in screen pixels at current ring distance
      const pxRef = (240 / Math.max(1, dRing)) * focalPx;

      // Determine active 6-level LOD tier (5 = far flat plane, 0 = close-up hero icebergs)
      if (pxRef < 0.5) activeLod = 5;
      else if (pxRef < 1.8) activeLod = 4;
      else if (pxRef < 5.0) activeLod = 3;
      else if (pxRef < 14.0) activeLod = 2;
      else if (pxRef < 42.0) activeLod = 1;
      else activeLod = 0;

      // LOD 5: Far orbital view — zero extra geometry!
      if (activeLod === 5) {
        group.visible = false;
        return;
      }

      group.visible = true;

      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      hazeMat.uniforms.uFocalPx.value = focalPx;
      hazeMat.uniforms.uPixelRatio.value = dpr;
      hazeMat.uniforms.uOpacity.value = THREE.MathUtils.clamp((pxRef - 0.45) * 0.12, 0.0, 0.18);
      hazePoints.visible = activeLod <= 4;

      chipMat.uniforms.uFocalPx.value = focalPx;
      chipMat.uniforms.uPixelRatio.value = dpr;
      chipMat.uniforms.uSunDir.value.copy(sunDir).normalize();
      chipMat.uniforms.uPlanetPos.value.copy(planetWorldPos);
      chipPoints.visible = activeLod <= 3;

      // Adaptive cell size scales smoothly with camera distance to ring so bubble always fills view!
      const cellSize = Math.max(650, Math.min(18_000, dRing * 0.32));
      const anchorAng = Math.atan2(camLocal.z, camLocal.x);
      const anchorX = Math.cos(anchorAng) * clampedR;
      const anchorZ = Math.sin(anchorAng) * clampedR;

      const cx = Math.floor(anchorX / cellSize);
      const cz = Math.floor(anchorZ / cellSize);
      const cellKey = `${cx},${cz},${Math.round(cellSize / 200)},${activeLod}`;

      // Rebuild deterministic cell-snapped rock/chip placements when moving across cells, plus a
      // throttled ~15 Hz tumble refresh for the animated close-up LODs (0-2) only.
      const cellChanged = cellKey !== lastCellKey;
      const tumbleDue = activeLod <= 2 && timeSec - lastTumbleSec >= 1 / 15;
      if (cellChanged || tumbleDue) {
        if (cellChanged) lastCellKey = cellKey;
        if (activeLod <= 2) lastTumbleSec = timeSec;
        const ringHalfH = Math.max(180, (ringOuterM - ringInnerM) * 0.0045);

        let chipCount = 0;
        let lod2Count = 0;
        let lod1Count = 0;
        let lod0Count = 0;
        let hazeCount = 0;

        for (let gx = -3; gx <= 3; gx++) {
          for (let gz = -3; gz <= 3; gz++) {
            const ix = cx + gx;
            const iz = cz + gz;

            // 1–3 volumetric haze puffs per cell (LOD 4+)
            if (hazeCount < MAX_HAZE) {
              const hx = (ix + hash3(ix, 1, iz)) * cellSize;
              const hz = (iz + hash3(ix, 2, iz)) * cellSize;
              const hr = Math.hypot(hx, hz);
              if (hr >= ringInnerM && hr <= ringOuterM) {
                hazePos[hazeCount * 3] = hx;
                hazePos[hazeCount * 3 + 1] = (hash3(ix, 3, iz) - 0.5) * ringHalfH * 1.6;
                hazePos[hazeCount * 3 + 2] = hz;
                hazeSize[hazeCount] = cellSize * 0.9;
                hazeCount++;
              }
            }

            if (activeLod > 3) continue;

            // Deterministic rock population per spatial cell (zero popping!)
            const perCell = 22;
            for (let k = 0; k < perCell; k++) {
              const s1 = hash3(ix * 31 + k, 7, iz * 17 + k);
              const s2 = hash3(ix * 13 + k, 19, iz * 29 + k);
              const s3 = hash3(ix * 41 + k, 37, iz * 11 + k);
              const s4 = hash3(ix * 53 + k, 71, iz * 43 + k);

              const rx = (ix + s1) * cellSize;
              const rz = (iz + s2) * cellSize;
              const rr = Math.hypot(rx, rz);
              if (rr < ringInnerM || rr > ringOuterM) continue;

              // Cassini-style ring gap modulation so 3D rocks match the visual bands!
              const tRing = (rr - ringInnerM) / Math.max(1, ringOuterM - ringInnerM);
              if (tRing > 0.54 && tRing < 0.61) continue;

              const ry = (s3 - 0.5) * 2.0 * ringHalfH;
              // Power-law boulder size distribution: lots of 8–35m chunks, rare 90–240m icebergs
              const rockRad = 10 + Math.pow(s4, 3.2) * 220;

              // Compute per-rock screen pixel diameter for crisp LOD 3 / 2 / 1 / 0 bucketing
              worldPt.set(rx, ry, rz).applyQuaternion(planetQuaternion).add(planetWorldPos);
              const distToCam = Math.max(1, worldPt.distanceTo(camera.position));
              const rockPx = ((rockRad * 2.0) / distToCam) * focalPx;

              if (rockPx >= 42.0 && lod0Count < MAX_LOD0) {
                tmpEuler.set(s1 * 6.28 + timeSec * 0.04, s2 * 6.28 + timeSec * 0.03, s3 * 6.28);
                tmpQuat.setFromEuler(tmpEuler);
                tmpScale.set(rockRad, rockRad * (0.65 + s3 * 0.45), rockRad * (0.72 + s1 * 0.35));
                tmpMat.compose(tmpRockPos.set(rx, ry, rz), tmpQuat, tmpScale);
                meshLod0.setMatrixAt(lod0Count++, tmpMat);
              } else if (rockPx >= 14.0 && lod1Count < MAX_LOD1) {
                tmpEuler.set(s1 * 6.28 + timeSec * 0.06, s2 * 6.28 + timeSec * 0.05, s3 * 6.28);
                tmpQuat.setFromEuler(tmpEuler);
                tmpScale.set(rockRad, rockRad * (0.68 + s3 * 0.4), rockRad * (0.75 + s2 * 0.3));
                tmpMat.compose(tmpRockPos.set(rx, ry, rz), tmpQuat, tmpScale);
                meshLod1.setMatrixAt(lod1Count++, tmpMat);
              } else if (rockPx >= 4.2 && lod2Count < MAX_LOD2) {
                tmpEuler.set(s1 * 6.28 + timeSec * 0.08, s2 * 6.28, s3 * 6.28);
                tmpQuat.setFromEuler(tmpEuler);
                tmpScale.setScalar(rockRad);
                tmpMat.compose(tmpRockPos.set(rx, ry, rz), tmpQuat, tmpScale);
                meshLod2.setMatrixAt(lod2Count++, tmpMat);
              } else if (chipCount < MAX_CHIPS) {
                chipPos[chipCount * 3] = rx;
                chipPos[chipCount * 3 + 1] = ry;
                chipPos[chipCount * 3 + 2] = rz;
                chipRad[chipCount] = rockRad;
                tmpCol.copy(baseCol).offsetHSL(0, 0, (s4 - 0.5) * 0.25);
                chipAlb[chipCount * 3] = tmpCol.r;
                chipAlb[chipCount * 3 + 1] = tmpCol.g;
                chipAlb[chipCount * 3 + 2] = tmpCol.b;
                chipSeed[chipCount] = s1;
                chipCount++;
              }
            }
          }
        }

        hazeGeo.setDrawRange(0, hazeCount);
        (hazeGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
        (hazeGeo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;

        chipGeo.setDrawRange(0, chipCount);
        (chipGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
        (chipGeo.attributes.aRadius as THREE.BufferAttribute).needsUpdate = true;
        (chipGeo.attributes.aAlbedo as THREE.BufferAttribute).needsUpdate = true;
        (chipGeo.attributes.aSeed as THREE.BufferAttribute).needsUpdate = true;

        meshLod2.count = lod2Count;
        meshLod2.visible = lod2Count > 0;
        meshLod2.instanceMatrix.needsUpdate = true;

        meshLod1.count = lod1Count;
        meshLod1.visible = lod1Count > 0;
        meshLod1.instanceMatrix.needsUpdate = true;

        meshLod0.count = lod0Count;
        meshLod0.visible = lod0Count > 0;
        meshLod0.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      hazeGeo.dispose();
      hazeMat.dispose();
      chipGeo.dispose();
      chipMat.dispose();
      geoLod2.dispose();
      geoLod1.dispose();
      geoLod0.dispose();
      rockMat.dispose();
    },
  };
}
