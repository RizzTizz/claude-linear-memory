#!/usr/bin/env node
// CLI dispatcher. Sub-commands:
//   init            Run OAuth + bind the current Claude project to a Linear project.
//   pull [--cwd=…]  Pull memories from Linear (called by SessionStart hook).
//   push [--cwd=…]  Push local memories to Linear (called by Stop hook).
//   status          Print auth + binding state for the current project.
//
// Hooks pass JSON on stdin including {cwd, ...}. We read it when present;
// otherwise fall back to process.cwd(), which is the project root.

import { basename } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { authorize } from './auth.js';
import {
  readAuth,
  readProjects,
  writeProjects,
  projectKeyForCwd,
} from './config.js';
import { listTeams, listProjects, createProject, viewer } from './linear.js';
import { pull, push } from './sync.js';

async function readHookJson() {
  if (stdin.isTTY) return null;
  let raw = '';
  for await (const chunk of stdin) raw += chunk;
  if (!raw.trim()) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

async function resolveCwd(args) {
  for (const a of args) {
    if (a.startsWith('--cwd=')) return a.slice('--cwd='.length);
  }
  const hook = await readHookJson();
  return hook?.cwd || process.cwd();
}

async function prompt(question) {
  const rl = createInterface({ input: stdin, output: stdout });
  try { return (await rl.question(question)).trim(); }
  finally { rl.close(); }
}

async function pickFromList(items, label) {
  for (let i = 0; i < items.length; i++) {
    process.stdout.write(`  [${i + 1}] ${label(items[i])}\n`);
  }
  const ans = await prompt(`Pick 1–${items.length} (or 0 to create a new one): `);
  const n = Number(ans);
  if (!Number.isInteger(n) || n < 0 || n > items.length) {
    throw new Error('invalid selection');
  }
  return n === 0 ? null : items[n - 1];
}

function findArg(args, name) {
  for (const a of args) {
    if (a === `--${name}`) return '';
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return undefined;
}

async function cmdInit(args) {
  const teamKeyArg = findArg(args, 'team-key');
  const autoCreate = findArg(args, 'auto-create');

  const existing = readAuth();
  if (existing) {
    process.stdout.write('Already authorized. Re-running authorize() to refresh token…\n');
  }
  const auth = existing || (await authorize());
  const me = await viewer(auth.access_token);
  process.stdout.write(`Authorized as ${me.name} <${me.email}> in ${me.organization.name}.\n\n`);

  const teams = await listTeams(auth.access_token);
  if (teams.length === 0) throw new Error('No Linear teams visible to this account.');
  let team;
  if (teamKeyArg !== undefined) {
    team = teams.find((t) => t.key === teamKeyArg);
    if (!team) throw new Error(`team key "${teamKeyArg}" not found among: ${teams.map((t) => t.key).join(', ')}`);
    process.stdout.write(`Using team: ${team.name} (${team.key})\n`);
  } else if (teams.length === 1) {
    team = teams[0];
    process.stdout.write(`Using team: ${team.name} (${team.key})\n`);
  } else {
    process.stdout.write('Pick a Linear team to hold the memories:\n');
    const picked = await pickFromList(teams, (t) => `${t.name} (${t.key})`);
    if (!picked) throw new Error('A team is required');
    team = picked;
  }

  let project;
  if (autoCreate !== undefined) {
    const repoName = basename(process.cwd());
    const name = autoCreate || `claude-memory: ${repoName}`;
    const existingProjects = await listProjects(auth.access_token, team.id);
    project = existingProjects.find((p) => p.name === name);
    if (project) {
      process.stdout.write(`Reusing existing project "${project.name}".\n`);
    } else {
      project = await createProject(auth.access_token, team.id, name);
      process.stdout.write(`Created project "${project.name}".\n`);
    }
  } else {
    const projects = await listProjects(auth.access_token, team.id);
    process.stdout.write('\nPick a Linear project for this Claude project (or create one):\n');
    project = await pickFromList(projects, (p) => p.name);
    if (!project) {
      const repoName = basename(process.cwd());
      const defaultName = `claude-memory: ${repoName}`;
      const name = (await prompt(`New project name [${defaultName}]: `)) || defaultName;
      project = await createProject(auth.access_token, team.id, name);
      process.stdout.write(`Created project "${project.name}".\n`);
    }
  }

  const cwd = process.cwd();
  const all = readProjects();
  all[projectKeyForCwd(cwd)] = {
    teamId: team.id,
    teamKey: team.key,
    projectId: project.id,
    projectName: project.name,
    boundAt: new Date().toISOString(),
  };
  writeProjects(all);

  process.stdout.write(
    `\nBound ${cwd}\n  → ${team.name} / ${project.name}\n` +
    `Memories will sync on session start (pull) and after each turn (push).\n`,
  );
}

async function cmdStatus() {
  const auth = readAuth();
  if (!auth) {
    process.stdout.write('not authorized — run `claude-linear-memory init`\n');
    return;
  }
  const me = await viewer(auth.access_token);
  process.stdout.write(`authorized as ${me.email} (${me.organization.name})\n`);
  const cwd = process.cwd();
  const binding = readProjects()[cwd];
  if (!binding) {
    process.stdout.write(`no Linear project bound to ${cwd}\n`);
  } else {
    process.stdout.write(`bound to ${binding.teamKey} / ${binding.projectName}\n`);
  }
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  try {
    switch (cmd) {
      case 'init':
        await cmdInit(args);
        break;
      case 'pull':
        await pull(await resolveCwd(args));
        break;
      case 'push':
        await push(await resolveCwd(args));
        break;
      case 'status':
        await cmdStatus();
        break;
      default:
        process.stdout.write(
          'usage: claude-linear-memory <init|pull|push|status>\n',
        );
        process.exit(2);
    }
  } catch (err) {
    // Hooks (pull/push) should fail soft so they don't block the session.
    // init/status should fail loud so the user sees what went wrong.
    if (cmd === 'pull' || cmd === 'push') {
      process.stderr.write(`claude-linear-memory ${cmd}: ${err.message}\n`);
      process.exit(0);
    }
    process.stderr.write(`error: ${err.message}\n`);
    process.exit(1);
  }
}

main();
