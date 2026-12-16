import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const DEV_JWT_SECRET = 'freelance-pilot-dev-secret-change-me';

function int(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && value !== undefined && value !== '' ? n : fallback;
}

/** Typed view over the environment (loaded from `.env` by @nestjs/config). */
@Injectable()
export class AppConfig {
  private static warned = false;
  readonly nodeEnv: string;
  readonly isProduction: boolean;
  readonly port: number;
  readonly databasePath: string;
  readonly jwtSecret: string;
  readonly jwtExpiresIn: string;
  readonly corsOrigins: string[];
  readonly aiServiceUrl: string;
  readonly aiServiceKey: string;
  readonly allowDemo: boolean;
  readonly rateLimit: number;
  readonly authRateLimit: number;
  readonly ragSyncDebounceMs: number;
  readonly aiStatusCacheMs: number;
  readonly aiTimeoutMs: number;
  readonly aiRateLimit: number;
  /** Express `trust proxy` setting: which hops may set X-Forwarded-For (client IPs for rate limits). */
  readonly trustProxy: string;

  constructor(config: ConfigService) {
    const get = (key: string) => config.get<string>(key) ?? process.env[key];
    this.nodeEnv = get('NODE_ENV') ?? 'development';
    this.isProduction = this.nodeEnv === 'production';
    this.port = int(get('PORT'), 3000);
    this.databasePath = get('DATABASE_PATH') || './data/freelance-pilot.sqlite';
    const secret = get('JWT_SECRET');
    if (!secret) {
      if (this.isProduction) throw new Error('JWT_SECRET must be set when NODE_ENV=production');
      if (!AppConfig.warned && this.nodeEnv !== 'test') {
        new Logger('AppConfig').warn('JWT_SECRET is not set: using an insecure development secret. Set it in .env.');
      }
      AppConfig.warned = true;
    }
    this.jwtSecret = secret || DEV_JWT_SECRET;
    this.jwtExpiresIn = get('JWT_EXPIRES_IN') || '7d';
    this.corsOrigins = (get('CORS_ORIGIN') || 'http://localhost:5173')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    this.aiServiceUrl = (get('AI_SERVICE_URL') || 'http://localhost:8000').replace(/\/+$/, '');
    this.aiServiceKey = get('AI_SERVICE_KEY') ?? '';
    this.allowDemo = (get('ALLOW_DEMO') ?? 'true').toLowerCase() !== 'false';
    this.rateLimit = int(get('RATE_LIMIT'), 600);
    this.authRateLimit = int(get('AUTH_RATE_LIMIT'), 10);
    this.ragSyncDebounceMs = int(get('RAG_SYNC_DEBOUNCE_MS'), 2000);
    this.aiStatusCacheMs = int(get('AI_STATUS_CACHE_MS'), 30_000);
    this.aiTimeoutMs = int(get('AI_TIMEOUT_MS'), 90_000);
    this.aiRateLimit = Math.max(1, int(get('AI_RATE_LIMIT'), 30));
    this.trustProxy = (get('TRUST_PROXY') || 'loopback').trim();
  }
}
