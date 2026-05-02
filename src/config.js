import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';

const CONFIG_DIR = join(homedir(), '.claude', 'plugins', 'claude-linear-memory');
const AUTH_FILE = join(CONFIG_DIR, 'auth.json');
const PROJECTS_FILE = join(CONFIG_DIR, 'projects.json');
const STATE_DIR = join(CONFIG_DIR, 'state');

// The Linear OAuth client_id. Each user/distributor registers their own OAuth
// app at https://linear.app/settings/api/applications and overrides via env
// LINEAR_OAUTH_CLIENT_ID. The literal below is a placeholder and will not work
// until replaced.
export const CLIENT_ID =
  process.env.LINEAR_OAUTH_CLIENT_ID || 'REPLACE_ME_WITH_YOUR_CLIENT_ID';

// Linear's OAuth optional client_secret — only used when registered as a
// confidential client. Public-client + PKCE works without it.
export const CLIENT_SECRET = process.env.LINEAR_OAUTH_CLIENT_SECRET || '';

// Fixed loopback port. RFC 8252 prefers an arbitrary port, but Linear's docs
// don't confirm wildcard-port matching, so a single registered port is the
// portable fallback. Override via env if 48725 is occupied.
export const REDIRECT_PORT = Number(
  process.env.LINEAR_OAUTH_REDIRECT_PORT || 48725,
);
export const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/callback`;

export const SCOPES = ['read', 'write'];

function ensureDir(path) {
  if (!existsSync(path)) mkdirSync(path, { recursive: true });
}

function readJson(path) {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8'));
}

function writeJson(path, data) {
  ensureDir(dirname(path));
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
}

export function readAuth() {
  return readJson(AUTH_FILE);
}

export function writeAuth(auth) {
  writeJson(AUTH_FILE, auth);
}

export function readProjects() {
  return readJson(PROJECTS_FILE) || {};
}

export function writeProjects(projects) {
  writeJson(PROJECTS_FILE, projects);
}

// Per-project sync state — last-known issue ↔ memory-file mapping.
export function readState(projectKey) {
  return readJson(join(STATE_DIR, encodeURIComponent(projectKey) + '.json')) || {
    issues: {},
  };
}

export function writeState(projectKey, state) {
  writeJson(join(STATE_DIR, encodeURIComponent(projectKey) + '.json'), state);
}

export function projectKeyForCwd(cwd) {
  return cwd;
}

export function memoryDirForCwd(cwd) {
  // Claude Code encodes the project dir name by replacing every non-alphanumeric
  // character with a dash (so /Users/alice/repos/foo_bar → -Users-alice-repos-foo-bar).
  const encoded = cwd.replace(/[^a-zA-Z0-9]/g, '-');
  return join(homedir(), '.claude', 'projects', encoded, 'memory');
}
