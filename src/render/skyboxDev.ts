import * as THREE from 'three';
import { NebulaPalette } from '../rng.ts';
import { createProceduralSkybox, SkyboxArchetype } from './skybox.ts';

interface SkyPreset {
  id: string;
  label: string;
  archetype: SkyboxArchetype;
  seed: string;
  palette: NebulaPalette;
  sunDir: [number, number, number];
  sunColor: string;
  nebula: number;
  rift: number;
  stars: number;
  haze: number;
}

const PRESETS: SkyPreset[] = [
  {
    id: 'starfield',
    label: '1 · STARFIELD',
    archetype: 'starfield',
    seed: 'ATACAMA-VOID-01',
    palette: {
      name: 'Deep Starfield',
      deep: '#030509',
      mid: '#0c141d',
      dust: '#202b38',
      glow: '#88a8c4',
      starTint: '#d8ecff',
    },
    sunDir: [0.32, 0.35, -0.88],
    sunColor: '#e2ecff',
    nebula: 1.0,
    rift: 0.78,
    stars: 1.15,
    haze: 0.12,
  },
  {
    id: 'nebula',
    label: '2 · NEBULA (TEAL & RUST)',
    archetype: 'nebula',
    seed: 'CHADEISSON-01',
    palette: {
      name: 'Teal & Rust',
      deep: '#060c11',
      mid: '#132830',
      dust: '#4a2b1d',
      glow: '#c98548',
      starTint: '#ffd9a8',
    },
    sunDir: [-0.62, 0.34, -0.7],
    sunColor: '#ffdda8',
    nebula: 1.05,
    rift: 0.8,
    stars: 1.0,
    haze: 0.55,
  },
  {
    id: 'cluster',
    label: '3 · STAR CLUSTER',
    archetype: 'cluster',
    seed: 'CORE-HUB-03',
    palette: {
      name: 'Galactic Core',
      deep: '#080706',
      mid: '#201912',
      dust: '#4c3a22',
      glow: '#e8c488',
      starTint: '#ffe8be',
    },
    sunDir: [0.2, 0.15, -0.96],
    sunColor: '#ffe2ad',
    nebula: 0.95,
    rift: 0.55,
    stars: 1.25,
    haze: 0.32,
  },
  {
    id: 'remnant',
    label: '4 · SUPERNOVA REMNANT',
    archetype: 'remnant',
    seed: 'VEIL-SCAR-04',
    palette: {
      name: 'Veil Remnant',
      deep: '#04070b',
      mid: '#10242d',
      dust: '#5a2614',
      glow: '#e07a3c',
      starTint: '#d8f0ff',
    },
    sunDir: [-0.55, 0.22, -0.8],
    sunColor: '#ffcaa0',
    nebula: 1.1,
    rift: 0.65,
    stars: 1.1,
    haze: 0.18,
  },
  {
    id: 'abyss',
    label: '5 · GALACTIC RIM',
    archetype: 'abyss',
    seed: 'HALO-EDGE-05',
    palette: {
      name: 'Halo Abyss',
      deep: '#020407',
      mid: '#0b121c',
      dust: '#222d3d',
      glow: '#e0c69a',
      starTint: '#e6effa',
    },
    sunDir: [0.15, -0.1, -0.98],
    sunColor: '#ffe4ba',
    nebula: 1.05,
    rift: 0.6,
    stars: 1.0,
    haze: 0.1,
  },
];

const container = document.getElementById('viewport')!;
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 10000);

let activePreset = PRESETS[1]; // Start on Teal & Rust Nebula
let currentSeed = activePreset.seed;

const sky = createProceduralSkybox(activePreset.palette, currentSeed, {
  archetype: activePreset.archetype,
  radius: 2000,
  sunDir: new THREE.Vector3(...activePreset.sunDir),
  sunColor: activePreset.sunColor,
  nebulaIntensity: activePreset.nebula,
  riftStrength: activePreset.rift,
  starDensity: activePreset.stars,
  sunHaze: activePreset.haze,
});
scene.add(sky.mesh);

let yaw = 0;
let pitch = 0.08;
let dragging = false;
let lastX = 0;
let lastY = 0;
let autoDrift = true;

container.addEventListener('pointerdown', (e) => {
  dragging = true;
  lastX = e.clientX;
  lastY = e.clientY;
  container.setPointerCapture(e.pointerId);
});
container.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - lastX;
  const dy = e.clientY - lastY;
  lastX = e.clientX;
  lastY = e.clientY;
  yaw -= dx * 0.004;
  pitch = Math.max(-Math.PI * 0.49, Math.min(Math.PI * 0.49, pitch - dy * 0.004));
});
container.addEventListener('pointerup', () => {
  dragging = false;
});
container.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    camera.fov = Math.max(25, Math.min(100, camera.fov + e.deltaY * 0.03));
    camera.updateProjectionMatrix();
  },
  { passive: false },
);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const slNebula = document.getElementById('sl-nebula') as HTMLInputElement;
const slRift = document.getElementById('sl-rift') as HTMLInputElement;
const slStars = document.getElementById('sl-stars') as HTMLInputElement;
const slHaze = document.getElementById('sl-haze') as HTMLInputElement;
const valNebula = document.getElementById('val-nebula')!;
const valRift = document.getElementById('val-rift')!;
const valStars = document.getElementById('val-stars')!;
const valHaze = document.getElementById('val-haze')!;
const seedReadout = document.getElementById('seed-readout')!;
const presetWrap = document.getElementById('preset-btns')!;

function syncSlidersFromUniforms(): void {
  const u = sky.material.uniforms;
  slNebula.value = String(u.uNebulaIntensity.value);
  slRift.value = String(u.uRiftStrength.value);
  slStars.value = String(u.uStarDensity.value);
  slHaze.value = String(u.uSunHaze.value);
  valNebula.textContent = Number(slNebula.value).toFixed(2);
  valRift.textContent = Number(slRift.value).toFixed(2);
  valStars.textContent = Number(slStars.value).toFixed(2);
  valHaze.textContent = Number(slHaze.value).toFixed(2);
  seedReadout.textContent = `ARCHETYPE: ${activePreset.archetype.toUpperCase()} · SEED: ${currentSeed}`;
}

function applyPreset(p: SkyPreset): void {
  activePreset = p;
  currentSeed = p.seed;
  sky.setArchetype(p.archetype);
  sky.setPalette(p.palette, currentSeed);
  sky.setSun(new THREE.Vector3(...p.sunDir), p.sunColor);
  sky.material.uniforms.uNebulaIntensity.value = p.nebula;
  sky.material.uniforms.uRiftStrength.value = p.rift;
  sky.material.uniforms.uStarDensity.value = p.stars;
  sky.material.uniforms.uSunHaze.value = p.haze;
  syncSlidersFromUniforms();
  presetWrap.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b.dataset.preset === p.id);
  });
}

for (const p of PRESETS) {
  const btn = document.createElement('button');
  btn.textContent = p.label;
  btn.dataset.preset = p.id;
  if (p.id === activePreset.id) btn.classList.add('active');
  btn.addEventListener('click', () => applyPreset(p));
  presetWrap.appendChild(btn);
}

slNebula.addEventListener('input', () => {
  sky.material.uniforms.uNebulaIntensity.value = Number(slNebula.value);
  valNebula.textContent = Number(slNebula.value).toFixed(2);
});
slRift.addEventListener('input', () => {
  sky.material.uniforms.uRiftStrength.value = Number(slRift.value);
  valRift.textContent = Number(slRift.value).toFixed(2);
});
slStars.addEventListener('input', () => {
  sky.material.uniforms.uStarDensity.value = Number(slStars.value);
  valStars.textContent = Number(slStars.value).toFixed(2);
});
slHaze.addEventListener('input', () => {
  sky.material.uniforms.uSunHaze.value = Number(slHaze.value);
  valHaze.textContent = Number(slHaze.value).toFixed(2);
});

document.getElementById('btn-random-seed')?.addEventListener('click', () => {
  const sx = Math.floor(Math.random() * 999) - 500;
  const sy = Math.floor(Math.random() * 999) - 500;
  const sz = Math.floor(Math.random() * 999) - 500;
  currentSeed = `SECTOR(${sx},${sy},${sz})`;
  sky.setPalette(activePreset.palette, currentSeed);
  syncSlidersFromUniforms();
});

const autoPanBtn = document.getElementById('btn-auto-pan')!;
autoPanBtn.addEventListener('click', () => {
  autoDrift = !autoDrift;
  autoPanBtn.classList.toggle('active', autoDrift);
});

const panel = document.getElementById('panel')!;
const collapseBtn = document.getElementById('btn-collapse')!;
collapseBtn.addEventListener('click', () => {
  panel.classList.toggle('collapsed');
  collapseBtn.textContent = panel.classList.contains('collapsed') ? '+' : '−';
});

syncSlidersFromUniforms();

const euler = new THREE.Euler(0, 0, 0, 'YXZ');
function animate(): void {
  requestAnimationFrame(animate);
  if (autoDrift && !dragging) {
    yaw += 0.0007;
  }
  euler.set(pitch, yaw, 0, 'YXZ');
  camera.quaternion.setFromEuler(euler);
  renderer.render(scene, camera);
}
animate();
