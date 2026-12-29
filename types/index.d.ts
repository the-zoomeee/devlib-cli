export interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

export interface FileChecksum {
  path: string;
  fileName: string;
  size: number;
  sha256: string;
}

export interface PublishPayload {
  version: string;
  channel: 'stable' | 'beta' | 'alpha';
  changelog: string;
  file_url: string;
  file_name: string;
  file_size: number;
  sha256: string;
  external_download_url: string;
  make_latest: boolean;
}

export interface PublishOptions {
  url?: string;
  slug: string;
  token?: string;
  version: string;
  channel?: string;
  changelog?: string;
  changelogFile?: string;
  extractVersion?: boolean;
  file?: string;
  downloadUrl?: string;
  makeLatest?: boolean;
  dryRun?: boolean;
}

export declare const DEFAULT_DEVLIB_URL: string;
export declare function parseArgs(argv?: string[]): ParsedArgs;
export declare function computeFileSha256(filePath: string): Promise<FileChecksum>;
export declare function normalizeChangelogText(raw: string): string;
export declare function extractChangelogSection(raw: string, version: string): string;
export declare function inferChannel(
  version: string,
  explicitChannel?: string
): 'stable' | 'beta' | 'alpha';
export declare function formatBytes(bytes: number): string;
export declare function buildPublishPayload(input: {
  version: string;
  channel?: string;
  changelog?: string;
  extractVersion?: boolean;
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
  sha256?: string;
  downloadUrl?: string;
  makeLatest?: boolean;
}): PublishPayload;
export declare function publishRelease(
  options: PublishOptions,
  fetchImpl?: typeof fetch
): Promise<{
  dryRun: boolean;
  url?: string;
  version?: Record<string, unknown>;
  payload: PublishPayload;
  file: FileChecksum | null;
  storage?: string;
}>;
export declare function verifyToken(
  input: { url?: string; token: string },
  fetchImpl?: typeof fetch
): Promise<Record<string, unknown>>;
export declare function listReleases(
  input: { url?: string; slug: string; token?: string; limit?: number },
  fetchImpl?: typeof fetch
): Promise<{
  project: Record<string, unknown>;
  versions: Array<Record<string, unknown>>;
  total: number;
}>;
export declare function triggerSync(
  input: { url?: string; slug: string; token: string; source?: 'github' | 'npm'; packageName?: string },
  fetchImpl?: typeof fetch
): Promise<Record<string, unknown>>;
export declare function initConfig(cwd?: string): Promise<{
  created: boolean;
  path: string;
  template?: Record<string, string>;
}>;
