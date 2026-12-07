import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toolkitVersionLabel } from '../apps/site/src/features/brand/project';

const packagesDir = join(__dirname, '..', 'packages');
const readVersion = (name: string) => (JSON.parse(readFileSync(join(packagesDir, name, 'package.json'), 'utf8')) as { version: string }).version;

describe('site header toolkit version', () => {
  it('marks 0.x versions as pre-release and shows later versions plainly', () => {
    expect(toolkitVersionLabel('0.1.0')).toBe('PRE-RELEASE · v0.1.0');
    expect(toolkitVersionLabel('1.2.3')).toBe('v1.2.3');
  });

  it('reads one version that every published package shares', () => {
    const coreVersion = readVersion('core');
    for (const name of readdirSync(packagesDir)) expect(readVersion(name), `packages/${name}`).toBe(coreVersion);
  });
});
