// Two-way sync between a project's memory dir and a Linear project.
// - pull: GraphQL list issues → write/update local files → regen MEMORY.md
// - push: diff local files vs last-synced state → upsert/archive issues
//
// Issue ↔ memory mapping is persisted at
//   ~/.claude/plugins/claude-linear-memory/state/<encoded-cwd>.json
// keyed by memory filename basename. We never put filenames inside Linear
// issues — Linear stores the source of truth (title, description), the local
// state file just remembers which issue corresponds to which file.

import { join, basename } from 'node:path';
import {
  readAuth,
  readProjects,
  readState,
  writeState,
  memoryDirForCwd,
} from './config.js';
import {
  listIssues,
  createIssue,
  updateIssue,
  archiveIssue,
  ensureLabel,
} from './linear.js';
import {
  listMemoryFiles,
  readMemory,
  writeMemory,
  deleteMemory,
  regenIndex,
  slugify,
} from './memory.js';

const TYPE_COLORS = {
  user: '#5e6ad2',
  feedback: '#f2c94c',
  project: '#26b5ce',
  reference: '#95a2b3',
};

// Embed frontmatter in a yaml-fenced code block at the top of the issue
// description. Linear preserves content inside fences verbatim, so frontmatter
// round-trips losslessly. The body below the fence is regular markdown — Linear
// may still mutate it on save (autolinks, bullet style, etc.), which is a
// Linear-side limitation we accept and document.
function bodyForIssue(fields, body) {
  const fm = ['name', 'description', 'type']
    .filter((k) => fields[k] != null && fields[k] !== '')
    .map((k) => `${k}: ${fields[k]}`)
    .join('\n');
  return '```yaml\n' + fm + '\n```\n\n' + body.replace(/^\n+/, '');
}

function fileFromIssue(issue) {
  const desc = issue.description || '';
  const fenceRe = /```yaml\s*\n([\s\S]*?)\n```\s*\n*/;
  const m = desc.match(fenceRe);
  const fields = {};
  let body = desc;
  if (m) {
    for (const line of m[1].split('\n')) {
      const mm = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/);
      if (mm) fields[mm[1]] = mm[2].trim();
    }
    body = desc.slice(m.index + m[0].length);
  }
  // Linear's title and type-label are the canonical source for name and type —
  // override whatever the fence said in case the user edited them in Linear's UI.
  fields.name = issue.title;
  const labels = issue.labels?.nodes || [];
  const typeLabel = labels.find((l) => l.name.startsWith('type:'));
  if (typeLabel) fields.type = typeLabel.name.slice('type:'.length);
  return { fields, body };
}

async function ensureTypeLabels(token, teamId) {
  const out = {};
  for (const [type, color] of Object.entries(TYPE_COLORS)) {
    out[type] = await ensureLabel(token, teamId, `type:${type}`, color);
  }
  // The umbrella label so users can filter "everything from claude-memory".
  out['_root'] = await ensureLabel(token, teamId, 'claude-memory', '#aaaaaa');
  return out;
}

function projectBindingFor(cwd) {
  const projects = readProjects();
  const binding = projects[cwd];
  if (!binding) {
    throw new Error(
      `No Linear project bound to ${cwd}. Run \`claude-linear-memory init\` from this project first.`,
    );
  }
  return binding;
}

export async function pull(cwd) {
  const auth = readAuth();
  if (!auth) return; // Not initialized — silent no-op so SessionStart hooks don't fail.
  const binding = readProjects()[cwd];
  if (!binding) return;

  const memoryDir = memoryDirForCwd(cwd);
  const issues = await listIssues(auth.access_token, binding.projectId);

  const state = readState(cwd);
  const newIssueMap = {};

  for (const issue of issues) {
    const { fields, body } = fileFromIssue(issue);
    const filename = state.issues
      ? Object.keys(state.issues).find((f) => state.issues[f].issueId === issue.id)
      : null;
    const targetName = filename || `${slugify(fields.name)}.md`;
    writeMemory(join(memoryDir, targetName), fields, body);
    newIssueMap[targetName] = { issueId: issue.id, updatedAt: issue.updatedAt };
  }

  state.issues = newIssueMap;
  writeState(cwd, state);
  regenIndex(memoryDir);
}

export async function push(cwd) {
  const auth = readAuth();
  if (!auth) return;
  const binding = readProjects()[cwd];
  if (!binding) return;

  const memoryDir = memoryDirForCwd(cwd);
  const labels = await ensureTypeLabels(auth.access_token, binding.teamId);
  const state = readState(cwd);
  state.issues ||= {};

  const existingFiles = new Set();
  for (const path of listMemoryFiles(memoryDir)) {
    const file = basename(path);
    existingFiles.add(file);
    const { fields, body } = readMemory(path);
    if (!fields.name) continue;

    const labelIds = [labels._root.id];
    const typeLabel = labels[fields.type];
    if (typeLabel) labelIds.push(typeLabel.id);

    const description = bodyForIssue(fields, body);
    const known = state.issues[file];

    if (known) {
      await updateIssue(auth.access_token, known.issueId, {
        title: fields.name,
        description,
        labelIds,
      });
    } else {
      const created = await createIssue(auth.access_token, {
        teamId: binding.teamId,
        projectId: binding.projectId,
        title: fields.name,
        description,
        labelIds,
      });
      state.issues[file] = { issueId: created.id };
    }
  }

  // Archive issues whose local file was deleted.
  for (const file of Object.keys(state.issues)) {
    if (!existingFiles.has(file)) {
      await archiveIssue(auth.access_token, state.issues[file].issueId);
      delete state.issues[file];
    }
  }

  writeState(cwd, state);
  regenIndex(memoryDir);
}
