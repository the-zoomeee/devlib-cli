# Changelog

All notable changes to `devlib-cli` will be documented in this file.

## [1.0.1] - 2026-12-29

### Fixed
- Refuse to publish empty releases unless at least one of `--file`, `--download-url`, or release notes (`--changelog` / `--changelog-file` ≥ 5 chars) is provided.

## [1.0.0] - 2026-12-29

### Added
- Zero-dependency CLI supporting `login`, `logout`, `whoami`, `init`, `publish`, `releases`, `sync`, `checksum`, and `help`.
- Automatic local SHA-256 streaming checksum and post-upload verification against DevLib's `/api/upload?kind=release` endpoint.
- Automatic `package.json` and `devlib.config.json` discovery, semver channel inference (`stable` / `beta` / `alpha`), and escaped-newline changelog normalization.
- `--extract-version` support to pull matching version sections from Keep-a-Changelog `CHANGELOG.md` files.
- `--dry-run` preview and `--json` output mode for CI/CD automation.
- TypeScript declarations (`types/index.d.ts`) and automated `node --test` suite.
