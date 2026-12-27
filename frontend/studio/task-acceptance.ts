import type { TaskExecutionStatus } from './types';

// Worker completion and host acceptance are separate events. Keep the raw
// status available to the scheduler, but never count an unverified fix as done.
const acceptance = {
  pending: { status: 'waiting', label: '待独立验收' },
  blocked: { status: 'failed', label: '验收未过' },
  passed: { status: 'passed', label: '已验收' },
  unchanged: { status: 'skipped', label: '无改动' },
  rolled_back: { status: 'skipped', label: '已回滚' },
} as const;

export function taskView(row?: TaskExecutionStatus, workerStatus?: string): { status?: string; label?: string } {
  const proof = row?.verificationStatus && acceptance[row.verificationStatus];
  return proof || { status: workerStatus || row?.status };
}
