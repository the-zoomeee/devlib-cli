import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  assertSafeApiUrl,
  clearCredentials,
  computeFileSha256,
  detectProjectConfig,
  extractChangelogSection,
  formatBytes,
  inferChannel,
  initConfig,
  listReleases,
  normalizeChangelogText,
  parseArgs,
  publishRelease,
  readCredentials,
  resolveAuth,
  saveCredentials,
  triggerSync,
  verifyToken,
} from '../src/index.js';

const execFileAsync = promisify(execFile);
const BIN_PATH = path.resolve(import.meta.dirname, '../bin/devlib-cli.js');

describe('devlib-cli argument parsing & formatting', () => {
  it('parses subcommands, value flags, equals syntax, and boolean flags', () => {
    const parsed = parseArgs([
      'publish',
      '--slug=whyrepo',
      '--version',
      '1.2.3-beta.1',
      '--extract-version',
      '--dry-run',
      '--no-latest',
      '--json',
      '--file',
      './dist/app.zip',
    ]);
    assert.equal(parsed.command, 'publish');
    assert.equal(parsed.flags.slug, 'whyrepo');
    assert.equal(parsed.flags.version, '1.2.3-beta.1');
    assert.equal(parsed.flags['extract-version'], true);
    assert.equal(parsed.flags['dry-run'], true);
    assert.equal(parsed.flags['no-latest'], true);
    assert.equal(parsed.flags.json, true);
    assert.equal(parsed.flags.file, './dist/app.zip');
  });

  it('infers channels and formats byte sizes cleanly', () => {
    assert.equal(inferChannel('1.0.0'), 'stable');
    assert.equal(inferChannel('1.0.0-beta.2'), 'beta');
    assert.equal(inferChannel('1.0.0-rc.1'), 'beta');
    assert.equal(inferChannel('1.0.0-alpha.0'), 'alpha');
    assert.equal(inferChannel('1.0.0-beta.2', 'stable'), 'stable');

    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(2048), '2.0 KB');
    assert.equal(formatBytes(2 * 1024 * 1024), '2.00 MB');
  });
});

describe('devlib-cli changelog utilities', () => {
  it('unescapes literal \\n outside code blocks and strips stray Setext hyphens', () => {
    const raw = 'Added\\n- Feature A\\n- Feature B\n-';
    const cleaned = normalizeChangelogText(raw);
    assert.equal(cleaned, 'Added\n\n- Feature A\n- Feature B');

    const withCode = 'Example: `console.log("a\\nb")`\\n- Next item';
    const cleanedCode = normalizeChangelogText(withCode);
    assert.ok(cleanedCode.includes('`console.log("a\\nb")`'));
    assert.ok(cleanedCode.includes('\n\n- Next item'));
  });

  it('extracts matching version sections from Keep-a-Changelog files', () => {
    const md = [
      '# Changelog',
      '',
      '## [1.2.0] - 2026-12-29',
      '- Added login command',
      '- Added sync command',
      '',
      '## [1.1.0] - 2026-12-01',
      '- Initial beta',
    ].join('\n');

    assert.equal(
      extractChangelogSection(md, 'v1.2.0'),
      '- Added login command\n- Added sync command'
    );
    assert.equal(extractChangelogSection(md, '1.1.0'), '- Initial beta');
    assert.ok(extractChangelogSection(md, '9.9.9').includes('Added login command'));
  });
});

describe('devlib-cli credentials & config', () => {
  it('saves, resolves priority order, and clears ~/.devlibrc cleanly', async () => {
    const fakeHome = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'devlib-cli-home-'));
    try {
      assert.deepEqual(readCredentials(fakeHome), {});

      await saveCredentials(
        { url: 'https://devlib.example/', token: 'dlb_saved', username: 'alice' },
        fakeHome
      );
      const saved = readCredentials(fakeHome);
      assert.equal(saved.url, 'https://devlib.example');
      assert.equal(saved.token, 'dlb_saved');
      assert.equal(saved.username, 'alice');

      assert.equal(
        resolveAuth({ env: {}, homeDir: fakeHome }).source,
        'credentials'
      );
      assert.equal(
        resolveAuth({ env: { DEVLIB_TOKEN: 'dlb_env' }, homeDir: fakeHome }).token,
        'dlb_env'
      );
      assert.equal(
        resolveAuth({ flagToken: 'dlb_flag', env: { DEVLIB_TOKEN: 'dlb_env' }, homeDir: fakeHome })
          .token,
        'dlb_flag'
      );

      assert.equal(await clearCredentials(fakeHome), true);
      assert.equal(await clearCredentials(fakeHome), false);
    } finally {
      await fs.promises.rm(fakeHome, { recursive: true, force: true });
    }
  });
});

describe('devlib-cli API operations', () => {
  it('verifies token, lists releases, triggers GitHub/npm sync', async () => {
    const user = await verifyToken({ url: 'https://devlib.example', token: 'dlb_ok' }, async (u) => {
      assert.ok(u.endsWith('/api/auth/me'));
      return new Response(JSON.stringify({ user: { username: 'raju', role: 'admin' } }), {
        status: 200,
      });
    });
    assert.equal(user.username, 'raju');

    const rels = await listReleases(
      { url: 'https://devlib.example', slug: 'whyrepo', limit: 1 },
      async () =>
        new Response(
          JSON.stringify({
            project: { name: 'WhyRepo', owner_username: 'raju' },
            versions: [{ version: '1.0.5' }, { version: '1.0.4' }],
          }),
          { status: 200 }
        )
    );
    assert.equal(rels.total, 2);
    assert.equal(rels.versions.length, 1);

    const npmSync = await triggerSync(
      {
        url: 'https://devlib.example',
        slug: 'whyrepo',
        token: 'dlb_ok',
        source: 'npm',
        packageName: 'whyrepo',
      },
      async (u, init) => {
        assert.ok(u.endsWith('/api/npm/sync-release'));
        assert.deepEqual(JSON.parse(init.body), { slug: 'whyrepo', packageName: 'whyrepo' });
        return new Response(
          JSON.stringify({ synced: true, upToDate: false, packageName: 'whyrepo', version: { version: '1.0.6' } }),
          { status: 201 }
        );
      }
    );
    assert.equal(npmSync.source, 'npm');
    assert.equal(npmSync.version.version, '1.0.6');
  });

  it('uploads binaries with SHA-256 verification and rejects checksum mismatches', async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'devlib-cli-pub-'));
    try {
      const artifact = path.join(tmpDir, 'tool.zip');
      const data = Buffer.from('binary-release-bytes');
      await fs.promises.writeFile(artifact, data);
      const expectedSha = crypto.createHash('sha256').update(data).digest('hex');

      const checksum = await computeFileSha256(artifact);
      assert.equal(checksum.sha256, expectedSha);

      await fs.promises.writeFile(
        path.join(tmpDir, 'package.json'),
        JSON.stringify({ name: '@the-zoomeee/sample-cli', version: '2.0.0-beta.1' })
      );
      const detected = detectProjectConfig(tmpDir);
      assert.equal(detected.slug, 'sample-cli');

      const initRes = await initConfig(tmpDir);
      assert.equal(initRes.created, true);

      const dry = await publishRelease({
        url: 'https://devlib.example',
        slug: 'sample-cli',
        version: 'v2.0.0-beta.1',
        file: artifact,
        changelog: '## [2.0.0-beta.1]\n- First beta\n\n## [1.0.0]\n- Old',
        extractVersion: true,
        dryRun: true,
      });
      assert.equal(dry.dryRun, true);
      assert.equal(dry.payload.changelog, '- First beta');
      assert.equal(dry.payload.sha256, expectedSha);

      await assert.rejects(
        () =>
          publishRelease(
            {
              url: 'https://devlib.example',
              slug: 'sample-cli',
              token: 'dlb_ok',
              version: '2.0.0',
              file: artifact,
            },
            async () =>
              new Response(
                JSON.stringify({
                  url: '/uploads/releases/tool.zip',
                  fileName: 'tool.zip',
                  fileSize: data.length,
                  sha256: 'badsha',
                }),
                { status: 201 }
              )
          ),
        /SHA-256 mismatch/
      );
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('devlib-cli security guards', () => {
  it('blocks insecure remote http, embedded credentials, javascript URLs, bad slugs, and unsafe config tokens', async () => {
    assert.equal(assertSafeApiUrl('https://devlib.onrender.com/'), 'https://devlib.onrender.com');
    assert.equal(assertSafeApiUrl('http://localhost:3001/'), 'http://localhost:3001');
    assert.equal(assertSafeApiUrl('http://127.0.0.1:3001'), 'http://127.0.0.1:3001');
    assert.throws(() => assertSafeApiUrl('http://devlib.example.com'), /insecure http/i);
    assert.throws(() => assertSafeApiUrl('https://user:pass@devlib.example.com'), /credentials/i);
    assert.throws(() => assertSafeApiUrl('ftp://devlib.example.com'), /Unsupported URL scheme/i);

    assert.equal(parseArgs(['login', '--token-stdin']).flags['token-stdin'], true);

    await assert.rejects(
      () =>
        publishRelease({
          url: 'https://devlib.example',
          slug: '../evil',
          version: '1.0.0',
          dryRun: true,
        }),
      /Invalid project slug/i
    );

    await assert.rejects(
      () =>
        publishRelease({
          url: 'https://devlib.example',
          slug: 'ok-slug',
          version: '1.0.0',
          downloadUrl: 'javascript:alert(1)',
          dryRun: true,
        }),
      /https:\/\/ or http:\/\//i
    );

    await assert.rejects(
      () =>
        publishRelease({
          url: 'https://devlib.example',
          slug: 'ok-slug',
          version: '1.0.0',
          dryRun: true,
        }),
      /empty release/i
    );

    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'devlib-cli-sec-'));
    try {
      const emptyFile = path.join(tmpDir, 'empty.zip');
      await fs.promises.writeFile(emptyFile, Buffer.alloc(0));
      await assert.rejects(
        () =>
          publishRelease({
            url: 'https://devlib.example',
            slug: 'ok-slug',
            version: '1.0.0',
            file: emptyFile,
            dryRun: true,
          }),
        /empty file/i
      );

      await fs.promises.writeFile(
        path.join(tmpDir, 'devlib.config.json'),
        JSON.stringify({ slug: 'ok-slug', token: 'dlb_should_never_be_here' })
      );
      const cfg = detectProjectConfig(tmpDir);
      assert.equal(cfg.hasUnsafeTokenKey, true);
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('devlib-cli binary execution', () => {
  it('runs --version, checksum --json, and publish --dry-run --json via node subprocess', async () => {
    const pkgPath = path.resolve(import.meta.dirname, '../package.json');
    const expectedVersion = JSON.parse(await fs.promises.readFile(pkgPath, 'utf8')).version;
    const ver = await execFileAsync(process.execPath, [BIN_PATH, '--cli-version']);
    assert.equal(ver.stdout.trim(), expectedVersion);
    const sum = await execFileAsync(process.execPath, [BIN_PATH, 'checksum', pkgPath, '--json']);
    const sumJson = JSON.parse(sum.stdout);
    assert.equal(sumJson.fileName, 'package.json');
    assert.equal(sumJson.sha256.length, 64);

    const dry = await execFileAsync(process.execPath, [
      BIN_PATH,
      'publish',
      '--slug',
      'whyrepo',
      '--version',
      '1.0.6',
      '--changelog',
      'Initial CLI release notes',
      '--dry-run',
      '--json',
    ]);
    const dryJson = JSON.parse(dry.stdout);
    assert.equal(dryJson.dryRun, true);
    assert.equal(dryJson.payload.version, '1.0.6');
  });
});
