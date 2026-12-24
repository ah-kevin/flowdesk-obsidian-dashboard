import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const schema = 'flowdesk.effectiveness/1';
const maxFileBytes = 1024 * 1024;
const maxScanBytes = 64 * maxFileBytes;
const maxScanEntries = 1024;
const maxReports = 100;
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const reportId = /^[0-9a-f]{64}$/u;
const reportFilename = /^[0-9a-f]{64}\.json$/u;
const archiveMonth = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u;
const slug = /^[A-Za-z0-9_-]{1,64}$/u;
const hookEvents = new Set([
  'prompt', 'working', 'needs_input', 'post_permission', 'idle', 'error', 'ended', 'interrupted',
  'compact_prepare', 'compact_hint', 'change_hint', 'worker_hint', 'delivery_hint', 'assistant_start', 'assistant_stop',
]);

const sha256 = value => createHash('sha256').update(value, 'utf8').digest('hex');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const integer = (value, limit = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= 0 && value <= limit;
const oneOf = (value, ...values) => values.includes(value);
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
const sameEntry = (left, right) => left.dev === right.dev && left.ino === right.ino;

class ReportsUnavailable extends Error {}
class ScanLimit extends ReportsUnavailable {}

function requireValid(condition) {
  if (!condition) throw new TypeError('Invalid effectiveness report.');
}

function list(value, limit, project) {
  requireValid(Array.isArray(value) && value.length <= limit);
  return value.map(project);
}

function unique(items, key) {
  requireValid(new Set(items.map(key)).size === items.length);
  return items;
}

function text(value, limit = 500) {
  requireValid(typeof value === 'string' && value.length > 0 && value.length <= limit * 2 && value === value.trim()
    && value.isWellFormed() && !/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(value) && [...value].length <= limit);
  return value;
}

function basename(value) {
  return value !== '.' && value !== '..' && !/[\\/]/u.test(value);
}

function projectName(value) {
  requireValid(basename(text(value, 255)));
  return value;
}

function date(value) {
  requireValid(matches(value, /^\d{4}-\d{2}-\d{2}$/u) && !value.startsWith('0000'));
  const time = new Date(value + 'T00:00:00Z');
  requireValid(Number.isFinite(time.valueOf()) && time.toISOString().startsWith(value + 'T'));
  return value;
}

function generatedAt(value) {
  requireValid(typeof value === 'string');
  const parts = /^(\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d{1,9}))?Z$/u.exec(value);
  requireValid(parts);
  date(parts[1].slice(0, 10));
  return parts[1] + (parts[2] ?? '').padEnd(9, '0');
}

function dateRange(value) {
  requireValid(object(value));
  const from = date(value.from);
  const to = date(value.to);
  requireValid(from <= to);
  return { from, to };
}

function days({ from, to }) {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
}

function validReference(kind, ref) {
  if (kind === 'task' || kind === 'case') {
    const prefix = kind === 'task' ? 'Tasks/' : 'Notes/Sessions/';
    return ref.startsWith(prefix) && ref.endsWith('.md') && !ref.includes('\\')
      && ref.split('/').every(part => part && basename(part));
  }
  if (kind === 'session') return /^(?:codex|claude):[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(ref);
  if (kind === 'commit') return /^(?:[0-9a-f]{7,40}|[0-9a-f]{64})$/u.test(ref);
  return !/^(?:(?!review:)[A-Za-z][A-Za-z\d+.-]*:|[/~])/iu.test(ref)
    && !/[<>\\]|:\/\//u.test(ref) && !ref.split('/').includes('..');
}

function readEvidence(item) {
  requireValid(object(item));
  const { kind, ref, label } = item;
  requireValid(oneOf(kind, 'task', 'case', 'session', 'commit', 'review') && validReference(kind, text(ref, 512)));
  return { kind, ref, label: text(label) };
}

function readIssue(item) {
  requireValid(object(item));
  const { id, confidence, category, stage, foundBy, correctionTurns, rework } = item;
  requireValid(matches(id, slug) && oneOf(confidence, 'verified', 'suspected', 'unknown')
    && oneOf(category, 'requirements', 'solution', 'maintainability', 'complexity', 'domain', 'ux', 'context', 'delivery')
    && oneOf(stage, 'requirements', 'design', 'implementation', 'verification', 'after_delivery')
    && oneOf(foundBy, 'user', 'orchestrator', 'worker', 'assistant', 'test', 'external', 'unknown')
    && integer(correctionTurns, 999) && oneOf(rework, 'none', 'minor', 'local', 'major'));
  return {
    id, confidence, category, stage, foundBy, correctionTurns, rework,
    baseline: text(item.baseline), deviation: text(item.deviation),
    resolution: text(item.resolution), verification: text(item.verification),
  };
}

function readKnowledge(item, verified, evidence) {
  requireValid(object(item));
  const { impact, evidenceRef } = item;
  const note = text(item.note);
  if (impact === 'unknown') {
    requireValid(!Object.hasOwn(item, 'evidenceRef'));
    return { impact, note };
  }
  const matches = evidence.filter(entry => entry.ref === evidenceRef);
  requireValid(verified && oneOf(impact, 'reused', 'missed', 'outdated')
    && matches.length === 1 && matches[0].kind !== 'commit');
  return { impact, note, evidenceRef };
}

function readDelivery(item, window, projects) {
  requireValid(object(item));
  const { id, project, assessment, acceptance } = item;
  const deliveredOn = date(item.date);
  requireValid(matches(id, slug) && projects.has(project) && deliveredOn >= window.from && deliveredOn <= window.to
    && oneOf(assessment, 'verified', 'suspected', 'unknown') && oneOf(acceptance, 'first_pass', 'revised', 'unknown'));
  const evidence = unique(list(item.evidence, 30, readEvidence), item => item.kind + ':' + item.ref);
  const verified = assessment === 'verified';
  requireValid(verified ? evidence.length > 0 : acceptance === 'unknown');
  const issues = unique(list(item.issues, 50, readIssue), issue => issue.id);
  const feedbackEvidence = evidence.some(item => item.kind !== 'commit');
  const hasCountedTurn = issues.some(issue => issue.confidence === 'verified' && issue.correctionTurns > 0);
  for (const issue of issues) {
    if (issue.confidence !== 'verified') {
      requireValid(!verified);
      continue;
    }
    requireValid(evidence.length > 0);
    if (issue.correctionTurns || issue.foundBy === 'user') requireValid(feedbackEvidence && hasCountedTurn);
  }
  const delivery = { id, date: deliveredOn, project, title: text(item.title), assessment, acceptance, summary: text(item.summary), evidence, issues };
  if (Object.hasOwn(item, 'knowledge')) delivery.knowledge = readKnowledge(item.knowledge, verified, evidence);
  return delivery;
}

function readSource(item) {
  requireValid(object(item));
  const { source, status } = item;
  requireValid(oneOf(source, 'recall', 'case', 'tasknotes', 'git', 'hooks')
    && oneOf(status, 'ok', 'partial', 'unavailable', 'unused'));
  return { source, status, note: text(item.note) };
}

function readHookHost(item, span) {
  requireValid(object(item));
  const { host, observedDays, unreadableDays, counts } = item;
  requireValid(oneOf(host, 'codex-app', 'codex-cli', 'claude-desktop', 'claude-cli') && object(counts)
    && integer(observedDays, span) && integer(unreadableDays, span) && observedDays + unreadableDays <= span);
  const entries = Object.entries(counts);
  requireValid(entries.every(([event, count]) => hookEvents.has(event) && integer(count)));
  return { host, observedDays, unreadableDays, counts: Object.fromEntries(entries) };
}

function readHooks(item, window) {
  if (item === null) return null;
  const { from, to } = dateRange(item);
  requireValid(from >= window.from && to <= window.to);
  const span = days({ from, to });
  return { from, to, hosts: unique(list(item.hosts, 4, host => readHookHost(host, span)), host => host.host) };
}

function readRecommendation(item, deliveryIds) {
  requireValid(object(item));
  const linked = unique(list(item.deliveryIds, 200, id => {
    requireValid(deliveryIds.has(id));
    return id;
  }), id => id);
  requireValid(linked.length > 0);
  return { text: text(item.text), deliveryIds: linked };
}

// JSON.parse already verified the syntax. Track object member names to reject ambiguous input.
function rejectDuplicateKeys(json) {
  const stack = [];
  const tokens = /("(?:[^"\\]|\\.)*")[\t\n\r ]*(:)?|[{}\[\]]/gu;
  for (const [token, string, colon] of json.matchAll(tokens)) {
    if (colon) {
      const keys = stack.at(-1);
      const key = JSON.parse(string);
      requireValid(!keys.has(key));
      keys.add(key);
    } else if (token === '{' || token === '[') stack.push(token === '{' ? new Set() : null);
    else if (token === '}' || token === ']') stack.pop();
  }
}

function readProjection(report, id, vaultKey) {
  requireValid(object(report) && report.schema === schema && report.id === id && report.vaultKey === vaultKey);
  const order = generatedAt(report.generatedAt);
  const dates = dateRange(report.window);
  requireValid(report.window.timezone === 'Asia/Shanghai' && days(dates) <= 30);
  const window = { ...dates, timezone: 'Asia/Shanghai' };
  const projects = unique(list(report.projects, 100, projectName), name => name);
  const sortedProjects = projects.slice().sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)));
  requireValid(projects.length > 0 && projects.every((name, index) => name === sortedProjects[index])
    && id === sha256(JSON.stringify([vaultKey, window.from, window.to, projects])));
  const sources = unique(list(report.sources, 5, readSource), item => item.source);
  const projectNames = new Set(projects);
  const deliveries = unique(list(report.deliveries, 200, item => readDelivery(item, window, projectNames)), item => item.id);
  const deliveryIds = new Set(deliveries.map(item => item.id));
  const hooks = readHooks(report.hooks, window);
  const recommendations = list(report.recommendations, 10, item => readRecommendation(item, deliveryIds));
  return {
    order,
    report: { schema, id, generatedAt: report.generatedAt, window, projects, sources, deliveries, hooks, recommendations },
  };
}

function privateEntry(info, mode) {
  return (!process.getuid || info.uid === BigInt(process.getuid())) && (info.mode & mode) === 0n;
}

async function inspectDirectories(path, relativeParts, expected) {
  const names = [path];
  for (const part of relativeParts) names.push(join(names.at(-1), part));
  const entries = [];
  for (const [index, name] of names.entries()) {
    try {
      const info = await lstat(name, { bigint: true });
      if (!info.isDirectory() || !privateEntry(info, index === 0 ? 0o022n : 0o077n)
        || (expected && !sameEntry(info, expected[index]))) throw new ReportsUnavailable();
      entries.push(info);
    } catch (error) {
      if (error.code === 'ENOENT' && !expected) return null;
      throw new ReportsUnavailable();
    }
  }
  const directory = names.at(-1);
  if (await realpath(directory).catch(() => null) !== directory) throw new ReportsUnavailable();
  return { path: directory, entries };
}

async function readBytes(file, size) {
  const bytes = Buffer.alloc(size + 1);
  let used = 0;
  while (used < bytes.length) {
    const { bytesRead } = await file.read(bytes, used, bytes.length - used);
    if (!bytesRead) break;
    used += bytesRead;
  }
  requireValid(used === size);
  return bytes.subarray(0, used);
}

async function readReport(directory, id, vaultKey, { charge, month } = {}) {
  const path = join(directory, id + '.json');
  let file;
  try {
    file = await open(path, readFlags);
    const before = await file.stat({ bigint: true });
    requireValid(before.isFile() && before.nlink === 1n && privateEntry(before, 0o077n)
      && before.size > 0n && before.size <= BigInt(maxFileBytes));
    const size = Number(before.size);
    charge?.(size + 1);
    const bytes = await readBytes(file, size);
    const after = await lstat(path, { bigint: true });
    requireValid(sameEntry(before, after) && before.size === after.size && before.mtimeNs === after.mtimeNs
      && before.ctimeNs === after.ctimeNs);
    const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const value = JSON.parse(json);
    if (object(value) && matches(value.vaultKey, reportId) && value.vaultKey !== vaultKey) return { outsideVault: true };
    rejectDuplicateKeys(json);
    const result = readProjection(value, id, vaultKey);
    return !month || result.report.window.to.startsWith(month + '-') ? result : null;
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError || error.code) return null;
    throw error;
  } finally {
    await file?.close();
  }
}

function summary({ id, generatedAt, window, projects }) {
  return { id, generatedAt, window, projects };
}

function scanBudget() {
  let scanned = 0;
  let bytes = 0;
  return {
    entry() {
      if (++scanned > maxScanEntries) throw new ScanLimit();
    },
    charge(size) {
      bytes += size;
      if (bytes > maxScanBytes) throw new ScanLimit();
    },
  };
}

async function* scanReports(directory, vaultKey, budget, month) {
  const entries = await opendir(directory);
  for await (const entry of entries) {
    budget.entry();
    if (!reportFilename.test(entry.name)) continue;
    const result = await readReport(directory, entry.name.slice(0, -5), vaultKey, { charge: budget.charge, month });
    if (!result?.outsideVault) yield result;
  }
}

function parseQuery(params) {
  const values = new Map(params);
  if (values.size !== params.size) return null;
  if (values.has('archives')) return values.size === 1 && values.get('archives') === '1' ? { archives: true } : null;
  const { id, month, page } = Object.fromEntries(values);
  if ([...values.keys()].some(key => !['id', 'month', 'page'].includes(key))
    || (id !== undefined && (!reportId.test(id) || page !== undefined))
    || (month !== undefined && !archiveMonth.test(month))
    || (page !== undefined && (!/^[1-9]\d{0,1}$/u.test(page) || Number(page) > Math.ceil(maxScanEntries / maxReports)))) return null;
  return { id, month, page: Number(page ?? 1) };
}

export function createEffectivenessReader(vault, stateHome = process.env.FLOWDESK_STATE_HOME || join(homedir(), '.flowdesk')) {
  const vaultKey = sha256(vault);
  const configuredRoot = resolve(stateHome === '~' || stateHome.startsWith('~/') ? join(homedir(), stateHome.slice(2)) : stateHome);

  async function read({ id, month, page, archives }) {
    const empty = archives ? { months: [] } : id ? null : { reports: [], skipped: 0 };
    const rootInfo = await lstat(configuredRoot, { bigint: true }).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw new ReportsUnavailable();
    });
    if (!rootInfo) return empty;
    if (!rootInfo.isDirectory()) throw new ReportsUnavailable();
    const root = await realpath(configuredRoot);
    const relativeParts = ['effectiveness', month || archives ? 'archive' : 'reports'];
    if (month) relativeParts.push(month);
    const directory = await inspectDirectories(root, relativeParts);
    if (!directory) return empty;
    if (!sameEntry(rootInfo, directory.entries[0])) throw new ReportsUnavailable();
    if (archives) {
      const budget = scanBudget();
      const months = [];
      const entries = await opendir(directory.path);
      for await (const entry of entries) {
        budget.entry();
        if (!entry.isDirectory() || !archiveMonth.test(entry.name)) continue;
        const monthParts = [...relativeParts, entry.name];
        const monthDir = await inspectDirectories(root, monthParts);
        if (!monthDir) continue;
        if (!directory.entries.every((info, index) => sameEntry(info, monthDir.entries[index]))) throw new ReportsUnavailable();
        for await (const result of scanReports(monthDir.path, vaultKey, budget, entry.name)) {
          if (!result) continue;
          months.push(entry.name);
          break;
        }
        await inspectDirectories(root, monthParts, monthDir.entries);
      }
      await inspectDirectories(root, relativeParts, directory.entries);
      return { months: months.sort().reverse() };
    }
    if (id) {
      const result = await readReport(directory.path, id, vaultKey, { month });
      await inspectDirectories(root, relativeParts, directory.entries);
      return result?.report ?? null;
    }

    let skipped = 0;
    const reports = [];
    for await (const result of scanReports(directory.path, vaultKey, scanBudget(), month)) {
      if (result) reports.push({ order: result.order, report: summary(result.report) });
      else skipped++;
    }
    await inspectDirectories(root, relativeParts, directory.entries);
    reports.sort((left, right) => right.order.localeCompare(left.order) || left.report.id.localeCompare(right.report.id));
    const start = (page - 1) * maxReports;
    const end = start + maxReports;
    return {
      reports: reports.slice(start, end).map(item => item.report),
      skipped: month && !reports.length ? 0 : skipped,
      ...(reports.length > end ? { nextPage: page + 1 } : {}),
    };
  }

  return async function effectivenessResponse(search) {
    const query = parseQuery(search);
    if (!query) return { status: 400, body: { error: '报告编号、归档月份或页码无效。' } };
    try {
      const body = await read(query);
      return body ? { status: 200, body } : { status: 404, body: { error: '报告不存在或暂不可读。' } };
    } catch (error) {
      if (!(error instanceof ReportsUnavailable) && !error.code) throw error;
      if (error instanceof ScanLimit) return {
        status: 503,
        body: { code: 'scan_limit', error: '报告超过本次扫描上限。可指定月份或报告编号直接读取。' },
      };
      return { status: 503, body: { error: '本机效能报告暂不可读。' } };
    }
  };
}
