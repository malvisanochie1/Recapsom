import { describe, expect, it } from 'vitest';

import { speedFor } from '@/features/jobs/narration';

describe('the narration speed', () => {
  it('stays as the person set it when another voice is picked afterwards', () => {
    expect(speedFor('ezinne', 1.2)).toBe(1.2);
    expect(speedFor('andrew', 1.2)).toBe(1.2);
  });

  it('starts at the voice’s own speed until one is set', () => {
    expect(speedFor('ezinne', null)).toBe(1.6);
    expect(speedFor('mix', 1.2)).toBeNull();
  });
});
