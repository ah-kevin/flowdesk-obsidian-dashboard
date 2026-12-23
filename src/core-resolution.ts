import {accessSync, constants, lstatSync, readFileSync, readdirSync, realpathSync, statSync} from "fs";
import * as path from "path";

export type CoreMode = "installed" | "fixed";
export interface CoreResolution {
  root: string;
  version: string;
  source: "fixed" | "claude-installed" | "codex-cache";
  notices: string[];
}

type CoreCandidate = Pick<CoreResolution, "root" | "version">;
type PluginManifest = { name?: unknown; version?: unknown };
type ClaudeRegistration = { scope?: unknown; projectPath?: unknown; installPath?: unknown; version?: unknown };
const producerNames = ["flowdesk-execution-snapshot", "flowdesk-work-case-snapshot"];
const producerImplementations = ["flowdesk_execution_snapshot.py", "flowdesk_work_case_snapshot.py"];
const manifestPaths = [".claude-plugin/plugin.json", ".codex-plugin/plugin.json"];
const compatibleMajor = "2";

function compatibleVersion(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() && value.startsWith(`${compatibleMajor}.`)
    && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value);
}

function compareVersions(left: string, right: string): number {
  const rightComponents = right.split(".");
  for (const [index, digits] of left.split(".").entries()) {
    const other = rightComponents[index];
    if (digits.length !== other.length) return digits.length - other.length;
    if (digits !== other) return digits < other ? -1 : 1;
  }
  return 0;
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function readManifest(file: string): PluginManifest {
  const manifest = readJson(file);
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw Error("Core 插件清单无效");
  }
  return manifest;
}

function checkedPath(root: string, relative: string): string {
  const file = path.join(root, relative);
  if (realpathSync(file) !== file) throw Error("Core 来源包含重定向路径");
  return file;
}

function checkedFile(root: string, relative: string, mode = constants.R_OK): string {
  const file = checkedPath(root, relative);
  const stats = statSync(file);
  if (!stats.isFile() || stats.size === 0) throw Error("Core 文件缺失或无效");
  accessSync(file, mode);
  return file;
}

function validateFixed(root: string): CoreCandidate {
  const canonical = realpathSync(root);
  for (const name of producerNames) accessSync(path.join(canonical, "bin", name), constants.X_OK);
  const manifests = manifestPaths.flatMap(relative => {
    try { return [readManifest(path.join(canonical, relative))]; }
    catch { return []; }
  });
  if (new Set(manifests.map(manifest => manifest.version)).size > 1) throw Error("Core 的版本声明不一致");
  return {root: canonical, version: typeof manifests[0]?.version === "string" ? manifests[0].version : "未记录"};
}

function validateCandidate(root: string, source: "claude-installed" | "codex-cache"): CoreCandidate {
  const canonical = realpathSync(root);
  for (const name of producerNames) checkedFile(canonical, path.join("bin", name), constants.R_OK | constants.X_OK);
  if (source === "codex-cache") {
    for (const name of producerImplementations) checkedFile(canonical, path.join("lib", name));
  }
  const manifests = manifestPaths.flatMap(relative => {
    if (source === "claude-installed" && !lstatSync(path.join(canonical, relative), {throwIfNoEntry: false})) return [];
    return [readManifest(checkedFile(canonical, relative))];
  });
  const version = manifests[0]?.version;
  if (!compatibleVersion(version) || manifests.some(manifest => manifest.name !== "flow-desk" || manifest.version !== version)) {
    throw Error(`Core 名称或稳定版本无法确认（自动模式支持 ${compatibleMajor}.x）`);
  }
  return {root: canonical, version};
}

function isRegistration(value: unknown): value is ClaudeRegistration {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function claudeRegistrations(home: string): ClaudeRegistration[] {
  const registry = readJson(checkedFile(home, ".claude/plugins/installed_plugins.json"));
  if (registry && typeof registry === "object" && "plugins" in registry) {
    const plugins = registry.plugins;
    const key = "flow-desk@flowdesk-marketplace";
    if (plugins && typeof plugins === "object" && key in plugins && Array.isArray(plugins[key])) {
      return plugins[key].filter(isRegistration);
    }
  }
  throw Error("没有 FlowDesk 安装登记");
}

function readClaudeCandidate(rows: ClaudeRegistration[]): CoreCandidate {
  const paths = new Map<string, ClaudeRegistration[]>();
  for (const row of rows) {
    if (typeof row.installPath !== "string" || !path.isAbsolute(row.installPath)) throw Error("安装登记路径无效");
    const root = realpathSync(row.installPath);
    const previous = paths.get(root) ?? [];
    previous.push(row);
    paths.set(root, previous);
  }
  if (paths.size !== 1) throw Error("存在多个适用的 Core 安装");
  const [root, registrations] = [...paths][0];
  const candidate = validateCandidate(root, "claude-installed");
  if (registrations.some(row => row.version && row.version !== candidate.version)) {
    throw Error("安装登记与 Core 版本不一致");
  }
  return candidate;
}

function findCodexCandidate(home: string, minimumVersion?: string): CoreCandidate | undefined {
  try {
    const cache = checkedPath(home, ".codex/plugins/cache/flowdesk-marketplace/flow-desk");
    const versions = readdirSync(cache, {withFileTypes: true})
      .filter(entry => entry.isDirectory() && compatibleVersion(entry.name))
      .map(entry => entry.name)
      .filter(version => !minimumVersion || compareVersions(version, minimumVersion) > 0)
      .sort((a, b) => compareVersions(b, a));
    for (const version of versions) {
      try {
        const found = validateCandidate(checkedPath(cache, version), "codex-cache");
        if (found.version === version) return found;
      } catch { /* Ignore invalid entries within the default cache. */ }
    }
  } catch { /* The default cache may be absent. */ }
  return undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Resolve the producer on every explicit refresh. */
export function resolveCore(options: {mode: CoreMode; fixedPath: string; home: string; workingDirectory?: string}): CoreResolution {
  if (options.mode === "fixed") {
    if (!options.fixedPath) throw Error("固定 Core 路径为空，请打开设置填写路径。");
    try { return {...validateFixed(options.fixedPath), source: "fixed", notices: []}; }
    catch (error) { throw Error(`固定 Core 路径无效：${options.fixedPath}；${errorMessage(error)}。请打开设置检查。`); }
  }

  const home = realpathSync(options.home);
  const notices: string[] = [];
  let rows: ClaudeRegistration[] = [];
  try { rows = claudeRegistrations(home); }
  catch (error) { notices.push(`Claude 安装登记不可用：${errorMessage(error)}`); }

  const workingDirectory = options.workingDirectory ? path.resolve(options.workingDirectory) : undefined;
  const scoped = rows.filter(row => (row.scope === "project" || row.scope === "local")
    && typeof row.projectPath === "string" && path.resolve(row.projectPath) === workingDirectory);
  const applicable = scoped.length ? scoped : rows.filter(row => row.scope === "user");
  let claude: CoreCandidate | undefined;
  if (applicable.length) {
    try { claude = readClaudeCandidate(applicable); }
    catch (error) {
      if (applicable.length > 1) throw Error(`适用的 Claude Core 安装无法唯一确认：${errorMessage(error)}。请在设置中选择固定路径。`);
      if (scoped.length) throw Error(`当前工程的 Claude Core 安装不可用：${errorMessage(error)}。请在设置中选择固定路径。`);
      notices.push(`Claude 安装登记不可用：${errorMessage(error)}`);
    }
  } else if (!notices.length) {
    notices.push("没有适用的 Claude Core 安装登记。");
  }
  if (claude && scoped.length) return {...claude, source: "claude-installed", notices};

  const codex = findCodexCandidate(home, claude?.version);
  if (codex) {
    if (claude) notices.push(`Claude 安装登记为 ${claude.version}，Dashboard 选用较新的稳定版本。`);
    notices.push("此处显示 Dashboard 使用的 Codex 缓存候选。宿主实际加载的版本请在对应宿主核对。");
    return {...codex, source: "codex-cache", notices};
  }
  if (claude) return {...claude, source: "claude-installed", notices};
  throw Error(`未找到有效 Core。${notices.join(" ")} Codex 默认缓存没有完整的兼容稳定版本。请打开设置选择固定路径。`);
}
