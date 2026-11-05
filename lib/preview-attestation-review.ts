import { createHash } from 'node:crypto';
import { PREVIEW_POLICY, type Admission, type runtimeBinding } from './preview-policy';

type Binding = ReturnType<typeof runtimeBinding>;
export type PreviewControlReceipt = {
  deploymentId: string;
  team: string;
  project: string;
  target: 'preview';
  hostname: string;
  sourceCommit: string;
  artifactSHA256: string;
  allHostnamesProtected: boolean;
  credentialFreeBuildVerified: boolean;
};

// Pure host-side review, never called by an application route. Provider data
// must come from authenticated control-plane reads and the trusted upload
// receipt. A boolean supplied by an arbitrary user is not platform evidence.
export function reviewPreviewAttestation(binding: Binding, provider: PreviewControlReceipt,
  expectedCommit: string, now = Date.now()): Admission {
  const { fingerprint, ...evidence } = binding;
  const canonical = createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
  if (binding.policy !== PREVIEW_POLICY || binding.verdict !== 'STAGING_MATCH' ||
    binding.productionExclusion !== 'PRODUCTION_EXCLUDED' || fingerprint !== canonical ||
    provider.target !== 'preview' || provider.team !== 'team_u65NXxpRF4RdmU2jgzLMTlnm' ||
    provider.project !== 'prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY' ||
    binding.team !== provider.team || binding.project !== provider.project ||
    binding.deploymentId !== provider.deploymentId || binding.hostname !== provider.hostname ||
    binding.sourceCommit !== expectedCommit || provider.sourceCommit !== expectedCommit ||
    !/^[a-f0-9]{40}$/.test(expectedCommit) || !/^[a-f0-9]{64}$/.test(provider.artifactSHA256) ||
    binding.environment !== 'preview' || provider.allHostnamesProtected !== true || provider.credentialFreeBuildVerified !== true) {
    throw new Error('PREVIEW_HOST_REVIEW_BLOCKED');
  }
  // Reviewing evidence does NOT sign or persist an admission ticket.
  return { policy: PREVIEW_POLICY, deploymentId: binding.deploymentId, fingerprint, expiresAt: now + 5 * 60 * 1000 };
}
