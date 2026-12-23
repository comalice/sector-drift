# Sector Drift — Visual Language & Art Direction

> **North Star:** **Paul Chadeisson** monumental industrial brutalism × **Homeworld 2** tactical readability. Colossal weathered silhouettes, tiny warm deck-lights/greebles to sell scale, dramatic rim lighting against luminous nebulae, and razor-sharp vector telemetry when zoomed out to Sensors (`SPACE`).

---

## 1. World Tone & Zoom Regimes

| Zoom Regime | Visual Priority | Key Elements |
|---|---|---|
| **Close-up (Tactical Micro)** | Monumental scale & physicality | Weathered industrial hull plates, exterior hardpoints & spinal barrels, radiator vents, tiny deck-lights selling mass, rim lighting, species-specific drive plumes. |
| **Mid-range (Fleet Command)** | Formation & vector legibility | Clean silhouettes against luminous nebula backdrops, **species- and drive-tech-specific trails/wakes**, subtle selection brackets, active weapon fire. |
| **Far / Sensors (`SPACE`)** | Zero-noise spatial intelligence | Universal **Mass-Scale geometric icons**, vertical elevation stalks to the ecliptic plane, sensor rings, jump vectors, and sector site markers. |

### Species & Drive-Tech Specific Trails
Engine plumes and wake trails are **not** uniform across the universe—they vary by **species** and **propulsion technology tier** (e.g., smoky boiler/plasma exhaust vs. cold-gas stealth puffs vs. geometric distortion wakes vs. bioluminescent spore drift). Upgrading drive tech visibly changes how a fleet looks in flight.

---

## 2. Color as Strict Information

Color communicates game state—never arbitrary decoration.

### A. Combat Golden Rule: *Species Language for CAUSE, Universal Language for EFFECT*
- **Cause (Outgoing — Who fired / What tech):** Species-distinct weapon colors, muzzle flashes, beam aesthetics, and projectile trails so players recognize rival factions and weapon families by signature.
- **Effect (Incoming / On-Target — What is happening right now):** **100% universal across all species** for instant tactical readability:
  - **`Heat`:** Cherry-orange / white-hot glowing hull plates and radiator vents.
  - **`Shock` / EMP:** Crackling electric blue-white arcs across the hull + flickering lights.
  - **`Explosive`:** Crisp expanding shockwave ring + hot debris sparks.
  - **`Shrapnel`:** Directional metallic spark-cloud / impact peppering.
  - **`ECM` (Jamming):** Fractured, noisy/static targeting bracket around the affected ship.
  - **`ECCM` (Burn-through):** Solid, high-contrast locked crosshair cutting cleanly through static.

### B. 5 Cosmic Resources (Identical Across 3D World & UI)
Resource colors stay locked across asteroid veins, harvesting beams, refinery indicators, HUD top bar, and `F3 R&D` / `F2 REFIT` cost pips:
- **Volatiles (`VOL`):** Teal (`#50f0d8`)
- **Silicates (`SIL`):** Ice Blue (`#72d6f5`)
- **Metals (`MET`):** Ochre / Bronze (`#c9985a`)
- **Heavies (`HVY`):** Crimson (`#f06050`)
- **Exotics (`EXO`):** Violet (`#c59bff`)

### C. IFF / Ownership
- **Own Fleet:** Neutral tactical Cyan / subtle species trim
- **Allied / Trade Partner:** Green (`#6be596`)
- **Neutral / Unidentified Contact:** Muted Slate / Warm White
- **Hostile:** Red (`#f06050`)

---

## 3. Progressive Contact Identification (Tactical Overlay & Selection Card)

Because hull classes and roles vary asymmetrically across species, **unknown contacts never display omniscient labels**. Instead, sensor resolution discloses information progressively:

1. **Unidentified Contact (Passive / Distant / Jammed):**
   - Universal **Mass-Scale Icon** (`Micro`, `Light`, `Medium`, `Heavy`, `Capital`, `Titan`, or `Anchored Structure / Superstructure`).
   - **Estimated Tonnage** (e.g., `~4.2 kt`, `~180 kt`).
   - **EW / Emission Report** (e.g., `HIGH THERMAL`, `ACTIVE LIDAR`, `ECM NOISE`, `DRIVE PLUME`, `COLD`).
2. **Identified Contact (Active Ping / Close Visual / Known Species):**
   - Resolves to **Species Hull Name**, role badge, and full defense-layer telemetry (**Shield / Armor / Hull / Heat**).

---

## 4. Shared Iconography & Slot Grammar

Every core noun from [`docs/RESEARCH_MODEL.md`](RESEARCH_MODEL.md) uses a consistent geometric vocabulary across 3D Sensors, HUD, `F2 REFIT`, and `F3 R&D`:
- **Mass-Scale Tactical Icons:** Distinct geometric silhouettes scaling cleanly from Strike Craft → Capital/Titan → Anchored Moonlet Buildings → Sector Superstructures.
- **Fitting Slot Grammar (`F2 REFIT`):**
  - **Interior Bay:** Solid recessed box
  - **Exterior Hardpoint:** Open bracketed socket
  - **Spinal Mount:** Forward-pointing spear/rail slot
  - Visually scaled by **Slot Size** (`S / M / L / XL`).
- **R&D Progressive Disclosure States (`F3 R&D`):**
  - **Completed:** Permanently visible & inspectable (green left bar + `✓`).
  - **Current Tier (`Available` / `Active`):** Crisp cyan/amber selectable card with costs & ETA.
  - **Next Tier (1 hop ahead):** Dashed greyed-out card, title only.
  - **Unknown Future (2+ hops ahead):** Blank hatched fog tile; unopened tranches hide titles.

---

## 5. UI Chrome & Surface Hierarchy

- **Material:** Smoked-glass dark panels (`rgba(9, 14, 20, 0.88)` + backdrop blur) with **1px tactical hairlines** and crisp monospace telemetry.
- **Neutrality:** Core HUD chrome remains neutral tactical cyan/amber so IFF, resource pips, and universal status effects never clash.
- **Species Identity:** Species accent colors appear only in subtle faction identity anchors (e.g., species badge dot and open-tranche markers in `F3 R&D`).

---

## 6. Hero Concept Plates *(Art Bible Reference)*

### Nomadic Mothership & Frontier Harvest
![Nomadic Mothership & Frontier Harvest](art/01-nomadic-mothership.jpg)

### Asymmetric Fleet Combat — Species Cause vs. Universal Effect
![Asymmetric Fleet Combat](art/02-cause-and-effect-combat.jpg)

### Anchored Moonlet Outpost & Field Refit
![Anchored Moonlet Outpost & Field Refit](art/03-moonlet-outpost-refit.jpg)

### Megastructure Horizon — Orbital Dockyard & Dyson Swarm
![Orbital Dockyard & Dyson Swarm](art/04-dockyard-dyson-superstructure.jpg)

### Cold-Running Ambush in Planetary Shadow
![Cold-Running Ambush in Planetary Shadow](art/05-cold-running-ambush.jpg)

---

## 7. Species Visual Signatures *(Deferred — Art Pass)*
*To be filled in per species (silhouette geometry, weathering/material palette, drive-plume signature, and weapon-cause aesthetic) when building 3D meshes for each of the 7 factions.*
