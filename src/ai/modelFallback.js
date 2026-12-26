/**
 * Shared AI auto model selection, error classification, and in-memory cooldown logic.
 * Ported directly from ai_model_selector.md (no Firebase dependency).
 */

function getCooldownMap() {
  if (!globalThis.__aiModelCooldowns) {
    globalThis.__aiModelCooldowns = new Map();
  }
  return globalThis.__aiModelCooldowns;
}

function cooldownKey(provider, model) {
  return `${provider}::${model}`;
}

export function setModelCooldown(provider, model, durationMs) {
  if (!durationMs || durationMs <= 0) return;
  const map = getCooldownMap();
  map.set(cooldownKey(provider, model), Date.now() + durationMs);
}

export function isModelOnCooldown(provider, model) {
  const map = getCooldownMap();
  const key = cooldownKey(provider, model);
  const until = map.get(key);
  if (!until) return false;
  if (Date.now() >= until) {
    map.delete(key);
    return false;
  }
  return true;
}

export function getCooldownRemainingMs(provider, model) {
  const map = getCooldownMap();
  const until = map.get(cooldownKey(provider, model));
  if (!until) return 0;
  const remaining = until - Date.now();
  if (remaining <= 0) {
    map.delete(cooldownKey(provider, model));
    return 0;
  }
  return remaining;
}

export function getReadyModels(provider, models) {
  const unique = Array.from(new Set(models.filter(Boolean)));
  const ready = unique.filter((model) => !isModelOnCooldown(provider, model));
  // If every model is on cooldown, treat cooldown as a hint and try the full list anyway.
  return ready.length > 0 ? ready : unique;
}

function parseRetryAfterMs(message) {
  if (!message) return null;
  // Matches e.g. "retry in 12.5s", "try again in 2m 30s", "try again in 45s", "retry in 1h"
  const match = message.match(/(?:retry|try again)\s+in\s+([^.\n,;]+)/i);
  if (!match) return null;
  const segment = match[1];
  let totalMs = 0;
  const h = segment.match(/(\d+(?:\.\d+)?)\s*h/i);
  const m = segment.match(/(\d+(?:\.\d+)?)\s*m(?!s)/i);
  const s = segment.match(/(\d+(?:\.\d+)?)\s*s/i);
  const ms = segment.match(/(\d+(?:\.\d+)?)\s*ms/i);
  if (h) totalMs += Number(h[1]) * 3600_000;
  if (m) totalMs += Number(m[1]) * 60_000;
  if (s) totalMs += Number(s[1]) * 1000;
  if (ms) totalMs += Number(ms[1]);
  return totalMs > 0 ? totalMs + 1000 : null;
}

function msUntilMidnightPacific() {
  try {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(now);
    const get = (type) => Number(parts.find((p) => p.type === type)?.value || 0);
    const secondsElapsed = get('hour') * 3600 + get('minute') * 60 + get('second');
    const secondsLeft = Math.max(60, 24 * 3600 - secondsElapsed + 60);
    return secondsLeft * 1000;
  } catch {
    return 60 * 60_000;
  }
}

export function classifyError(error, provider) {
  const status = Number(error?.status || error?.code || 0);
  const message = String(error?.message || error || '');

  const isRateLimit =
    status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(message);
  if (isRateLimit) {
    const isDaily = /per ?day|daily|PerDay/i.test(message);
    if (isDaily) {
      const cooldownMs =
        provider === 'gemini'
          ? msUntilMidnightPacific()
          : parseRetryAfterMs(message) || 60 * 60_000;
      return { kind: 'daily_quota', cooldownMs };
    }
    return {
      kind: 'rate_limit',
      cooldownMs: parseRetryAfterMs(message) || 60_000,
    };
  }

  if (
    [500, 502, 503, 504].includes(status) ||
    /overloaded|high demand|unavailable|timed? ?out|timeout/i.test(message)
  ) {
    return { kind: 'overloaded', cooldownMs: 30_000 };
  }

  if (
    status === 404 ||
    /model_not_found|is not found for API version|not supported for generateContent|does not exist/i.test(
      message,
    )
  ) {
    return { kind: 'not_found', cooldownMs: 60 * 60_000 };
  }

  return { kind: 'fatal', cooldownMs: 0 };
}

export function stripCodeFences(raw) {
  return String(raw || '')
    .trim()
    .replace(/^```(?:json|text|markdown)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

export function parseJsonResponse(raw) {
  const cleaned = stripCodeFences(raw);
  try {
    return JSON.parse(cleaned);
  } catch {
    // Fallback: extract first {...} block if the model added stray text around JSON.
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('AI returned invalid JSON. Try again or adjust the prompt.');
  }
}

export async function withModelFallback({
  provider,
  models,
  run,
  onAttempt,
  onFailure,
}) {
  const candidates = getReadyModels(provider, models);
  const attempts = [];
  let lastError = null;
  let allNotFound = candidates.length > 0;

  for (const model of candidates) {
    onAttempt?.(model, attempts.length + 1, candidates.length);
    try {
      const result = await run(model);
      attempts.push({ model, status: 'ok' });
      return { result, usedModel: model, attempts, allNotFound: false };
    } catch (error) {
      lastError = error;
      const { kind, cooldownMs } = classifyError(error, provider);
      attempts.push({ model, status: 'failed', kind, message: error?.message || String(error) });
      onFailure?.(model, kind, error);

      if (kind !== 'not_found') {
        allNotFound = false;
      }

      if (kind === 'fatal') {
        const err = new Error(error?.message || 'AI request failed.');
        err.kind = 'fatal';
        err.attempts = attempts;
        throw err;
      }

      setModelCooldown(provider, model, cooldownMs);
    }
  }

  const err = new Error(
    `All ${provider} models are currently unavailable. Last error: ${lastError?.message || 'unknown error'}`,
  );
  err.kind = allNotFound ? 'all_not_found' : 'exhausted';
  err.attempts = attempts;
  err.allNotFound = allNotFound;
  throw err;
}
