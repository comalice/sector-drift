# Sector Drift — Real-Time Film-Grade Planet Lighting Research

> **Reference Benchmarks:** *Project Hail Mary* (Adrian), *Rogue One* (Scarif / Jedha), *Interstellar* (Miller / Edmunds), *Star Trek* orbital plates; real-time graphics literature from Sean O’Neil (*GPU Gems 2*, Ch. 16), Eric Bruneton (*Precomputed Atmospheric Scattering*), Sebastian Lague (*Coding Adventure: Atmosphere*), *SpaceEngine*, and *Star Citizen*.

---

## Why Standard 3D Spheres Look Flat vs. Why Film Planets Feel Alive

A default Lambert-lit sphere with a simple Fresnel rim reads as a painted plastic ball. Film-grade planets achieve monumental life through **7 specific physical lighting behaviors**, all achievable in Three.js GLSL at **60fps on integrated/potato GPUs**:

### 1. Rayleigh + Mie Atmospheric Scattering (Not Just Flat Fresnel)
- **Rayleigh scattering (`λ⁻⁴`):** Sunlight grazing the terminator travels through ~5× more air than noon light—short blue wavelengths scatter away, turning the day-night boundary into a rich **amber/peach/crimson sunset band** (or golden-green on emerald-methane worlds like Adrian).
- **Mie forward scattering (Henyey-Greenstein phase):** Creates a blindingly luminous silver/gold crescent glow along the sunlit limb when backlit or side-lit.
- **Aerial perspective:** Viewing continents or lower cloud decks near the limb looks through thick atmosphere, washing distant surface features into atmospheric haze and selling thousands of kilometers of air.
- **Potato-GPU recipe:** A **6-step analytical optical-depth raymarch** (or fast O’Neil optical-depth approximation) inside the planet + outer atmosphere shell—under 0.3ms on integrated GPUs.

### 2. Cloud-Layer Parallax & Self-Shadowing *(The *Adrian* / *Rogue One* Secret)*
- Real cloud decks float 10–50 km above oceans, continents, and lower storm bands, casting crisp directional shadows onto what lies underneath.
- **1-extra-tap GLSL trick:** Sample the cloud/storm-top density at `p` and again at `p + tangentSun * shadowOffset`. Darken the lower layer where the sunward sample is thick.
- **Visual payoff:** Cloud tops pop into 3D relief with bright sunlit crowns and dark undersides—especially dramatic right along the terminator!

### 3. Procedural Normal Perturbation (Raking Terminator Relief)
- Smooth sphere normals kill all sense of topography.
- Computing a lightweight **3-tap tangent-space height gradient** (`dH/du`, `dH/dv`) perturbs `N` so craters, mountain ridges, ice fractures, and towering gas-giant storm walls catch raking gold light right along the terminator.

### 4. Material-Accurate BRDFs (Kill the Plastic Lambert Look!)
- **Rocky / Cratered Worlds:** **Oren-Nayar / Lommel-Seeliger** dusty-regolith diffuse (flatter across the lit face, ultra-crisp harsh terminator, zero plastic highlight).
- **Gas Giants (Jupiter / Uranus / Adrian):** **Minnaert limb-darkening** (`pow(N·L, k) * pow(N·V, k-1)`), creating velvety deep atmospheric absorption toward the edges so the sphere reads as *deep gas*, not solid paint.
- **Oceanic / Ice Worlds:** Crisp **GGX / Blinn-Phong solar specular glint** masked strictly to liquid oceans (broken up by cloud shadows!).

### 5. Bi-Directional Ring Shadows
- **Planet → Rings:** Analytical ray-sphere umbra slicing a pitch-black notch across the rings (already implemented).
- **Rings → Planet:** Analytical ray-plane intersection in the planet fragment shader casting crisp **concentric striped ring shadows** across the planet’s cloud tops and oceans!

### 6. The Cinematic Phase-Angle Rule (75°–125° Side/Crescent Lighting)
- Flat front-lit planets look like stickers. Positioning the star **75°–125° off-axis** puts 40–65% of the globe in deep mystery (highlighting night-side glow, terminator relief, and razor-sharp atmospheric crescents).

### 7. Planetshine (Bounce Light on Nearby Ships)
- A massive nearby planet reflects enormous light onto the underside of orbiting ships.
- Syncing a subtle **planet-tinted bounce `HemisphereLight` / `DirectionalLight`** pointing *from* the planet toward the ship (`emerald-teal` for Adrian, `ochre-gold` for Jupiter, `ice-blue` for Ice World) visually glues the 18m ship and 42,000 km planet into one physical world!

---

## Implementation Plan for `src/render/planets.ts` (Potato-GPU Safe)
1. Add **3-tap tangent-space bump normals** for craters, glacial cliffs, and gas-giant storm-band relief.
2. Add **1-tap sun-offset cloud & storm-deck self-shadowing** on Ice, Jupiter, and Adrian.
3. Upgrade lighting from plain Lambert to **Minnaert (gas giants)** + **Oren-Nayar/Lommel-Seeliger (rocky)** + **Rayleigh sunset terminator + Mie crescent limb scattering** + **aerial perspective**.
4. Add **analytical Ring → Planet shadow stripes** on ringed worlds (Ice & Uranus).
5. Add **dynamic Planetshine bounce light** on the reference scout ship in `celestialDev.ts` + a **Sun Phase Angle slider** so you can sweep the terminator from crescent to half-lit live!
