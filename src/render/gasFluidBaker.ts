import * as THREE from 'three';

export interface GasFluidParams {
  seed: number;
  /** Number of alternating east/west zonal jet bands. */
  bandFreq: number;
  /** Vorticity confinement strength (higher = tighter Juno-style curls & filaments). */
  vorticity: number;
  /** Coriolis planetary rotation strength (opposite curl per hemisphere + polar cyclones). */
  coriolis: number;
  /** Zonal jet-stream shear amplitude (horizontal velocity). */
  jetStrength: number;
  /** Meridional (vertical) velocity damping per step (0.75 = razor-straight bands, 0.98 = wild mixing). */
  vDamp: number;
  /** Characteristic vortex / eddy size (0.25 = tiny fine shear filigree, 2.5 = huge sweeping storms). */
  vortexScale: number;
  /** Number of Navier-Stokes simulation steps to bake once on creation. */
  steps: number;
  /** Include a prominent Great Anticyclone Vortex (e.g. Jupiter's Great Red Spot). */
  hasGreatSpot: boolean;
}

export interface BakedGasFluid {
  /** RGBA equirectangular fluid deck texture: R=deep, G=mid, B=upper cirrus, A=storm core. */
  dyeTexture: THREE.Texture;
  /** RG equirectangular velocity field. */
  velocityTexture: THREE.Texture;
  dispose: () => void;
}

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// --- 1. Initialize Planetary Zonal Jets + Seeded Anticyclones + Polar Cyclones ---
const INIT_VEL_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uSeed;
  uniform float uBandFreq;
  uniform float uJetStrength;
  uniform float uVortexScale;
  uniform float uHasGreatSpot;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 addVortex(vec2 uv, vec2 center, float radiusX, float radiusY, float strength) {
    // Periodic wrap in longitude (x)
    vec2 d = uv - center;
    d.x -= floor(d.x + 0.5);
    vec2 nd = vec2(d.x / radiusX, d.y / radiusY);
    float r2 = dot(nd, nd);
    float w = exp(-r2 * 2.2) * strength;
    return vec2(-nd.y / radiusX, nd.x / radiusY) * w * 0.06;
  }

  void main() {
    float lat = (vUv.y - 0.5) * 3.14159265; // -pi/2 .. +pi/2
    float cosLat = max(0.18, cos(lat));

    // Alternating east/west zonal jet streams + scale-controlled shear-edge ripple frequency
    float vx = sin(lat * uBandFreq) * uJetStrength * cosLat;
    float rippleFreq = clamp(16.0 / max(0.25, uVortexScale), 4.0, 64.0);
    float vy = sin(vUv.x * 6.28318 * rippleFreq + uSeed + lat * 9.0) * 0.024 * cos(lat * uBandFreq * 0.5);

    vec2 vel = vec2(vx, vy);

    // Optional Great Anticyclone Vortex (Great Red Spot)
    if (uHasGreatSpot > 0.5) {
      vel += addVortex(vUv, vec2(0.32, 0.38), 0.052, 0.040, 2.2);
    }

    // "String of Pearls" & shear-zone vortices scaled directly by uVortexScale!
    for (int i = 0; i < 24; i++) {
      float fi = float(i);
      float cx = hash12(vec2(fi + 1.3, uSeed * 3.7));
      float cy = 0.08 + 0.84 * hash12(vec2(fi + 9.1, uSeed * 7.1));
      float polar = smoothstep(0.32, 0.46, abs(cy - 0.5));
      float rx = mix(0.008, 0.020, hash12(vec2(fi, uSeed + 2.1))) * uVortexScale;
      float ry = rx * mix(0.65, 1.10, polar);
      float signDir = (cy > 0.5 ? 1.0 : -1.0) * (mod(fi, 2.0) < 0.5 ? 1.0 : -0.8);
      vel += addVortex(vUv, vec2(cx, cy), rx, ry, signDir * (0.65 + polar * 0.95));
    }

    gl_FragColor = vec4(vel, 0.0, 1.0);
  }
`;

// --- 2. Initialize Multi-Density Fluid Decks (R=Deep, G=Mid, B=Upper Cirrus, A=Great Storm) ---
const INIT_DYE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uSeed;
  uniform float uBandFreq;
  uniform float uHasGreatSpot;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    // Periodic in x with period 12
    float n00 = hash12(vec2(mod(i.x, 12.0), i.y));
    float n10 = hash12(vec2(mod(i.x + 1.0, 12.0), i.y));
    float n01 = hash12(vec2(mod(i.x, 12.0), i.y + 1.0));
    float n11 = hash12(vec2(mod(i.x + 1.0, 12.0), i.y + 1.0));
    return mix(mix(n00, n10, u.x), mix(n01, n11, u.x), u.y);
  }

  void main() {
    float lat = (vUv.y - 0.5) * 3.14159265;
    float absLat = abs(lat);
    float polar = smoothstep(0.95, 1.38, absLat);
    float n = noise2(vec2(vUv.x * 12.0, vUv.y * 12.0 + uSeed));

    // Rich multi-harmonic horizontal belt-and-zone stack driven directly by uBandFreq!
    float y = (vUv.y - 0.5) * 2.0; // -1 .. +1
    float ay = abs(y);

    // Multi-harmonic irregular horizontal bands across the entire disk
    float h1 = sin(y * uBandFreq * 0.55 + uSeed * 0.3) * 0.50;
    float h2 = cos(y * uBandFreq * 1.15 - 0.7) * 0.32;
    float h3 = sin(y * uBandFreq * 2.10 + 1.5) * 0.18;
    float bands = h1 + h2 + h3;

    // Subtle equatorial accent (brighter EZ & stronger flanking NEB/SEB)
    float eqBoost = exp(-ay * ay * 45.0) * 0.35;
    float sebDip = exp(-pow((ay - 0.20) * 14.0, 2.0)) * 0.38;
    float profile = bands + eqBoost - sebDip;

    // Fine internal hairline striations inside every belt & zone
    float microStripes = 0.5 + 0.5 * sin(y * uBandFreq * 4.2 + sin(y * uBandFreq * 1.7) * 1.2);

    float upperDeck = clamp(smoothstep(-0.18, 0.52, profile) * 0.92 + microStripes * 0.08, 0.0, 1.0) * (1.0 - polar * 0.72);
    float midDeck = clamp(smoothstep(-0.55, 0.25, -profile) * 0.88 + microStripes * 0.10, 0.0, 1.0) * (1.0 - polar * 0.55);
    float deepDeck = clamp(smoothstep(-0.20, 0.65, -profile) * 0.80 + polar * 0.92, 0.0, 1.0);

    // Subtle Great Storm oval nestled right inside the South Equatorial Belt
    float storm = 0.0;
    if (uHasGreatSpot > 0.5) {
      vec2 d = vUv - vec2(0.32, 0.38);
      d.x -= floor(d.x + 0.5);
      float r = length(vec2(d.x / 0.048, d.y / 0.036));
      storm = 1.0 - smoothstep(0.55, 1.05, r);
      upperDeck = mix(upperDeck, 0.15, storm * 0.8);
    }

    // Tiny white oval pearls along the southern temperate shear zone
    for (int i = 0; i < 6; i++) {
      float fi = float(i);
      vec2 pc = vec2(fract(fi * 0.165 + 0.08 + uSeed * 0.1), 0.25 + 0.015 * sin(fi * 2.1));
      vec2 d = vUv - pc;
      d.x -= floor(d.x + 0.5);
      float pr = length(vec2(d.x / 0.011, d.y / 0.013));
      upperDeck = max(upperDeck, (1.0 - smoothstep(0.4, 1.0, pr)) * 0.96);
    }

    gl_FragColor = vec4(
      clamp(deepDeck, 0.0, 1.0),
      clamp(midDeck, 0.0, 1.0),
      clamp(upperDeck, 0.0, 1.0),
      clamp(storm, 0.0, 1.0)
    );
  }
`;

// --- 3. Curl Pass ---
const CURL_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uVelocity;
  uniform vec2 uTexel;

  void main() {
    float L = texture2D(uVelocity, vUv - vec2(uTexel.x, 0.0)).y;
    float R = texture2D(uVelocity, vUv + vec2(uTexel.x, 0.0)).y;
    float T = texture2D(uVelocity, vUv + vec2(0.0, uTexel.y)).x;
    float B = texture2D(uVelocity, vUv - vec2(0.0, uTexel.y)).x;
    float curl = 0.5 * (R - L - T + B);
    gl_FragColor = vec4(curl, 0.0, 0.0, 1.0);
  }
`;

// --- 4. Vorticity Confinement + Planetary Coriolis + Zonal Jet Forcing ---
const VORTICITY_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uVelocity;
  uniform sampler2D uCurl;
  uniform vec2 uTexel;
  uniform float uVorticity;
  uniform float uCoriolis;
  uniform float uBandFreq;
  uniform float uJetStrength;
  uniform float uVDamp;
  uniform float uDt;

  void main() {
    float L = abs(texture2D(uCurl, vUv - vec2(uTexel.x, 0.0)).x);
    float R = abs(texture2D(uCurl, vUv + vec2(uTexel.x, 0.0)).x);
    float T = abs(texture2D(uCurl, vUv + vec2(0.0, uTexel.y)).x);
    float B = abs(texture2D(uCurl, vUv - vec2(0.0, uTexel.y)).x);
    float C = texture2D(uCurl, vUv).x;

    vec2 force = 0.5 * vec2(T - B, L - R);
    force /= (length(force) + 0.0001);
    force *= uVorticity * C;

    vec2 vel = texture2D(uVelocity, vUv).xy;

    // Planetary Coriolis force: f = 2 * Omega * sin(lat)
    float lat = (vUv.y - 0.5) * 3.14159265;
    float fCor = uCoriolis * sin(lat);
    vec2 corForce = vec2(vel.y * fCor, -vel.x * fCor);

    // Strong zonal jet-stream restoration + anisotropic meridional damping (real gas giants
    // have 10x stronger east-west zonal flow than north-south flow, keeping bands parallel
    // while small eddies curl along the shear boundaries!)
    float targetVx = sin(lat * uBandFreq) * uJetStrength * max(0.22, cos(lat));
    vec2 jetForce = vec2((targetVx - vel.x) * 0.34, -vel.y * 0.85);

    vel += (force + corForce + jetForce) * uDt;
    float poleDamp = smoothstep(0.0, 0.05, vUv.y) * smoothstep(1.0, 0.95, vUv.y);
    vel *= mix(0.65, 1.0, poleDamp);
    vel.y *= uVDamp;
    vel = clamp(vel, vec2(-4.0), vec2(4.0));

    gl_FragColor = vec4(vel, 0.0, 1.0);
  }
`;

// --- 5. Divergence Pass ---
const DIVERGENCE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uVelocity;
  uniform vec2 uTexel;

  void main() {
    float L = texture2D(uVelocity, vUv - vec2(uTexel.x, 0.0)).x;
    float R = texture2D(uVelocity, vUv + vec2(uTexel.x, 0.0)).x;
    float T = texture2D(uVelocity, vUv + vec2(0.0, uTexel.y)).y;
    float B = texture2D(uVelocity, vUv - vec2(0.0, uTexel.y)).y;
    float div = 0.5 * (R - L + T - B);
    gl_FragColor = vec4(div, 0.0, 0.0, 1.0);
  }
`;

// --- 6. Jacobi Pressure Solver Pass ---
const PRESSURE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uPressure;
  uniform sampler2D uDivergence;
  uniform vec2 uTexel;

  void main() {
    float L = texture2D(uPressure, vUv - vec2(uTexel.x, 0.0)).x;
    float R = texture2D(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
    float T = texture2D(uPressure, vUv + vec2(0.0, uTexel.y)).x;
    float B = texture2D(uPressure, vUv - vec2(0.0, uTexel.y)).x;
    float div = texture2D(uDivergence, vUv).x;
    float p = (L + R + B + T - div) * 0.25;
    gl_FragColor = vec4(p, 0.0, 0.0, 1.0);
  }
`;

// --- 7. Pressure Gradient Subtract Pass ---
const GRADIENT_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uPressure;
  uniform sampler2D uVelocity;
  uniform vec2 uTexel;

  void main() {
    float L = texture2D(uPressure, vUv - vec2(uTexel.x, 0.0)).x;
    float R = texture2D(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
    float T = texture2D(uPressure, vUv + vec2(0.0, uTexel.y)).x;
    float B = texture2D(uPressure, vUv - vec2(0.0, uTexel.y)).x;
    vec2 vel = texture2D(uVelocity, vUv).xy;
    vel -= 0.5 * vec2(R - L, T - B);
    gl_FragColor = vec4(vel, 0.0, 1.0);
  }
`;

// --- 8. Semi-Lagrangian Advection Pass (with optional crispness preservation for dye) ---
const ADVECT_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uVelocity;
  uniform sampler2D uSource;
  uniform vec2 uTexel;
  uniform float uDt;
  uniform float uDissipation;
  uniform float uSharpen;

  void main() {
    vec2 vel = texture2D(uVelocity, vUv).xy;
    vec2 coord = vUv - vel * uDt * uTexel * 42.0;
    coord.x = fract(coord.x);
    coord.y = clamp(coord.y, 0.002, 0.998);
    vec4 c = texture2D(uSource, coord);

    // Lightweight unsharp-mask anti-diffusion keeps fluid filaments knife-edge crisp!
    if (uSharpen > 0.001) {
      vec4 l = texture2D(uSource, vec2(fract(coord.x - uTexel.x), coord.y));
      vec4 r = texture2D(uSource, vec2(fract(coord.x + uTexel.x), coord.y));
      vec4 t = texture2D(uSource, vec2(coord.x, min(0.998, coord.y + uTexel.y)));
      vec4 b = texture2D(uSource, vec2(coord.x, max(0.002, coord.y - uTexel.y)));
      vec4 blur = (l + r + t + b) * 0.25;
      c = clamp(c + (c - blur) * uSharpen, 0.0, 1.0);
    }

    gl_FragColor = c * uDissipation;
  }
`;

function createRT(w: number, h: number, type: THREE.TextureDataType): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(w, h, {
    type,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, // Seamless 360° planetary longitude!
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
  });
  return rt;
}

/**
 * 1-Shot GPU Navier-Stokes Gas-Giant Texture Baker (Pavel-style vorticity confinement
 * + planetary Coriolis + zonal jet streams + multi-density cloud decks).
 * Runs ~80–110 steps ONCE (~80ms on potato GPU), yielding a 0ms/frame runtime texture!
 */
export function bakeGasGiantFluid(
  renderer: THREE.WebGLRenderer,
  params: GasFluidParams,
  simW = 512,
  simH = 256,
  dyeW = 2048,
  dyeH = 1024,
): BakedGasFluid {
  // Half-float render targets require EXT_color_buffer_float or EXT_color_buffer_half_float.
  // On WebGL2 GPUs without either (SwiftShader, older Apple Silicon GL paths) fall back to
  // UnsignedByteType so the FBO is never FRAMEBUFFER_INCOMPLETE (which bakes black gas giants).
  const canRenderFloatFBO =
    renderer.extensions.has('EXT_color_buffer_float') ||
    renderer.extensions.has('EXT_color_buffer_half_float');
  const floatType = canRenderFloatFBO ? THREE.HalfFloatType : THREE.UnsignedByteType;

  let velA = createRT(simW, simH, floatType);
  let velB = createRT(simW, simH, floatType);
  let presA = createRT(simW, simH, floatType);
  let presB = createRT(simW, simH, floatType);
  const curlRT = createRT(simW, simH, floatType);
  const divRT = createRT(simW, simH, floatType);

  let dyeA = createRT(dyeW, dyeH, THREE.UnsignedByteType);
  let dyeB = createRT(dyeW, dyeH, THREE.UnsignedByteType);

  const simTexel = new THREE.Vector2(1 / simW, 1 / simH);
  const dyeTexel = new THREE.Vector2(1 / dyeW, 1 / dyeH);

  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo);
  quadScene.add(quadMesh);

  const makeMat = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
    new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
    });

  const initVelMat = makeMat(INIT_VEL_FRAG, {
    uSeed: { value: params.seed },
    uBandFreq: { value: params.bandFreq },
    uJetStrength: { value: params.jetStrength },
    uVortexScale: { value: params.vortexScale },
    uHasGreatSpot: { value: params.hasGreatSpot ? 1.0 : 0.0 },
  });
  const initDyeMat = makeMat(INIT_DYE_FRAG, {
    uSeed: { value: params.seed },
    uBandFreq: { value: params.bandFreq },
    uHasGreatSpot: { value: params.hasGreatSpot ? 1.0 : 0.0 },
  });
  // Characteristic curl/vorticity stencil scales with vortexScale so small values amplify fine filigree
  // and large values amplify big sweeping storm eddies!
  const curlTexel = simTexel.clone().multiplyScalar(Math.max(0.75, params.vortexScale * 1.4));

  const curlMat = makeMat(CURL_FRAG, {
    uVelocity: { value: null },
    uTexel: { value: curlTexel },
  });
  const vortMat = makeMat(VORTICITY_FRAG, {
    uVelocity: { value: null },
    uCurl: { value: curlRT.texture },
    uTexel: { value: curlTexel },
    uVorticity: { value: params.vorticity },
    uCoriolis: { value: params.coriolis },
    uBandFreq: { value: params.bandFreq },
    uJetStrength: { value: params.jetStrength },
    uVDamp: { value: params.vDamp },
    uDt: { value: 0.075 },
  });
  const divMat = makeMat(DIVERGENCE_FRAG, {
    uVelocity: { value: null },
    uTexel: { value: simTexel },
  });
  const presMat = makeMat(PRESSURE_FRAG, {
    uPressure: { value: null },
    uDivergence: { value: divRT.texture },
    uTexel: { value: simTexel },
  });
  const gradMat = makeMat(GRADIENT_FRAG, {
    uPressure: { value: null },
    uVelocity: { value: null },
    uTexel: { value: simTexel },
  });
  const advectMat = makeMat(ADVECT_FRAG, {
    uVelocity: { value: null },
    uSource: { value: null },
    uTexel: { value: simTexel },
    uDt: { value: 0.075 },
    uDissipation: { value: 0.999 },
    uSharpen: { value: 0.0 },
  });

  const gl = renderer.getContext();
  const blit = (
    r: THREE.WebGLRenderer,
    mat: THREE.ShaderMaterial,
    target: THREE.WebGLRenderTarget,
  ) => {
    // Unbind previous ping-pong textures before attaching FBO to prevent WebGL feedback-loop warnings
    for (let u = 0; u < 4; u++) {
      gl.activeTexture(gl.TEXTURE0 + u);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    r.resetState();
    quadMesh.material = mat;
    r.setRenderTarget(target);
    r.render(quadScene, quadCam);
  };

  // Clear pressure ping-pong targets & initialize velocity/dye fields
  const initPrevTarget = renderer.getRenderTarget();
  const initPrevTone = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setRenderTarget(presA);
  renderer.clear();
  renderer.setRenderTarget(presB);
  renderer.clear();
  blit(renderer, initVelMat, velA);
  blit(renderer, initDyeMat, dyeA);
  renderer.setRenderTarget(initPrevTarget);
  renderer.toneMapping = initPrevTone;

  const runOneStep = (r: THREE.WebGLRenderer) => {
    const prevTarget = r.getRenderTarget();
    const prevTone = r.toneMapping;
    r.toneMapping = THREE.NoToneMapping;

    // 1. Curl
    curlMat.uniforms.uVelocity.value = velA.texture;
    blit(r, curlMat, curlRT);

    // 2. Vorticity confinement + Coriolis + zonal jet forcing
    vortMat.uniforms.uVelocity.value = velA.texture;
    blit(r, vortMat, velB);
    [velA, velB] = [velB, velA];

    // 3. Divergence
    divMat.uniforms.uVelocity.value = velA.texture;
    blit(r, divMat, divRT);

    // 4. Jacobi pressure projection (12 iterations)
    for (let j = 0; j < 12; j++) {
      presMat.uniforms.uPressure.value = presA.texture;
      blit(r, presMat, presB);
      [presA, presB] = [presB, presA];
    }

    // 5. Subtract pressure gradient
    gradMat.uniforms.uPressure.value = presA.texture;
    gradMat.uniforms.uVelocity.value = velA.texture;
    blit(r, gradMat, velB);
    [velA, velB] = [velB, velA];

    // 6. Advect velocity
    advectMat.uniforms.uVelocity.value = velA.texture;
    advectMat.uniforms.uSource.value = velA.texture;
    advectMat.uniforms.uTexel.value = simTexel;
    advectMat.uniforms.uDissipation.value = 0.996;
    advectMat.uniforms.uSharpen.value = 0.0;
    blit(r, advectMat, velB);
    [velA, velB] = [velB, velA];

    // 7. Advect multi-density dye
    advectMat.uniforms.uVelocity.value = velA.texture;
    advectMat.uniforms.uSource.value = dyeA.texture;
    advectMat.uniforms.uTexel.value = dyeTexel;
    advectMat.uniforms.uDissipation.value = 1.0;
    advectMat.uniforms.uSharpen.value = 0.0;
    blit(r, advectMat, dyeB);
    [dyeA, dyeB] = [dyeB, dyeA];

    r.setRenderTarget(prevTarget);
    r.toneMapping = prevTone;
  };

  // Run 1-shot Navier-Stokes bake at sector load time
  const steps = Math.max(0, params.steps);
  for (let s = 0; s < steps; s++) {
    runOneStep(renderer);
  }

  // Immediately dispose temporary solver targets & shaders so zero extra VRAM is held at runtime!
  velB.dispose();
  presA.dispose();
  presB.dispose();
  curlRT.dispose();
  divRT.dispose();
  dyeB.dispose();
  quadGeo.dispose();
  initVelMat.dispose();
  initDyeMat.dispose();
  curlMat.dispose();
  vortMat.dispose();
  divMat.dispose();
  presMat.dispose();
  gradMat.dispose();
  advectMat.dispose();

  return {
    dyeTexture: dyeA.texture,
    velocityTexture: velA.texture,
    dispose() {
      dyeA.dispose();
      velA.dispose();
    },
  };
}
