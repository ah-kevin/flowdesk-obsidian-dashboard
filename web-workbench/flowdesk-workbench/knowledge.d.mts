import type { ReviewFinding } from './public/knowledge-review.mjs';

export interface Portfolio {
  name: string;
  roles: string[];
  members: string[];
  references: string[];
  rules: string[];
  warnings: string[];
}

export interface KnowledgeHealth {
  portfolios: Portfolio[];
  source: { status: 'ok' | 'degraded' | 'unavailable'; detail?: string };
  documents: Array<{ path: string; sourceCount: number | null; projects: string[]; findings: ReviewFinding[] }>;
}
export function createKnowledgeHealthReader(): (vault: string) => Promise<KnowledgeHealth>;
