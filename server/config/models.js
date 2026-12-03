/**
 * @file models.js
 * @description Centralized AI provider & model configuration.
 * Add, remove, or replace models here without touching controller/UI code.
 */

export const PROVIDERS = {
  groq: {
    id: "groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    envKey: "GROQ_API_KEY",
    isConfigured: () => Boolean(process.env.GROQ_API_KEY),
  },
  gemini: {
    id: "gemini",
    name: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    envKey: "GEMINI_API_KEY",
    isConfigured: () => Boolean(process.env.GEMINI_API_KEY),
  },
  huggingface: {
    id: "huggingface",
    name: "Hugging Face",
    baseUrl: "https://router.huggingface.co/v1",
    envKey: "HUGGINGFACEHUB_API_TOKEN",
    isConfigured: () => Boolean(process.env.HUGGINGFACEHUB_API_TOKEN),
  },
};

/**
 * Verified model catalog.
 * Only models verified as available and API-compatible are enabled by default.
 */
export const MODEL_CATALOG = [
  // ── Small / Fast Models (low latency) ──────────────────────────────────────
  {
    id: "groq:openai/gpt-oss-20b",
    provider: "groq",
    providerName: "Groq",
    model: "openai/gpt-oss-20b",
    label: "GPT-OSS 20B",
    tier: "small",
    contextWindow: 131072,
    maxTokens: 2048,
    reasoningEffort: "low",
    timeoutMs: 25000,
    supportsStreaming: true,
    enabled: true,
    description: "Fast low-latency coding, syntax & quick explanations",
  },
  {
    id: "gemini:gemini-3.5-flash-lite",
    provider: "gemini",
    providerName: "Gemini",
    model: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash Lite",
    tier: "small",
    contextWindow: 1048576,
    maxTokens: 2048,
    timeoutMs: 25000,
    supportsStreaming: true,
    enabled: true,
    description: "Ultra-lightweight Gemini model with 1M context",
  },
  {
    id: "gemini:gemini-2.5-flash",
    provider: "gemini",
    providerName: "Gemini",
    model: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    tier: "small",
    contextWindow: 1048576,
    maxTokens: 3072,
    timeoutMs: 30000,
    supportsStreaming: true,
    enabled: true,
    description: "Fast, balanced Gemini Flash for code explanations & bugs",
  },

  // ── Large / Reasoning Models (accuracy & deep analysis) ────────────────────
  {
    id: "groq:openai/gpt-oss-120b",
    provider: "groq",
    providerName: "Groq",
    model: "openai/gpt-oss-120b",
    label: "GPT-OSS 120B",
    tier: "large",
    contextWindow: 131072,
    maxTokens: 4096,
    reasoningEffort: "medium",
    timeoutMs: 45000,
    supportsStreaming: true,
    enabled: true,
    description: "Flagship 120B reasoning & DSA problem-solving model",
  },
  {
    id: "groq:qwen/qwen3.8-27b",
    provider: "groq",
    providerName: "Groq",
    model: "qwen/qwen3.8-27b",
    label: "Qwen 3.8 27B",
    tier: "large",
    contextWindow: 131072,
    maxTokens: 4096,
    timeoutMs: 40000,
    supportsStreaming: true,
    enabled: true,
    description: "Strong Qwen 3.8 coding, optimization & verification model",
  },

  // ── Hugging Face Router (ready when HUGGINGFACEHUB_API_TOKEN is valid) ─────
  {
    id: "huggingface:Qwen/Qwen2.5-Coder-32B-Instruct",
    provider: "huggingface",
    providerName: "Hugging Face",
    model: "Qwen/Qwen2.5-Coder-32B-Instruct",
    label: "Qwen 2.5 Coder 32B",
    tier: "large",
    contextWindow: 32768,
    maxTokens: 3072,
    timeoutMs: 45000,
    supportsStreaming: true,
    enabled: false, // Disabled while HUGGINGFACEHUB_API_TOKEN in .env is expired
    description: "Code-specialized Qwen 2.5 model via Hugging Face Router",
  },
];

export const DEFAULT_ROUTES = {
  small: "groq:openai/gpt-oss-20b",
  smallFallback: "gemini:gemini-2.5-flash",
  large: "groq:openai/gpt-oss-120b",
  largeFallback: "groq:qwen/qwen3.8-27b",
  verifier: "groq:qwen/qwen3.8-27b",
  verifierAlt: "groq:openai/gpt-oss-120b",
};

/**
 * Sensible per-task default model mapping used by Auto mode.
 */
export const TASK_DEFAULT_MODELS = {
  syntax: "groq:openai/gpt-oss-20b",
  explain: "gemini:gemini-2.5-flash",
  complexity: "gemini:gemini-3.5-flash-lite",
  bugs_simple: "groq:openai/gpt-oss-20b",
  bugs_complex: "groq:openai/gpt-oss-120b",
  optimize_simple: "groq:openai/gpt-oss-20b",
  optimize_complex: "groq:openai/gpt-oss-120b",
  solution: "groq:openai/gpt-oss-120b",
  chat_simple: "groq:openai/gpt-oss-20b",
  chat_complex: "groq:openai/gpt-oss-120b",
  verifier: "groq:qwen/qwen3.8-27b",
  verifierAlt: "groq:openai/gpt-oss-120b",
};

export const getPublicTaskDefaults = () => ({
  syntax: TASK_DEFAULT_MODELS.syntax,
  explain: TASK_DEFAULT_MODELS.explain,
  complexity: TASK_DEFAULT_MODELS.complexity,
  bugs: TASK_DEFAULT_MODELS.bugs_simple,
  bugsComplex: TASK_DEFAULT_MODELS.bugs_complex,
  optimize: TASK_DEFAULT_MODELS.optimize_simple,
  optimizeComplex: TASK_DEFAULT_MODELS.optimize_complex,
  solution: TASK_DEFAULT_MODELS.solution,
  chat: TASK_DEFAULT_MODELS.chat_simple,
  chatComplex: TASK_DEFAULT_MODELS.chat_complex,
  verifier: TASK_DEFAULT_MODELS.verifier,
});

export const getEnabledModels = () =>
  MODEL_CATALOG.filter(
    (m) => m.enabled && PROVIDERS[m.provider]?.isConfigured()
  );

export const getModelById = (id) => {
  if (!id || id === "auto") return null;
  const entry = MODEL_CATALOG.find((m) => m.id === id && m.enabled);
  if (!entry) return null;
  if (!PROVIDERS[entry.provider]?.isConfigured()) return null;
  return entry;
};

export const getPublicModelCatalog = () =>
  getEnabledModels().map(
    ({ id, provider, providerName, model, label, tier, contextWindow, description }) => ({
      id,
      provider,
      providerName,
      model,
      label,
      tier,
      contextWindow,
      description,
    })
  );
