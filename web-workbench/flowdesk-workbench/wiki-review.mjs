import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';

const maxBytes = 4 * 1024 * 1024;
const identifier = /^[0-9a-f]{64}$/u;
const timestamp = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?Z$/u;

function check(valid) {
  if (!valid) throw new Error('Invalid wiki review');
}

function text(value, limit) {
  check(typeof value === 'string' && value.length <= 2 * limit && value.trim() && [...value].length <= limit
    && !/[\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(value));
  check(!/(?:^|[\s:=（(])[/~]|file:\/|\\/iu.test(value));
  return value;
}

function date(value) {
  check(typeof value === 'string' && timestamp.test(value)
    && new Date(value).toISOString().slice(0, 10) === value.slice(0, 10));
  return value;
}

function reference(value, target = false) {
  const [path, ...heading] = text(value, 1024).split('#');
  const parts = path.split('/');
  check(parts.length >= 3 && parts[0] === 'Notes' && /\.md$/iu.test(path)
    && (['Docs', 'Plans', 'Research'].includes(parts[1]) || (!target && parts[1] === 'Projects'))
    && parts.every(part => part && !part.startsWith('.') && !/[\\:]/u.test(part))
    && (!heading.length || (!target && heading.join('#').trim())));
  return value;
}

function projectName(value) {
  check(!/^[.]|[\\/]/u.test(text(value, 255)));
  return value;
}

function governanceReport({ at, mode, projects, inventory, suggestions, truncated }) {
  check(typeof at === 'string' && ['weekly', 'monthly'].includes(mode) && typeof truncated === 'boolean'
    && Array.isArray(projects) && projects.length <= 500 && Array.isArray(suggestions) && suggestions.length <= 500);
  const { total, historical, unassigned, shared } = inventory;
  const count = n => Number.isSafeInteger(n) && n >= 0;
  check([total, historical, unassigned, shared].every(n => count(n) && n <= total));
  return {
    at: date(at.replace(/\+00:00$/u, 'Z')), mode, truncated,
    inventory: { total, historical, unassigned, shared },
    projects: projects.map(({ project, state, reason, documents, topics }) => {
      check(['review', 'quiet', 'excluded', 'unknown'].includes(state) && count(documents) && count(topics));
      return { project: projectName(project), state, reason: text(reason, 160), documents, topics };
    }),
    suggestions: suggestions.map(({ kind, target, projects, reason, action }) => {
      check(['verify', 'ownership', 'reference', 'history'].includes(kind) && Array.isArray(projects));
      return { kind, target: reference(target, true), projects: projects.map(projectName),
        reason: text(reason, 240), action: text(action, 240) };
    }),
  };
}

function optionalScan(value) {
  try {
    return governanceReport(value);
  } catch {
    return null;
  }
}

// Only known codes cross the boundary. An invalid extension leaves the base candidate intact.
function optionalImpact(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const { relation, origin, action, scope } = value;
  if (!['source', 'link', 'semantic'].includes(relation) ||
      !['project', 'wiki', 'delivery', 'review'].includes(origin) ||
      !['verify', 'revise', 'reconcile', 'add'].includes(action)) return {};
  const impact = { relation, origin, action };
  if (['section', 'document', 'mixed'].includes(scope)) impact.scope = scope;
  return { impact };
}

function optionalProgress(value) {
  if (value === undefined) return {};
  try {
    const { at, completed, remaining, next, evidence, ref } = value;
    check(['edit', 'evidence', 'engineering', 'decision', 'follow_up'].includes(next));
    const progress = { at: date(at), completed: text(completed, 400), remaining: text(remaining, 400), next };
    if (evidence !== undefined) progress.evidence = text(evidence, 400);
    if (ref !== undefined) {
      check(/^(?:Tasks|Notes\/Sessions)\/[^#|:]+\.md$/u.test(text(ref, 400))
        && ref.split('/').every(part => part.trim() && !part.startsWith('.')));
      progress.ref = ref;
    }
    return { progress };
  } catch {
    return { progress: null };
  }
}

function trackingRow({ target, projects, tracked, total, at }) {
  check(Array.isArray(projects) && projects.length > 0 && new Set(projects).size === projects.length);
  check(Number.isSafeInteger(total) && total > 0 && Number.isSafeInteger(tracked) && tracked >= 0 && tracked <= total);
  const cards = projects.map(card => {
    check(reference(card).startsWith('Notes/Projects/') && !card.includes('#'));
    return card;
  });
  return { target: reference(target, true), projects: cards, tracked, total, at: date(at) };
}

// This projection never returns arbitrary state fields, Markdown bodies or local absolute paths.
function projectReport(report, vaultId) {
  check(report.schema === 'flowdesk-wiki-review/1' && report.vault_id === vaultId);
  const { items, stats, gaps = [], truncated = false } = report;
  check(Array.isArray(items) && items.length <= 500 && typeof truncated === 'boolean'
    && Array.isArray(gaps) && gaps.length <= 100);
  const result = {
    status: 'available', updatedAt: date(report.updated_at), truncated,
    gaps: gaps.map(gap => text(gap, 120)),
    items: items.map(({ id, kind, project, projects, subjects, at, summary, evidence, target, sources, impact, progress }) => {
      check(typeof id === 'string' && identifier.test(id) && ['update', 'conflict', 'add'].includes(kind)
        && Array.isArray(sources) && sources.length <= 8 && !/^[.]|[\\/]/u.test(text(project, 255)));
      if (projects !== undefined) {
        check(Array.isArray(projects) && projects.length && projects.every(card =>
          reference(card).startsWith('Notes/Projects/') && !card.includes('#')));
        check(projects.some(card => card.split('/').at(-1).slice(0, -3) === project));
      }
      if (subjects !== undefined) {
        check(Array.isArray(subjects) && Array.isArray(projects) && subjects.includes(project)
          && new Set(subjects).size === subjects.length && subjects.every(name =>
            projects.some(card => card.split('/').at(-1).slice(0, -3) === name)));
      }
      return {
        id, kind, project, ...(projects && { projects }), ...(subjects && { subjects }), at: date(at), summary: text(summary, 400),
        ...(evidence !== undefined && { evidence: text(evidence, 400) }),
        ...(target !== undefined && { target: reference(target, true) }),
        sources: sources.map(ref => reference(ref)),
        ...optionalImpact(impact),
        ...optionalProgress(progress),
      };
    }),
  };
  check(new Set(result.items.map(item => item.id)).size === items.length);
  if (report.tracking !== undefined) {
    const rows = report.tracking;
    result.tracking = [];
    if (!Array.isArray(rows) || rows.length > 500) result.trackingIncomplete = true;
    else {
      for (const row of rows) {
        try {
          result.tracking.push(trackingRow(row));
        } catch {
          result.trackingIncomplete = true;
        }
      }
    }
  }
  if (stats !== undefined) {
    const { open, applied, dismissed } = stats;
    check([open, applied, dismissed].every(n => Number.isSafeInteger(n) && n >= 0)
      && (truncated ? open >= items.length : open === items.length));
    result.stats = { open, applied, dismissed };
  }
  // A malformed optional scan must not hide the other period or the candidates.
  if (report.governance !== undefined) result.governance = optionalScan(report.governance);
  if (report.previous_governance !== undefined) {
    const previous = optionalScan(report.previous_governance);
    result.previousGovernance = previous && previous.mode !== result.governance?.mode ? previous : null;
  }
  return result;
}

async function directory(path, mask) {
  const info = await lstat(path);
  check(info.isDirectory() && info.uid === process.getuid() && !(info.mode & mask)
    && await realpath(path) === path);
  return info;
}

function same(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.ctimeMs === b.ctimeMs && a.size === b.size;
}

async function readReport(vault, stateHome) {
  const home = stateHome.startsWith('~/') ? join(homedir(), stateHome.slice(2)) : stateHome;
  check(isAbsolute(home));
  const root = resolve(home);
  check(root !== vault && !root.startsWith(vault + sep));
  const vaultId = createHash('sha256').update(vault, 'utf8').digest('hex');
  const dir = join(root, 'wiki-review', vaultId);
  await directory(root, 0o022);
  await directory(join(root, 'wiki-review'), 0o077);
  const parent = await directory(dir, 0o077);
  const path = join(dir, 'report.json');
  const file = await lstat(path);
  check(file.isFile() && file.nlink === 1 && file.uid === process.getuid()
    && !(file.mode & 0o077) && file.size <= maxBytes && await realpath(path) === path);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    check(same(file, await handle.stat()));
    const bytes = Buffer.alloc(file.size);
    const { bytesRead } = await handle.read(bytes, 0, file.size, 0);
    check(bytesRead === file.size && same(file, await handle.stat()) && same(file, await lstat(path))
      && same(parent, await directory(dir, 0o077)));
    return projectReport(JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes)), vaultId);
  } finally {
    await handle.close();
  }
}

export async function readWikiReview(vaultPath, stateHome = process.env.FLOWDESK_STATE_HOME || join(homedir(), '.flowdesk')) {
  try {
    const vault = await realpath(vaultPath);
    check((await lstat(vault)).isDirectory());
    return await readReport(vault, stateHome);
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'missing' : 'unavailable', items: [] };
  }
}

// Only for the native tab. Web navigation is restricted by the existing knowledge index and reader.
export async function checkedReviewPath(vaultPath, ref) {
  const root = await realpath(vaultPath);
  const [path] = reference(ref).split('#');
  const file = join(root, path);
  check(await realpath(file) === file && (await lstat(file)).isFile());
  return path;
}
