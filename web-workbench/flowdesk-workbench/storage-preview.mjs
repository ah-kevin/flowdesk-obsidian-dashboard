import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const runFile = promisify(execFile);
const maxOutputBytes = 64 * 1024;
const timeoutMs = 12_000;
const rows = new Map([
  ['mcp-runtime', ['MCP 运行缓存', '仅已核实闲置超过 30 天的新版缓存']],
  ['operations', ['操作与观测', '30 天']],
  ['dispatch', ['派工与启动', '90 天']],
  ['current-association', ['当前关联', '核实已归档后单独预览']],
  ['agent-events', ['会话事件', '7 天且每会话最多 200 条']],
  ['hook-review', ['Hook 日汇总', '90 天']],
  ['effectiveness', ['效能报告', '长期保存，可按月归档']],
  ['logs', ['运行日志', '按容量轮转']],
  ['recall', ['检索与索引', '独立管理']],
  ['workbench', ['工作台', '保留业务资料']],
  ['visual-doc', ['可视化资料', '长期保留']],
  ['memory', ['长期记忆', '手动管理']],
  ['backups', ['备份', '手动管理']],
  ['other', ['其他状态', '独立管理']],
]);

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = value => Number.isSafeInteger(value) && value >= 0;

function isObservationDate(value) {
  if (typeof value !== 'string') return false;
  const time = /^((?!0000)\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.\d{1,9})?Z$/u.exec(value);
  const parsed = new Date(value);
  return time !== null && Number.isFinite(parsed.valueOf()) && parsed.toISOString().startsWith(time[1] + '.');
}

function project(data) {
  if (!isRecord(data) || data.schema !== 1 || !isObservationDate(data.observedAt) || typeof data.complete !== 'boolean'
    || !isCount(data.totalBytes) || !isCount(data.eligibleBytes) || data.eligibleBytes > data.totalBytes
    || !Array.isArray(data.rows) || data.rows.length > rows.size) return null;
  const seen = new Set();
  const projectedRows = [];
  for (const row of data.rows) {
    if (!isRecord(row)) return null;
    const { id, bytes, entries, eligibleBytes, eligible, held, complete } = row;
    const display = rows.get(id);
    if (!display || seen.has(id) || ![bytes, entries, eligibleBytes, eligible, held].every(isCount)
      || eligibleBytes > bytes || eligible > entries || held > entries || typeof complete !== 'boolean') return null;
    seen.add(id);
    const [label, policy] = display;
    projectedRows.push({ id, label, bytes, entries, eligibleBytes, eligible, held, policy, complete });
  }
  return {
    schema: 1, observedAt: data.observedAt, complete: data.complete, totalBytes: data.totalBytes,
    eligibleBytes: data.eligibleBytes, rows: projectedRows,
  };
}

function unavailable() {
  return { status: 503, body: { code: 'unavailable', error: '存储预览暂不可用。请确认当前 Core 版本支持存储预览。' } };
}

export function createStoragePreview(environment = process.env) {
  // The Obsidian launcher sets this even when Core could not be resolved. The development override is for direct startup.
  const configured = environment.FLOWDESK_WORKBENCH_CORE_ROOT ?? environment.FLOWDESK_PLUGIN_ROOT;
  const { PATH, HOME, FLOWDESK_STATE_HOME } = environment;
  const shutdown = new AbortController();
  let pending;

  async function run() {
    if (!configured || !isAbsolute(configured)) return unavailable();
    try {
      const root = await realpath(configured);
      const command = join(root, 'bin', 'flowdesk-state-clean');
      if (await realpath(command) !== command || !(await stat(command)).isFile()) return unavailable();
      await access(command, constants.X_OK);
      shutdown.signal.throwIfAborted();
      const { stdout } = await runFile(command, ['storage', '--json'], {
        cwd: root,
        env: { PATH, HOME, FLOWDESK_STATE_HOME, PYTHONDONTWRITEBYTECODE: '1' },
        encoding: 'buffer',
        timeout: timeoutMs,
        maxBuffer: maxOutputBytes,
        killSignal: 'SIGKILL',
        signal: shutdown.signal,
      });
      const text = new TextDecoder('utf-8', { fatal: true }).decode(stdout);
      const result = project(JSON.parse(text));
      return result ? { status: 200, body: result } : unavailable();
    } catch {
      return unavailable();
    }
  }

  return {
    read() {
      if (!pending) pending = run().finally(() => { pending = undefined; });
      return pending;
    },
    close() {
      shutdown.abort();
    },
  };
}
