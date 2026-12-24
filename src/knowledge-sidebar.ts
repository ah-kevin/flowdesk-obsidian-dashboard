import type { Workspace, WorkspaceLeaf } from 'obsidian';
import { isDeepStrictEqual } from 'util';
import { DocHubView, mainLeaf, type HubContext } from './doc-hub-view';
import { KnowledgeRelationsView, RELATIONS_VIEW } from './knowledge-relations-view';

type Visit = {
  hub: DocHubView;
  panel?: WorkspaceLeaf;
  outline?: WorkspaceLeaf;
  target?: HubContext;
};

function visible(leaf: WorkspaceLeaf) {
  return leaf.view.containerEl.getClientRects().length > 0;
}

function reserved(leaf: WorkspaceLeaf) {
  const state = leaf.getViewState();
  return !!state.pinned || !!state.group;
}

/** The only tab we restore is the specific Outline we temporarily covered. */
export class KnowledgeSidebar {
  private visit?: Visit;
  private pending = false;
  private running = false;
  private disposed = false;

  constructor(private readonly workspace: Workspace) {}

  dispose() {
    this.disposed = true;
    this.visit = undefined;
  }

  // Keep a record of the visit even when the user takes over. Layout/focus
  // events must not start another automatic switch until the next visit.
  manual() {
    const main = mainLeaf(this.workspace);
    this.visit = main?.view instanceof DocHubView ? { hub: main.view } : undefined;
  }

  // Explicitly choosing Relations cancels tab restoration, not the panel's
  // own follow mode. Keep the user's chosen note until the hub context changes.
  async chooseRelations(show?: () => Promise<void>) {
    this.manual();
    const visit = this.visit;
    if (visit) visit.target = visit.hub.hubContext;
    if (show) await show();
    if (!visit || this.visit !== visit || this.disposed) return;
    const panel = this.rightTabs(RELATIONS_VIEW).find(visible);
    if (panel?.view instanceof KnowledgeRelationsView && panel.view.isFollowing && !reserved(panel)) {
      visit.panel = panel;
      this.request();
    }
  }

  request() {
    if (this.disposed) return;
    this.pending = true;
    if (this.running) return;
    this.running = true;
    queueMicrotask(() => void this.flush());
  }

  private async flush() {
    try {
      while (!this.disposed && this.pending) {
        this.pending = false;
        await this.sync();
      }
    } catch (error) {
      this.manual();
      console.warn('FlowDesk: knowledge sidebar could not follow the workspace.', error);
    } finally {
      this.running = false;
    }
  }

  private rightTabs(type: string) {
    const w = this.workspace;
    return w.getLeavesOfType(type).filter((leaf) => leaf.getRoot() === w.rightSplit);
  }

  private async sync() {
    const w = this.workspace;
    const main = mainLeaf(w);
    if (
      !main ||
      (!(main.view instanceof DocHubView) && !this.visit) ||
      main.getRoot() !== w.rootSplit ||
      main.view.getViewType() === 'empty'
    )
      return;
    const visit = this.visit;

    if (!(main.view instanceof DocHubView)) {
      if (!visit) return;
      const { outline, panel } = visit;
      // A graph tab can sit between the hub and the next note. Restore the
      // previous Outline only if the user kept the automatic panel visible.
      const type = main.view.getViewType();
      if (type === 'graph') {
        if (panel && (w.rightSplit.collapsed || !visible(panel))) this.visit = { hub: visit.hub };
        return;
      }
      this.visit = undefined;
      if (type !== 'markdown' || !outline || !panel || w.rightSplit.collapsed) return;
      if (!this.rightTabs('outline').includes(outline) || !this.rightTabs(RELATIONS_VIEW).includes(panel))
        return;
      if (outline.parent !== panel.parent || reserved(outline) || reserved(panel) || !visible(panel)) return;
      if (panel.view instanceof KnowledgeRelationsView && panel.view.isFollowing) {
        await this.reveal(outline, main);
      }
      return;
    }

    const hub = main.view;
    if (visit?.hub === hub) {
      const { panel } = visit;
      if (!panel) return;
      if (
        w.rightSplit.collapsed ||
        !this.rightTabs(RELATIONS_VIEW).includes(panel) ||
        !visible(panel) ||
        reserved(panel) ||
        !(panel.view instanceof KnowledgeRelationsView) ||
        !panel.view.isFollowing
      ) {
        this.manual();
        return;
      }
      this.update(visit, panel.view);
      return;
    }

    const next: Visit = { hub };
    this.visit = next;
    if (w.rightSplit.collapsed) return;
    const panels = this.rightTabs(RELATIONS_VIEW);
    const current = panels.find(visible);
    if (current) {
      if (!reserved(current) && current.view instanceof KnowledgeRelationsView && current.view.isFollowing) {
        next.panel = current;
        this.update(next, current.view);
      }
      return;
    }

    const outlines = this.rightTabs('outline').filter(visible);
    if (outlines.length !== 1 || reserved(outlines[0])) return;
    const outline = outlines[0];
    // A different tab group, a pinned leaf or a manually fixed relation is off limits.
    const existing = panels.find((leaf) => leaf.parent === outline.parent);
    if (panels.length && !existing) return;
    if (
      existing &&
      (reserved(existing) || (existing.view instanceof KnowledgeRelationsView && !existing.view.isFollowing))
    )
      return;
    if (!existing) {
      let anotherGroup = false;
      w.iterateAllLeaves((leaf) => {
        if (leaf.getRoot() === w.rightSplit && leaf.parent !== outline.parent) anotherGroup = true;
      });
      if (anotherGroup) return;
    }
    const panel = existing ?? w.getRightLeaf(false);
    if (!panel || panel === outline || panel.parent !== outline.parent) return;
    next.panel = panel;
    next.outline = outline;
    if (!existing) await panel.setViewState({ type: RELATIONS_VIEW, active: false });
    else if (panel.isDeferred) await panel.loadIfDeferred();

    if (this.disposed || this.visit !== next) return;
    if (
      w.rightSplit.collapsed ||
      !this.rightTabs(RELATIONS_VIEW).includes(panel) ||
      !this.rightTabs('outline').includes(outline) ||
      panel.parent !== outline.parent ||
      reserved(outline) ||
      reserved(panel)
    ) {
      this.manual();
      return;
    }
    if (mainLeaf(w) !== main || main.view !== hub) {
      this.pending = true;
      return;
    }
    if (!visible(panel)) {
      if (!visible(outline) || !this.rightTabs('outline').includes(outline)) {
        this.manual();
        return;
      }
      await this.reveal(panel, main);
    }
    if (this.disposed || this.visit !== next) return;
    if (mainLeaf(w) !== main || main.view !== hub) {
      this.pending = true;
      return;
    }
    if (panel.view instanceof KnowledgeRelationsView && visible(panel)) this.update(next, panel.view);
    else this.manual();
  }

  private update(visit: Visit, panel: KnowledgeRelationsView) {
    const target = visit.hub.hubContext;
    if (isDeepStrictEqual(target, visit.target)) return;
    visit.target = target;
    panel.followHub(target);
  }

  private async reveal(leaf: WorkspaceLeaf, main: WorkspaceLeaf) {
    const w = this.workspace;
    const active = w.activeLeaf;
    await w.revealLeaf(leaf);
    if (!this.disposed && active === main && w.activeLeaf === leaf && mainLeaf(w) === main) {
      w.setActiveLeaf(main, { focus: false });
    }
  }
}
