import type * as THREE from 'three';

export type OrdnanceType = 'frag' | 'flash' | 'c4';

export interface OrdnanceHudState {
  fragCount: number;
  flashCount: number;
  c4Count: number;
  plantedC4Count: number;
}

export interface OrdnanceCallbacks {
  onPinPull?: () => void;
  onBounce?: (intensity: number) => void;
  onFragExplode?: (pos: THREE.Vector3, distToPlayer: number, playerDamage: number, shockIntensity: number) => void;
  onFlashExplode?: (pos: THREE.Vector3, distToPlayer: number, flashIntensity: number) => void;
  onC4Plant?: (pos: THREE.Vector3) => void;
  onC4Clacker?: () => void;
  onC4Explode?: (pos: THREE.Vector3, distToPlayer: number, playerDamage: number, shockIntensity: number) => void;
}
