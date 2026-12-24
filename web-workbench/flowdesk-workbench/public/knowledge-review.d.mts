import type { WikiReview, ReviewItem } from '../wiki-review.mjs';

export function reviewItems(report: WikiReview, project?: string, query?: string): ReviewItem[];
export function renderReview(parent: HTMLElement, report: WikiReview, items: ReviewItem[], actions: {
  canOpen(ref: string): boolean;
  open(ref: string): void;
  notify(message: string): void;
}): void;
