import type { WikiReview, ReviewItem } from '../wiki-review.mjs';

export interface ReviewFinding {
  kind: 'review' | 'reference' | 'unverified';
  reason: string;
  target?: string;
}

export interface ReviewDocument {
  path: string;
  title: string;
  projects: string[];
  findings: ReviewFinding[];
}

export function sourceCoverage(report: WikiReview, path: string, count?: number | null): {
  summary: string;
  details: string[];
};

export function reviewBucket(findings: readonly ReviewFinding[]): ReviewFinding['kind'] | undefined;
export function reviewCounts(items: readonly ReviewItem[], documents: readonly Pick<ReviewDocument, 'findings'>[]): {
  review: number;
  reference: number;
  unverified: number;
  total: number;
};

export function portfolioLabel(scope?: import('../knowledge.mjs').Portfolio): string;
export function portfolioView<T extends Pick<ReviewDocument, 'path' | 'projects'>>(
  scope: import('../knowledge.mjs').Portfolio, combined: boolean, documents: T[], report: WikiReview
): { docs: T[]; items: ReviewItem[] };

export function reviewItems(report: WikiReview, project?: string, query?: string): ReviewItem[];
export function governanceProjects(report: WikiReview): Set<string>;
export function renderReview(parent: HTMLElement, report: WikiReview, items: ReviewItem[], actions: {
  documents?: ReviewDocument[];
  activeBucket?: ReviewFinding['kind'];
  selectBucket?(kind: ReviewFinding['kind']): void;
  openDocument?(path: string): void;
  renderDocument?(parent: HTMLElement, doc: ReviewDocument): void;
  project?: string;
  members?: string[];
  query?: string;
  matchesTarget?(path: string): boolean;
  canOpen(ref: string): boolean;
  open(ref: string): void;
  notify(message: string): void;
}): void;
