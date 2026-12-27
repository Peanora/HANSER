import type { StudioViewId } from '../studio/types';
import type { ConfirmOptions } from '../studio/ConfirmModal';

export type Panel = 'overview' | 'activity' | 'quality' | 'versions' | 'continuation' | 'context' | 'files';
export type Section = 'works' | 'live' | 'cases' | 'imports';
export type Result = 'passed' | 'failed' | 'unknown';
export type Count = number | null;
export type Pair = { projectId: string; id: string };
export type Version = Pair & {
  project: string; title: string; label: string; notes: string; favorite: boolean; revision: number;
  mode: string; stage: string; template: string; status: string; stack: string; created: string; updated: string;
  branch: string; parent: string; parentProject: string; base: string; candidate: string; archive: string;
  description: string; delivered: boolean; archivedSource: boolean; thumbnail: string; cover: string; fallback: string;
  pendingIssues: number; issueRevision: number; autoCheck: string; watching: boolean; alert: string; autoPause: boolean; reworks: number;
  engine: { suites: { name: string; total: number; passed: number; failed: number; skipped: number; bound: boolean; status: Result }[];
    verifiedFlows: number; flowTotal: number; hostTotal: number; hostPassed: number; command: string; duration: Count };
  level: string; browser: boolean | null; experience: string;
  player: null | { smoke: string; sha256: string; frame: string; archive: string; commit: string; version: string };
  usage: {
    calls: Count; requests: Count; input: Count; output: Count; cached: Count; peak: Count; unknown: Count;
    cost: Count; duration: Count; compacted: Count; estimated: Count; effective: Count; sharded: Count; truncated: string[];
  };
};

export type Project = {
  id: string; name: string; updated: string; archived: boolean; pinned: boolean; stack: string;
  automatic: boolean; group: string; revision: number; title: string; versions: Version[];
  origin: { projectId: string; runId: string; commit: string; branch: string } | null;
};
export type Catalog = { projects: Project[]; revision: number; team: boolean; editable: boolean };
export type Work = {
  group: string; name: string; members: Project[]; versions: Version[]; current?: Version; archived: boolean;
  pinned: boolean; updated: string; state: string; stacks: string[];
};

export type Shot = { name: string; sha256: string; kind: string; width?: number; height?: number };
export type Stage = { id: string; name: string; role: string; status: string; started: string | null;
  finished: string | null; duration: Count; attempt: Count; summary: string; prompts: Count };
export type LogItem = { at: string; role: string; node: string; kind: string; message: string; level: string };
export type Agent = { role: string; stages: string[]; tasks: string[]; models: string[]; calls: Count;
  input: Count; output: Count; cached: Count; commands: Count; failed: Count; duration: Count; peak: Count; state: string };
export type Task = { id: string; title: string; role: string; status: string; stage: string; reason: string;
  files: string[]; scope: string[]; requirements: string[]; depends: string[]; commit: string; attempts: Count;
  control?: { lease: string | null; attempt: number; revision: number } };
export type Check = { type: string; id: string; title: string; status: Result; detail: string; requirements: string[];
  assertions?: Count; duration?: Count; source?: string; boundary?: boolean };
export type Gate = { id: string; title: string; status: Result; detail: string };
export type Requirement = { id: string; title: string; status: Result; description: string; files: string[]; tasks: string[] };
export type Coverage = Record<Result, number> & { total: number; verified: number; requirements: number;
  boundary: number; weak: number; executed: number; missing: string[]; experience: Record<Result, number> };
export type FileRow = { path: string; sha256: string; bytes: Count; category: string; node?: string; title?: string };
export type Sources = { available: boolean; files: FileRow[]; from?: string; reason?: string };
export type Stamped = { id: string; at: string; stamp: string; stale: boolean };
export type Rule = { kind: 'contains' | 'json' | 'exists' | 'source' | 'absent' | 'sha256' | 'case' | 'requirement';
  path: string; expected: string };
export type Handoff = Stamped & { text: string; omitted: number; limit: number; note: string; sections: string[] };
export type Review = Stamped & { type: string; caseId: string; title: string; status: Result; note: string };
export type Baseline = { id: string; projectId: string; runId: string; current: boolean; at: string; rules: Rule[]; suite: string };
export type Audit = Stamped & {
  baseline?: { id: string; projectId: string; runId: string; trigger: 'manual' | 'automatic' };
  status: Result; gates: Gate[]; results: Array<Rule & { status: Result; detail: string }>;
  coverage: Coverage; probes: { name: string; detected: boolean }[]; suite: string;
  analysis: { scanned: number; candidateFiles: number; available: boolean;
    scripts: { name: string; parsed: boolean; cases: number; warnings: { line: number; reason: string; title: string }[] }[] };
};
export type Watch = { revision: number; enabled?: boolean; autoPause?: boolean; calls?: number;
  idleMinutes?: number; peak?: number; tokens?: number; message?: string };
export type Draft = { feedback: string; handoffId: string; proof: string; stamp: string };
export type Plan = Draft & { requirements: string; impacted: (Task & { basis: string; direct: boolean })[];
  reqs: string[]; frozen: { passed: string[]; gaps: string[]; tests: string[] }; executable: boolean;
  sourceLength: number; candidate: string };
export type Repair = { at: string; from: string; to: string; reason: string };
export type Thread = { id: string; scope: 'task' | 'stage' | 'run'; ref: string; category: 'blocker' | 'question' | 'note' | 'decision';
  label: string; message: string; closed: boolean; opened: string; updated: string;
  replies: Array<{ at: string; op: 'reply' | 'resolve' | 'reopen'; message: string }> };
export type CallMetrics = { node: string; elapsed: Count; input: Count; output: Count; cached: Count; requests: Count; peak: Count; commands: Count; failed: Count };
export type CallRow = CallMetrics & { index: number; role: string; purpose: string; model: string; backend: string; measured: boolean; error: boolean; finish: string };
export type Detail = {
  frame?: import('./frame').PlayerFrame | null;
  telemetry: { stages: (CallMetrics & { title: string; calls: Count; unknown: Count })[]; calls: CallRow[]; omitted: number; models: string[] };
  baseline: Baseline | null;
  discussion: { revision: number; items: Thread[]; pending: number; blockers: number };
  version: Version; stamp: string; checks: Check[]; requirements: Requirement[]; coverage: Coverage;
  stages: Stage[]; gates: Gate[]; events: LogItem[]; agents: Agent[]; tasks: Task[]; omitted: number; lastSeq: number;
  coordination: null | { sessionId: string; planRevision: string; revision: number; status: string;
    questions: { id: string; text: string; owner: string }[]; issues: { id: string; text: string }[];
    commands: { id: string; kind: string; taskId?: string; note: string; at: string; received: string | null; error: string }[] };
  checkpoints: { id: string; node: string; at: string; summary: string }[];
  artifacts: FileRow[]; files: string[]; patch: boolean; images: Shot[]; history: Repair[];
  decisions: { at: string; node: string; action: string; reason: string }[]; audits: Audit[];
  handoffs: Handoff[]; watch: Watch; reviews: Review[]; plans: (Stamped & Draft)[];
  alerts: { id: string; at: string; message: string; action: string }[]; source: string; reason: string;
};
export type Change = { id: string; title: string; type?: string; previous?: string; before: string; after: string;
  change: string; description?: string; oldDescription?: string };
export type FileChange = { path: string; change: string; before: number; after: number };
export type FileDelta = { available: boolean; files: FileChange[]; leftCount?: number; rightCount?: number; reason?: string };
export type Comparison = {
  suites: { suite: string; from: string; to: string; rules: Array<Rule & { before: Result; after: Result; previous: string; detail: string }> }[];
  left: Version; right: Version; fromImages: Shot[]; toImages: Shot[]; inputDelta: Count; outputDelta: Count;
  callDelta: Count; durationDelta: Count; costDelta: Count; requirements: Change[]; checks: Change[];
  artifacts: FileChange[]; touched: { onlyLeft: string[]; onlyRight: string[]; both: string[] }; repairs: Repair[];
};
export type Navigation = {
  exit: () => void; create: () => void; confirm: (opts: ConfirmOptions) => Promise<boolean>;
  open: (projectId: string, id?: string, view?: StudioViewId, node?: string) => Promise<void>;
  toast: (message: string) => void; currentId?: string; currentRunId?: string;
};
export type SessionDraft = { feedback: string; handoffId: string; retry: string };
export type Actions = Navigation & {
  draft: SessionDraft; editDraft: (patch: Partial<SessionDraft>) => void;
  busy: boolean; editable: boolean; team: boolean; refresh: () => void;
  select: (pair: Pair, panel?: Panel) => void; go: (panel: Panel) => void;
  act: (work: () => Promise<unknown>, message?: string) => Promise<void>;
};
export type PageProps = { data: Detail; work: Work; actions: Actions };
