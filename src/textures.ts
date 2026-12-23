import * as THREE from 'three';
import { BodyKind, NebulaPalette, SeededRNG } from './rng.ts';

/** Soft radial glow texture for sun corona and ion engine flares. */
export function createGlowTexture(innerHex: string, outerHex: string): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, innerHex);
  grad.addColorStop(0.18, innerHex);
  grad.addColorStop(0.45, outerHex + '88');
  grad.addColorStop(0.75, outerHex + '22');
  grad.addColorStop(1.0, 'rgba(0,0,0,0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Painted Homeworld-style equirectangular nebula skybox.
 * Layered dusty clouds, glowing horizon band, dark rifts, and crisp stars.
 */
export function createNebulaSkyboxTexture(palette: NebulaPalette, seed: string): THREE.CanvasTexture {
  const w = 2048;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(`SKY::${seed}`);

  // Deep space vertical gradient
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0.0, palette.deep);
  bg.addColorStop(0.38, palette.mid);
  bg.addColorStop(0.52, palette.deep);
  bg.addColorStop(0.68, palette.mid);
  bg.addColorStop(1.0, palette.deep);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Broad painterly nebula washes along a tilted galactic band
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 48; i++) {
    const x = rng.range(0, w);
    const bandY = h * 0.5 + Math.sin((x / w) * Math.PI * 2 + 0.8) * h * 0.16;
    const y = bandY + rng.range(-h * 0.24, h * 0.24);
    const r = rng.range(120, 420);
    const col = i % 3 === 0 ? palette.dust : palette.glow;
    const alpha = rng.range(0.04, 0.14);

    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, hexWithAlpha(col, alpha));
    g.addColorStop(0.5, hexWithAlpha(palette.mid, alpha * 0.5));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Dark dust rifts for Homeworld painterly contrast
  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < 24; i++) {
    const x = rng.range(0, w);
    const y = h * 0.5 + rng.range(-h * 0.2, h * 0.2);
    const r = rng.range(80, 260);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(3,4,7,0.42)');
    g.addColorStop(1, 'rgba(3,4,7,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Crisp pinhole stars + occasional bright colored giants
  for (let i = 0; i < 2200; i++) {
    const x = rng.range(0, w);
    const y = rng.range(0, h);
    const bright = rng.next();
    const size = bright > 0.985 ? rng.range(1.6, 2.5) : bright > 0.92 ? 1.2 : 0.75;
    const alpha = rng.range(0.25, 0.95);
    ctx.fillStyle =
      bright > 0.95
        ? hexWithAlpha(palette.starTint, alpha)
        : `rgba(225, 238, 250, ${alpha.toFixed(2)})`;
    ctx.fillRect(x, y, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  return tex;
}

/**
 * Gritty 90s/00s military hull plating texture (panel lines, grime, subtle rivets, warning stripe).
 */
export function createHullTexture(baseHex: string, stripeHex: string, seed: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(`HULL::${seed}`);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Subtle armor plate rectangles with tonal variation
  for (let i = 0; i < 55; i++) {
    const x = Math.floor(rng.range(0, 16)) * 32;
    const y = Math.floor(rng.range(0, 16)) * 32;
    const pw = rng.int(1, 5) * 32;
    const ph = rng.int(1, 4) * 32;
    const delta = rng.next() > 0.5 ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.09)';
    ctx.fillStyle = delta;
    ctx.fillRect(x, y, pw, ph);
    ctx.strokeStyle = 'rgba(8, 12, 16, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 0.5, y + 0.5, pw - 1, ph - 1);
  }

  // Fine industrial grime streaks
  for (let i = 0; i < 180; i++) {
    const x = rng.range(0, size);
    const y = rng.range(0, size);
    const len = rng.range(12, 70);
    ctx.fillStyle = rng.next() > 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.03)';
    ctx.fillRect(x, y, len, rng.range(1, 3));
  }

  // Iconic Homeworld fleet livery stripe
  ctx.fillStyle = stripeHex;
  ctx.fillRect(0, 210, size, 26);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(0, 210, size, 3);
  ctx.fillRect(0, 233, size, 3);

  // Tiny warm bridge/deck viewport slits
  ctx.fillStyle = '#ffd996';
  for (let i = 0; i < 24; i++) {
    const x = rng.range(16, size - 24);
    const y = rng.range(16, size - 24);
    ctx.fillRect(x, y, rng.range(4, 10), 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Procedural planetary surface texture by body class. */
export function createPlanetTexture(
  kind: BodyKind,
  primaryHex: string,
  secondaryHex: string,
  seed: number,
): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(`PLANET::${seed}`);

  ctx.fillStyle = primaryHex;
  ctx.fillRect(0, 0, w, h);

  if (kind === 'gas-giant') {
    // Turbulent horizontal cloud bands
    for (let y = 0; y < h; y += 3) {
      const n = Math.sin(y * 0.045 + rng.range(-0.2, 0.2)) * 0.5 + 0.5;
      ctx.fillStyle = n > 0.5 ? hexWithAlpha(secondaryHex, 0.35 + n * 0.3) : hexWithAlpha(primaryHex, 0.45);
      ctx.fillRect(0, y, w, rng.range(3, 10));
    }
    // Storm ovals
    for (let i = 0; i < 14; i++) {
      const x = rng.range(0, w);
      const y = rng.range(h * 0.15, h * 0.85);
      const rx = rng.range(24, 90);
      const ry = rng.range(8, 26);
      ctx.fillStyle = hexWithAlpha(secondaryHex, rng.range(0.2, 0.5));
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'terrestrial') {
    // Ocean base + weathered continents + cloud wisps
    for (let i = 0; i < 65; i++) {
      const x = rng.range(0, w);
      const y = rng.range(h * 0.1, h * 0.9);
      const r = rng.range(22, 110);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, hexWithAlpha(secondaryHex, 0.85));
      g.addColorStop(0.7, hexWithAlpha(secondaryHex, 0.45));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Polar caps
    ctx.fillStyle = 'rgba(225, 238, 245, 0.65)';
    ctx.fillRect(0, 0, w, 26);
    ctx.fillRect(0, h - 26, w, 26);
    // Wispy cloud streaks
    for (let i = 0; i < 50; i++) {
      ctx.fillStyle = 'rgba(240, 248, 255, 0.16)';
      ctx.fillRect(rng.range(0, w), rng.range(30, h - 30), rng.range(60, 220), rng.range(3, 10));
    }
  } else {
    // Desert, ice, moon: blotches + craters + fractures
    for (let i = 0; i < 90; i++) {
      const x = rng.range(0, w);
      const y = rng.range(0, h);
      const r = rng.range(16, 95);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, hexWithAlpha(secondaryHex, rng.range(0.2, 0.55)));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Craters
    const craterCount = kind === 'moon' ? 110 : 45;
    for (let i = 0; i < craterCount; i++) {
      const x = rng.range(0, w);
      const y = rng.range(20, h - 20);
      const r = rng.range(4, 26);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(x - 1, y - 1, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/** Concentric planetary ring texture with Cassini-style dust gaps. */
export function createRingTexture(colorHex: string, seed: number): THREE.CanvasTexture {
  const w = 512;
  const h = 32;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(`RING::${seed}`);

  for (let x = 0; x < w; x++) {
    const t = x / w;
    const edgeFade = Math.sin(t * Math.PI);
    const gap = (t > 0.42 && t < 0.47) || (t > 0.71 && t < 0.74) ? 0.08 : 1.0;
    const band = (0.35 + 0.65 * Math.abs(Math.sin(t * 38 + rng.range(-0.3, 0.3)))) * edgeFade * gap;
    ctx.fillStyle = hexWithAlpha(colorHex, Math.min(0.85, band * 0.75));
    ctx.fillRect(x, 0, 1, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}
