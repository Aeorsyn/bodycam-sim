# AXON BODY 4 // Bodycam Graphics & Tactical Feel Simulator

A real-time WebGL2 / Three.js first-person tactical simulator replicating the optics, chest-mounted movement, weapon handling, and compressed microphone acoustics of bodycam footage.

## Features

- **Bodycam Optics & CMOS Post-Processing**: Multi-pass HalfFloat HDR pipeline with wide-angle Brown-Conrady fisheye distortion, lens housing mask, radial chromatic aberration, temporal log-luminance auto-exposure, highlight bloom/halation, rolling-shutter scanline skew, shadow-weighted high-ISO grain, and Axon Body 4 OSD.
- **Chest-Mounted Movement & Free-Aim Deadzone**: 106° chest-height camera with *Unrecord*-style decoupled weapon free-aim deadzone, spring-damper torso inertia, organic multi-harmonic heel-strike bob, exertion breathing, and collision-checked tactical leaning (`Q`/`E` or `L1`/`R1`).
- **Weapons, Ballistics & Tactical Rig**: Procedural **G19 Gen5** and **MK18 CQB** with gloved hands, ripstop sleeves, tactical watch, low-profile curved plate carrier, wall-proximity pullback, round-in-chamber reloads, fire modes (`AUTO`/`SEMI`), dynamic flashlight + laser sight, and sub-stepped projectile ballistics (gravity drop, falloff, cover penetration, ricochets, tracers).
- **Articulated Hostile Operators**: 6 tactical AI hostiles with SAPI plate carriers, OPS-CORE FAST helmets, hit-zone hitboxes (`head`/`torso`/`limb`), cover-taking, flanking, burst fire, and directional death topples.
- **Procedural Bodycam Mic Audio**: 100% Web Audio API synthesis routed through a MEMS capsule EQ, soft-clipper, and aggressive compressor that clips gunshots and pumps concrete room ambience.
- **Keyboard & Mouse + PS5 DualSense Controller**: Live input switcher in both the Briefing Menu and Optics Calibration Drawer (`Tab` / `Options`), with Web Gamepad API analog sticks, triggers, and DualSense rumble haptics.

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
