import * as THREE from 'three';

const BH_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  varying vec3 vWorldPos;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
    #include <logdepthbuf_vertex>
  }
`;

/**
 * Standalone Physically Based Schwarzschild Black Hole (Gargantua):
 * - Integrates exact Schwarzschild null geodesics: a = -1.5 * h^2 * r / |r|^5
 * - Volumetric finite-thickness Keplerian accretion disk with swirling plasma filaments
 *   & relativistic Doppler beaming (hot white-gold approaching, deep amber-crimson receding)
 * - Razor-sharp pitch-black event horizon + crisp Einstein photon ring (r ~ 1.5 Rs)
 * - Live gravitational lensing of the baked sector CubeTexture!
 */
const BH_FRAG = /* glsl */ `
  precision highp float;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  varying vec3 vWorldPos;

  uniform vec3 uCenter;
  uniform float uRs;           // Schwarzschild radius in world meters
  uniform float uTime;
  uniform mat3 uDiskInvRot;    // World -> disk-local space (disk lies in y = 0)
  uniform samplerCube uEnvMap; // Baked sector skybox for real gravitational lensing

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * noise2(p);
      p = p * 2.12 + vec2(13.7, 29.1);
      a *= 0.5;
    }
    return v;
  }

  vec3 hash33(vec3 p3) {
    p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yxx) * p3.zyx);
  }

  // Crisp 3D starfield sampled along the GRAVITATIONALLY BENT exit ray so stars visibly
  // stretch into Einstein rings & twin lensed images even against PITCH BLACK skyboxes!
  vec3 lensedStars(vec3 dir) {
    vec3 col = vec3(0.0);
    for (int layer = 0; layer < 2; layer++) {
      float scale = layer == 0 ? 75.0 : 140.0;
      float thresh = layer == 0 ? 0.945 : 0.91;
      vec3 p = dir * scale + float(layer) * 17.3;
      vec3 cell = floor(p);
      vec3 f = fract(p);
      vec3 rnd = hash33(cell);
      if (rnd.x > thresh) {
        vec3 sp = 0.18 + 0.64 * hash33(cell + 19.7);
        float d = length(f - sp);
        float core = exp(-d * d * 420.0);
        vec3 tint = mix(vec3(0.75, 0.88, 1.0), vec3(1.0, 0.88, 0.72), rnd.z);
        col += tint * core * (0.7 + 1.1 * rnd.y);
      }
    }
    return col;
  }

  // Volumetric accretion disk density & blackbody plasma emission with live Keplerian plasma knots
  vec3 evalDiskVolume(vec3 p, vec3 rayDir, float stepLen) {
    float r = length(p.xz);
    float innerR = 2.05;
    float outerR = 8.6;
    if (r < innerR || r > outerR) return vec3(0.0);

    // Flared thin disk scale height (thinner at ISCO, gently flared outward)
    float halfH = mix(0.08, 0.30, (r - innerR) / (outerR - innerR));
    float vy = p.y / max(halfH, 1e-4);
    float vert = exp(-(vy * vy));
    if (vert < 0.01) return vec3(0.0);

    float tRad = (r - innerR) / (outerR - innerR);
    // True Keplerian differential rotation: inner ISCO plasma whips much faster than outer rim!
    float omega = 3.2 / pow(max(r, 1e-4), 1.45);
    float angle = atan(p.z, p.x) - uTime * omega;

    // Spiraling filamentous plasma lanes + bright orbiting hot-spot knots
    float spiral = angle + r * 1.65;
    float n1 = fbm3(vec2(r * 2.5, spiral * 2.0));
    float n2 = fbm3(vec2(r * 5.8 - uTime * 0.22, spiral * 4.2));
    float hotKnots = pow(smoothstep(0.55, 0.92, fbm3(vec2(r * 3.2, angle * 3.0))), 2.2) * 1.6;
    float rings = 0.55 + 0.45 * sin(r * 13.0 + n1 * 5.0);
    float radialEnv = smoothstep(0.0, 0.08, tRad) * pow(max(0.0, 1.0 - tRad), 1.55);
    float dens = vert * radialEnv * (rings * (0.42 + 0.88 * n2) + hotKnots);

    // Relativistic Doppler beaming
    vec3 tangentVel = normalize(vec3(-p.z, 0.0, p.x));
    float doppler = dot(tangentVel, -rayDir);
    float beam = pow(clamp(1.0 + doppler * 0.55, 0.30, 2.05), 2.1);

    // Gargantua blackbody ramp: blinding white-cream ISCO -> luminous gold -> warm ember
    vec3 hotCore = vec3(1.60, 1.52, 1.42);
    vec3 midGold = vec3(1.45, 0.88, 0.36);
    vec3 outerEmber = vec3(0.85, 0.24, 0.06);
    vec3 col = mix(hotCore, midGold, smoothstep(0.0, 0.38, tRad));
    col = mix(col, outerEmber, smoothstep(0.38, 0.96, tRad));

    vec3 dopplerTint = mix(vec3(1.0, 0.56, 0.32), vec3(0.85, 0.96, 1.25), doppler * 0.5 + 0.5);
    return col * dopplerTint * dens * beam * stepLen * 2.8;
  }

  void main() {
    float boundR = 10.5; // Bounding sphere in Rs units
    vec3 rayDirW = normalize(vWorldPos - cameraPosition);

    vec3 camL = uDiskInvRot * ((cameraPosition - uCenter) / uRs);
    vec3 dirL = normalize(uDiskInvRot * rayDirW);

    float b = dot(camL, dirL);
    float c = dot(camL, camL) - boundR * boundR;
    float disc = b * b - c;
    if (disc < 0.0) discard;

    float tStart = max(0.0, -b - sqrt(disc));
    vec3 pos = camL + dirL * tStart;
    vec3 dir = dirL;

    vec3 hVec = cross(pos, dir);
    float h2 = dot(hVec, hVec);

    vec3 diskAccum = vec3(0.0);
    bool captured = false;
    float minR = 100.0;

    // 56 adaptive null-geodesic integration steps
    for (int i = 0; i < 56; i++) {
      float r2 = dot(pos, pos);
      float r = sqrt(r2);
      minR = min(minR, r);

      if (r < 1.02) {
        captured = true;
        break;
      }
      if (r > boundR * 1.05 && i > 4) {
        break;
      }

      float stepLen = clamp(r * 0.13, 0.055, 0.52);

      // Exact Schwarzschild null-geodesic acceleration
      vec3 accel = -1.5 * h2 * pos / (r2 * r2 * r);
      vec3 nextDir = normalize(dir + accel * stepLen);
      vec3 nextPos = pos + nextDir * stepLen;

      // Accumulate volumetric accretion disk plasma along the bent ray
      if (abs(pos.y) < 0.75 || pos.y * nextPos.y <= 0.0) {
        vec3 midP = (pos + nextPos) * 0.5;
        diskAccum += evalDiskVolume(midP, nextDir, stepLen);
      }

      pos = nextPos;
      dir = nextDir;
    }

    // Razor-sharp Einstein photon ring hugging the r = 1.5 photon sphere
    float prD = (minR - 1.51) * 9.5;
    float photonRing = exp(-(prD * prD)) * (captured ? 0.35 : 1.35);
    vec3 ringCol = vec3(1.5, 1.2, 0.8) * photonRing * 0.85;

    vec3 bgCol = vec3(0.0);
    float alpha = 1.0;
    if (!captured) {
      vec3 exitDirW = normalize(transpose(uDiskInvRot) * dir);
      // Sample BOTH the baked nebula CubeTexture AND crisp stars along the gravitationally bent ray!
      bgCol = textureCube(uEnvMap, vec3(-exitDirW.x, exitDirW.y, exitDirW.z)).rgb;
      bgCol += lensedStars(exitDirW);
      float impact = sqrt(h2);
      float edgeMask = 1.0 - smoothstep(boundR * 0.70, boundR * 0.99, impact);
      float lumDisk = max(diskAccum.r, max(diskAccum.g, diskAccum.b));
      alpha = clamp(edgeMask + lumDisk * 2.2, 0.0, 1.0);
      if (alpha < 0.004) discard;
    }

    vec3 finalCol = bgCol + diskAccum + ringCol;
    gl_FragColor = vec4(finalCol, alpha);
    #include <logdepthbuf_fragment>
  }
`;

export interface BlackHoleHandle {
  group: THREE.Group;
  lightColor: string;
  lightIntensity: number;
  setPosition: (pos: THREE.Vector3) => void;
  setEnvMap: (cubeTex: THREE.CubeTexture) => void;
  update: (timeSec: number, dt: number) => void;
  dispose: () => void;
}

/**
 * Standalone Physically Based Schwarzschild Black Hole (Gargantua).
 */
export function createBlackHole(
  initialPos: THREE.Vector3,
  envMap: THREE.CubeTexture,
): BlackHoleHandle {
  const group = new THREE.Group();
  // Supermassive-scale Schwarzschild radius (~1.8M km -> dramatic visible Gargantua silhouette at 0.2–2 AU!)
  const rs = 1_800_000_000;
  const boundR = rs * 10.5;

  const diskEuler = new THREE.Euler(0.28, 0.15, -0.22, 'YXZ');
  const diskRotM4 = new THREE.Matrix4().makeRotationFromEuler(diskEuler);
  const diskInvRot = new THREE.Matrix3().setFromMatrix4(diskRotM4.clone().invert());

  const bhGeo = new THREE.SphereGeometry(boundR, 48, 36);
  const bhMat = new THREE.ShaderMaterial({
    vertexShader: BH_VERT,
    fragmentShader: BH_FRAG,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uCenter: { value: new THREE.Vector3() },
      uRs: { value: rs },
      uTime: { value: 0 },
      uDiskInvRot: { value: diskInvRot },
      uEnvMap: { value: envMap },
    },
  });

  const bhMesh = new THREE.Mesh(bhGeo, bhMat);
  bhMesh.frustumCulled = false;
  bhMesh.renderOrder = 10;
  group.add(bhMesh);

  group.position.copy(initialPos);
  bhMat.uniforms.uCenter.value.copy(initialPos);

  return {
    group,
    lightColor: '#ffd6a0',
    lightIntensity: 2.3,
    setPosition(pos: THREE.Vector3) {
      group.position.copy(pos);
      bhMat.uniforms.uCenter.value.copy(pos);
    },
    setEnvMap(nextCube: THREE.CubeTexture) {
      bhMat.uniforms.uEnvMap.value = nextCube;
    },
    update(timeSec: number, _dt: number) {
      bhMat.uniforms.uTime.value = timeSec;
    },
    dispose() {
      bhGeo.dispose();
      bhMat.dispose();
    },
  };
}
