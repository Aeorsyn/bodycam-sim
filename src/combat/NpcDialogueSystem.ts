export type DialogueCategory =
  | 'weapon_drawn'
  | 'robbery_caught'
  | 'police_challenge'
  | 'combat_callout'
  | 'hit_pain'
  | 'flash_stun'
  | 'prison_taunt'
  | 'zombie_panic';

export type DialogueSpeakerTone =
  | 'civilian'
  | 'police'
  | 'criminal'
  | 'guard'
  | 'tactical'
  | 'zombie_alert';

export interface DialogueLineEvent {
  speaker: string;
  text: string;
  category: DialogueCategory;
  tone: DialogueSpeakerTone;
  durationSec: number;
}

interface DialogueEntry {
  speaker: string;
  text: string;
  tone: DialogueSpeakerTone;
}

interface ToneVoiceProfile {
  pitchMin: number;
  pitchMax: number;
  rateMin: number;
  rateMax: number;
}

const GLOBAL_COOLDOWN_SEC = 1.4;
const MAX_AUDIBLE_DIST_METERS = 40;
const FULL_VOLUME_DIST_METERS = 4;
const RECENT_HISTORY_SIZE = 4;

const CATEGORY_COOLDOWNS: Record<DialogueCategory, number> = {
  weapon_drawn: 6.0,
  robbery_caught: 3.0,
  police_challenge: 5.0,
  combat_callout: 5.5,
  hit_pain: 2.2,
  flash_stun: 2.5,
  prison_taunt: 6.0,
  zombie_panic: 8.0,
};

const TONE_VOICE_PROFILES: Record<DialogueSpeakerTone, ToneVoiceProfile> = {
  civilian: { pitchMin: 1.02, pitchMax: 1.18, rateMin: 1.04, rateMax: 1.18 },
  police: { pitchMin: 0.84, pitchMax: 0.98, rateMin: 0.94, rateMax: 1.06 },
  criminal: { pitchMin: 0.86, pitchMax: 1.04, rateMin: 0.98, rateMax: 1.14 },
  guard: { pitchMin: 0.82, pitchMax: 0.94, rateMin: 0.88, rateMax: 1.02 },
  tactical: { pitchMin: 0.88, pitchMax: 1.02, rateMin: 1.0, rateMax: 1.12 },
  zombie_alert: { pitchMin: 0.98, pitchMax: 1.16, rateMin: 1.06, rateMax: 1.18 },
};

const DIALOGUE_BANK: Record<DialogueCategory, readonly DialogueEntry[]> = {
  weapon_drawn: [
    { speaker: 'CIVILIAN', text: 'Whoa—he has a gun! Everybody get back!', tone: 'civilian' },
    { speaker: 'BYSTANDER', text: 'Oh God, put that thing away! Please!', tone: 'civilian' },
    { speaker: 'BODEGA CLERK', text: 'Hey! Take it easy, man, I don’t want any trouble!', tone: 'civilian' },
    { speaker: 'PEDESTRIAN', text: 'Gun! He’s armed—call 911 right now!', tone: 'civilian' },
    { speaker: 'BANK TELLER', text: 'Stay down! Don’t look at him, just stay down!', tone: 'civilian' },
    { speaker: 'CIVILIAN', text: 'I’ve got kids—please don’t shoot!', tone: 'civilian' },
    { speaker: 'BYSTANDER', text: 'Get behind the counter! He just pulled a piece!', tone: 'civilian' },
    { speaker: 'PEDESTRIAN', text: 'Run! Move, move, get off the street!', tone: 'civilian' },
    { speaker: 'CIVILIAN', text: 'My hands are up! Look—empty hands, alright?!', tone: 'civilian' },
    { speaker: 'STORE CLERK', text: 'Keep it pointed away from me, man! Take whatever you want!', tone: 'civilian' },
  ],
  robbery_caught: [
    { speaker: 'BODEGA CLERK', text: 'The register’s open! Just take the cash and leave!', tone: 'civilian' },
    { speaker: 'BANK TELLER', text: 'Silent alarm is tripped—don’t do anything stupid!', tone: 'civilian' },
    { speaker: 'STORE MANAGER', text: 'Hey! You’re on camera—cops are already two blocks out!', tone: 'civilian' },
    { speaker: 'CASHIER', text: 'That’s everything in the drawer, I swear! Don’t hurt us!', tone: 'civilian' },
    { speaker: 'WITNESS', text: 'Somebody stop him! He’s cleaning out the place!', tone: 'civilian' },
    { speaker: 'BODEGA CLERK', text: 'I can’t open the safe—only the manager has the code!', tone: 'civilian' },
    { speaker: 'BANK TELLER', text: 'Okay, okay, putting the bills in the bag—stay calm!', tone: 'civilian' },
    { speaker: 'STORE MANAGER', text: 'Back away from the till! Security is already on the line!', tone: 'civilian' },
    { speaker: 'CASHIER', text: 'Please, man, I just work here—take the money and go!', tone: 'civilian' },
    { speaker: 'WITNESS', text: 'Dispatch, armed robbery in progress! Suspect is still inside!', tone: 'civilian' },
  ],
  police_challenge: [
    { speaker: 'METRO PD', text: 'Police! Drop the weapon right now!', tone: 'police' },
    { speaker: 'SWAT ENTRY', text: 'Hands where I can see them! Do not reach!', tone: 'tactical' },
    { speaker: 'PATROL UNIT', text: 'Metro PD! Get on the ground, face down, NOW!', tone: 'police' },
    { speaker: 'METRO PD', text: 'Last warning—put the gun down or we will fire!', tone: 'police' },
    { speaker: 'SWAT ENTRY', text: 'Step away from the firearm! Slowly!', tone: 'tactical' },
    { speaker: 'SGT. VANCE', text: 'You’re boxed in! Drop it and live to see booking!', tone: 'police' },
    { speaker: 'PATROL UNIT', text: 'Show me your hands! Keep ’em out of your pockets!', tone: 'police' },
    { speaker: 'SWAT ENTRY', text: 'Police search warrant! Down on your knees, interlock your fingers!', tone: 'tactical' },
    { speaker: 'METRO PD', text: 'Don’t make me pull this trigger—drop the weapon!', tone: 'police' },
    { speaker: 'OFFICER', text: 'Freeze! One more step and you’re getting dropped!', tone: 'police' },
  ],
  combat_callout: [
    { speaker: 'SWAT ENTRY', text: 'Contact front! Engaging hostile!', tone: 'tactical' },
    { speaker: 'HOSTILE', text: 'Pin him down! Don’t let him push the corner!', tone: 'criminal' },
    { speaker: 'POINTMAN', text: 'Reloading! Cover my sector!', tone: 'tactical' },
    { speaker: 'HOSTILE', text: 'He’s moving left! Flush him out of cover!', tone: 'criminal' },
    { speaker: 'METRO PD', text: 'Shots fired! Suspect is returning fire—need backup!', tone: 'police' },
    { speaker: 'SWAT ENTRY', text: 'Suppressing! Flanking right on three!', tone: 'tactical' },
    { speaker: 'ARMED SUSPECT', text: 'Mag’s dry—cover me while I swap!', tone: 'criminal' },
    { speaker: 'POINTMAN', text: 'Watch the doorway! Eyes on the threshold!', tone: 'tactical' },
    { speaker: 'HOSTILE', text: 'Light him up! Keep his head down!', tone: 'criminal' },
    { speaker: 'SWAT ENTRY', text: 'Man down in the hall—hold the angle!', tone: 'tactical' },
  ],
  hit_pain: [
    { speaker: 'HOSTILE', text: 'Agh! I’m hit—damn it, I’m bleeding!', tone: 'criminal' },
    { speaker: 'SUSPECT', text: 'Gah! My shoulder—argh!', tone: 'criminal' },
    { speaker: 'GUARD', text: 'Ugh! Took one to the vest—still up!', tone: 'guard' },
    { speaker: 'HOSTILE', text: 'Son of a—agh! Caught a round!', tone: 'criminal' },
    { speaker: 'OFFICER', text: 'Agh! Officer hit—need a medic!', tone: 'police' },
    { speaker: 'SUSPECT', text: 'Nngh—my leg! I can’t move!', tone: 'criminal' },
    { speaker: 'HOSTILE', text: 'Ghhk—watch it, he’s got our angle!', tone: 'criminal' },
    { speaker: 'GUARD', text: 'Argh! Bastard winged me!', tone: 'guard' },
    { speaker: 'ENFORCER', text: 'Tch—that burned! You’re dead for that!', tone: 'criminal' },
    { speaker: 'SUSPECT', text: 'Agh! Stop shooting—I’m hit!', tone: 'criminal' },
  ],
  flash_stun: [
    { speaker: 'HOSTILE', text: 'Agh! My eyes—I can’t see a damn thing!', tone: 'criminal' },
    { speaker: 'SUSPECT', text: 'Flashbang! Everything’s white—my ears!', tone: 'criminal' },
    { speaker: 'GUARD', text: 'Blinded! Cover the door, I’m flash-stunned!', tone: 'guard' },
    { speaker: 'HOSTILE', text: 'Gah! Can’t hear—where is he?!', tone: 'criminal' },
    { speaker: 'POINTMAN', text: 'Bad flash! Retinas scorched—holding blind!', tone: 'tactical' },
    { speaker: 'SUSPECT', text: 'Urgh! My head’s ringing—get off me!', tone: 'criminal' },
    { speaker: 'HOSTILE', text: 'Shit, I’m blind! Spray the hallway!', tone: 'criminal' },
    { speaker: 'GUARD', text: 'Stun grenade! Fall back, fall back!', tone: 'guard' },
    { speaker: 'SUSPECT', text: 'Agh! Too bright—I can’t see my sights!', tone: 'criminal' },
    { speaker: 'HOSTILE', text: 'Damn it, I’m disoriented—cover me!', tone: 'criminal' },
  ],
  prison_taunt: [
    { speaker: 'PRISON GUARD', text: 'Lockdown is active, inmate! You’re not leaving this block!', tone: 'guard' },
    { speaker: 'CELLBLOCK CO', text: 'Back in your cell or we drag you to the hole!', tone: 'guard' },
    { speaker: 'CORRECTIONS', text: 'Perimeter’s sealed! Nowhere to run in this yard!', tone: 'guard' },
    { speaker: 'TOWER GUARD', text: 'I’ve got a bead on you from the catwalk—try me!', tone: 'guard' },
    { speaker: 'PRISON GUARD', text: 'Keep walking and you’ll earn another twenty years—if you survive!', tone: 'guard' },
    { speaker: 'WARDEN DETAIL', text: 'Riot team’s already gearing up—drop the contraband!', tone: 'guard' },
    { speaker: 'CELLBLOCK CO', text: 'Think you’re tough? Let’s see how you handle the baton!', tone: 'guard' },
    { speaker: 'PRISON GUARD', text: 'All gates are mag-locked! You’re trapped like a rat!', tone: 'guard' },
    { speaker: 'CORRECTIONS', text: 'Hands on the wall, convict! Do not test me tonight!', tone: 'guard' },
    { speaker: 'TOWER GUARD', text: 'Siren’s up—shoot-to-stop is authorized past the wire!', tone: 'guard' },
  ],
  zombie_panic: [
    { speaker: 'SURVIVOR COMMS', text: 'They’re pouring through the barricade—aim for the head!', tone: 'zombie_alert' },
    { speaker: 'EVAC FREQ', text: 'Infected in the street! Do NOT let them corner you!', tone: 'zombie_alert' },
    { speaker: 'CIVILIAN', text: 'It got back up! I shot it twice and it’s still coming!', tone: 'zombie_alert' },
    { speaker: 'WATCHTOWER', text: 'Horde movement on the east side! Check your ammo!', tone: 'zombie_alert' },
    { speaker: 'FIELD MEDIC', text: 'Bite victims turn in minutes—keep your distance!', tone: 'zombie_alert' },
    { speaker: 'SURVIVOR COMMS', text: 'Runners! Fast ones coming out of the alley—watch your six!', tone: 'zombie_alert' },
    { speaker: 'EVAC FREQ', text: 'Chopper’s waving off—zone is overrun! Hold out!', tone: 'zombie_alert' },
    { speaker: 'CIVILIAN', text: 'Oh God, there’s too many of them! Lock the door!', tone: 'zombie_alert' },
    { speaker: 'WATCHTOWER', text: 'Gunfire’s drawing more from the next block—keep moving!', tone: 'zombie_alert' },
    { speaker: 'SURVIVOR COMMS', text: 'Save your last mag! They don’t stop ’til the brain’s gone!', tone: 'zombie_alert' },
  ],
};

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function computeDurationSec(text: string): number {
  const raw = 1.3 + text.length * 0.052;
  const clamped = Math.min(5.2, Math.max(1.8, raw));
  return Math.round(clamped * 100) / 100;
}

function computeDistanceVolume(distMeters?: number): number {
  if (distMeters === undefined || !Number.isFinite(distMeters)) {
    return 0.95;
  }
  const d = Math.max(0, distMeters);
  if (d >= MAX_AUDIBLE_DIST_METERS) {
    return 0;
  }
  if (d <= FULL_VOLUME_DIST_METERS) {
    return 1.0;
  }
  const t = (d - FULL_VOLUME_DIST_METERS) / (MAX_AUDIBLE_DIST_METERS - FULL_VOLUME_DIST_METERS);
  return Math.max(0.08, 1.0 - t * 0.92);
}

export class NpcDialogueSystem {
  private readonly onLine?: (ev: DialogueLineEvent) => void;
  private voiceEnabled: boolean;
  private globalCooldown = 0;
  private readonly categoryCooldowns: Partial<Record<DialogueCategory, number>> = {};
  private readonly recentIndices: Partial<Record<DialogueCategory, number[]>> = {};

  constructor(onLine?: (ev: DialogueLineEvent) => void) {
    this.onLine = onLine;
    this.voiceEnabled = this.hasSpeechSynthesis();
  }

  public trigger(
    category: DialogueCategory,
    customSpeaker?: string,
    distMeters?: number
  ): DialogueLineEvent | null {
    if (this.globalCooldown > 0) {
      return null;
    }
    const catCd = this.categoryCooldowns[category] ?? 0;
    if (catCd > 0) {
      return null;
    }

    const pool = DIALOGUE_BANK[category];
    if (!pool || pool.length === 0) {
      return null;
    }

    const index = this.pickNonRepeatingIndex(category, pool.length);
    const entry = pool[index];

    this.globalCooldown = GLOBAL_COOLDOWN_SEC;
    this.categoryCooldowns[category] = CATEGORY_COOLDOWNS[category];

    const speaker =
      customSpeaker && customSpeaker.trim().length > 0 ? customSpeaker.trim() : entry.speaker;

    const event: DialogueLineEvent = {
      speaker,
      text: entry.text,
      category,
      tone: entry.tone,
      durationSec: computeDurationSec(entry.text),
    };

    if (this.onLine) {
      this.onLine(event);
    }

    if (this.voiceEnabled) {
      this.speak(event.text, event.tone, distMeters);
    }

    return event;
  }

  public setVoiceEnabled(enabled: boolean): void {
    this.voiceEnabled = Boolean(enabled);
    if (!this.voiceEnabled) {
      this.cancelSpeech();
    }
  }

  public isVoiceEnabled(): boolean {
    return this.voiceEnabled;
  }

  public update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) {
      return;
    }
    if (this.globalCooldown > 0) {
      this.globalCooldown = Math.max(0, this.globalCooldown - dt);
    }
    for (const key of Object.keys(this.categoryCooldowns) as DialogueCategory[]) {
      const remaining = this.categoryCooldowns[key];
      if (remaining !== undefined && remaining > 0) {
        this.categoryCooldowns[key] = Math.max(0, remaining - dt);
      }
    }
  }

  public reset(): void {
    this.globalCooldown = 0;
    for (const key of Object.keys(this.categoryCooldowns) as DialogueCategory[]) {
      delete this.categoryCooldowns[key];
    }
    for (const key of Object.keys(this.recentIndices) as DialogueCategory[]) {
      delete this.recentIndices[key];
    }
    this.cancelSpeech();
  }

  private pickNonRepeatingIndex(category: DialogueCategory, poolLength: number): number {
    const history = this.recentIndices[category] ?? [];
    const maxHistory = Math.min(RECENT_HISTORY_SIZE, Math.max(1, poolLength - 1));

    const candidates: number[] = [];
    for (let i = 0; i < poolLength; i++) {
      if (!history.includes(i)) {
        candidates.push(i);
      }
    }

    let chosen: number;
    if (candidates.length > 0) {
      chosen = candidates[Math.floor(Math.random() * candidates.length)];
    } else {
      const lastUsed = history[history.length - 1];
      chosen = Math.floor(Math.random() * poolLength);
      if (poolLength > 1 && chosen === lastUsed) {
        chosen = (chosen + 1) % poolLength;
      }
    }

    const updatedHistory = [...history, chosen];
    while (updatedHistory.length > maxHistory) {
      updatedHistory.shift();
    }
    this.recentIndices[category] = updatedHistory;

    return chosen;
  }

  private hasSpeechSynthesis(): boolean {
    try {
      return (
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        Boolean(window.speechSynthesis) &&
        typeof SpeechSynthesisUtterance !== 'undefined'
      );
    } catch {
      return false;
    }
  }

  private speak(text: string, tone: DialogueSpeakerTone, distMeters?: number): void {
    if (!this.hasSpeechSynthesis()) {
      return;
    }
    const volume = computeDistanceVolume(distMeters);
    if (volume <= 0.05) {
      return;
    }

    try {
      const synth = window.speechSynthesis;
      if (synth.speaking || synth.pending) {
        synth.cancel();
      }
      const utterance = new SpeechSynthesisUtterance(text);
      const profile = TONE_VOICE_PROFILES[tone];
      utterance.pitch = randomRange(profile.pitchMin, profile.pitchMax);
      utterance.rate = randomRange(profile.rateMin, profile.rateMax);
      utterance.volume = Math.min(1, Math.max(0, volume));
      synth.speak(utterance);
    } catch {
      // Safe silent fallback when TTS is unavailable or blocked by browser autoplay policies
    }
  }

  private cancelSpeech(): void {
    if (!this.hasSpeechSynthesis()) {
      return;
    }
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore speech cancellation errors in restricted environments
    }
  }
}
