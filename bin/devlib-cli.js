#!/usr/bin/env node
import fs from 'node:fs';
import {
  clearCredentials,
  computeFileSha256,
  detectProjectConfig,
  formatBytes,
  initConfig,
  listReleases,
  parseArgs,
  publishRelease,
  resolveAuth,
  saveCredentials,
  triggerSync,
  verifyToken,
} from '../src/index.js';

const pkgJson = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')
);

const HELP_TEXT = `devlib-cli v${pkgJson.version} — Publish & manage releases on DevLib

Usage:
  devlib-cli login [options]          Save & verify your DevLib API token (~/.devlibrc)
  devlib-cli logout                   Remove saved credentials
  devlib-cli whoami                   Show the currently authenticated DevLib user
  devlib-cli init                     Create a starter devlib.config.json
  devlib-cli publish [options]        Upload an optional binary and publish a release
  devlib-cli releases [options]       List published versions for a project
  devlib-cli sync [options]           Trigger GitHub or npm release sync
  devlib-cli checksum <file>          Compute SHA-256 checksum & size of a file
  devlib-cli help                     Show this help message

Common Options:
  --slug <slug>              Project slug (or DEVLIB_SLUG / devlib.config.json / package.json)
  --url <origin>             DevLib origin (default: https://devlib.onrender.com)
  --token <dlb_...>          API bearer token (or DEVLIB_TOKEN / ~/.devlibrc)
  --token-stdin              Read API token from stdin (for login in scripts/CI)
  --json                     Output machine-readable JSON

Publish Options:
  --version <semver>         Version tag (defaults to package.json version)
  --channel <name>           stable | beta | alpha (auto-detected from version tag)
  --file <path>              Binary/archive to upload with SHA-256 verification
  --download-url <url>       External download URL (npm, GitHub Release, etc.)
  --changelog <text>         Inline markdown release notes
  --changelog-file <path>    Read release notes from a markdown file
  --extract-version          Extract only the matching version section from --changelog-file
  --no-latest                Do not mark this version as active latest
  --dry-run                  Preview SHA-256 & JSON payload without sending requests

Sync Options:
  --source <github|npm>      Sync source (default: github)
  --package <name>           npm package name override (when --source npm)
`;

function outputJson(data) {
  console.log(JSON.stringify(data, null, 2));
}

async function readTokenFromStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function promptForTokenMasked() {
  if (!process.stdin.isTTY) {
    throw new Error(
      'No TTY available. Use --token-stdin, set DEVLIB_TOKEN, or pass --token dlb_...'
    );
  }
  return new Promise((resolve, reject) => {
    let value = '';
    const stdin = process.stdin;
    process.stdout.write('Paste your DevLib API token (input hidden): ');
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
    };

    const onData = (chunk) => {
      const str = String(chunk);
      for (const ch of str) {
        if (ch === '\r' || ch === '\n') {
          cleanup();
          process.stdout.write('\n');
          resolve(value.trim());
          return;
        }
        if (ch === '\u0003') {
          cleanup();
          process.stdout.write('\n');
          reject(new Error('Cancelled.'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        value += ch;
      }
    };

    stdin.on('data', onData);
  });
}

async function main() {
  const { command, positionals, flags } = parseArgs(process.argv.slice(2));
  const jsonMode = Boolean(flags.json);
  const detected = detectProjectConfig(
    process.cwd(),
    typeof flags.config === 'string' ? flags.config : ''
  );
  if (detected.hasUnsafeTokenKey) {
    console.error(
      `devlib-cli warning: Ignoring token/secret field found in ${detected.configPath}. Never commit tokens — use "devlib-cli login" or DEVLIB_TOKEN instead.`
    );
  }
  const auth = resolveAuth({
    flagToken: typeof flags.token === 'string' ? flags.token : '',
    flagUrl: typeof flags.url === 'string' ? flags.url : '',
    configUrl: detected.url,
  });
  const slug =
    (typeof flags.slug === 'string' ? flags.slug : '') ||
    process.env.DEVLIB_SLUG ||
    detected.slug;

  if (command === 'help' || flags.help) {
    console.log(HELP_TEXT);
    return;
  }

  if (command === 'version' || flags['cli-version']) {
    console.log(pkgJson.version);
    return;
  }

  if (command === 'login') {
    const token = flags['token-stdin']
      ? await readTokenFromStdin()
      : (typeof flags.token === 'string' ? flags.token.trim() : '') ||
        process.env.DEVLIB_TOKEN ||
        (await promptForTokenMasked());
    const user = await verifyToken({ url: auth.url, token });
    const credPath = await saveCredentials({ url: auth.url, token, username: user.username });
    if (jsonMode) {
      outputJson({ ok: true, url: auth.url, user: user.username, credentialsPath: credPath });
      return;
    }
    console.log(`Logged in as @${user.username} on ${auth.url}`);
    console.log(`Credentials saved to ${credPath}`);
    return;
  }

  if (command === 'logout') {
    const removed = await clearCredentials();
    if (jsonMode) {
      outputJson({ ok: true, removed });
      return;
    }
    console.log(removed ? 'Logged out and removed saved credentials.' : 'No saved credentials found.');
    return;
  }

  if (command === 'whoami') {
    if (!auth.token) {
      throw new Error('Not logged in. Run "devlib-cli login" or set DEVLIB_TOKEN.');
    }
    const user = await verifyToken({ url: auth.url, token: auth.token });
    if (jsonMode) {
      outputJson({ url: auth.url, authSource: auth.source, user });
      return;
    }
    console.log(`@${user.username} (${user.display_name}) — ${user.role}`);
    console.log(`Server: ${auth.url} (auth via ${auth.source})`);
    return;
  }

  if (command === 'checksum') {
    const file = positionals[0] || flags.file;
    if (!file || typeof file !== 'string') {
      throw new Error('Usage: devlib-cli checksum <file>');
    }
    const info = await computeFileSha256(file);
    if (jsonMode) {
      outputJson(info);
      return;
    }
    console.log(`${info.sha256}  ${info.fileName} (${formatBytes(info.size)})`);
    return;
  }

  if (command === 'init') {
    const res = await initConfig(process.cwd());
    if (jsonMode) {
      outputJson(res);
      return;
    }
    console.log(res.created ? `Created ${res.path}` : `Already exists: ${res.path}`);
    return;
  }

  if (command === 'releases') {
    const res = await listReleases({
      url: auth.url,
      slug,
      token: auth.token,
      limit: flags.limit ? Number(flags.limit) : 15,
    });
    if (jsonMode) {
      outputJson(res);
      return;
    }
    console.log(`${res.project?.name || slug} (@${res.project?.owner_username || 'unknown'}) — ${res.total} release(s)`);
    if (res.versions.length === 0) {
      console.log('  No versions published yet.');
      return;
    }
    for (const v of res.versions) {
      const latest = v.is_latest === 1 ? ' [latest]' : '';
      const sha = v.sha256 ? ` sha256:${v.sha256.slice(0, 12)}` : '';
      console.log(`  v${v.version} (${v.channel})${latest} — ${v.downloads_count || 0} dl${sha}`);
    }
    return;
  }

  if (command === 'sync') {
    const res = await triggerSync({
      url: auth.url,
      slug,
      token: auth.token,
      source: typeof flags.source === 'string' ? flags.source : 'github',
      packageName: typeof flags.package === 'string' ? flags.package : '',
    });
    if (jsonMode) {
      outputJson(res);
      return;
    }
    const label = res.source === 'npm' ? `npm (${res.packageName || slug})` : 'GitHub';
    if (res.upToDate) {
      console.log(`Already up to date with ${label}: v${res.version?.version}`);
    } else {
      console.log(`Synced v${res.version?.version} from ${label}!`);
    }
    return;
  }

  if (command === 'publish') {
    const result = await publishRelease({
      url: auth.url,
      slug,
      token: auth.token,
      version: (typeof flags.version === 'string' ? flags.version : '') || detected.version,
      channel: (typeof flags.channel === 'string' ? flags.channel : '') || detected.channel,
      file: (typeof flags.file === 'string' ? flags.file : '') || detected.file,
      downloadUrl:
        (typeof flags['download-url'] === 'string' ? flags['download-url'] : '') ||
        detected.downloadUrl,
      changelog: typeof flags.changelog === 'string' ? flags.changelog : '',
      changelogFile:
        (typeof flags['changelog-file'] === 'string' ? flags['changelog-file'] : '') ||
        detected.changelogFile,
      extractVersion: Boolean(flags['extract-version']),
      makeLatest: !flags['no-latest'],
      dryRun: Boolean(flags['dry-run']),
    });

    if (jsonMode) {
      outputJson(result);
      return;
    }

    if (result.dryRun) {
      console.log('Dry run — no network requests sent.');
      console.log(`Target: POST ${result.url}`);
      if (result.file) {
        console.log(`File SHA-256: ${result.file.sha256} (${formatBytes(result.file.size)})`);
      }
      console.log(JSON.stringify(result.payload, null, 2));
      return;
    }

    const ver = result.version?.version || result.payload.version;
    console.log(`Published v${ver} (${result.payload.channel}) to DevLib!`);
    if (result.file) {
      console.log(`Verified SHA-256: ${result.file.sha256} (${result.storage || 'uploaded'})`);
    }
    return;
  }

  throw new Error(`Unknown command "${command}". Run "devlib-cli help" for usage.`);
}

main().catch((err) => {
  console.error(`devlib-cli error: ${err?.message || err}`);
  process.exitCode = 1;
});
