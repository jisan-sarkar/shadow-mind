import type { ClientEvent } from '@shadow-mind/shared';

// Only a deliberate manual request or explicitly submitted frame starts generation.
// Passive audio and captions are transcription/accessibility inputs, not triggers.
export function assistanceIntent(event: ClientEvent): 'practice' | 'visual' | null {
  if (event.type === 'input.manual') return 'practice';
  if (event.type === 'input.frame') return 'visual';
  return null;
}
