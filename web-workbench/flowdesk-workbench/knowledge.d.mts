import type { ReviewFinding } from './public/knowledge-review.mjs';

export interface KnowledgeHealth {
  source: { status: 'ok' | 'degraded' | 'unavailable'; detail?: string };
  documents: Array<{ path: string; projects: string[]; findings: ReviewFinding[] }>;
}
export function createKnowledgeHealthReader(): (vault: string) => Promise<KnowledgeHealth>;
