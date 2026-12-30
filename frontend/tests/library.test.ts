import { execFileSync } from 'node:child_process';

import { expect, it } from 'vitest';

import { movieId } from '@/features/jobs/library.api';

it('names a movie exactly as the studio does, so a studied movie is found again', () => {
  const name = 'uploads/3qgUQZMSjcRSZrqjgBk1ksV4o7yKY0xO.mp4';
  const python = `import hashlib, json; print(hashlib.sha256(json.dumps({"type": "b2", "name": "${name}"}, sort_keys=True).encode()).hexdigest()[:20])`;
  expect(movieId(name)).toBe(execFileSync('python3', ['-c', python]).toString().trim());
});
