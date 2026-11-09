import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const runtimeOnly = new Set(['DATABASE_URL', 'DIRECT_DATABASE_URL', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'ZYLO_PREVIEW_ATTESTATION_KEY', 'ZYLO_PREVIEW_GUARD', 'ZYLO_PREVIEW_TEAM_ID',
  'ZYLO_PREVIEW_SOURCE_COMMIT', 'VERCEL_ENV', 'VERCEL_URL', 'VERCEL_PROJECT_ID', 'VERCEL_DEPLOYMENT_ID', 'ZYLO_PREVIEW_BUILD']);

export function inspectPrebuiltArtifact(directory) {
  const root = path.resolve(directory), files = [], seen = new Set();let functions = 0;
  function json(value) {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (['env', 'environment'].includes(key) && child && typeof child === 'object') {
        if (Object.keys(child).some(name => runtimeOnly.has(name)||name.startsWith('ZYLO_ACCEPTANCE_')||
          ['JWT_SECRET','ZYLO_PREVIEW_KEY_BINDING_PROOF','ZYLO_PREVIEW_CATALOG_SCHEMA','NEXT_PUBLIC_ZYLO_ACCEPTANCE_ONLY'].includes(name))) {
          throw new Error('ARTIFACT_RUNTIME_ENV_OVERRIDE_REFUSED');
        }
      }
      json(child);
    }
  }
  function walk(dir) {
    const real = fs.realpathSync(dir);
    if (!(real === root || real.startsWith(root + path.sep))) throw new Error('ARTIFACT_EXTERNAL_LINK_REFUSED');
    if (seen.has(real)) throw new Error('ARTIFACT_LINK_CYCLE_REFUSED');seen.add(real);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const filename = path.join(dir, entry.name), actual = fs.realpathSync(filename);
      if (!actual.startsWith(root + path.sep)) throw new Error('ARTIFACT_EXTERNAL_LINK_REFUSED');
      const stat = fs.statSync(filename);
      if (stat.isDirectory()) { walk(filename);continue; }
      if (!stat.isFile()) throw new Error('ARTIFACT_FILE_TYPE_REFUSED');
      const data = fs.readFileSync(filename);
      if (data.includes(Buffer.from('build_disabled'))) throw new Error('ARTIFACT_BUILD_DATABASE_LITERAL_REFUSED');
      if (entry.name.endsWith('.json')) json(JSON.parse(data.toString('utf8')));
      if (entry.name === '.vc-config.json') functions++;
      files.push({ path: path.relative(root, filename).split(path.sep).join('/'), bytes: data.length,
        sha256: createHash('sha256').update(data).digest('hex') });
    }
    seen.delete(real);
  }
  if (fs.lstatSync(root).isSymbolicLink()) throw new Error('ARTIFACT_ROOT_LINK_REFUSED');
  walk(root);
  if (!functions || !fs.existsSync(path.join(root, 'config.json'))) throw new Error('ARTIFACT_FUNCTIONS_OR_CONFIG_MISSING');
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { status: 'PASS', functions, files: files.length,
    artifactSHA256: createHash('sha256').update(JSON.stringify(files)).digest('hex') };
}
