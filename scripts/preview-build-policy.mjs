import fs from 'node:fs';
import path from 'node:path';

export const buildDatabase = 'postgresql://build_disabled:build_disabled@127.0.0.1:1/build_disabled?sslmode=verify-full';
export function buildEnvironment(input, dedicated = false) {
  // Deliberate allowlist, NOT deletion of a known-secret denylist. Runtime DB,
  // Supabase, provider/session/OIDC tokens, proxies and Node/TLS overrides do
  // not enter child processes. There are no passwords in this synthetic URL.
  const result = {};
  for (const key of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'LANG']) {
    if (input[key]) result[key] = input[key];
  }
  return { ...result, HOME: '/tmp/zylo-preview-build-home', NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1',
    ZYLO_PREVIEW_BUILD: '1', NEXT_PUBLIC_ZYLO_PREVIEW_GUARD: '1', NPM_CONFIG_INCLUDE: 'dev',
    DATABASE_URL: buildDatabase, DIRECT_DATABASE_URL: buildDatabase,
    ...(dedicated ? { NEXT_PUBLIC_ZYLO_ACCEPTANCE_ONLY:'1' } : { NEXT_PUBLIC_SUPABASE_URL:'https://tltcnxuhrqweyxpxjdtd.supabase.co' }),
  };
}

export function assertBuildProject(root) {
  const filename = path.join(root, '.vercel', 'project.json');
  if (!fs.existsSync(filename) || fs.lstatSync(filename).isSymbolicLink()) throw new Error('BUILD_PROJECT_SETTINGS_REQUIRED');
  const project = JSON.parse(fs.readFileSync(filename, 'utf8'));
  if (project.projectId !== 'prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY' || project.orgId !== 'team_u65NXxpRF4RdmU2jgzLMTlnm' ||
    project.settings?.framework !== 'nextjs' || project.settings?.installCommand !== 'npm ci' ||
    project.settings?.buildCommand !== 'npm run vercel-build' || ![null, '.', ''].includes(project.settings?.rootDirectory) ||
    project.env || project.settings.env || project.settings.build?.env) throw new Error('BUILD_PROJECT_SETTINGS_MISMATCH');
}

export function assertNoEnvFiles(root) {
  if (fs.lstatSync(root).isSymbolicLink()) throw new Error('BUILD_LINK_REFUSED');
  // Source must be an isolated commit export, not a host worktree with secrets.
  for (const item of fs.readdirSync(root, { withFileTypes: true })) {
    if (/^\.env(?:\.|$)/.test(item.name) && !['.env.example', '.env.production.example'].includes(item.name)) {
      throw new Error('BUILD_ENV_FILE_REFUSED');
    }
  }
  if (fs.existsSync(path.join(root, '.npmrc'))) throw new Error('BUILD_NPM_CONFIG_REFUSED');
  if (fs.existsSync(path.join(root, 'node_modules')) && fs.lstatSync(path.join(root, 'node_modules')).isSymbolicLink()) throw new Error('BUILD_LINK_REFUSED');
  const vercel = path.join(root, '.vercel');
  if (fs.existsSync(vercel)) {
    if (fs.lstatSync(vercel).isSymbolicLink()) throw new Error('BUILD_LINK_REFUSED');
    for (const name of fs.readdirSync(vercel)) if (/^\.env/.test(name)) throw new Error('BUILD_ENV_FILE_REFUSED');
  }
}
