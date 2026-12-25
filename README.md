# Sector Drift

> **A browser-native 3D space RTS / nomadic fleet sandbox with serverless WebRTC P2P sector multiplayer — built to run on potato GPUs with zero backend servers.**

- **Play Live:** https://comalice.github.io/sector-drift/
- **R&D Showcase Labs (for the curious):**
  - **[3D Cube-Sphere Planet Engine (`sphere-planet.html`)](https://comalice.github.io/sector-drift/sphere-planet.html)** — 1-draw-call CDLOD cube-sphere tectonics, continental drift, 8 astrochemistry archetypes, volumetric Beer–Lambert clouds & 400 km LPO horizon *(next in line to replace the current live planet renderer)*
  - **[Hard-Scale Continent & Erosion Lab (`continent-lab.html`)](https://comalice.github.io/sector-drift/continent-lab.html)** — 5,000 km flat CDLOD continent with rain-shadow climate, Priority-Flood hydrology, coastal shelves, & infinite-LOD `fwidth` erosion
  - **[Celestial Suite (`celestial-dev.html`)](https://comalice.github.io/sector-drift/celestial-dev.html)** — Stars, gas giant Navier–Stokes fluid bakes, rings, and black holes
  - **[Procedural Skybox Lab (`skybox-dev.html`)](https://comalice.github.io/sector-drift/skybox-dev.html)** — 1-shot GPU cubemap nebulae & crisp pinpoint starfields

---

## Status & Calling All Contributors

This is an **early v1 Christmas release** — functional, playable in any WebGL2 browser, and very much hungry for collaborators. If you like spaceships, shaders, audio, RTS design, or breaking things in browsers, **we need a lot of help**:

1. **Playtesting & Breaking Everything (Highest Priority!)**
   - Try to break the economy, softlock the build queue, desync P2P WebRTC sector swarms (`Trystero`), test Safari / Firefox / mobile / integrated Intel HD GPUs, and file brutal, reproducible bug reports.
2. **3D Ship Models & Industrial Brutalist Hulls**
   - Visual target: *Paul Chadeisson monumental industrial brutalism × Homeworld 2 tactical readability*.
   - Right now ships are lightweight procedural Three.js meshes (`src/ships.ts`). We need distinct, readable, low-poly / kitbashed silhouettes (procedural or tiny glTFs) across all 7 species.
3. **Tech Tree Audit & Real Mechanics (Beyond `% Boost to X`)**
   - All 7 species have 75–88 node DAGs (`src/data/races/*.json`) validated by `scripts/validate-tech-trees.mjs`, but too many nodes are currently passive `%` stat multipliers or display-only capability flags.
   - We want to audit and expand them into **genuine asymmetric mechanics** — active subsystems, weird hardpoint variants, unconventional propulsion/logistics/EW doctrines, and meaningful trade-offs.
4. **Tasty, Luscious Particle Effects**
   - Weapon impacts, mining laser sparks & ore plumes, hyperspace jump flashes, hull breaches, and thruster trails.
   - Design rule: **Species language for weapon CAUSE, Universal language for weapon EFFECT** (so battles stay readable in 3D space).
5. **Sound Effects & Procedural WebAudio**
   - Currently silent! Even a lightweight zero-asset procedural WebAudio synth (or tiny CC0 stems) for engine hum, mining beams, LIDAR pings, UI clicks, hyperspace jumps, and combat impacts will transform the feel.

---

## Quick Start (Local Dev)

Requires **Node 20+** (tested on Node 22). Zero backend services needed.

```bash
git clone https://github.com/comalice/sector-drift.git
cd sector-drift
npm install
npm run dev
```

Open `http://localhost:5173/` for the game, or `/sphere-planet.html`, `/continent-lab.html`, `/celestial-dev.html`, `/skybox-dev.html` for the rendering labs.

### Useful Commands

```bash
npm run build                        # Typecheck (tsc --noEmit) + Vite multi-page production build
npm run preview                      # Preview dist/ locally
node scripts/validate-tech-trees.mjs # Validate all 7 species DAGs (prereqs, cycles, tranche order)
```

---

## Architecture Map

```text
sector-drift/
├── index.html                  # Main game entry & HUD shell
├── sphere-planet.html          # Next-gen 7-layer 3D planet engine sandbox
├── continent-lab.html          # Flat 5,000 km geological & erosion sandbox
├── celestial-dev.html          # Star / planet / black hole shader sandbox
├── skybox-dev.html             # Procedural nebula cubemap sandbox
├── scripts/
│   └── validate-tech-trees.mjs # DAG integrity checker for src/data/races/*.json
└── src/
    ├── main.ts                 # Boot, WebGL2 + bloom setup, game loop, input, sector loading
    ├── camera.ts               # Logarithmic-depth (2 m → 1e14 m) orbital/tactical camera
    ├── origin.ts               # Floating-origin shifting for AU-scale precision
    ├── rng.ts                  # Deterministic galaxy, sector, orbit, and asteroid generator
    ├── ships.ts                # Fleet simulation, movement, mining, combat, procedural hulls
    ├── economy.ts              # 5-resource pools (VOL/SIL/MET/HVY/EXO), build queues, tech bonuses
    ├── loadout.ts              # Hardpoint & subsystem catalog + refitting rules
    ├── sensors.ts              # Active/passive LIDAR pings and detection tiers
    ├── network.ts              # Serverless WebRTC P2P sector-per-swarm sync (Trystero)
    ├── persistence.ts          # IndexedDB autosave + base64 save export/import
    ├── techEngine.ts           # DAG evaluator & tranche log-curve stat multiplier engine
    ├── techSchema.ts           # TypeScript types for species tech trees
    ├── data/races/*.json       # 7 playable species tech trees & hull rosters
    ├── ui/
    │   ├── hudController.ts    # 4-Surface HUD + 3×3 SC2-style command card
    │   ├── galacticMap.ts      # Interactive galaxy map w/ fog-of-war & orbital breakdown
    │   └── rndOverlay.ts       # F3 Research DAG overlay & node inspector
    └── render/
        ├── planets.ts          # Current live planet renderer (rocky/gas/ringed)
        ├── spherePlanet.ts     # New 7-layer cube-sphere CDLOD + volumetric cloud engine
        ├── gasFluidBaker.ts    # 1-shot Navier–Stokes gas giant fluid texture baker
        ├── stars.ts            # Photosphere, corona, and relativistic jets
        ├── blackHole.ts        # Gravitational lensing shader
        ├── skybox.ts           # 1-shot GPU nebula cubemap + crisp starfield
        ├── asteroids.ts        # Optical + wireframe holographic asteroid meshes
        ├── ringLod.ts          # Planetary ring chip & haze LOD
        └── dustClouds.ts       # Local backlit cosmic dust field
```

---

## Performance & Design Principles

- **Potato-GPU First:** Favor 1-shot GPU bakes, buffer-free analytic shaders, instanced draw calls, `UnsignedByteType` packed render targets, DPR capping (`≤ 1.5`), and graceful fallbacks when `EXT_color_buffer_float` or WebGL2 extensions are missing.
- **No Backend Servers:** Every sector is deterministically generated from coordinates (`src/rng.ts`), persistence lives in IndexedDB (`src/persistence.ts`), and multiplayer uses serverless WebRTC swarms via Trystero (`src/network.ts`).
- **True Astronomical Scale:** `logarithmicDepthBuffer: true` (`2 m → 1e14 m`) paired with floating-origin shifts (`src/origin.ts`) so fighters, asteroids, and AU-scale planetary orbits coexist in one continuous scene.

---

## Contributing

PRs, issues, shader experiments, audio prototypes, and wild ideas are all welcome. If you're touching tech trees, run `node scripts/validate-tech-trees.mjs` before opening a PR; for everything else, make sure `npm run build` passes cleanly.
