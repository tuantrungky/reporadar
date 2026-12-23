import type http from 'node:http';

export interface BridgeEngineConfig {
  command: string;
  versionArgs?: string[];
  analyzeArgs?: string[];
  inputMode?: 'arg' | 'stdin' | 'prompt_flag';
  timeoutMs?: number;
}

export interface BridgeRunResult {
  exitCode: number;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface BridgeServerOptions {
  token?: string;
  enginesPath?: string;
  enginesConfig?: Record<string, BridgeEngineConfig>;
  healthCacheTtlMs?: number;
  versionTimeoutMs?: number;
  runner?: (opts: {
    command: string;
    args: string[];
    cwd: string;
    env: Record<string, string>;
    stdinText?: string;
    timeoutMs: number;
  }) => Promise<BridgeRunResult>;
}

export function safeCompareBearer(
  authHeader: string | undefined,
  expectedToken: string,
): boolean;

export function createSafeEnv(
  baseEnv?: Record<string, string | undefined>,
): Record<string, string>;

export function createBridgeServer(options?: BridgeServerOptions): http.Server;
