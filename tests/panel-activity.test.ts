import assert from "node:assert/strict";
import test from "node:test";
import { renderPanelActivity, type ActivityObservation } from "../packages/dashboard-ui/src/panel-activity";
import { ReadingStateCache } from "../src/reading-state";
import { TestElement } from "./support/dom";

test("only small Worker groups needing attention expand on first read and manual choices survive refresh", () => {
  const render = (state: ActivityObservation["state"], count: number) => {
    const root = new TestElement();
    const workers = Array.from({ length: count }, (_, i) => ({ label: String(i), state }));
    renderPanelActivity(root as unknown as HTMLElement, { workers });
    return root;
  };
  for (const state of ["waiting", "error", "interrupted"] as const) {
    assert.equal(render(state, 3).children[0].open, true);
    assert.equal(render(state, 4).children[0].open, false);
  }
  for (const state of ["idle", "working", "unknown", "stale", "ended"] as const)
    assert.equal(render(state, 1).children[0].open, false);
  const cache = new ReadingStateCache();
  const first = render("waiting", 1);
  first.children[0].open = false;
  cache.capture("workers", first as unknown as HTMLElement);
  const next = render("interrupted", 2);
  cache.restore("workers", next as unknown as HTMLElement);
  assert.equal(next.children[0].open, false);
});
