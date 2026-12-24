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
}

export type WikiReview = { status: 'missing' | 'unavailable'; items: [] } | {
  status: 'available';
  items: ReviewItem[];
  updatedAt: string;
  truncated: boolean;
  gaps: string[];
  stats?: { open: number; applied: number; dismissed: number };
};
export function readWikiReview(vault: string, stateHome?: string): Promise<WikiReview>;
export function checkedReviewPath(vault: string, ref: string): Promise<string>;
