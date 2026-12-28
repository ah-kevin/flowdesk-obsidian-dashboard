import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { parse } from 'yaml';
import { buildLibrary, projectName } from './public/knowledge-model.mjs';
import { propertyStrings, shortText, stringValue } from './vault.mjs';
import {
  knowledgeHeading,
  parseKnowledgeMarkdown,
  propertyReference,
  renderKnowledgeMarkdown,
} from './knowledge-markdown.mjs';

const folders = new Map([
  ['Docs', 'doc'],
  ['Plans', 'plan'],
  ['Research', 'research'],
  ['Projects', 'project'],
]);
const maxNoteBytes = 2 * 1024 * 1024;
const batchSize = 12;
const invalidPathCharacter = /[#\\\u0000-\u001f\u007f]/u;
const externalTarget = /^(?:[a-z][a-z\d+.-]*:|\/\/)/iu;
const relationships = ['sources', 'related', 'supersedes', 'superseded_by'];

function validComponent(part) {
  return part && !part.startsWith('.') && !invalidPathCharacter.test(part);
}

function kindFor(path) {
  if (typeof path !== 'string' || !path.endsWith('.md')) return undefined;
  const parts = path.split('/');
  if (parts.length > 2 && parts[0] === 'Notes' && parts.every(validComponent)) return folders.get(parts[1]);
}

async function scanFolder(vault, folder) {
  const directories = [folder];
  const paths = [];
  let unreadable = 0;
  let available = false;
  for (const current of directories) {
    const directory = join(vault, current);
    try {
      if ((await realpath(directory)) !== directory) throw new Error('Non-canonical knowledge directory');
      const entries = await readdir(directory, { withFileTypes: true });
      available = true;
      for (const entry of entries) {
        if (!validComponent(entry.name)) continue;
        const path = current + '/' + entry.name;
        if (entry.isDirectory()) directories.push(path);
        else if (entry.isFile() && kindFor(path)) paths.push(path);
        else if (entry.isSymbolicLink() || kindFor(path)) unreadable++;
      }
    } catch {
      unreadable++;
    }
  }
  return { paths, unreadable, available };
}

function decodeNote(buffer) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  if (text.includes('\u0000')) throw new Error('Invalid knowledge note');
  if (!/^---\r?\n/u.test(text)) return { metadata: {}, body: text };
  const frontmatter = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/u.exec(text);
  if (!frontmatter) throw new Error('Incomplete knowledge frontmatter');
  const metadata = parse(frontmatter[1] ?? '', { maxAliasCount: 25, logLevel: 'error' }) ?? {};
  if (Object.getPrototypeOf(metadata) !== Object.prototype) throw new Error('Invalid knowledge frontmatter');
  return { metadata, body: text.slice(frontmatter[0].length), headerLines: frontmatter[0].split('\n').length - 1 };
}

async function checkedNotePath(vault, path) {
  const filePath = join(vault, path);
  if ((await realpath(filePath)) !== filePath) throw new Error('Non-canonical knowledge note');
  const stats = await lstat(filePath);
  if (!stats.isFile() || stats.size > maxNoteBytes) throw new Error('Unsupported knowledge note');
  return { filePath, stats };
}

function sameVersion(first, second) {
  return (
    first.dev === second.dev &&
    first.ino === second.ino &&
    first.size === second.size &&
    first.mtimeMs === second.mtimeMs &&
    first.ctimeMs === second.ctimeMs
  );
}

async function readNote(vault, path, checked) {
  const { filePath, stats } = checked ?? await checkedNotePath(vault, path);
  const file = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await file.stat();
    if (!opened.isFile() || !sameVersion(stats, opened)) throw new Error('Knowledge note changed');
    const bytes = Buffer.alloc(stats.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error('Knowledge note changed');
      offset += bytesRead;
    }
    const current = await checkedNotePath(vault, path);
    if (!sameVersion(stats, current.stats)) throw new Error('Knowledge note changed');
    return {
      ...decodeNote(bytes),
      revision: createHash('sha256').update(bytes).digest('hex'),
      mtime: stats.mtimeMs,
    };
  } finally {
    await file.close();
  }
}

function projectNames(metadata) {
  return [
    ...new Set(
      propertyStrings([metadata.projects, metadata.project])
        .map((value) => {
          const link = /\[\[([^\]|#]+)/u.exec(value);
          return posix
            .basename((link?.[1] ?? value).trim(), '.md')
            .trim()
            .normalize('NFC');
        })
        .filter(Boolean)
    ),
  ];
}

// Count declarations before resolving links: missing and external sources still count.
function declaredSources(value) {
  if (value == null) return 0;
  const entries = Array.isArray(value) ? value : [value];
  return entries.every(entry => typeof entry === 'string' && entry.trim()) ? entries.length : null;
}

function noteRecord(path, { metadata, mtime, revision }, parsed) {
  const title = stringValue(metadata.title) || posix.basename(path, '.md');
  const kind = kindFor(path);
  const tags = [
    ...new Set(
      [...propertyStrings(metadata.tags).flatMap((value) => value.split(/[\s,]+/u)), ...parsed.tags]
        .map((tag) => tag.replace(/^#/u, ''))
        .filter(Boolean)
    ),
  ];
  const archived = String(metadata.archived).trim().toLowerCase() === 'true';
  const status = archived ? 'archived' : stringValue(metadata.status) || '';
  const historical =
    archived ||
    /^(archived|superseded)$/iu.test(status) ||
    /(?:^|\/)archive\//iu.test(path) ||
    tags.some((tag) => tag.toLowerCase() === 'archived');
  const reviewReason =
    metadata.review_state === 'needs_review' ? propertyStrings(metadata.review_reason).join(' · ') : '';
  const verifiedAt = stringValue(metadata.verified_at);
  const reviewed = stringValue(metadata.reviewed);
  const aliases = propertyStrings([metadata.aliases, metadata.alias]);
  return {
    path,
    title,
    kind,
    status,
    mtime,
    revision,
    historical,
    tags,
    projects: projectNames(metadata),
    pinned: metadata.pinned === true,
    sourceCount: declaredSources(metadata.sources),
    topic: kind === 'doc' && (metadata.type === 'wiki-topic' || metadata.wiki_topic === true),
    summary:
      shortText(stringValue(metadata.summary) || stringValue(metadata.description) || parsed.summary, 200) ||
      '',
    ...(aliases.length && { aliases }),
    ...(reviewed && { reviewed }),
    ...(reviewReason && { reviewReason }),
    ...(verifiedAt && { verifiedAt }),
  };
}

function filenameKey(path) {
  return path.normalize('NFC');
}

function makeLinkIndex(entries) {
  const byPath = new Map();
  const byName = new Map();
  for (const entry of entries) {
    const key = filenameKey(entry.document.path);
    const name = posix.basename(key);
    byPath.set(key, entry);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(entry);
  }
  return { byPath, byName };
}

function decodeReference(text, wiki) {
  try {
    return decodeURIComponent(text);
  } catch {
    return wiki ? text : null;
  }
}

function resolveEntry(target, wiki, source, index) {
  if (!target) return index.byPath.get(filenameKey(source));
  const path = filenameKey(wiki && !target.endsWith('.md') ? target + '.md' : target);
  if (!path.endsWith('.md')) return undefined;
  if (path.startsWith('Notes/')) return kindFor(path) ? index.byPath.get(path) : undefined;
  const nearby = posix.join(posix.dirname(source), path);
  const explicit = !wiki || path.startsWith('./') || path.startsWith('../');
  if (explicit) return kindFor(nearby) ? index.byPath.get(filenameKey(nearby)) : undefined;
  const names = index.byName.get(posix.basename(path)) || [];
  const matches = names.filter((entry) => filenameKey(entry.document.path).endsWith('/' + path));
  return matches.length === 1 ? matches[0] : undefined;
}

function resolveReference(ref, source, index, currentHeadings) {
  const raw = stringValue(ref.target);
  if (!raw || externalTarget.test(raw)) return null;
  const separator = raw.indexOf('#');
  const target = decodeReference(separator === -1 ? raw : raw.slice(0, separator), ref.wiki);
  const heading = separator === -1 ? '' : decodeReference(raw.slice(separator + 1), ref.wiki)?.trim();
  if (
    target === null ||
    heading === undefined ||
    target.startsWith('/') ||
    target.startsWith('~') ||
    externalTarget.test(target) ||
    invalidPathCharacter.test(target) ||
    (!target && !heading) ||
    target.split('/').some((part) => part.startsWith('.') && part !== '.' && part !== '..') ||
    heading.startsWith('^')
  )
    return null;
  const entry = resolveEntry(target, ref.wiki, source, index);
  if (!entry) return null;
  const { path } = entry.document;
  const headings = path === source && currentHeadings ? currentHeadings : entry.headings;
  return heading && !knowledgeHeading(headings, heading)
    ? null
    : { path, heading, historical: entry.document.historical };
}

// Only paths already in the knowledge index can become links. Classifying a
// reference must never probe another folder or reveal a machine-local pathname.
function unresolvedFinding(ref, field, source, index, complete) {
  const raw = ref.target;
  const split = raw.indexOf('#');
  const file = decodeReference(split < 0 ? raw : raw.slice(0, split), ref.wiki);
  const heading = split < 0 ? '' : decodeReference(raw.slice(split + 1), ref.wiki)?.trim();
  const dependency = field && field !== 'related';
  const unknown = (reason, target) => ({ kind: 'unverified', reason, ...(target && { target }) });
  if (file === null || heading === undefined) return unknown('链接编码无法识别，请查看原文');
  if (file.startsWith('/') || file.startsWith('~') || invalidPathCharacter.test(file) ||
      externalTarget.test(file) || /[\\\u0000-\u001f\u007f]/u.test(heading)) {
    return unknown(ref.line ? '本机路径仅能在原文核实，见第 ' + ref.line + ' 行附近' : '本机路径不在知识目录内，请在原文核实');
  }
  if (file && !file.endsWith('.md') && (!ref.wiki || /\.[a-z\d]+$/iu.test(file)) && !dependency) return;
  const explicit = !ref.wiki || /^(?:Notes\/|\.\.?\/)/u.test(file);
  const refPath = file && ref.wiki && !file.endsWith('.md') ? file + '.md' : file;
  const destination = !file ? source : file.startsWith('Notes/') ? refPath
    : explicit ? posix.join(posix.dirname(source), refPath) : refPath;
  if (file && ((explicit && !kindFor(destination)) || (!explicit && file.includes('/') &&
      ![...folders.keys()].some(folder => file.startsWith(folder + '/'))))) {
    // Task, Case, archive/event and dashboard links are useful context. They
    // are not Wiki destinations, even when they occur in a related property.
    return dependency ? unknown('依据或替代关系超出知识目录，请在原文核实') : undefined;
  }
  const entry = resolveEntry(file, ref.wiki, source, index);
  const label = entry?.document.path ?? destination;
  const safe = label && !label.includes('..') && !label.startsWith('.') && !/\s[\/~]/u.test(label)
    && !/(?:^|[\s:=（(])[/~]|file:\/|\\/iu.test(heading);
  const target = safe ? (label + (heading ? '#' + heading : '')).slice(0, 360) : undefined;
  if (heading?.startsWith('^')) return unknown('块引用需在原文核实', target);
  if (entry && heading) {
    const matches = entry.headings.filter(h => knowledgeHeading([h], heading));
    if (matches.length > 1) return unknown('同名章节或锚点不唯一', target);
    return { kind: 'reference', reason: '目标文档中找不到对应章节或锚点', target };
  }
  if (!explicit) return unknown('短链接无法在知识目录中唯一定位', target);
  if (!complete) return unknown('目录读取不完整，暂不能判断目标是否存在', target);
  return { kind: 'reference', reason: '知识目录中找不到目标文档', target };
}

function projectedReferences(entry, index, complete) {
  const { document, references, relationRefs, reviewState } = entry;
  const { path } = document;
  const links = new Set();
  const bodyLinks = new Set();
  const findings = new Map();
  function report(key, finding) {
    if (!finding || document.historical) return;
    if (!findings.has(key) || finding.kind === 'reference') findings.set(key, finding);
  }
  if (reviewState === 'needs_review') report('flag', {
    kind: 'review', reason: document.reviewReason || '已标记待核对',
  });
  function resolve(ref, field, fromBody = false) {
    if (!ref.target || externalTarget.test(ref.target)) return [];
    const result = resolveReference(ref, path, index);
    if (!result) {
      report('ref:' + ref.target, unresolvedFinding(ref, field, path, index, complete));
      return [];
    }
    const reference = result.heading ? result.path + '#' + result.heading : result.path;
    if (field === 'sources' || field === 'supersedes' || field === 'superseded_by') {
      let reason;
      if (result.path === path) reason = '依据或替代关系指向自身';
      else if (field === 'sources' && result.historical) reason = '引用了历史依据';
      else if (field === 'superseded_by' || (field === 'supersedes' && !result.historical))
        reason = '被替代资料仍在普通视图中';
      if (reason) report(field + ':' + reference, { kind: 'reference', reason, target: reference });
    }
    links.add(reference);
    // Only card-related links need provenance: ordinary document links already
    // have explicit relation fields and project properties point to cards.
    if (fromBody && (document.kind === 'project' || result.path.startsWith('Notes/Projects/'))) {
      bodyLinks.add(reference);
    }
    return [reference];
  }
  const relations = Object.fromEntries(
    relationRefs.map(([field, refs]) => [field, [...new Set(refs.flatMap((ref) => resolve(ref, field)))]])
  );
  for (const ref of references) resolve(ref, undefined, true);
  for (const ref of entry.projectRefs) resolve(ref);
  const details = [...findings.values()];
  const warnings = [...new Set(details.filter(f => f.kind !== 'unverified').map(f => f.reason))];
  return { ...document, ...relations, links: [...links], warnings, findings: details,
    ...(bodyLinks.size && { bodyLinks: [...bodyLinks] }) };
}

// Project relationships are explicit frontmatter only. Never infer members from body links.
function projectMetadata(note, document, parsed) {
  const { metadata } = note;
  const activeProject = document.kind === 'project' && metadata.type === 'project' && !document.historical
    && !metadata.archived && !metadata.superseded && (metadata.status === undefined || metadata.status === 'active')
    && !propertyStrings(metadata.tags).some(tag => /^#?archive(d)?$/iu.test(tag));
  if (!activeProject) return {};
  const roles = propertyStrings(metadata.roles).filter(role => ['workspace', 'product', 'engineering'].includes(role));
  const relations = {};
  for (const key of ['components', 'reference_projects', 'shared_rules']) {
    const values = metadata[key];
    if (values === undefined || (Array.isArray(values) && !values.length)) continue;
    const valid = Array.isArray(values) && values.every(v => typeof v === 'string')
      && (key !== 'shared_rules' || values.length <= 32);
    relations[key] = valid ? values : [];
  }
  // Cache only resolvable source anchors. No rule text or personal memory is sent to the views.
  const anchors = new Set();
  if (parsed.headings.some(h => h.text === 'Constraints' && h.level === 2)) {
    const lines = note.body.split(/\r?\n/u);
    const titles = parsed.tokens.filter(token => token.type === 'heading_open');
    for (const [index, token] of titles.entries()) {
      const heading = parsed.headings[index];
      if (!ruleHeading(parsed.headings, heading.text)) continue;
      const raw = lines[token.map[0]].replace(/^ {0,3}#{1,6}[ \t]+/u, '').replace(/[ \t]+#+[ \t]*$/u, '');
      const next = titles.slice(index + 1).find(other => Number(other.tag.slice(1)) <= heading.level);
      const content = lines.slice(token.map[1], next?.map[0]).join('\n').trim();
      if (raw === heading.text && content && !content.includes('（此段落由自动沉淀填充')) anchors.add(heading.text);
    }
  }
  return { activeProject, anchors, roles: [...new Set(roles)], relations: Object.keys(relations).length ? relations : undefined };
}

function ruleHeading(headings, anchor) {
  const sections = headings.filter(h => h.level === 2 && h.text === 'Constraints');
  const resolved = knowledgeHeading(headings, anchor);
  if (sections.length !== 1 || !resolved || resolved.text !== anchor) return;
  const start = headings.indexOf(sections[0]);
  const index = headings.indexOf(resolved);
  if (index < start || headings.slice(start + 1, index + 1).some(h => h.level <= 2)) return;
  return resolved;
}

function projectScopes(entries, library) {
  const cards = entries.filter(entry => entry.document.kind === 'project');
  const paths = new Map();
  for (const card of cards) {
    const key = filenameKey(card.document.path).toLowerCase();
    paths.set(key, paths.has(key) ? null : card);
  }
  const scopes = [];
  for (const { document, relations, roles = [] } of cards) {
    const name = projectName(document);
    if (library.projects.get(name)?.card?.path !== document.path || (!relations && !roles.length)) continue;
    if (!paths.get(filenameKey(document.path).toLowerCase())) {
      scopes.push({ name, roles: [], members: [], references: [], rules: [], warnings: ['当前项目卡有歧义'] });
      continue;
    }
    const scope = { name, roles, members: [], references: [], rules: [], warnings: [] };
    for (const [field, values] of Object.entries(relations ?? {})) {
      if (!values.length) scope.warnings.push(field + ' 需要有效的链接列表');
      const rule = field === 'shared_rules';
      for (const raw of new Set(values)) {
        const match = /^\[\[Notes\/Projects\/([^#|/\\\[\]\x00-\x1f]+)(?:#([^#|\[\]\x00-\x1f]+))?\]\]$/u.exec(raw);
        if (!match || Boolean(match[2]) !== rule || match[1].trim() !== match[1] || /^\.|\.md$/iu.test(match[1])
          || (rule && (match[2].trim() !== match[2] || match[2].length > 240))) {
          scope.warnings.push(field + ' 项目链接格式无效');
          continue;
        }
        const target = match[1].normalize('NFC');
        const path = 'Notes/Projects/' + target + '.md';
        const entry = paths.get(path.toLowerCase());
        const prefix = target + (rule ? '#' + match[2] : '') + ' · ';
        if (name === target) scope.warnings.push(prefix + '不能引用自身');
        else if (entry === null) scope.warnings.push(prefix + '项目卡有歧义');
        else if (!entry || filenameKey(entry.document.path) !== path) scope.warnings.push(prefix + '项目卡不存在或不可读');
        else if (!entry.activeProject)
          scope.warnings.push(prefix + '项目已停用');
        else if (library.projects.get(target)?.card?.path !== entry.document.path)
          scope.warnings.push(prefix + '项目卡有歧义');
        else if (rule) {
          if (!entry.anchors.has(match[2])) scope.warnings.push(prefix + '需唯一的 Constraints 二级标题或其下唯一子标题，且内容非空');
          else scope.rules.push(entry.document.path + '#' + match[2]);
        } else if (field === 'components') scope.members.push(target);
        else if (scope.members.includes(target)) {
          scope.members = scope.members.filter(member => member !== target);
          scope.warnings.push(prefix + '成员和参考项目冲突，两项均已排除');
        } else scope.references.push(target);
      }
    }
    for (const key of ['members', 'references', 'rules', 'warnings']) scope[key] = [...new Set(scope[key])];
    scopes.push(scope);
  }
  return scopes;
}

export function createKnowledgeHealthReader() {
  let previous;
  return async vault => {
    const catalog = await readKnowledgeIndex(vault, previous?.vault === vault ? previous.index : undefined);
    previous = {vault, index: catalog.index};
    const library = buildLibrary(catalog.documents);
    return {
      source: catalog.source,
      portfolios: catalog.documents.flatMap(doc => doc.portfolio ?? []),
      documents: library.current.map(note => ({
        path: note.path, projects: library.members(note), findings: note.findings, sourceCount: note.sourceCount,
      })),
    };
  };
}

// Reuse parsed entries with the same file identity, resolving links against the fresh index.
export async function readKnowledgeIndex(vault, previous) {
  const scans = await Promise.all([...folders.keys()].map((folder) => scanFolder(vault, 'Notes/' + folder)));
  const paths = new Map();
  let unreadable = scans.reduce((total, scan) => total + scan.unreadable, 0);
  for (const path of scans.flatMap((scan) => scan.paths)) {
    const key = filenameKey(path);
    if (paths.has(key)) {
      unreadable++;
      paths.set(key, null);
    } else paths.set(key, path);
  }
  const candidates = [...paths.values()].filter(Boolean);
  const entries = [];
  for (let offset = 0; offset < candidates.length; offset += batchSize) {
    const notes = await Promise.allSettled(
      candidates.slice(offset, offset + batchSize).map(async (path) => {
        const checked = await checkedNotePath(vault, path);
        const cached = previous?.byPath.get(filenameKey(path));
        if (cached && cached.document.path === path && sameVersion(cached.stats, checked.stats)) return cached;
        const note = await readNote(vault, path, checked);
        const parsed = parseKnowledgeMarkdown(note.body);
        const document = noteRecord(path, note, parsed);
        const projects = propertyStrings([note.metadata.project, note.metadata.projects])
          .filter((value) => value.trim().startsWith('[['))
          .flatMap(propertyReference);
        const relationRefs = relationships.map((field) => [
          field,
          propertyStrings(note.metadata[field]).flatMap(propertyReference),
        ]);
        return {
          document,
          ...projectMetadata(note, document, parsed),
          stats: checked.stats,
          headings: parsed.headings,
          references: parsed.references.map(ref => ref.line
            ? { ...ref, line: ref.line + (note.headerLines ?? 0) } : ref),
          projectRefs: projects,
          relationRefs,
          reviewState: note.metadata.review_state,
        };
      })
    );
    for (const note of notes) {
      if (note.status === 'fulfilled') entries.push(note.value);
      else unreadable++;
    }
  }
  const index = makeLinkIndex(entries);
  const documents = entries
    .map((entry) => projectedReferences(entry, index, unreadable === 0))
    .sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path, 'zh-CN'));
  const source = {
    status: !scans.some((scan) => scan.available) ? 'unavailable' : unreadable ? 'degraded' : 'ok',
    at: new Date().toISOString(),
    ...(unreadable && { detail: `有 ${unreadable} 项知识笔记或目录无法读取。` }),
  };
  if (entries.some(entry => entry.relations || entry.roles?.length)) {
    const library = buildLibrary(documents);
    for (const scope of projectScopes(entries, library)) library.projects.get(scope.name).card.portfolio = scope;
  }
  return { documents, source, index };
}

export async function readKnowledgeNote(vault, path, catalog) {
  if (!kindFor(path)) return null;
  const entry = catalog.index.byPath.get(filenameKey(path));
  if (!entry) return null;
  const registeredPath = entry.document.path;
  try {
    const note = await readNote(vault, registeredPath);
    const parsed = parseKnowledgeMarkdown(note.body);
    const resolve = (ref) => resolveReference(ref, registeredPath, catalog.index, parsed.headings);
    return {
      path: registeredPath,
      revision: note.revision,
      title: noteRecord(registeredPath, note, parsed).title,
      html: renderKnowledgeMarkdown(parsed.tokens, resolve),
      headings: parsed.headings,
    };
  } catch {
    return null;
  }
}
