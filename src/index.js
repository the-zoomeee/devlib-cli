import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { extractChangelogSection, normalizeChangelogText } from './changelog.js';
import {
  assertSafeApiUrl,
  clearCredentials,
  DEFAULT_DEVLIB_URL,
  getCredentialsPath,
  readCredentials,
  resolveAuth,
  saveCredentials,
} from './credentials.js';

export {
  assertSafeApiUrl,
  clearCredentials,
  DEFAULT_DEVLIB_URL,
  extractChangelogSection,
  getCredentialsPath,
  normalizeChangelogText,
  readCredentials,
  resolveAuth,
  saveCredentials,
};

export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const API_TIMEOUT_MS = 15_000;
const UPLOAD_TIMEOUT_MS = 120_000;

const FLAG_VALUE_KEYS = new Set([
  'slug',
  'version',
  'channel',
  'changelog',
  'changelog-file',
  'file',
  'download-url',
  'token',
  'url',
  'config',
  'source',
  'package',
  'limit',
]);

/** Parse CLI arguments into `{ command, positionals, flags }`. */
export function parseArgs(argv = []) {
  const flags = {};
  const positionals = [];

  for (let i = 0; i < argv.length; i += 1) {
    const token = String(argv[i]);
    if (token === '-h' || token === '--help') {
      flags.help = true;
      continue;
    }
    if (token === '-v' || token === '--cli-version') {
      flags['cli-version'] = true;
      continue;
    }
    if (['--dry-run', '--no-latest', '--json', '--extract-version', '--token-stdin'].includes(token)) {
      flags[token.slice(2)] = true;
      continue;
    }
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx > -1) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        if (FLAG_VALUE_KEYS.has(key) && i + 1 < argv.length) {
          flags[key] = argv[i + 1];
          i += 1;
        } else {
          flags[key] = true;
        }
      }
      continue;
    }
    positionals.push(token);
  }

  const command = positionals[0] || (flags.help ? 'help' : flags['cli-version'] ? 'version' : 'help');
  return { command, positionals: positionals.slice(1), flags };
}

/** Stream SHA-256 checksum and byte size of a local file. */
export async function computeFileSha256(filePath) {
  const absPath = path.resolve(filePath);
  const stat = await fs.promises.stat(absPath);
  if (!stat.isFile()) {
    throw new Error(`Not a file: ${absPath}`);
  }

  const hash = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(absPath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', resolve);
    stream.on('error', reject);
  });

  return {
    path: absPath,
    fileName: path.basename(absPath),
    size: stat.size,
    sha256: hash.digest('hex'),
  };
}

/** Infer release channel (`stable` | `beta` | `alpha`) from a semver tag. */
export function inferChannel(version, explicitChannel) {
  const ch = String(explicitChannel || '')
    .trim()
    .toLowerCase();
  if (['stable', 'beta', 'alpha'].includes(ch)) return ch;
  const v = String(version || '').toLowerCase();
  if (v.includes('-alpha')) return 'alpha';
  if (/-(beta|rc|next|canary)/.test(v)) return 'beta';
  return 'stable';
}

/** Format byte size into a compact human-readable string. */
export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/** Read optional `devlib.config.json` and `package.json` metadata from `cwd`. */
export function detectProjectConfig(cwd = process.cwd(), explicitConfigPath = '') {
  const configPath = explicitConfigPath
    ? path.resolve(cwd, explicitConfigPath)
    : path.join(cwd, 'devlib.config.json');

  let fileCfg = {};
  if (fs.existsSync(configPath)) {
    fileCfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  }

  let pkg = {};
  const pkgPath = path.join(cwd, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    } catch {
      pkg = {};
    }
  }

  const pkgBaseSlug = String(pkg.name || '')
    .replace(/^@[^/]+\//, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const hasUnsafeTokenKey = Boolean(
    fileCfg &&
      typeof fileCfg === 'object' &&
      ('token' in fileCfg || 'apiToken' in fileCfg || 'secret' in fileCfg || 'webhookSecret' in fileCfg)
  );

  return {
    url: fileCfg.url || DEFAULT_DEVLIB_URL,
    slug: fileCfg.slug || pkgBaseSlug || '',
    version: String(pkg.version || '').trim(),
    channel: fileCfg.channel || '',
    downloadUrl: fileCfg.downloadUrl || '',
    file: fileCfg.file || '',
    changelogFile: fileCfg.changelogFile || '',
    hasConfigFile: fs.existsSync(configPath),
    hasUnsafeTokenKey,
    configPath,
  };
}

function assertSafeDownloadUrl(raw) {
  const val = String(raw || '').trim();
  if (!val) return '';
  let parsed;
  try {
    parsed = new URL(val);
  } catch {
    throw new Error(`Invalid --download-url: ${val}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only https:// or http:// URLs are allowed for --download-url.');
  }
  return parsed.toString();
}

/** Build the JSON payload accepted by `POST /api/projects/:slug/versions`. */
export function buildPublishPayload({
  version,
  channel,
  changelog = '',
  extractVersion = false,
  fileUrl = '',
  fileName = '',
  fileSize = 0,
  sha256 = '',
  downloadUrl = '',
  makeLatest = true,
}) {
  const cleanVersion = String(version || '')
    .trim()
    .replace(/^v/i, '');
  if (!cleanVersion) {
    throw new Error('Version is required (pass --version or set version in package.json).');
  }
  if (!/^[a-zA-Z0-9._+-]+$/.test(cleanVersion) || cleanVersion.length > 64) {
    throw new Error('Version tag contains invalid characters or exceeds 64 characters.');
  }
  if (sha256 && !/^[a-f0-9]{64}$/i.test(String(sha256))) {
    throw new Error('SHA-256 digest must be a 64-character hexadecimal string.');
  }

  const processedChangelog = extractVersion
    ? extractChangelogSection(changelog, cleanVersion)
    : normalizeChangelogText(changelog);
  const safeDownloadUrl = assertSafeDownloadUrl(downloadUrl);
  const hasArtifact = Boolean(fileUrl || fileName || safeDownloadUrl);
  if (!hasArtifact && processedChangelog.trim().length < 5) {
    throw new Error(
      'Refusing to publish an empty release. Provide at least --file, --download-url, or release notes (--changelog / --changelog-file).'
    );
  }

  return {
    version: cleanVersion,
    channel: inferChannel(cleanVersion, channel),
    changelog: processedChangelog.slice(0, 15000),
    file_url: fileUrl,
    file_name: fileName,
    file_size: Number(fileSize) || 0,
    sha256: String(sha256 || ''),
    external_download_url: safeDownloadUrl,
    make_latest: Boolean(makeLatest),
  };
}

async function apiJson(url, options = {}, fetchImpl = fetch, timeoutMs = API_TIMEOUT_MS) {
  const signal = options.signal || AbortSignal.timeout(timeoutMs);
  const res = await fetchImpl(url, { ...options, signal });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
  }
  return { status: res.status, data };
}

/** Verify a token via `GET /api/auth/me` and return the authenticated user. */
export async function verifyToken({ url, token }, fetchImpl = fetch) {
  const baseUrl = assertSafeApiUrl(url);
  if (!token) throw new Error('API token is required (dlb_...).');
  const { data } = await apiJson(
    `${baseUrl}/api/auth/me`,
    { headers: { Authorization: `Bearer ${token}` } },
    fetchImpl
  );
  if (!data.user) {
    throw new Error('Token is invalid, expired, or revoked.');
  }
  return data.user;
}

/** List published versions for a DevLib project. */
export async function listReleases({ url, slug, token = '', limit = 15 }, fetchImpl = fetch) {
  const baseUrl = assertSafeApiUrl(url);
  if (!slug) throw new Error('Project slug is required (pass --slug or set DEVLIB_SLUG).');
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const { data } = await apiJson(
    `${baseUrl}/api/projects/${encodeURIComponent(slug)}`,
    { headers },
    fetchImpl
  );
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 15));
  return {
    project: data.project,
    versions: (data.versions || []).slice(0, safeLimit),
    total: (data.versions || []).length,
  };
}

/** Trigger a GitHub or npm release sync for a DevLib project. */
export async function triggerSync(
  { url, slug, token, source = 'github', packageName = '' },
  fetchImpl = fetch
) {
  const baseUrl = assertSafeApiUrl(url);
  if (!slug) throw new Error('Project slug is required (pass --slug or set DEVLIB_SLUG).');
  if (!token) {
    throw new Error('Authentication required. Run "devlib-cli login" or set DEVLIB_TOKEN.');
  }

  const normalizedSource = String(source || 'github').toLowerCase();
  if (!['github', 'npm'].includes(normalizedSource)) {
    throw new Error('Invalid --source. Use "github" or "npm".');
  }

  const endpoint =
    normalizedSource === 'npm'
      ? `${baseUrl}/api/npm/sync-release`
      : `${baseUrl}/api/github/sync-release`;

  const body =
    normalizedSource === 'npm' ? { slug, packageName: String(packageName || '') } : { slug };

  const { data } = await apiJson(
    endpoint,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    },
    fetchImpl
  );
  return { source: normalizedSource, ...data };
}

/**
 * Upload an optional local binary to DevLib (verifying SHA-256) and publish the version.
 * Supports dependency injection of `fetchImpl` for automated testing.
 */
export async function publishRelease(options, fetchImpl = fetch) {
  const baseUrl = assertSafeApiUrl(options.url);
  const slug = String(options.slug || '').trim();
  const token = String(options.token || '').trim();
  const dryRun = Boolean(options.dryRun);

  if (!slug) {
    throw new Error('Project slug is required (pass --slug, DEVLIB_SLUG, or devlib.config.json).');
  }
  if (!/^[a-z0-9-]+$/i.test(slug) || slug.length > 120) {
    throw new Error('Invalid project slug (use letters, numbers, and hyphens only).');
  }
  if (!dryRun && !token) {
    throw new Error(
      'Authentication required. Run "devlib-cli login", set DEVLIB_TOKEN, or pass --token dlb_...'
    );
  }

  let fileMeta = null;
  if (options.file) {
    fileMeta = await computeFileSha256(options.file);
    if (fileMeta.size === 0) {
      throw new Error(`Refusing to upload empty file: ${fileMeta.fileName}`);
    }
    if (fileMeta.size > MAX_UPLOAD_BYTES) {
      throw new Error(
        `File "${fileMeta.fileName}" is ${formatBytes(fileMeta.size)}, exceeding the 100 MB upload limit.`
      );
    }
  }

  const changelogRaw = options.changelog
    ? String(options.changelog)
    : options.changelogFile
      ? await fs.promises.readFile(path.resolve(options.changelogFile), 'utf8')
      : '';

  if (dryRun) {
    const payload = buildPublishPayload({
      version: options.version,
      channel: options.channel,
      changelog: changelogRaw,
      extractVersion: Boolean(options.extractVersion),
      fileName: fileMeta?.fileName || '',
      fileSize: fileMeta?.size || 0,
      sha256: fileMeta?.sha256 || '',
      downloadUrl: options.downloadUrl || '',
      makeLatest: options.makeLatest !== false,
    });
    return {
      dryRun: true,
      url: `${baseUrl}/api/projects/${encodeURIComponent(slug)}/versions`,
      payload,
      file: fileMeta,
    };
  }

  let uploaded = null;
  if (fileMeta) {
    const buf = await fs.promises.readFile(fileMeta.path);
    const form = new FormData();
    form.append('file', new Blob([buf]), fileMeta.fileName);

    const { data } = await apiJson(
      `${baseUrl}/api/upload?kind=release`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      },
      fetchImpl,
      UPLOAD_TIMEOUT_MS
    );
    if (data.sha256 && data.sha256 !== fileMeta.sha256) {
      throw new Error(
        `SHA-256 mismatch after upload (local=${fileMeta.sha256}, remote=${data.sha256}).`
      );
    }
    uploaded = data;
  }

  const payload = buildPublishPayload({
    version: options.version,
    channel: options.channel,
    changelog: changelogRaw,
    extractVersion: Boolean(options.extractVersion),
    fileUrl: uploaded?.url || '',
    fileName: uploaded?.fileName || fileMeta?.fileName || '',
    fileSize: uploaded?.fileSize || fileMeta?.size || 0,
    sha256: uploaded?.sha256 || fileMeta?.sha256 || '',
    downloadUrl: options.downloadUrl || '',
    makeLatest: options.makeLatest !== false,
  });

  const { data } = await apiJson(
    `${baseUrl}/api/projects/${encodeURIComponent(slug)}/versions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    fetchImpl
  );

  return {
    dryRun: false,
    version: data.version,
    payload,
    file: fileMeta,
    storage: uploaded?.storage || '',
  };
}

/** Write a starter `devlib.config.json` in `cwd`. */
export async function initConfig(cwd = process.cwd()) {
  const target = path.join(cwd, 'devlib.config.json');
  if (fs.existsSync(target)) {
    return { created: false, path: target };
  }
  const detected = detectProjectConfig(cwd);
  const template = {
    url: DEFAULT_DEVLIB_URL,
    slug: detected.slug || 'your-project-slug',
    channel: 'stable',
    file: '',
    downloadUrl: '',
    changelogFile: '',
  };
  await fs.promises.writeFile(target, `${JSON.stringify(template, null, 2)}\n`, 'utf8');
  return { created: true, path: target, template };
}
