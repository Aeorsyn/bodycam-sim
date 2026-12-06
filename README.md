# DREADCAM — Tactical Bodycam Simulator

A real-time WebGL2 / Three.js first-person tactical bodycam simulator replicating chest-mounted fisheye optics, CMOS auto-exposure, free-aim weapon handling, Focus ADS optics, and compressed microphone acoustics across indoor/outdoor CQB maps.

## Features

- **Cinematic Pre-Game Title Screen**: Launches over a live 3D bodycam feed with a slow cinematic camera orbit, live Axon/GoPro telemetry stamp, **`ENTER DREADCAM`**, **`QUICK PLAY: DREADPORT CITY RP`**, **`PAIR PS5 ADAPTIVE TRIGGERS`** (with live WebHID status badge), and a compact **Playstyle Matchmaking** pill bar (`BALANCED MIX` | `PVE // NPC ONLY` | `PVP // HOSTILE` | `CRIMINAL EMPIRE` | `PD CAREER`).
- **Civilian GoPro HERO12 BLACK vs Police Axon Body 4 OSD**: Dynamically switches the top-right camera telemetry overlay based on your active RP role — Police / SWAT / Soldiers display the authentic monochrome `DREADCAM // AXON B4` law-enforcement bodycam stamp, while Civilians / Robbers / Criminals display a crisp cyan/white **`GoPro HERO12 BLACK`** wide-angle action-cam HUD (`HERO12 BLACK • 4K60 SUPERWIDE • HYPERSMOOTH ON • SD 98%`).
- **Gunsmith // Armory Workbench & Rarity Arsenal**: Openable via `[SPACE]` inside Dreadport City's enterable **Gunsmith Store** or via **`GUNSMITH WORKBENCH`** in the Pause/Briefing menu. Customize **9 base firearms** (`G19`, `M1911`, `Deagle`, `MK18`, `AK-74M`, `AUG A3`, `SCAR-H`, `M24`, `Barrett M82A1`) plus **6 Named Rarity Variants** (`Common` through `Legendary`), swap all **6 real-life modular parts** (Barrel, BCG/Bolt, Charging Handle, Trigger, Muzzle, Magazine), load **5 Ammo Types** (`FMJ`, `JHP`, `AP`, `Subsonic`, `Incendiary`), and equip **Rarity Armor & Backpacks** with live ballistics stat bars.
- **Four Tactical Maps (Hot-Swappable)**:
  - **Dreadport City**: Open-world urban RP metropolis featuring the **First National Bank** (`$250k` heist), **24/7 Corner Store** (`$35k`), **Alley Drug House** (`$85k`), **Dreadport Armory & Gunsmith Store**, **Open-Plaza Helipad**, **Dreadport PD Precinct**, **Dreadport Correctional Prison** (cellblock + breakout gate), **Industrial Laundering Drop**, street pedestrians, parked cruisers, glowing neon/streetlights, and instant Day/Night lighting switching. Default map for **Cops & Robbers**.
  - **Warehouse CQB**: Derelict concrete killhouse with overhead skylights, industrial cover lanes, and reactive steel targets.
  - **Dreadview Hotel**: Indoor + outdoor compound featuring an exterior courtyard, porte-cochère, backlit marquee sign, parked cover vehicles, tiled lobby, reception desk, guest corridor, and enterable rooms with sightlines onto the courtyard.
  - **Blackwood Forest**: Massive 76m × 76m dark, rain-soaked Pacific Northwest guerrilla battlefield with dense 135+ layered pines, dug-in timber guerrilla trenches, concertina barbed wire, sandbag emplacements, burning ember/smoke pits, atmospheric flora and fauna, a muddy logging trail, reflective creek and footbridge, enterable weathered ranger cabin, mossy concrete comms bunker, watchtower tactical camp, live falling rain, volumetric sunbeams, and instant Day/Night switching (`OVERCAST DAY`, `NIGHT RAID`, `HARSH SUN`).
- **Five Tactical Roleplay (RP) Modes, Peaceful-Until-Provoked PD, Prison Strip & Buyable Assets**: Hot-swappable right from the top of the Pause/Briefing screen (`ESC`) or HUD `MAP / MODE [ESC]` pill across all 4 maps:
  - **Cops & Robbers (Open-World RP)**: Defaults to **Dreadport City** with **Peaceful-Until-Provoked Metro PD** — choose your **RP Arc Path** (`CIVILIAN (PEACEFUL)` | `CRIMINAL ARC` | `METRO PD`); police patrol in natural low-ready and do not shoot until you commit a crime, choose the Criminal arc, or fire shots! Rob the Bank, Corner Store, Drug House, or street pedestrians with `[SPACE]` / PS5 `Cross`, build Wanted heat (`★☆☆☆☆`–`★★★★★`), launder cash, form a **Gang** (`$25k`), purchase **Businesses** (`Laundromat`, `Nightclub`, `Chop Shop`) & **Corporations** (`$350k`), and buy **Properties & Safehouses** (`Studio $90k`, `Condo $220k`, `House $450k`, `Penthouse $950k`) plus **Vehicles & Aircraft** (`Sedan $28k`, `Armored SUV $115k`, `Super Coupe $280k`, `Chopper $650k`, `Stealth VTOL $1.2M`). If caught with Wanted heat, your weapons are stripped and you are booked into **Dreadport Correctional** in your chosen **Prison Outfit** (`ORANGE + WHITE TEE` | `ORANGE + TANK TOP` | `ORANGE + SHIRTLESS`) — serve your sentence or breach the prison gate to restore your gear! Play as **SWAT / Police** to progress through **PD Divisions** (`DISPATCH`, `STREET PATROL`, `PRISON GUARD`, `DETECTIVE`, `SWAT COMMAND`) earning PD XP.
  - **Tactical Clear**: Classic counter-terror sweep against opposing hostiles.
  - **SWAT vs SWAT**: **SWAT Alpha** vs **OpFor Breachers** with dynamic faction uniform reskinning and team scoring.
  - **Soldier vs Soldier**: **Rangers** vs **OpFor Militia** squad engagements across all maps.
  - **Zombie Horde**: Endless escalating infected waves across every map with relentless melee chargers, 3.5× critical headshot lethality, eerie groans & wave horns, interactive supply crates (`[SPACE]` / PS5 `Cross` / mobile `ACT`) that refill weapon magazines, ordnance, and health, and a live `WAVE N • M LEFT • K KILLS` HUD tracker.
- **Live Operator Character Customization & Realistic Low-Ready Posture**: Customize your first-person operator's **Outfit** (`Tactical`, `Streetwear`, `Business Suit`, `Civilian Jacket`), **Palette** (`Charcoal`, `Navy`, `Olive`, `Crimson`, `Sand`), and **Tattoos** (`None`, `Wrist Ink`, `Tribal`, `Syndicate`) from the Briefing menu — updating first-person sleeves, cuffs, and forearm ink live, while bots and remote players hold rifles/pistols in a natural **Low-Ready** posture that smoothly raises into eye line-of-sight when engaging.
- **PS5 DualSense WebHID Adaptive Triggers & Dynamic Lightbar**: Native WebHID driver (`USB 0x02` & `Bluetooth 0x31` with IEEE CRC-32) for PS5 DualSense / DualSense Edge controllers. Features a real **L2 two-stage Focus ADS detent** (`0x25` Weapon resistance wall), **R2 per-weapon trigger feel** (G19 break wall, MK18 break + 14 Hz automatic recoil vibration, empty/reload continuous lockout), dynamic **DualSense Lightbar RGB** (red/blue strobe on Wanted/Alarm, amber in Prison, crimson at low HP), and graceful fallback haptics when WebHID is unavailable.
- **Arc Raiders-Style Playstyle Matchmaking**: Tag hosted and joined online sessions with your preferred playstyle (`BALANCED MIX`, `PVE // NPC ONLY`, `PVP // HOSTILE`, `CRIMINAL EMPIRE`, `PD CAREER`), automatically configuring Friendly Fire / PvP (`false` for PvE, `true` for PvP Hostile).
- **Per-Pixel Procedural PBR Detail & Wet-Surface Realism**: High-resolution procedural surface textures with 3×3 Scharr normal, roughness, and cavity ambient-occlusion maps, world-space procedural dampness/micro-puddle modulation and grazing Fresnel sheen, 256px chipped bullet-impact decals, and quick-switch Day/Night lighting presets (`OVERCAST DAY`, `NIGHT RAID`, `HARSH SUN`) in both the Briefing screen and Optics drawer.
- **Bodycam Optics & CMOS Post-Processing**: Multi-pass HalfFloat HDR pipeline with wide-angle Brown-Conrady fisheye distortion, lens housing mask, subtle peripheral wet-lens micro-droplet refraction, dark-scene dynamic range & filmic shadow rolloff, specular firefly stabilization, radial chromatic aberration, temporal log-luminance auto-exposure, highlight bloom/halation, rolling-shutter scanline skew, shadow-weighted high-ISO grain, ambient siren edge-pulse tinting during RP alarms, and Axon-class OSD.
- **Focus ADS Optics (`V` / `T`)**: Toggle chest-to-optic Focus ADS (`V` or `D-Left`) and cycle between **Iron Sights**, **Red Dot**, **Holo**, and **3x Scope** (`T` or `Share`), or quick-select via the HUD optics pill.
- **Chest-Mounted Movement & Free-Aim Deadzone**: 106° chest-height camera with *Unrecord*-style decoupled weapon free-aim deadzone, spring-damper torso inertia, multi-harmonic heel-strike bob, exertion breathing, and collision-checked tactical leaning (`Q`/`E` or `L1`/`R1`).
- **Weapons, Ballistics, Shell Ejection & Gunsmoke**: Procedural **G19 Gen5** and **MK18 CQB** with round-in-chamber reloads, fire modes (`AUTO`/`SEMI`), dynamic flashlight + laser sight, pooled tumbling brass shell-casing ejection, rising muzzle/barrel gunsmoke plumes, sub-stepped projectile ballistics (gravity drop, falloff, penetration, ricochets), and articulated hostile operators with RP faction-themed uniforms and hit-zone hitboxes (`head`/`torso`/`limb`).
- **Tactical Ordnance (`G` / `H` / `X` / `Z`)**: Deployable **M67 Frag Grenades** (`G` — pin-pull, ballistic bounce physics, shrapnel blast & concussion), **M84 Flashbangs** (`H` — line-of-sight whiteout & tinnitus, blinds hostiles), and **Satchel C4** (`X` to plant on surfaces, `Z` to clacker-detonate) with keyboard, PS5 DualSense chords, mobile touch buttons, and a clickable Axon HUD ordnance strip.
- **Procedural Bodycam Mic Audio & Trauma Realism**: 100% Web Audio API synthesis routed through a MEMS capsule EQ, soft-clipper, and aggressive compressor that clips gunshots and pumps room ambience, paired with synchronized indoor/outdoor footsteps, fatigue breathing, optic clicks, trunked radio dispatch squelch chirps, heist loot/extraction & distant alarm audio, zombie groans/attacks/wave horns/ammo resupply foley, low-HP muffling, explosive concussion shockwaves, and flashbang whiteout/afterimage post-processing.
- **Online Multiplayer (PeerJS WebRTC)**: Host or join squad matches from the Pause/Briefing menu using short room codes (`DREAD-XXXX`) with synced 3D remote operator avatars, weapon muzzle flashes, flashlight/laser visuals, floating callsigns, optional **Friendly Fire / PvP**, and host-authoritative bot synchronization.
- **Dynamic Bot Spawner**: Configurable `0–14` hostile bots across 3 tactical archetypes (`rifleman`, `breacher`, `marksman`) with continuous reinforcement respawns across all four maps.
- **Mobile Touch Controls & Android APK**: Auto-detected translucent on-screen dual-zone touch controls (virtual left thumbstick with sprint push-through, right-screen touch-drag look, fire, aim, Focus ADS, optic cycle, reload, crouch, lean, weapon switch, light, `ACT` interact, ordnance `FRAG`/`FLSH`/`C4`/`DET`, menu) packaged via Capacitor into an installable Android APK.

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

## Online Multiplayer

1. Open the Pause / Briefing screen (`ESC`) and set your **Callsign** (e.g. `OP-01`).
2. Click **HOST MATCH** to generate a short room code (e.g. `DREAD-7K4P`) and click **COPY CODE** to share it.
3. Other players enter the room code and click **JOIN MATCH** — map, lighting preset, bot count, and Friendly Fire / PvP settings sync automatically from the host.
4. For optional LAN / private relay testing, run `node server/relay.mjs`.

## Android APK Build & Install

Requires Android SDK (`ANDROID_HOME`) and Java 21 (`JAVA_HOME`):

```bash
npm run cap:sync
cd android && ./gradlew assembleDebug
```

Or run the combined script:

```bash
npm run android:apk
```

The generated debug APK is written to `android/app/build/outputs/apk/debug/app-debug.apk` (and copied to `dreadcam-debug.apk`). Install on an Android device via ADB:

```bash
adb install -r dreadcam-debug.apk
```

## License

Copyright 2026 Aeorsyn.

Licensed under the **Apache License, Version 2.0** (the "License"); you may not use this project except in compliance with the License. You may obtain a copy of the License in the [LICENSE](./LICENSE) file or at http://www.apache.org/licenses/LICENSE-2.0.

- **Permitted:** You are free to build, use, modify, and distribute this software (including commercially) with attribution and a copy of the license.
- **Trademarks:** This license does not grant permission to use the **DREADCAM** or **Aeorsyn** trade names, trademarks, or branding except as required to describe the origin of the work.
