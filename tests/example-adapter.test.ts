import { describe, expect, it } from 'vitest';
import { parseExampleAdapter } from '../apps/site/src/features/docs/example-adapter';

describe('parseExampleAdapter', () => {
  it('mounts React without a query or with an unknown value', () => {
    expect(parseExampleAdapter('')).toBe('React');
    expect(parseExampleAdapter('?adapter=svelte')).toBe('React');
    expect(parseExampleAdapter('?adapter=react')).toBe('React');
  });
  it('reads vue and javascript case-insensitively', () => {
    expect(parseExampleAdapter('?adapter=vue')).toBe('Vue');
    expect(parseExampleAdapter('?adapter=JavaScript')).toBe('JavaScript');
    expect(parseExampleAdapter('?load=mega&adapter=VUE')).toBe('Vue');
  });
});
