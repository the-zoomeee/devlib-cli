# devlib-cli

Zero-dependency command-line tool to publish releases, upload binaries with SHA-256 verification, trigger GitHub/npm syncs, and manage versions on [DevLib](https://devlib.onrender.com).

## Requirements

- Node.js `>= 18.17.0`
- A DevLib API token (`dlb_...`) from **Settings → API Tokens**

## Install

Use directly with `npx` (no global install needed):

```bash
npx devlib-cli help
```

Or install globally:

```bash
npm install -g devlib-cli
```

## Quick Start

```bash
# 1. Log in once (saves token to ~/.devlibrc with 0600 permissions)
devlib-cli login

# 2. Verify active account
devlib-cli whoami

# 3. Initialize optional config file in your project root
devlib-cli init

# 4. Preview what will be published (safe dry run, no HTTP requests)
devlib-cli publish --slug my-tool --version 1.2.0 --file ./dist/my-tool.zip --dry-run

# 5. Publish the release with automatic SHA-256 verification
devlib-cli publish \
  --slug my-tool \
  --version 1.2.0 \
  --file ./dist/my-tool.zip \
  --changelog-file ./CHANGELOG.md \
  --extract-version
```

## Commands

| Command | Description |
| --- | --- |
| `devlib-cli login` | Verify and save your API token to `~/.devlibrc` (hidden prompt or `--token-stdin`). |
| `devlib-cli logout` | Remove saved credentials from `~/.devlibrc`. |
| `devlib-cli whoami` | Display the authenticated DevLib account and server URL. |
| `devlib-cli init` | Create a starter `devlib.config.json` in the current directory. |
| `devlib-cli publish` | Upload an optional binary (with SHA-256 check) and create a new release. |
| `devlib-cli releases` | List published versions, channels, downloads, and SHA-256 digests. |
| `devlib-cli sync` | Trigger a **GitHub** (`--source github`) or **npm** (`--source npm`) release sync. |
| `devlib-cli checksum <file>` | Print the SHA-256 digest and byte size of a local file. |
| `devlib-cli help` | Show CLI usage and available options. |

## Flags & Environment Variables

| Flag | Env Var | Default |
| --- | --- | --- |
| `--url <origin>` | `DEVLIB_URL` | `https://devlib.onrender.com` |
| `--token <dlb_...>` | `DEVLIB_TOKEN` | Saved `~/.devlibrc` token |
| `--slug <slug>` | `DEVLIB_SLUG` | `devlib.config.json` or `package.json` name |
| `--version <semver>` | — | `package.json` `version` |
| `--channel <stable\|beta\|alpha>` | — | Auto-inferred from semver tag |
| `--file <path>` | — | Optional artifact uploaded to `/api/upload?kind=release` |
| `--download-url <url>` | — | Optional external download URL (npm, GitHub Release, etc.) |
| `--changelog <text>` | — | Inline markdown release notes |
| `--changelog-file <path>` | — | Read release notes from a file |
| `--extract-version` | — | Pull only the matching `## [x.y.z]` section from `--changelog-file` |
| `--no-latest` | — | Do not mark the published version as active latest |
| `--dry-run` | — | Print computed SHA-256 and JSON payload without uploading |
| `--json` | — | Print machine-readable JSON output |
| `--source <github\|npm>` | — | Sync source for `devlib-cli sync` (`github`) |
| `--package <name>` | — | npm package override for `devlib-cli sync --source npm` |

## Authentication Priority

1. `--token` CLI flag
2. `DEVLIB_TOKEN` environment variable *(recommended for CI)*
3. `~/.devlibrc` *(created by `devlib-cli login`)*

## Using with `npm publish` (`postpublish`)

```json
{
  "scripts": {
    "postpublish": "npx devlib-cli publish --slug my-tool --download-url https://www.npmjs.com/package/my-tool"
  }
}
```

## Using in GitHub Actions

```yaml
- name: Publish release to DevLib
  env:
    DEVLIB_TOKEN: ${{ secrets.DEVLIB_TOKEN }}
  run: |
    npx devlib-cli publish \
      --slug my-tool \
      --version "${{ github.event.release.tag_name }}" \
      --file ./dist/my-tool.zip \
      --changelog-file ./CHANGELOG.md \
      --extract-version
```

## License

MIT © [the-zoomeee](https://github.com/the-zoomeee)
