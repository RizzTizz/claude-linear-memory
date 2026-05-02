import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import {
  CLIENT_ID,
  CLIENT_SECRET,
  REDIRECT_PORT,
  REDIRECT_URI,
  SCOPES,
  readAuth,
  writeAuth,
} from './config.js';

const AUTHORIZE_URL = 'https://linear.app/oauth/authorize';
const TOKEN_URL = 'https://api.linear.app/oauth/token';

function base64url(buf) {
  return buf
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

function generatePkce() {
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function openBrowser(url) {
  const cmd =
    process.platform === 'darwin' ? 'open'
    : process.platform === 'win32' ? 'start'
    : 'xdg-open';
  try {
    spawn(cmd, [url], { stdio: 'ignore', detached: true }).unref();
  } catch {
    // Browser open is best-effort — user can copy the URL from stdout.
  }
}

async function exchangeCode(code, verifier) {
  const body = new URLSearchParams({
    code,
    redirect_uri: REDIRECT_URI,
    grant_type: 'authorization_code',
    client_id: CLIENT_ID,
    code_verifier: verifier,
  });
  if (CLIENT_SECRET) body.set('client_secret', CLIENT_SECRET);

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`token exchange failed: ${res.status} ${text}`);
  }
  return res.json();
}

export async function authorize() {
  if (CLIENT_ID === 'REPLACE_ME_WITH_YOUR_CLIENT_ID') {
    throw new Error(
      'No Linear OAuth client_id configured. Register an OAuth app at\n' +
      '  https://linear.app/settings/api/applications\n' +
      'and set LINEAR_OAUTH_CLIENT_ID in your environment, or edit src/config.js.',
    );
  }

  const { verifier, challenge } = generatePkce();
  const state = base64url(randomBytes(16));

  const callbackPromise = new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url, `http://localhost:${REDIRECT_PORT}`);
      if (url.pathname !== '/callback') {
        res.writeHead(404);
        res.end();
        return;
      }
      const code = url.searchParams.get('code');
      const returnedState = url.searchParams.get('state');
      const error = url.searchParams.get('error');

      const close = (status, message) => {
        res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><meta charset="utf-8"><title>claude-linear-memory</title><body style="font-family:system-ui;padding:2rem"><h1>${message}</h1><p>You can close this tab.</p></body>`);
        server.close();
      };

      if (error) {
        close(400, `Authorization denied: ${error}`);
        reject(new Error(`authorization denied: ${error}`));
        return;
      }
      if (returnedState !== state) {
        close(400, 'State mismatch');
        reject(new Error('OAuth state mismatch'));
        return;
      }
      if (!code) {
        close(400, 'No code returned');
        reject(new Error('OAuth callback missing code'));
        return;
      }
      close(200, 'Authorized — you can close this tab.');
      resolve(code);
    });
    server.on('error', reject);
    server.listen(REDIRECT_PORT, '127.0.0.1');
  });

  const authorizeUrl =
    AUTHORIZE_URL +
    '?' +
    new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      response_type: 'code',
      scope: SCOPES.join(','),
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'consent',
    }).toString();

  process.stdout.write(
    `Opening Linear authorization in your browser…\n` +
    `If it doesn't open automatically, visit:\n  ${authorizeUrl}\n\n` +
    `Listening on ${REDIRECT_URI} for the callback.\n`,
  );

  openBrowser(authorizeUrl);

  const code = await callbackPromise;
  const tokens = await exchangeCode(code, verifier);

  const auth = {
    access_token: tokens.access_token,
    token_type: tokens.token_type || 'Bearer',
    scope: tokens.scope,
    expires_at: tokens.expires_in
      ? Date.now() + tokens.expires_in * 1000
      : null,
  };
  writeAuth(auth);
  return auth;
}

export function loadAuth() {
  const auth = readAuth();
  if (!auth) {
    throw new Error(
      'Not authorized. Run `/claude-linear-memory:init` (or `claude-linear-memory init`) first.',
    );
  }
  return auth;
}
