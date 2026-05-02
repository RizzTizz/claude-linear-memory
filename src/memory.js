// Read/write Claude Code memory files and parse/serialize their YAML
// frontmatter. Only `name`, `description`, and `type` are interpreted;
// everything else passes through as raw body so we don't lose data.

import { readFileSync, writeFileSync, readdirSync, unlinkSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const FRONTMATTER_RE = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/;

export function parseFrontmatter(text) {
  const match = text.match(FRONTMATTER_RE);
  if (!match) return { fields: {}, body: text };

  const fields = {};
  for (const line of match[1].split('\n')) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/);
    if (m) fields[m[1]] = m[2].trim();
  }
  return { fields, body: match[2] };
}

export function serializeFrontmatter(fields, body) {
  const order = ['name', 'description', 'type'];
  const seen = new Set();
  const lines = [];
  for (const k of order) {
    if (k in fields) {
      lines.push(`${k}: ${fields[k]}`);
      seen.add(k);
    }
  }
  for (const [k, v] of Object.entries(fields)) {
    if (!seen.has(k)) lines.push(`${k}: ${v}`);
  }
  return `---\n${lines.join('\n')}\n---\n\n${body.replace(/^\n+/, '')}`;
}

export function listMemoryFiles(memoryDir) {
  if (!existsSync(memoryDir)) return [];
  return readdirSync(memoryDir)
    .filter((f) => f.endsWith('.md') && f !== 'MEMORY.md')
    .map((f) => join(memoryDir, f));
}

export function readMemory(path) {
  const text = readFileSync(path, 'utf8');
  return { path, ...parseFrontmatter(text) };
}

export function writeMemory(path, fields, body) {
  mkdirSync(memoryDirOf(path), { recursive: true });
  writeFileSync(path, serializeFrontmatter(fields, body));
}

function memoryDirOf(path) {
  const i = path.lastIndexOf('/');
  return i === -1 ? '.' : path.slice(0, i);
}

export function deleteMemory(path) {
  if (existsSync(path)) unlinkSync(path);
}

// Regenerate MEMORY.md from sibling memory files' frontmatter — derived state,
// never a source of truth, so it never causes sync conflicts.
export function regenIndex(memoryDir) {
  if (!existsSync(memoryDir)) return;
  const lines = [];
  for (const path of listMemoryFiles(memoryDir)) {
    const { fields } = readMemory(path);
    if (!fields.name) continue;
    const base = path.slice(memoryDir.length + 1);
    lines.push(`- [${fields.name}](${base}) — ${fields.description || ''}`);
  }
  lines.sort();
  writeFileSync(join(memoryDir, 'MEMORY.md'), lines.join('\n') + (lines.length ? '\n' : ''));
}

export function slugify(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
}
