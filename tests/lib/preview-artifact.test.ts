import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { inspectPrebuiltArtifact } from '../../scripts/preview-artifact-policy.mjs';

it('admits a synthetic standalone artifact but refuses runtime overrides and embedded build credentials', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zylo-preview-artifact-test-'));
  try {
    fs.writeFileSync(path.join(root, 'config.json'), '{"version":3}');
    const fn = path.join(root, 'functions', 'synthetic.func');fs.mkdirSync(fn, { recursive: true });
    const config = path.join(fn, '.vc-config.json');fs.writeFileSync(config, '{"runtime":"nodejs24.x","handler":"index.js"}');
    fs.writeFileSync(path.join(fn, 'index.js'), '/* synthetic, no credentials */');
    expect(inspectPrebuiltArtifact(root).status).toBe('PASS');
    fs.writeFileSync(config, JSON.stringify({ environment: { ZYLO_PREVIEW_BUILD: '1' } }));
    expect(() => inspectPrebuiltArtifact(root)).toThrow('RUNTIME_ENV_OVERRIDE_REFUSED');
    fs.writeFileSync(config, '{}');fs.writeFileSync(path.join(fn, 'index.js'), 'build_disabled');
    expect(() => inspectPrebuiltArtifact(root)).toThrow('BUILD_DATABASE_LITERAL_REFUSED');
  } finally {
    if (!path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep) || !path.basename(root).startsWith('zylo-preview-artifact-test-')) throw new Error('UNSAFE_FIXTURE_CLEANUP');
    fs.rmSync(root, { recursive: true, force: true });
  }
});
