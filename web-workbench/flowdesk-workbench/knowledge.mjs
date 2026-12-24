import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { parse } from 'yaml';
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
  return { metadata, body: text.slice(frontmatter[0].length) };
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

async function readNote(vault, path) {
  const { filePath, stats } = await checkedNotePath(vault, path);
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

function projectedReferences(entry, index) {
  const { document, references, relationRefs, reviewState } = entry;
  const { path } = document;
  const links = new Set();
  const warnings = new Set();
  const unresolved = new Set();
  if (reviewState === 'needs_review') warnings.add('已标记待核对');
  function resolve(ref, field) {
    if (!ref.target || externalTarget.test(ref.target)) return [];
    const result = resolveReference(ref, path, index);
    if (!result) {
      const target = ref.target.split('#', 1)[0];
      // Only the four knowledge folders are indexed. Other links are not necessarily broken.
      if (!field && /^(?:Tasks\/|Notes\/(?!Projects\/|Docs\/|Plans\/|Research\/))/iu.test(target)) return [];
      const noteLink = /\.md$/iu.test(target) || (ref.wiki && !/\.[a-z\d]+$/iu.test(target));
      if (field || noteLink || target === '') unresolved.add(ref.target);
      return [];
    }
    if (field === 'sources' || field === 'supersedes' || field === 'superseded_by') {
      if (result.path === path) warnings.add('依据或替代关系指向自身');
      else if (field === 'sources' && result.historical) warnings.add('引用了历史依据');
      else if (field === 'superseded_by' || (field === 'supersedes' && !result.historical))
        warnings.add('被替代资料仍在普通视图中');
    }
    const reference = result.heading ? result.path + '#' + result.heading : result.path;
    links.add(reference);
    return [reference];
  }
  const relations = Object.fromEntries(
    relationRefs.map(([field, refs]) => [field, [...new Set(refs.flatMap((ref) => resolve(ref, field)))]])
  );
  for (const ref of references) resolve(ref);
  if (unresolved.size) warnings.add(`有 ${unresolved.size} 条知识引用无法解析`);
  return { ...document, ...relations, links: [...links], warnings: document.historical ? [] : [...warnings] };
}

export async function readKnowledgeIndex(vault) {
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
        const note = await readNote(vault, path);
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
          headings: parsed.headings,
          references: [...parsed.references, ...projects],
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
    .map((entry) => projectedReferences(entry, index))
    .sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path, 'zh-CN'));
  const source = {
    status: !scans.some((scan) => scan.available) ? 'unavailable' : unreadable ? 'degraded' : 'ok',
    at: new Date().toISOString(),
    ...(unreadable && { detail: `有 ${unreadable} 项知识笔记或目录无法读取。` }),
  };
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
