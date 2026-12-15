import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildEnvironment, assertNoEnvFiles, assertBuildProject } from './preview-build-policy.mjs';
import { inspectPrebuiltArtifact } from './preview-artifact-policy.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
if (process.platform !== 'linux') throw new Error('REQUIRES_ISOLATED_LINUX_BUILD_RUNNER');
const args = process.argv.slice(2).join(' ');
const dedicated = args === '--reviewed-credential-free-runner --dedicated-acceptance';
if (args !== '--reviewed-credential-free-runner' && !dedicated) {
  throw new Error('REQUIRES_REVIEWED_CREDENTIAL_FREE_RUNNER');
}
assertNoEnvFiles(root);
assertBuildProject(root); // prevents CLI's automatic link/pull fallback
// This flag is an operator acknowledgement, NOT an OS-isolation attestation.
// The review packet requires an independently verified runner without host
// credential files/mounts. Do not run this on a secret-bearing Windows host.
const child = spawn(process.platform === 'win32' ? 'vercel.cmd' : 'vercel',
  ['build', '--target=preview', '--standalone', '--non-interactive'], { cwd: root, env: buildEnvironment(process.env,dedicated),
    shell: false, stdio: 'inherit' });
const timer = setTimeout(() => child.kill(), 10 * 60 * 1000);
child.on('error', () => { clearTimeout(timer); console.error('PREVIEW_BUILD_START_FAILED'); process.exitCode = 2; });
child.on('exit', code => {
  clearTimeout(timer);process.exitCode = code ?? 2;
  if (code === 0) {
    try { console.log(JSON.stringify(inspectPrebuiltArtifact(fileURLToPath(new URL('../.vercel/output/', import.meta.url))))); }
    catch { console.error('PREVIEW_ARTIFACT_SEPARATION_UNVERIFIED');process.exitCode = 2; }
  }
});
