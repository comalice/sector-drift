# Sector Drift — Research & Engineering Ontology

> **Design Principle:** Research is a player verb that expands **what the player can perceive, build, command, reach, and trade**. Rather than stacking passive stat multipliers, research unlocks grounded physical capabilities—hulls, slot geometries, modules, weapon effects, anchored buildings, and megastructures.

---

## 1. The 5 Research Domains

Every research project maps to a concrete player-action domain and UI surface:

| Domain | Player Question Answered | Primary UI Surface |
|---|---|---|
| **1. Hulls & Architecture** | *"What new ship frames and slot geometries can I field?"* | `F2 REFIT` (Hangar) |
| **2. Modules & Ship Systems** | *"What interior/exterior systems, defenses, and sub-craft can I fit?"* | `F2 REFIT` (Loadout) |
| **3. Ordnance & Payloads** | *"What weapon mounts, damage types, and tactical effects can I bring to a fight?"* | `F2 REFIT` + 3×3 Command Card |
| **4. Extraction, Energy & Superstructures** | *"What cosmic matter can I harvest, and what infrastructure can I anchor?"* | `E MINE` + World Build |
| **5. Navigation, Sensing & P2P Commerce** | *"How far can I reach, what can I detect, and what specialized value can I trade?"* | `F1 NAV` + Sensors (`SPACE`) |

---

## 2. Node Archetypes

To avoid runaway veterans and spreadsheet bloat, every research node falls into one of three types:

1. **Capability Unlock (Qualitative — primary):** Binary new verb or physical class (*"Can now field a Frigate"*, *"Can now anchor a Moonlet Extractor"*, *"Can now deploy a Jump Beacon"*).
2. **Variant / Trade-off (Horizontal):** Sidegrade that opens tactical counter-play without strict power creep (*"Swap broadside kinetic cannons for point-defense flak or an ECM jammer"*).
3. **Logarithmic Tuning (Vertical — bounded & expensive):** The narrow place where diminishing-returns math (`base * (1 + k * ln(1 + L))`) lives—refining efficiency, thermal tolerance, miniaturization—so veterans are more *versatile and specialized*, never unkillable stat-sticks.

---

## 3. Complete Physical Ontology

### A. World, Celestial Sites & Environmental Hazards
Infrastructure and extraction are grounded in physical sites within a sector:
- **Free-Space Sites:** Deployable **Beacons** (jump anchors, sensor buoys, trade posts), **Defense Platforms**, **Orbital Dockyards**, **Jump Gates**.
- **Celestial Anchor Sites:** Sufficiently large **Asteroids & Moonlets** with finite surface/core **Building Slots** for anchored extraction, refining, storage, and energy collection.
- **Stellar / Anomaly Sites:** Star-orbit or anomaly-orbit sites for multi-stage **Superstructures** (Dyson-style energy arrays, exotic synthesizers).
- **Environmental Hazards:** Radiation belts, ion nebulae, dust clouds — driving grounded module needs (e.g., *Radiation Shielding* to harvest Exotics in hazardous belts).

### B. Extraction, Energy & Infrastructure (3-Stage Scale Arc)
- **Stage 1 — Nomadic Fleet:** Dedicated **Miner Hulls** + **Resource Extraction Modules** (pack up and jump anywhere with the Mothership).
- **Stage 2 — Anchored Outposts:** **Resource Extraction Buildings** and **Energy Collection Buildings** anchored onto large asteroids/moonlets (giving sectors persistent economic value).
- **Stage 3 — Superstructures:** Sector-scale landmarks—**Orbital Dockyards** (capital/titan fabrication), mega-extractors, and **Dyson-sphere-style** energy arrays powering sector-wide jump gates, shield grids, or exotic synthesis.
- **Dual-Scale Energy & Matter:**
  - *Raw Matter:* `Volatiles`, `Silicates`, `Metals`, `Heavies`, `Exotics` (+ optional refining / exotic synthesis).
  - *Ship-Scale Power & Thermal:* Reactors, capacitors, and radiators governing simultaneous module operation.
  - *Sector-Scale Energy:* Collected by solar/Dyson buildings to power dockyards, jump gates, and bottled jump fuel/power cells.

### C. Hulls & Fitting Geometry
- **Hull:** Ship class & **Hull Size** (Strike Craft → Corvette → Frigate → Destroyer → Capital/Titan, plus Miner/Industrial & Carrier hulls).
- **Hull Slots:** Each hull defines a concrete arrangement of:
  - **Mount Location:** **Interior Bay** vs. **Exterior Hardpoint** (including **Spinal** hull-axis mounts).
  - **Slot Size:** `S / M / L / XL` (larger modules require matching slots, power, and mass budget).
  - **Slot Capabilities:** What classes of module a slot can accept (Weapon, Spinal, Industrial/Extraction, Hangar/Drone Bay, Utility/EW, Engine/Core).

### D. Modules, Defenses & Sub-Craft
- **Modules:** Defined by **Module Size**, **Mount Type** (Interior vs. Exterior), and **Capabilities**.
- **Defense & Counter-Play Layers:**
  - **Structure / Hull** (vulnerable to explosive/kinetic)
  - **Armor Plating** (resists kinetic/shrapnel, weak to thermal/explosive)
  - **Shields / Fields** (absorbs energetic/shrapnel, weak to `shock`/EMP)
  - **Point-Defense (PD) & Flak** (intercepts `ballistic` munitions & strike craft)
  - **Thermal / Radiators** (dissipates weapon heat & counters incoming `heat` effects)
- **Information & Electronic Warfare (EW):**
  - **Sensors** (passive vs. active, signature radius, 1% System Scan resolution)
  - **Stealth / Cold-Running** (signature reduction, masking)
  - **ECM / Jamming** ↔ **ECCM** (lock disruption vs. burn-through)
- **Sub-Craft, Drones & Fleet Logistics:**
  - **Hangar & Drone Bays:** Strike craft (fighters, bombers) and utility drones (mining, repair, salvage, recon probes, mines).
  - **Field Support:** Repair beams/tenders, tractor/towing, **Wreckage & Salvage** (recovering scrap, modules, or research clues).
  - **Command:** Sub-system targeting, formations, fleet command relays.

### E. Weapons (Specialized External / Spinal Modules)
- **Mount:** **Spinal** (hull-axis heavy weapon requiring ship alignment) vs. **Hardpoint** (turreted exterior module).
- **Weapon Type:** **Kinetic**, **Energetic**, **Ballistic**.
- **Physical Profile:** **Range**, **Damage**, **AoE**, and **Tactical Effects** (`ECCM`, `shock`, `explosive`, `heat`, `shrapnel`, etc.).

### F. Blueprints, Intel & P2P Commerce
- **Blueprints & Fitting Schematics:** Saved `Hull + Slots + Modules + Weapons` templates usable in your own build queues and tradable/licensable to other players.
- **Sector Intel / Scan Packets:** Shareable or sellable system scan maps revealing rich moonlets, hazards, or superstructures.
- **Infrastructure Access:** Dockyard build-queue leases, jump-beacon tolls, and escort/salvage contracts.

---

## 4. Campaign Drip-Feed & Progressive Disclosure

Because this ontology is deep, **the single-player campaign must drip-feed these layers gradually**, reinforced by the `F3 R&D` UI’s progressive disclosure:

1. **Early Campaign (Nomadic Basics):** Mothership, basic Strike/Corvette hulls, mobile Miner Hulls, small Kinetic/Energetic hardpoints, basic Sensors & Sector Jump.
2. **Mid Campaign (Fitting & Counter-Play):** Hull slot specialization (Interior vs. Exterior, Spinal mounts), Weapon Effects (`heat`, `shock`, `shrapnel`, `ECCM`) and their defensive counters (Armor/Shields/PD/Radiators), Hangars/Drones, and **Anchored Asteroid/Moonlet Buildings** (extractors & energy collectors).
3. **Late Campaign / Open P2P Frontier (Scale & Specialization):** Heavy/Capital hulls, hazardous-belt Exotics, **Superstructures** (Orbital Dockyards, Mega-Extractors, Dyson-class energy arrays), and deep specialization driving Blueprint & Infrastructure trade across P2P sectors.

In `F3 R&D`, the dependency graph enforces this pacing visually:
- **Completed:** Permanently visible & inspectable.
- **Current Tier:** Full description, capabilities, costs, and prerequisites.
- **Next Tier (1 hop ahead):** Greyed out, title only.
- **Unknown Future (2+ hops ahead):** Blank fog tiles; unopened tranches hide their titles.
