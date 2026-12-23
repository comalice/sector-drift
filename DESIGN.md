# SECTOR DRIFT — Living Design & Architecture Document

Gritty 80s/90s/00s industrial sci-fi (Paul Chadeisson × Homeworld / HW2 aesthetic) browser-native 3D RTS/sandbox set in an infinite fractal universe with BitTorrent-style P2P sector discovery.

**Companion Design Docs:**
- [`docs/RESEARCH_MODEL.md`](docs/RESEARCH_MODEL.md) — Grounded Research & Engineering Ontology and campaign drip-feed pacing.
- [`docs/VISUAL_LANGUAGE.md`](docs/VISUAL_LANGUAGE.md) — World tone, Cause-vs-Effect combat color rules, Progressive Contact ID, and UI chrome.

---

## Core Architectural Pillars

1. **Floating Origin (Inertial Frame of Reference) + Logarithmic Depth**
   - All simulation coordinates live in 64-bit world meters (`Vec3d`).
   - Every frame runs `simulation → camera origin update → render transform sync` so Three.js always renders near `(0, 0, 0)` with zero 32-bit float jitter or 1-frame tracking lag.
2. **Fractal Deterministic Universe (`Share Key == RNG Key`)**
   - `hash(universeKey, sectorX, sectorY, sectorZ)` deterministically generates space with zero storage.
   - **99% / 1% Sparsity:** 99% of sectors are sparse deep void / anomaly drift; 1% are rich star systems with full-scale stars, inclined elliptical orbits, varying planetary spins, moons, rings, asteroid belts, and eccentric icy comets.
   - Future additions: inter-system rogue objects, derelicts, Lagrange anomalies, and wormhole endpoints.
3. **Sector-per-Swarm P2P Discovery (BitTorrent / Trystero WebRTC)**
   - Each sector is its own WebRTC swarm (`roomId = sector-<seedHash>`).
   - Sharing a URL / `magnet:` link drops friends into the exact same solar system with zero central server.
   - Jumping sectors leaves the old swarm and joins the new sector's swarm.
4. **Persistence Model (Nomadic Fleet + Optional Torrent Seeding)**
   - **Player / Fleet Persistence:** Your Mothership *is* your mobile base (`IndexedDB` + exportable save string).
   - **World / Sector Persistence:** Frontier sectors are ephemeral by default (live while ≥1 peer is in the swarm). Persistent hubs/stations/wormhole gates can later be sustained by community/guild "seeders" (a lightweight headless beacon staying parked in the sector swarm, or signed delta relays).

---

## Gameplay & Tactical Systems (Captured Notes)

### 1. Sensors, Electronic Warfare (ECM / ECCM) & Visual Resolution
- **What you see in 3D is what your sensors resolve:**
  - *Out of range / passive bearing:* Symbol / bearing indicator only (no 3D mesh).
  - *Lidar / Radar return or stale memory:* Glowing 90s wireframe ghost silhouette (`wireframe: true`).
  - *Optical lock:* Full shaded 3D mesh, hull livery, hardpoints, live telemetry.
- **Passive vs. Active Arrays:**
  - *Passive* listens silently for reactor heat, main drive burns, and enemy active pings from light-minutes out.
  - *Active (`P`)* sweeps a wide volume into wireframe resolution, but acts as a lighthouse detectable from much farther away.
- **Jump / Blink / Wormhole Transients:**
  - Entering a sector or executing a Blink creates a transient energy spike with **inverse-cube falloff** — alerting in-sector players to a bearing & rough mass/range without giving exact coordinates.
  - Patient players can run cold/silent, slip outside sensor envelopes or behind planetary sensor shadows, and jump out undetected.
- **Sensor Tiers Gate `SCAN SYS`:** Basic arrays spot bright stars; Lidar/Spectroscopy tags asteroids & ore types; Deep-Space Astrometrics spots dim stars, derelicts, and anomalies sectors away.

### 2. Docking & Jump Envelopes
- **Two-Sided Docking Capabilities:**
  - Carriers declare `baySlots` and `maxDockClass`.
  - Craft declare `dockClass` (`none`, `light`, `utility`, etc.) — e.g., heavy industrial mining rigs (`dockClass: none`) cannot dock inside a Mothership and must rely on Jump Envelopes, while carrier-borne interceptors trade chassis bulk to stow, repair, and refit inside hangar bays.
- **Jump Envelopes:**
  - Effective jump/blink range scales with ship size/reactor class (`Mothership`: system-wide POI-to-POI; `Frigate`: medium tactical; `Interceptor`/`Collector`: short combat blink).
  - Smaller craft inside a larger ship's **Jump Envelope** piggyback on the larger ship's jump range, preserving relative formation on arrival.

### 3. Mech-Style Ship Loadouts & Facility-Tiered Refits
- **Loadout Tradeoffs:** Chassis mass, reactor power budget, thrust-to-weight (acceleration & turn rate), weapon hardpoints, sensor/ECM/ECCM utility slots, and alien tech modules.
- **Facility Class Reach & Moorage Tiers:**
  - *Mothership Bay:* Field hardpoint/EW swaps + Light craft refits.
  - *Mobile Drydock (Class Blueprints):* Structural reactor/drive refits scoped to **ship classes** (standardized class patterns, not tedious per-hull micro).
  - *Advanced Moorage / Skunkworks Slipway:* Unlocks Capital-class structural refits and **Bespoke Ship-by-Ship Modification** (one-off hero hulls, alien-tech prototypes).

### 4. Logarithmic Diminishing-Returns Tech Tree
- Long-term, resource-intensive research where gains follow a **logarithmic curve** (`base * (1 + k * ln(1 + L))`) while cost & time scale super-linearly.
- Prevents runaway unkillable veterans while naturally encouraging specialization and cooperative player-to-player trade (blueprints, refit labor, rare isotopes, escort contracts — no crypto tokens required).
- **Capability-First Design Principle (Meta):** Research should primarily reveal *new capabilities, hulls, modules, and tactical verbs* ("what can we build with this?" / "what does this open up?") rather than mostly flat stat multipliers. Progressive disclosure in the R&D graph keeps completed tech inspectable, shows the current tier in full detail, teases the next tier by title only, and represents unknown future nodes as blank fog tiles. See [`docs/RESEARCH_MODEL.md`](docs/RESEARCH_MODEL.md) for the complete Research & Engineering Ontology and single-player campaign drip-feed pacing.

### 5. Fleet Command UX
- **Focus Hierarchy:** `Sector Sensors → Planetary AOI → Local Fleet` breadcrumb bar + `Backspace` step-up.
- **Formations & TTPs:** `Delta`, `Wall`, `Claw`, `Sphere`, `Escort`, `Free` with **Speed + Acceleration Sync** (`SYNC SPD`).
- **Selection & Hotkeys:** Control groups (`Ctrl+1..9`, `1..9`, double-tap focus), double-click / `Shift+A` select-all-of-class, `Tab` subgroup cycling inside non-homogeneous selections with set-intersection command gating, SC2-style toggleable unit status bars (`V`), and **Active Flight Plans** tracker with live ETA.

---

## Build Layers

- [x] **Layer 1:** Floating-origin 3D engine, fractal seeded star systems, HW/HW2 ships & trails, Move Disk + Y-altitude, Auto-Orbit, Sensors Manager, Docking, Jump Envelopes, Formations, Optical/Lidar Wireframe Sensors, Flight Plans.
- [x] **Layer 2:** Trystero WebTorrent sector-per-swarm P2P multiplayer, remote fleet interpolation, inverse-cube jump transient pings, remote active pings, and sensor-gated remote contact visibility.
- [x] **Layer 3:** Mech-style Ship Loadout / EW / Facility Refit Lab + Combat & Resource Harvesting + Logarithmic Tech Tree.
- [x] **Layer 4:** Nomadic local persistence (`IndexedDB`), export/import fleet saves, multi-waypoint queues & patrol loops, and sector Nav Beacons/bookmarks.
- [x] **Layer 5:** CIC UI overhaul (`F1–F4` workstations), 5-tier cosmic resource ladder (`VOL/SIL/MET/HVY/EXO`), 7 asymmetric species tech trees (`525` nodes, `80` unique hulls, `tech-trees.html` atlas), `92`-module `S/M/L/X/U` catalog, HW2-Remastered+ procedural GLSL planet/gas-giant/star/ring shaders, and X demo video (`sector-drift-demo.mp4`).

### Future Roadmap
- **Gravity Wells & Planetary Entry:** Retain inertial-frame arcade flight inside local space, add orbital insertion across Lagrange points / exit velocities, hull crush/burnup if capital ships dip too close to planets, and optional planetary landing ("going to ground") for small craft.
- **Cross-Species Salvage & Alien Relics:** Wreckage/derelict blueprint recovery mounted on individual hulls via Advanced Moorage (`alien_tech_integration`).
