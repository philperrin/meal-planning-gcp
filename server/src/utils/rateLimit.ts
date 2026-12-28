import { config } from '../config.js';

export class RateLimitError extends Error {
  statusCode = 429;
  constructor(message: string) {
    super(message);
    this.name = 'RateLimitError';
  }
}

export class SlidingWindowRateLimiter {
  private buckets = new Map<string, number[]>();

  checkAndRecord(bucketKey: string, limit: number, windowSeconds: number, nowMs = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
  } {
    const cutoff = nowMs - windowSeconds * 1000;
    const list = (this.buckets.get(bucketKey) ?? []).filter((ts) => ts > cutoff);

    if (list.length >= limit) {
      const oldest = list[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((windowSeconds * 1000 - (nowMs - oldest)) / 1000));
      this.buckets.set(bucketKey, list);
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }

    list.push(nowMs);
    this.buckets.set(bucketKey, list);
    return { allowed: true, remaining: Math.max(0, limit - list.length), retryAfterSeconds: 0 };
  }

  reset(): void {
    this.buckets.clear();
  }
}

export const starterAiLimiter = new SlidingWindowRateLimiter();

export function enforceStarterAiRateLimit(params: {
  keyType: 'personal' | 'shared' | 'none';
  authenticated: boolean;
  uid: string | null;
  clientIp: string;
}): void {
  if (params.keyType === 'personal') {
    return;
  }

  const bucket = params.authenticated && params.uid
    ? `starter:user:${params.uid}`
    : `starter:guest:${params.clientIp || 'unknown'}`;
  const limit = params.authenticated && params.uid ? config.starterAiRateLimit : config.guestAiRateLimit;
  const label = params.authenticated
    ? 'You have reached the hourly starter AI limit'
    : 'Guest Mode has reached its hourly starter AI limit';

  const result = starterAiLimiter.checkAndRecord(bucket, limit, config.rateLimitWindowSeconds);
  if (!result.allowed) {
    const mins = Math.max(1, Math.ceil(result.retryAfterSeconds / 60));
    throw new RateLimitError(
      `${label} (${limit} requests/hour). Try again in ~${mins} min, or sign in and add your own Google Gemini, OpenAI, or Anthropic API key in Profile & Settings.`
    );
  }
}
