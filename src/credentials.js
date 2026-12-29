import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_DEVLIB_URL = 'https://devlib.onrender.com';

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
