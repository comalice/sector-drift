import * as THREE from 'three';

export type StarArchetype = 'g_gold' | 'k_amber' | 'm_red' | 'o_blue' | 'pulsar';

export interface StarSpec {
  id: StarArchetype;
  label: string;
  /** Physical visual radius in meters (placed at logarithmic-depth scale). */
  radiusM: number;
  /** Searing hot center color. */
  coreColor: string;
  /** Mid-photosphere convective plasma color. */
  midColor: string;
  /** Rich saturated limb-darkening & chromosphere color. */
  limbColor: string;
  /** Directional sunlight color cast onto the sector's ships, asteroids & planets. */
  lightColor: string;
  /** Sunlight intensity multiplier. */
  lightIntensity: number;
  /** Sunspot darkness factor (higher on cool M-class red dwarfs!). */
  spotStrength: number;
  /** Corona billboard radius multiplier. */
  coronaScale: number;
  /** Whether to spawn twin rotating relativistic polar jets (Pulsar). */
  hasJets: boolean;
}

export const STAR_SPECS: Record<StarArchetype, StarSpec> = {
  g_gold: {
    id: 'g_gold',
    label: 'G · PALE GOLD',
    radiusM: 696_000_000, // 696,000 km (Sun!)
    coreColor: '#fffdf2',
    midColor: '#ffe094',
    limbColor: '#e87828',
    lightColor: '#ffe6bc',
    lightIntensity: 2.9,
    spotStrength: 0.32,
    coronaScale: 5.2,
    hasJets: false,
  },
  k_amber: {
    id: 'k_amber',
    label: 'K · AMBER GIANT',
    radiusM: 1_200_000_000, // 1.2M km
    coreColor: '#fff2cc',
    midColor: '#ffaa4a',
    limbColor: '#c44214',
    lightColor: '#ffc886',
    lightIntensity: 2.75,
    spotStrength: 0.45,
    coronaScale: 5.4,
    hasJets: false,
  },
  m_red: {
    id: 'm_red',
    label: 'M · RED DWARF',
    radiusM: 320_000_000, // 320,000 km
    coreColor: '#ffd4a8',
    midColor: '#f05024',
    limbColor: '#7a0e0a',
    lightColor: '#ff9a76',
    lightIntensity: 2.4,
    spotStrength: 0.72,
    coronaScale: 4.8,
    hasJets: false,
  },
  o_blue: {
    id: 'o_blue',
    label: 'O · BLUE GIANT',
    radiusM: 1_800_000_000, // 1.8M km
    coreColor: '#ffffff',
    midColor: '#a6dcff',
    limbColor: '#3674f0',
    lightColor: '#d4ecff',
    lightIntensity: 3.3,
    spotStrength: 0.14,
    coronaScale: 6.0,
    hasJets: false,
  },
  pulsar: {
    id: 'pulsar',
    label: 'NS · PULSAR',
    radiusM: 160_000_000, // Visual magnetosphere core
    coreColor: '#ffffff',
    midColor: '#c8d4ff',
    limbColor: '#8c56ff',
    lightColor: '#d8e4ff',
    lightIntensity: 2.8,
    spotStrength: 0.1,
    coronaScale: 6.8,
    hasJets: true,
  },
};

const PHOTO_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vLocalDir = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
    #include <logdepthbuf_vertex>
  }
`;

/**
 * Animated 3D Convective Plasma Photosphere:
 * - Multi-octave boiling solar granulation + turbulent plasma cells
 * - Magnetic dark sunspots (stronger on cool K/M stars)
 * - Physical solar limb darkening (searing white-hot core -> saturated glowing rim)
 */
const PHOTO_FRAG = /* glsl */ `
  precision highp float;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  uniform float uTime;
  uniform vec3 uCoreColor;
  uniform vec3 uMidColor;
  uniform vec3 uLimbColor;
  uniform float uSpotStrength;

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = hash13(i + vec3(0,0,0));
    float n100 = hash13(i + vec3(1,0,0));
    float n010 = hash13(i + vec3(0,1,0));
    float n110 = hash13(i + vec3(1,1,0));
    float n001 = hash13(i + vec3(0,0,1));
    float n101 = hash13(i + vec3(1,0,1));
    float n011 = hash13(i + vec3(0,1,1));
    float n111 = hash13(i + vec3(1,1,1));
    float nx00 = mix(n000, n100, u.x);
    float nx10 = mix(n010, n110, u.x);
    float nx01 = mix(n001, n101, u.x);
    float nx11 = mix(n011, n111, u.x);
    return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
  }

  float fbm4(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise3(p);
      p = p * 2.08 + vec3(11.3, 23.7, 7.9);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 p = normalize(vLocalDir);
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndv = clamp(dot(N, V), 0.0, 1.0);

    // Slowly boiling 3D convective plasma cells
    float t = uTime * 0.08;
    vec3 warp = vec3(
      fbm4(p * 4.5 + vec3(t, 0.0, -t * 0.7)),
      fbm4(p * 4.5 + vec3(-t * 0.6, t * 0.8, 3.1)),
      fbm4(p * 4.5 + vec3(5.2, -t * 0.5, t))
    );
    float gran = fbm4(p * 12.0 + (warp - 0.5) * 1.8);
    float fine = fbm4(p * 26.0 - (warp - 0.5) * 1.2 + vec3(t * 1.4));

    // Dark magnetic sunspot clusters
    float spotField = fbm4(p * 5.2 + vec3(14.1, 3.7, -8.2) + warp * 0.45);
    float spots = smoothstep(0.68, 0.82, spotField) * uSpotStrength;

    // Physical limb darkening: blinding white-hot center -> saturated fiery limb
    float limb = pow(max(ndv, 1e-4), 0.52);
    float temp = clamp(limb * 0.88 + gran * 0.30 + fine * 0.14 - spots * 0.62, 0.0, 1.25);

    vec3 col = mix(uLimbColor, uMidColor, smoothstep(0.08, 0.62, temp));
    col = mix(col, uCoreColor, smoothstep(0.55, 1.08, temp));
    // Hot HDR core boost so ACES tone mapping rolls it off into creamy brilliance
    col *= (1.15 + 1.35 * limb * (1.0 - spots * 0.5));

    gl_FragColor = vec4(col, 1.0);
    #include <logdepthbuf_fragment>
  }
`;

const CORONA_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  varying vec2 vUv;
  uniform float uBillboardRadius;

  void main() {
    vUv = uv;
    // Camera-facing billboard anchored at the star's center
    vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    mvCenter.xy += position.xy * uBillboardRadius;
    gl_Position = projectionMatrix * mvCenter;
    #include <logdepthbuf_vertex>
  }
`;

/**
 * Volumetric Corona + Animated Radial Plasma Streamers + Crisp Optical Diffraction Spikes.
 */
const CORONA_FRAG = /* glsl */ `
  precision highp float;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  varying vec2 vUv;

  uniform float uTime;
  uniform vec3 uCoreColor;
  uniform vec3 uMidColor;
  uniform vec3 uLimbColor;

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

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    float ang = atan(p.y, p.x);

    // Animated radial solar coronal streamers
    float raysA = noise2(vec2(ang * 5.0 + uTime * 0.04, r * 3.0 - uTime * 0.12));
    float raysB = noise2(vec2(ang * 11.0 - uTime * 0.03, r * 5.0 - uTime * 0.18));
    float streamers = 0.65 + 0.35 * (raysA * 0.65 + raysB * 0.35);

    // Smooth inverse-power HDR corona falloff
    float innerGlow = exp(-r * 5.2) * 1.65;
    float outerCorona = pow(max(0.0, 1.0 - r), 3.4) * streamers * 0.72;

    // Subtle crisp 4-point optical diffraction spikes + horizontal anamorphic glint
    float spikeH = exp(-abs(p.y) * 42.0) * pow(max(0.0, 1.0 - abs(p.x)), 2.2) * 0.42;
    float spikeV = exp(-abs(p.x) * 52.0) * pow(max(0.0, 1.0 - abs(p.y)), 2.8) * 0.22;
    float spikes = spikeH + spikeV;

    vec3 col = mix(uLimbColor, uMidColor, smoothstep(0.55, 0.12, r));
    col = mix(col, uCoreColor, smoothstep(0.24, 0.04, r));

    float total = innerGlow + outerCorona + spikes;
    vec3 finalCol = col * total + uCoreColor * spikes * 0.55;
    float alpha = clamp(total, 0.0, 1.0) * smoothstep(1.0, 0.78, r);

    if (alpha < 0.004) discard;
    gl_FragColor = vec4(finalCol, alpha);
    #include <logdepthbuf_fragment>
  }
`;

const JET_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const JET_FRAG = /* glsl */ `
  precision highp float;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  varying vec2 vUv;
  uniform float uTime;
  uniform vec3 uJetColor;

  void main() {
    // vUv.y = 0 at star pole, 1 at far tip
    float axial = (1.0 - vUv.y) * smoothstep(0.0, 0.08, vUv.y);
    float pulse = 0.72 + 0.28 * sin(vUv.y * 28.0 - uTime * 9.0);
    float alpha = pow(max(axial, 1e-4), 1.6) * pulse * 0.55;
    if (alpha < 0.005) discard;
    vec3 col = mix(uJetColor, vec3(1.0), pow(max(axial, 1e-4), 2.5));
    gl_FragColor = vec4(col * 1.4, alpha);
    #include <logdepthbuf_fragment>
  }
`;

export interface FullSizeStarHandle {
  group: THREE.Group;
  spec: StarSpec;
  setPosition: (pos: THREE.Vector3) => void;
  update: (timeSec: number, dt: number) => void;
  dispose: () => void;
}

/**
 * Creates a full-size 3D Star (photosphere + volumetric billboard corona + optical spikes,
 * plus rotating relativistic polar jets for Pulsars) compatible with Three.js logarithmic depth.
 */
export function createFullSizeStar(
  kind: StarArchetype,
  initialPos: THREE.Vector3,
  radiusOverrideM?: number,
): FullSizeStarHandle {
  const baseSpec = STAR_SPECS[kind];
  const spec =
    radiusOverrideM && radiusOverrideM > 0
      ? { ...baseSpec, radiusM: radiusOverrideM }
      : baseSpec;
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  group.position.copy(initialPos);

  // 1. Animated Convective Plasma Photosphere
  const sphereGeo = new THREE.SphereGeometry(spec.radiusM, 56, 42);
  geometries.push(sphereGeo);
  const photoMat = new THREE.ShaderMaterial({
    vertexShader: PHOTO_VERT,
    fragmentShader: PHOTO_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uCoreColor: { value: new THREE.Color(spec.coreColor) },
      uMidColor: { value: new THREE.Color(spec.midColor) },
      uLimbColor: { value: new THREE.Color(spec.limbColor) },
      uSpotStrength: { value: spec.spotStrength },
    },
  });
  materials.push(photoMat);
  const sphereMesh = new THREE.Mesh(sphereGeo, photoMat);
  sphereMesh.frustumCulled = false;
  group.add(sphereMesh);

  // 2. Volumetric Billboard Corona + Streamers + Diffraction Spikes
  const coronaGeo = new THREE.PlaneGeometry(2, 2);
  geometries.push(coronaGeo);
  const coronaMat = new THREE.ShaderMaterial({
    vertexShader: CORONA_VERT,
    fragmentShader: CORONA_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uBillboardRadius: { value: spec.radiusM * spec.coronaScale },
      uCoreColor: { value: new THREE.Color(spec.coreColor) },
      uMidColor: { value: new THREE.Color(spec.midColor) },
      uLimbColor: { value: new THREE.Color(spec.limbColor) },
    },
  });
  materials.push(coronaMat);
  const coronaMesh = new THREE.Mesh(coronaGeo, coronaMat);
  coronaMesh.frustumCulled = false;
  group.add(coronaMesh);

  // 3. Optional Rotating Relativistic Polar Jets (Pulsar / Neutron Star!)
  let jetGroup: THREE.Group | null = null;
  let jetMat: THREE.ShaderMaterial | null = null;
  if (spec.hasJets) {
    jetGroup = new THREE.Group();
    jetGroup.rotation.z = 0.42;
    const jetLen = spec.radiusM * 14;
    const coneGeo = new THREE.CylinderGeometry(spec.radiusM * 1.1, spec.radiusM * 0.14, jetLen, 20, 1, true);
    coneGeo.translate(0, jetLen * 0.5, 0);
    geometries.push(coneGeo);

    jetMat = new THREE.ShaderMaterial({
      vertexShader: JET_VERT,
      fragmentShader: JET_FRAG,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uJetColor: { value: new THREE.Color('#9c78ff') },
      },
    });
    materials.push(jetMat);

    const northJet = new THREE.Mesh(coneGeo, jetMat);
    northJet.frustumCulled = false;
    const southJet = new THREE.Mesh(coneGeo, jetMat);
    southJet.rotation.x = Math.PI;
    southJet.frustumCulled = false;
    jetGroup.add(northJet, southJet);
    group.add(jetGroup);
  }

  return {
    group,
    spec,
    setPosition(pos: THREE.Vector3) {
      group.position.copy(pos);
    },
    update(timeSec: number, dt: number) {
      photoMat.uniforms.uTime.value = timeSec;
      coronaMat.uniforms.uTime.value = timeSec;
      sphereMesh.rotation.y += dt * (spec.hasJets ? 1.8 : 0.015);
      if (jetGroup && jetMat) {
        jetMat.uniforms.uTime.value = timeSec;
        jetGroup.rotation.y += dt * 2.4;
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
