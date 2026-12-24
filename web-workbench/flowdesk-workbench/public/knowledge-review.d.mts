import type { WikiReview, ReviewItem } from '../wiki-review.mjs';

export function reviewItems(report: WikiReview, project?: string, query?: string): ReviewItem[];
export function governanceProjects(report: WikiReview): Set<string>;
export function renderReview(parent: HTMLElement, report: WikiReview, items: ReviewItem[], actions: {
  project?: string;
  query?: string;
  matchesTarget?(path: string): boolean;
  canOpen(ref: string): boolean;
  open(ref: string): void;
  notify(message: string): void;
}): void;
