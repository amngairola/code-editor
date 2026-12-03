/**
 * @file aiCache.js
 * @description Privacy-scoped in-memory LRU+TTL cache for AI responses & in-flight deduplication.
 * Scoped per browser tab session + roomId so private code/responses are never shared across users.
 */

export const AI_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const AI_CACHE_MAX_ENTRIES = 40;

const SESSION_SCOPE =
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `sess_${Date.now()}_${Math.random().toString(36).slice(2)}`;

const cacheStore = new Map();
const inFlightKeys = new Map();

function simpleHash(str) {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h1 ^= str.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return (h1 >>> 0).toString(36);
}

/**
 * Generates a deterministic cache key incorporating every relevant request dimension.
 */
export function buildAICacheKey({
  roomId = "default",
  task = "chat",
  prompt = "",
  code = "",
  selectedCode = "",
  language = "javascript",
  model = "auto",
  resolvedModel = "",
  problem = "",
  constraints = "",
  enableVerification = "auto",
}) {
  const hasSelection = Boolean(selectedCode && selectedCode.trim());
  const normalized = JSON.stringify({
    scope: SESSION_SCOPE,
    roomId: String(roomId || "default"),
    task,
    prompt: String(prompt || "").trim(),
    isSelection: hasSelection,
    codeContext: hasSelection ? String(selectedCode) : String(code || ""),
    language: String(language || "javascript"),
    model: String(model || "auto"),
    resolvedModel: String(resolvedModel || ""),
    problem: String(problem || "").trim(),
    constraints: String(constraints || "").trim(),
    enableVerification: String(enableVerification ?? "auto"),
  });

  return `${roomId}:${task}:${simpleHash(normalized)}:${normalized.length}`;
}

export function getCachedAIResponse(key) {
  const entry = cacheStore.get(key);
  if (!entry) return null;

  if (Date.now() > entry.expiresAt) {
    cacheStore.delete(key);
    return null;
  }

  // Refresh LRU recency
  cacheStore.delete(key);
  cacheStore.set(key, entry);
  return entry.value;
}

export function setCachedAIResponse(key, value, ttlMs = AI_CACHE_TTL_MS) {
  if (!key || !value || !value.content || value.error || value.cancelled) {
    return;
  }

  if (cacheStore.has(key)) {
    cacheStore.delete(key);
  } else if (cacheStore.size >= AI_CACHE_MAX_ENTRIES) {
    const oldestKey = cacheStore.keys().next().value;
    if (oldestKey) cacheStore.delete(oldestKey);
  }

  cacheStore.set(key, {
    value,
    createdAt: Date.now(),
    expiresAt: Date.now() + ttlMs,
  });
}

export function invalidateRoomAICache(roomId) {
  if (!roomId) {
    cacheStore.clear();
    return;
  }
  const prefix = `${roomId}:`;
  for (const key of cacheStore.keys()) {
    if (key.startsWith(prefix)) {
      cacheStore.delete(key);
    }
  }
}

export function clearAllAICache() {
  cacheStore.clear();
}

export function getAICacheStats() {
  const now = Date.now();
  let active = 0;
  for (const [k, v] of cacheStore.entries()) {
    if (now > v.expiresAt) cacheStore.delete(k);
    else active += 1;
  }
  return active;
}

export function getInFlightRequest(key) {
  return inFlightKeys.get(key) || null;
}

export function setInFlightRequest(key, promise) {
  inFlightKeys.set(key, promise);
}

export function clearInFlightRequest(key) {
  inFlightKeys.delete(key);
}
