# DREADCAM — Tactical Bodycam Simulator

A real-time WebGL2 / Three.js first-person tactical bodycam simulator replicating chest-mounted fisheye optics, CMOS auto-exposure, free-aim weapon handling, Focus ADS optics, and compressed microphone acoustics across indoor/outdoor CQB maps.

## Features

- **Two Tactical Maps (Hot-Swappable)**:
  - **Warehouse CQB**: Derelict concrete killhouse with overhead skylights, industrial cover lanes, and reactive steel targets.
  - **Dreadview Hotel**: Indoor + outdoor compound featuring an exterior courtyard, porte-cochère, backlit marquee sign, parked cover vehicles, tiled lobby, reception desk, guest corridor, and enterable rooms with sightlines onto the courtyard.
- **Per-Pixel Procedural PBR Detail**: High-resolution procedural surface textures with normal, roughness, and ambient-occlusion maps, paired with 256px chipped bullet-impact decals and dynamic lighting presets (`OVERCAST CQB`, `NIGHT RAID`, `HARSH SUN`).
- **Bodycam Optics & CMOS Post-Processing**: Multi-pass HalfFloat HDR pipeline with wide-angle Brown-Conrady fisheye distortion, lens housing mask, radial chromatic aberration, temporal log-luminance auto-exposure, highlight bloom/halation, rolling-shutter scanline skew, shadow-weighted high-ISO grain, and Axon-class OSD.
- **Focus ADS Optics (`V` / `T`)**: Toggle chest-to-optic Focus ADS (`V` or `D-Left`) and cycle between **Iron Sights**, **Red Dot**, **Holo**, and **3x Scope** (`T` or `Share`), or quick-select via the HUD optics pill.
- **Chest-Mounted Movement & Free-Aim Deadzone**: 106° chest-height camera with *Unrecord*-style decoupled weapon free-aim deadzone, spring-damper torso inertia, multi-harmonic heel-strike bob, exertion breathing, and collision-checked tactical leaning (`Q`/`E` or `L1`/`R1`).
- **Weapons, Ballistics & Hostile Operators**: Procedural **G19 Gen5** and **MK18 CQB** with round-in-chamber reloads, fire modes (`AUTO`/`SEMI`), dynamic flashlight + laser sight, sub-stepped projectile ballistics (gravity drop, falloff, penetration, ricochets), and articulated hostile operators with hit-zone hitboxes (`head`/`torso`/`limb`).
- **PS5 DualSense Two-Stage L2 Trigger & Haptics**: Live input switcher in both the Briefing Menu and Optics Calibration Drawer (`Tab` / `Options`). Light squeeze on **L2** engages canted point-aim; full squeeze on **L2** seamlessly transitions into **Focus ADS**, independent of the manual toggle, with DualSense rumble haptics.
- **Procedural Bodycam Mic Audio**: 100% Web Audio API synthesis routed through a MEMS capsule EQ, soft-clipper, and aggressive compressor that clips gunshots and pumps room ambience.

## Run Locally

```bash
npm install
npm run dev
```

Build production or standalone single-file HTML bundle:

```bash
npm run build
npx vite build --mode singlefile
```
