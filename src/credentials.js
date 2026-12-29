import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_DEVLIB_URL = 'https://devlib.onrender.com';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Validate a DevLib API base URL. Blocks embedded credentials, non-HTTP(S) schemes,
 * and plain HTTP when communicating with non-localhost hosts.
 */
export function assertSafeApiUrl(rawUrl) {
  const input = String(rawUrl || DEFAULT_DEVLIB_URL).trim();
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error(`Invalid DevLib URL: ${input}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('DevLib URL must not contain embedded username or password credentials.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported URL scheme "${parsed.protocol}". Use https://.`);
  }
  if (parsed.protocol === 'http:' && !LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(
      `Refusing to send requests over insecure http:// to remote host "${parsed.hostname}". Use https:// instead.`
    );
  }
  return input.replace(/\/+$/, '');
}

export function getCredentialsPath(homeDir = os.homedir()) {
  return path.join(homeDir, '.devlibrc');
}

/** Read saved credentials from `~/.devlibrc`, returning `{}` if missing or invalid. */
export function readCredentials(homeDir = os.homedir()) {
  const filePath = getCredentialsPath(homeDir);
  if (!fs.existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** Save `{ url, token, username }` to `~/.devlibrc` with owner-only permissions (0600). */
export async function saveCredentials({ url, token, username = '' }, homeDir = os.homedir()) {
  const filePath = getCredentialsPath(homeDir);
  const payload = {
    url: String(url || DEFAULT_DEVLIB_URL).replace(/\/+$/, ''),
    token: String(token || '').trim(),
    username: String(username || '').trim(),
    updatedAt: new Date().toISOString(),
  };
  await fs.promises.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  try {
    await fs.promises.chmod(filePath, 0o600);
  } catch {
    // chmod is best-effort on Windows
  }
  return filePath;
}

/** Delete `~/.devlibrc` if it exists. */
export async function clearCredentials(homeDir = os.homedir()) {
  const filePath = getCredentialsPath(homeDir);
  if (!fs.existsSync(filePath)) return false;
  await fs.promises.unlink(filePath);
  return true;
}

/** Resolve token and URL giving priority to explicit flags > env vars > `~/.devlibrc` > defaults. */
export function resolveAuth({
  flagToken = '',
  flagUrl = '',
  configUrl = '',
  env = process.env,
  homeDir = os.homedir(),
} = {}) {
  const saved = readCredentials(homeDir);
  const token = String(flagToken || env.DEVLIB_TOKEN || saved.token || '').trim();
  const url = String(flagUrl || env.DEVLIB_URL || saved.url || configUrl || DEFAULT_DEVLIB_URL)
    .trim()
    .replace(/\/+$/, '');
  const source = flagToken
    ? 'flag'
    : env.DEVLIB_TOKEN
      ? 'env'
      : saved.token
        ? 'credentials'
        : 'none';
  return { token, url, source, savedUsername: saved.username || '' };
}
