import { api } from './api';
import { attempt, patchGroup } from './store.svelte';
import type { GroupState } from './types';

export function togglePlay(g: GroupState): void {
  const playing = g.state === 'PLAYING' || g.state === 'TRANSITIONING';
  patchGroup(g.id, { state: playing ? 'PAUSED' : 'PLAYING' });
  void attempt(() => api.transport(g.id, playing ? 'pause' : 'play'));
}

export function skip(g: GroupState, dir: 'next' | 'previous'): void {
  void attempt(() => api.transport(g.id, dir));
}

export const isPlaying = (g: GroupState | undefined) => g?.state === 'PLAYING' || g?.state === 'TRANSITIONING';

export function sourceLabel(g: GroupState): string {
  switch (g.source) {
    case 'tv':
      return 'TV';
    case 'linein':
      return 'Line-In';
    case 'stream':
      return 'Radio';
    case 'connect':
      return g.track?.service ?? 'Streaming';
    default:
      return '';
  }
}
