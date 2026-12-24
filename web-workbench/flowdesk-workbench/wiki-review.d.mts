export interface ReviewItem {
  id: string;
  kind: 'update' | 'conflict' | 'add';
  project: string;
  projects?: string[];
  subjects?: string[];
  at: string;
  summary: string;
  evidence?: string;
  target?: string;
  sources: string[];
  impact?: {
    relation: 'source' | 'link' | 'semantic';
    origin: 'project' | 'wiki' | 'delivery' | 'review';
    action: 'verify' | 'revise' | 'reconcile' | 'add';
    scope?: 'section' | 'document' | 'mixed';
  };
}

export interface GovernanceReport {
  at: string;
  mode: 'weekly' | 'monthly';
  truncated: boolean;
  inventory: { total: number; historical: number; unassigned: number; shared: number };
  projects: {
    project: string;
    state: 'review' | 'quiet' | 'excluded' | 'unknown';
    reason: string;
    documents: number;
    topics: number;
  }[];
  suggestions: {
    kind: 'verify' | 'ownership' | 'reference' | 'history';
    target: string;
    projects: string[];
    reason: string;
    action: string;
  }[];
}

export type WikiReview = { status: 'missing' | 'unavailable'; items: [] } | {
  status: 'available';
  items: ReviewItem[];
  updatedAt: string;
  truncated: boolean;
  gaps: string[];
  governance?: GovernanceReport | null;
  previousGovernance?: GovernanceReport | null;
  stats?: { open: number; applied: number; dismissed: number };
};
export function readWikiReview(vault: string, stateHome?: string): Promise<WikiReview>;
export function checkedReviewPath(vault: string, ref: string): Promise<string>;
