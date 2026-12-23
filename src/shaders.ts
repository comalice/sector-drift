import * as THREE from 'three';

const NOISE_GLSL = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
      mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x),
      f.y
    ),
    mix(
      mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
      mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x),
      f.y
    ),
    f.z
  );
}

float fbm4(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise3(p);
    p = p * 2.07 + vec3(13.1, 7.7, 5.3);
    a *= 0.5;
  }
  return v;
}
`;

/**
 * Animated turbulent Gas Giant shader with zonal jet-streams, storm vortex,
 * warm terminator scattering, Rayleigh Fresnel rim, and full log-depth + ACES support.
 */
export function createGasGiantMaterial(
  colorA: string,
  colorB: string,
  colorC: string,
  rimColor: string,
  seed: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(1, 0.2, 0.3).normalize() },
      uColorA: { value: new THREE.Color(colorA) },
      uColorB: { value: new THREE.Color(colorB) },
      uColorC: { value: new THREE.Color(colorC) },
      uRimColor: { value: new THREE.Color(rimColor) },
      uSeed: { value: (seed % 997) * 0.13 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vObjPos;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        vObjPos = normalize(position);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform vec3 uColorC;
      uniform vec3 uRimColor;
      uniform float uSeed;
      varying vec3 vObjPos;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      ${NOISE_GLSL}
      void main() {
        #include <logdepthbuf_fragment>
        vec3 p = vObjPos;
        float flow = uTime * 0.018;
        float warp = fbm4(vec3(p.x * 3.2 + flow, p.y * 5.0 + uSeed, p.z * 3.2 - flow));
        float fine = noise3(vec3(p.x * 11.0 - flow * 2.0, p.y * 18.0, p.z * 11.0));
        float bandCoord = p.y * 9.5 + (warp - 0.5) * 2.6 + (fine - 0.5) * 0.35;
        float b1 = 0.5 + 0.5 * sin(bandCoord * 3.14159);
        float b2 = 0.5 + 0.5 * cos(bandCoord * 1.75 + uSeed * 4.0);

        vec3 col = mix(uColorA, uColorB, b1);
        col = mix(col, uColorC, smoothstep(0.45, 0.92, b2 * warp * 1.4));

        vec3 stormCenter = normalize(vec3(cos(uSeed * 2.1), -0.28, sin(uSeed * 2.1)));
        float sd = length((p - stormCenter) * vec3(1.0, 2.2, 1.0));
        float storm = smoothstep(0.28, 0.05, sd);
        col = mix(col, uColorC * 1.25 + vec3(0.18, 0.05, 0.02), storm * (0.65 + 0.35 * fine));

        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(vViewDir);
        vec3 L = length(uSunDir) > 1e-4 ? normalize(uSunDir) : vec3(0.6, 0.5, 0.4);
        float ndl = dot(N, L);
        float diff = smoothstep(-0.14, 0.85, ndl);
        float terminator = exp(-pow((ndl + 0.03) * 5.5, 2.0));
        float fresnel = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-4), 3.2);

        vec3 lit = col * (0.045 + 1.05 * diff);
        lit += uRimColor * terminator * 0.22;
        lit += uRimColor * fresnel * (0.25 + 0.95 * smoothstep(-0.25, 0.45, ndl));
        gl_FragColor = vec4(lit, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Procedural Rocky / Terrestrial / Ice / Volcanic planet shader with continents,
 * ocean specular glint, drifting clouds, night-side lights, Fresnel rim, and log-depth + ACES.
 */
export function createRockyPlanetMaterial(
  landColor: string,
  oceanColor: string,
  rimColor: string,
  seed: number,
  isIce = false,
  isVolcanic = false,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(1, 0.2, 0.3).normalize() },
      uLand: { value: new THREE.Color(landColor) },
      uOcean: { value: new THREE.Color(oceanColor) },
      uRim: { value: new THREE.Color(rimColor) },
      uSeed: { value: (seed % 997) * 0.17 },
      uIsIce: { value: isIce ? 1.0 : 0.0 },
      uIsVolcanic: { value: isVolcanic ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vObjPos;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        vObjPos = normalize(position);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uLand;
      uniform vec3 uOcean;
      uniform vec3 uRim;
      uniform float uSeed;
      uniform float uIsIce;
      uniform float uIsVolcanic;
      varying vec3 vObjPos;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      ${NOISE_GLSL}
      void main() {
        #include <logdepthbuf_fragment>
        vec3 p = vObjPos;
        float h = fbm4(p * 3.4 + vec3(uSeed, uSeed * 0.7, -uSeed));
        float detail = noise3(p * 14.0 + uSeed);
        float polar = smoothstep(0.68, 0.92, abs(p.y) + (h - 0.5) * 0.22);

        float seaLevel = mix(0.49, 0.32, max(uIsIce, uIsVolcanic));
        float isLand = smoothstep(seaLevel - 0.03, seaLevel + 0.04, h);

        vec3 surf = mix(uOcean, uLand * (0.78 + 0.42 * detail), isLand);
        surf = mix(surf, vec3(0.86, 0.92, 0.98), polar * (1.0 - uIsVolcanic * 0.85));

        float cloud = fbm4(vec3(p.x * 4.5 + uTime * 0.012, p.y * 4.5, p.z * 4.5 - uTime * 0.008) + uSeed * 2.0);
        float cloudMask = smoothstep(0.56, 0.82, cloud) * (1.0 - uIsVolcanic * 0.65);
        surf = mix(surf, vec3(0.92, 0.95, 0.98), cloudMask * 0.65);

        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(vViewDir);
        vec3 L = length(uSunDir) > 1e-4 ? normalize(uSunDir) : vec3(0.6, 0.5, 0.4);
        float ndl = dot(N, L);
        float diff = smoothstep(-0.1, 0.9, ndl);

        vec3 halfVec = L + V;
        float spec = 0.0;
        if (length(halfVec) > 1e-4) {
          vec3 H = normalize(halfVec);
          spec = pow(max(dot(N, H), 1e-4), 36.0) * (1.0 - isLand * 0.85) * (1.0 - cloudMask) * max(diff, 0.0);
        }

        float nightMask = smoothstep(0.05, -0.22, ndl);
        float fissure = smoothstep(0.73, 0.86, detail * (1.0 - h * 0.4));
        vec3 nightGlow = uIsVolcanic > 0.5
          ? vec3(1.0, 0.34, 0.06) * fissure * 1.15
          : vec3(1.0, 0.72, 0.35) * smoothstep(0.77, 0.9, detail) * isLand * (1.0 - polar) * 0.42;

        float fresnel = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-4), 3.2);
        vec3 lit = surf * (0.042 + 1.05 * diff) + vec3(0.9, 0.95, 1.0) * spec * 0.45;
        lit += nightGlow * nightMask;
        lit += uRim * fresnel * (0.18 + 0.95 * smoothstep(-0.2, 0.4, ndl));
        gl_FragColor = vec4(lit, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/** Soft outer atmosphere halo (fades smoothly to 0 at the outer BackSide silhouette). */
export function createAtmosphereShellMaterial(rimColor: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(1, 0.2, 0.3).normalize() },
      uRimColor: { value: new THREE.Color(rimColor) },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uSunDir;
      uniform vec3 uRimColor;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(vViewDir);
        vec3 L = length(uSunDir) > 1e-4 ? normalize(uSunDir) : vec3(0.6, 0.5, 0.4);
        // On BackSide shell, abs(dot(N,V)) is 0 at outer edge -> smooth fade to 0 outward!
        float edge = clamp(abs(dot(N, V)), 0.0, 1.0);
        float halo = pow(max(edge, 1e-4), 2.4) * (1.0 - smoothstep(0.45, 0.92, edge));
        float sunBias = smoothstep(-0.35, 0.55, dot(N, L));
        float alpha = halo * (0.18 + 0.85 * sunBias);
        gl_FragColor = vec4(uRimColor * 1.35, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    depthWrite: false,
  });
}

/** Animated boiling star photosphere with plasma granulation & coronal rim + log-depth. */
export function createStarPhotosphereMaterial(starColor: string, seed: number): THREE.ShaderMaterial {
  const base = new THREE.Color(starColor);
  const hot = base.clone().lerp(new THREE.Color('#ffffff'), 0.55);
  const dark = base.clone().multiplyScalar(0.55);
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uHot: { value: hot },
      uMid: { value: base },
      uDark: { value: dark },
      uSeed: { value: (seed % 997) * 0.11 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vObjPos;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vObjPos = normalize(position);
        vNormal = normalize(normalMatrix * normal);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      uniform vec3 uHot;
      uniform vec3 uMid;
      uniform vec3 uDark;
      uniform float uSeed;
      varying vec3 vObjPos;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      ${NOISE_GLSL}
      void main() {
        #include <logdepthbuf_fragment>
        float t = uTime * 0.12;
        float g1 = fbm4(vObjPos * 6.5 + vec3(t, -t * 0.6, uSeed));
        float g2 = noise3(vObjPos * 16.0 - vec3(0.0, t * 1.4, t));
        float plasma = clamp(g1 * 0.72 + g2 * 0.35, 0.0, 1.0);
        vec3 col = mix(uDark, uMid, smoothstep(0.22, 0.58, plasma));
        col = mix(col, uHot, smoothstep(0.58, 0.92, plasma));
        float limb = pow(max(1.0 - clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0), 1e-4), 2.4);
        col += uHot * limb * 0.65;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/** Multi-band planetary rings with Cassini divisions, analytic planet-sphere shadow & log-depth. */
export function createPlanetaryRingMaterial(
  colorHex: string,
  innerRadius: number,
  outerRadius: number,
  planetRadius: number,
  seed: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uSunDir: { value: new THREE.Vector3(1, 0.2, 0.3).normalize() },
      uInner: { value: innerRadius },
      uOuter: { value: outerRadius },
      uPlanetR: { value: planetRadius },
      uSeed: { value: (seed % 997) * 0.23 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vLocalPos;
      varying vec3 vWorldOffset;
      void main() {
        vLocalPos = position;
        vWorldOffset = mat3(modelMatrix) * position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform vec3 uSunDir;
      uniform float uInner;
      uniform float uOuter;
      uniform float uPlanetR;
      uniform float uSeed;
      varying vec3 vLocalPos;
      varying vec3 vWorldOffset;
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vLocalPos.xy);
        float t = clamp((r - uInner) / max(uOuter - uInner, 0.001), 0.0, 1.0);
        float edgeFade = smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.9, t);

        float bands = 0.55 + 0.45 * sin(t * 48.0 + uSeed);
        float fine = 0.72 + 0.28 * sin(t * 165.0 - uSeed * 2.0);
        float gap = 1.0 - smoothstep(0.58, 0.61, t) * (1.0 - smoothstep(0.65, 0.68, t)) * 0.88;
        float alpha = edgeFade * bands * fine * gap * 0.78;
        if (alpha < 0.02) discard;

        vec3 L = length(uSunDir) > 1e-4 ? normalize(uSunDir) : vec3(0.6, 0.5, 0.4);
        float proj = dot(vWorldOffset, L);
        float shadow = 1.0;
        if (proj < 0.0) {
          float perpSq = dot(vWorldOffset, vWorldOffset) - proj * proj;
          float rSq = uPlanetR * uPlanetR;
          shadow = smoothstep(rSq * 0.92, rSq * 1.12, perpSq);
        }

        vec3 tint = mix(uColor * 0.82, uColor * 1.25, bands);
        gl_FragColor = vec4(tint * (0.09 + 0.91 * shadow), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
}

/** Procedural soft solar corona sprite texture (radial glow + subtle anamorphic diffraction rays). */
export function createCoronaTexture(colorHex: string): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size / 2;

  const grad = ctx.createRadialGradient(half, half, 4, half, half, half);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.18, colorHex);
  grad.addColorStop(0.45, 'rgba(255,180,90,0.22)');
  grad.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const streak = ctx.createLinearGradient(0, half, size, half);
  streak.addColorStop(0.0, 'rgba(255,255,255,0)');
  streak.addColorStop(0.42, 'rgba(255,235,200,0.18)');
  streak.addColorStop(0.5, 'rgba(255,255,255,0.65)');
  streak.addColorStop(0.58, 'rgba(255,235,200,0.18)');
  streak.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = streak;
  ctx.fillRect(0, half - 3, size, 6);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
