export type VerificationProfileKind = 'unity' | 'godot' | 'unreal' | 'cli' | 'package' | 'repository' | 'web_api' | 'web';

export interface NodePresentation {
  id: string;
  profile: VerificationProfileKind;
  label: string;
  title: string;
  phase: string;
  purpose: string;
  owner: string;
  suiteLabel: string;
  level?: string;
  applicable: boolean;
  inapplicableReason: string;
}

export interface TestDocumentEntry {
  key: string;
  name: string;
  label: string;
  category: string;
  priority: number;
  bytes: number;
  rev: number;
  artifact: Record<string, unknown>;
}

export interface TestSourceGroup {
  group: string;
  files: string[];
}

export interface InapplicableLayerNote {
  id: string;
  label: string;
  reason: string;
}

export interface TestInventory {
  profile: VerificationProfileKind;
  howTestedSummary: string;
  commands: string[];
  testDocuments: TestDocumentEntry[];
  testSourceFiles: string[];
  testSourceGroups: TestSourceGroup[];
  inapplicableNotes: InapplicableLayerNote[];
}

export function resolveVerificationProfile(context?: unknown): VerificationProfileKind;
export function resolveNodePresentation(nodeId: string, context?: unknown): NodePresentation;
export function collectTestInventory(run: unknown, ad?: unknown): TestInventory;
