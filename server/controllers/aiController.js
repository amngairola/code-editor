/**
 * @file aiController.js
 * @description Handles /api/ai/models and /api/ai/assist (scope validation, tiered rate limiting, timing, SSE streaming, Tavily, verification).
 */

import {
  getPublicModelCatalog,
  getPublicTaskDefaults,
  PROVIDERS,
} from "../config/models.js";
import { generateCompletion } from "../services/aiProvider.js";
import { buildPrompts, buildVerificationPrompt } from "../services/promptBuilder.js";
import { validateCodingScope } from "../services/scopeValidator.js";
import { routeTask } from "../services/taskRouter.js";
import { searchWithTavily, shouldSearchWithTavily } from "../services/tavilyService.js";

const VALID_TASKS = new Set([
  "syntax",
  "bugs",
  "explain",
  "complexity",
  "optimize",
  "solution",
  "chat",
]);

const MAX_PAYLOAD_CHARS = 35000;

const RATE_LIMITS = {
  standard: { windowMs: 60_000, max: 25 },
  expensive: { windowMs: 60_000, max: 8 },
};

const rateLimitBuckets = new Map();
const inFlightRequests = new Set();

function consumeRateLimit(key, limitConfig) {
  const now = Date.now();
  if (rateLimitBuckets.size > 500) {
    for (const [k, v] of rateLimitBuckets.entries()) {
      if (now >= v.resetAt) rateLimitBuckets.delete(k);
    }
  }

  const entry = rateLimitBuckets.get(key);
  if (!entry || now >= entry.resetAt) {
    rateLimitBuckets.set(key, {
      count: 1,
      resetAt: now + limitConfig.windowMs,
    });
    return { allowed: true, retryAfter: 0 };
  }

  if (entry.count >= limitConfig.max) {
    const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return { allowed: false, retryAfter };
  }

  entry.count += 1;
  return { allowed: true, retryAfter: 0 };
}

function sendSSE(res, event, data) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export const listModels = (_req, res) => {
  res.status(200).json({
    models: getPublicModelCatalog(),
    taskDefaults: getPublicTaskDefaults(),
    providers: Object.values(PROVIDERS).map((p) => ({
      id: p.id,
      name: p.name,
      configured: p.isConfigured(),
    })),
    tavilyConfigured: Boolean(process.env.TAVILY_KEY),
  });
};

export const assistStream = async (req, res) => {
  const requestStart = performance.now();
  const {
    task = "chat",
    language = "javascript",
    code = "",
    selectedCode = "",
    prompt = "",
    problem = "",
    constraints = "",
    model = "auto",
    messages = [],
    enableVerification = "auto",
    enableSearch = "auto",
    roomId = "default",
    userId = "",
  } = req.body || {};

  if (!VALID_TASKS.has(task)) {
    return res.status(400).json({ error: `Unsupported AI task: ${task}` });
  }

  const clientIp = req.ip || req.socket?.remoteAddress || "unknown";
  const actorKey = userId ? `${clientIp}:${String(userId).slice(0, 48)}` : clientIp;

  const stdCheck = consumeRateLimit(`std:${actorKey}`, RATE_LIMITS.standard);
  if (!stdCheck.allowed) {
    res.setHeader("Retry-After", String(stdCheck.retryAfter));
    return res.status(429).json({
      error: `Too many AI requests. Please retry in ${stdCheck.retryAfter}s.`,
      retryAfter: stdCheck.retryAfter,
    });
  }

  const isExpensive = task === "solution" || enableVerification === true;
  if (isExpensive) {
    const expCheck = consumeRateLimit(`exp:${actorKey}`, RATE_LIMITS.expensive);
    if (!expCheck.allowed) {
      res.setHeader("Retry-After", String(expCheck.retryAfter));
      return res.status(429).json({
        error: `Rate limit reached for Full Solution / Verification requests. Please retry in ${expCheck.retryAfter}s.`,
        retryAfter: expCheck.retryAfter,
      });
    }
  }

  const effectiveCode = String(selectedCode || code || "");
  const isSelection = Boolean(selectedCode && String(selectedCode).trim().length > 0);
  const totalSize =
    effectiveCode.length +
    String(prompt).length +
    String(problem).length +
    String(constraints).length;

  if (totalSize > MAX_PAYLOAD_CHARS) {
    return res.status(400).json({
      error: `Request exceeds maximum size (${MAX_PAYLOAD_CHARS} characters). Try selecting a smaller snippet.`,
    });
  }

  if (task === "solution" && !String(problem).trim()) {
    return res.status(400).json({
      error: "Please enter the problem statement before generating a Full Solution.",
    });
  }

  if (
    ["bugs", "explain", "complexity", "optimize"].includes(task) &&
    !effectiveCode.trim()
  ) {
    return res.status(400).json({
      error: "Editor is empty. Write or select some code first.",
    });
  }

  if ((task === "chat" || task === "syntax") && !String(prompt).trim() && !effectiveCode.trim()) {
    return res.status(400).json({
      error: "Please enter a question or code to analyze.",
    });
  }

  // Primary backend coding-only scope validation (runs BEFORE Tavily or any AI provider)
  const scopeStart = performance.now();
  const scopeResult = validateCodingScope({
    task,
    prompt: String(prompt),
    problem: String(problem),
    constraints: String(constraints),
    code: String(code),
    selectedCode: String(selectedCode),
  });
  const scopeValidationMs = Number((performance.now() - scopeStart).toFixed(2));

  if (!scopeResult.allowed) {
    console.info(
      `[AI Scope] rejected task=${task} reason=${scopeResult.reason} scope=${scopeValidationMs}ms`
    );
    return res.status(200).json({
      allowed: false,
      reason: scopeResult.reason,
      message: scopeResult.message,
      timings: {
        scopeValidationMs,
        totalMs: Number((performance.now() - requestStart).toFixed(2)),
      },
    });
  }

  const requestFingerprint = `${actorKey}:${roomId}:${task}:${model}:${effectiveCode.length}:${effectiveCode.slice(0, 40)}:${String(prompt).slice(0, 80)}:${String(problem).slice(0, 80)}`;
  if (inFlightRequests.has(requestFingerprint)) {
    return res.status(409).json({
      error: "An identical AI request is already in progress.",
    });
  }

  const routeStart = performance.now();
  let route;
  try {
    route = routeTask({
      task,
      selectedModel: model,
      code: effectiveCode,
      prompt: String(prompt),
      problem: String(problem),
      enableVerification,
    });
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }
  const routingMs = Number((performance.now() - routeStart).toFixed(2));

  inFlightRequests.add(requestFingerprint);
  const abortController = new AbortController();
  const startedAt = Date.now();

  res.on("close", () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  try {
    sendSSE(res, "status", {
      stage: "routing",
      message: "Understanding your request...",
    });

    if (effectiveCode.trim()) {
      sendSSE(res, "status", {
        stage: "analyzing",
        message: isSelection ? "Analyzing selected code..." : "Analyzing your code...",
      });
    }

    let searchContext = "";
    let sources = [];
    let tavilyMs = 0;
    if (
      shouldSearchWithTavily({
        task,
        prompt: String(prompt || problem),
        enableSearch,
      })
    ) {
      sendSSE(res, "status", {
        stage: "searching",
        message: "Searching documentation...",
      });
      const tavilyStart = performance.now();
      const searchRes = await searchWithTavily({
        prompt: String(prompt || problem),
        language,
        signal: abortController.signal,
      });
      tavilyMs = Math.round(performance.now() - tavilyStart);
      searchContext = searchRes.contextText;
      sources = searchRes.sources;
    }

    const { systemPrompt, userPrompt } = buildPrompts({
      task,
      language,
      code: effectiveCode,
      isSelection,
      prompt: String(prompt),
      problem: String(problem),
      constraints: String(constraints),
      searchContext,
      sources,
    });

    const recentHistory = Array.isArray(messages)
      ? messages.slice(-8).map((m) => ({
          role: m.role,
          content: String(m.content || "").slice(0, 4000),
        }))
      : [];

    let activeModel = route.primaryModel;

    sendSSE(res, "meta", {
      modelId: activeModel.id,
      modelLabel: activeModel.label,
      provider: activeModel.providerName,
      tier: activeModel.tier,
      complexity: route.complexity,
      isAuto: route.isAuto,
      task,
      isSelection,
      searchUsed: sources.length > 0,
      sources,
    });

    sendSSE(res, "status", {
      stage: "generating",
      message: "Generating your answer...",
    });

    const genStart = performance.now();
    let ttftMs = null;
    let fullAnswer = "";

    const handleChunk = (text) => {
      if (ttftMs === null && text) {
        ttftMs = Math.round(performance.now() - genStart);
      }
      sendSSE(res, "chunk", { text });
    };

    try {
      fullAnswer = await generateCompletion({
        modelConfig: activeModel,
        systemPrompt,
        messages: task === "chat" || task === "syntax" ? recentHistory : [],
        userPrompt,
        temperature: task === "solution" || task === "bugs" ? 0.15 : 0.25,
        stream: true,
        signal: abortController.signal,
        onChunk: handleChunk,
      });
    } catch (primaryErr) {
      if (abortController.signal.aborted) throw primaryErr;

      if (!fullAnswer && model === "auto" && route.fallbackModel) {
        const isProviderWideError =
          primaryErr.status === 401 || primaryErr.status === 429;
        const chosenFallback =
          isProviderWideError && route.crossProviderFallback
            ? route.crossProviderFallback
            : route.fallbackModel;
        console.warn(
          `[AI] Primary model ${activeModel.id} failed (${primaryErr.message}); falling back to ${chosenFallback.id}`
        );
        activeModel = chosenFallback;
        sendSSE(res, "meta", {
          modelId: activeModel.id,
          modelLabel: activeModel.label,
          provider: activeModel.providerName,
          tier: activeModel.tier,
          complexity: route.complexity,
          isAuto: route.isAuto,
          task,
          isSelection,
          searchUsed: sources.length > 0,
          sources,
          fallbackUsed: true,
        });
        fullAnswer = await generateCompletion({
          modelConfig: activeModel,
          systemPrompt,
          messages: task === "chat" || task === "syntax" ? recentHistory : [],
          userPrompt,
          temperature: 0.2,
          stream: true,
          signal: abortController.signal,
          onChunk: handleChunk,
        });
      } else {
        throw primaryErr;
      }
    }
    const generationMs = Math.round(performance.now() - genStart);

    let verification = null;
    let verificationMs = 0;
    if (route.shouldVerify && route.verifierModel && fullAnswer.trim()) {
      sendSSE(res, "status", {
        stage: "verifying",
        message: "Checking edge cases & verifying...",
      });

      const verifyStart = performance.now();
      try {
        const verifyPrompts = buildVerificationPrompt({
          task,
          language,
          problem: String(problem),
          code: effectiveCode,
          generatedAnswer: fullAnswer,
        });

        const verifyText = await generateCompletion({
          modelConfig: route.verifierModel,
          systemPrompt: verifyPrompts.systemPrompt,
          userPrompt: verifyPrompts.userPrompt,
          temperature: 0.1,
          stream: false,
          signal: abortController.signal,
          timeoutMs: 15000,
        });

        if (verifyText?.trim()) {
          verification = {
            verifierModel: `${route.verifierModel.providerName} · ${route.verifierModel.label}`,
            notes: verifyText.trim(),
            passed: /^\*?\*?verified/i.test(verifyText.trim()),
          };
          sendSSE(res, "verification", verification);
        }
      } catch (verifyErr) {
        if (abortController.signal.aborted) throw verifyErr;
        verification = {
          verifierModel: `${route.verifierModel.providerName} · ${route.verifierModel.label}`,
          notes: "Verification timed out or unavailable; review edge cases carefully.",
          passed: null,
        };
        sendSSE(res, "verification", verification);
      } finally {
        verificationMs = Math.round(performance.now() - verifyStart);
      }
    }

    const totalMs = Math.round(performance.now() - requestStart);
    const timings = {
      scopeValidationMs,
      routingMs,
      tavilyMs,
      ttftMs: ttftMs ?? generationMs,
      generationMs,
      verificationMs,
      totalMs,
    };

    console.info(
      `[AI Timing] task=${task} model=${activeModel.id} scope=${scopeValidationMs}ms route=${routingMs}ms tavily=${tavilyMs}ms ttft=${timings.ttftMs}ms gen=${generationMs}ms verify=${verificationMs}ms total=${totalMs}ms`
    );

    sendSSE(res, "done", {
      elapsedMs: Date.now() - startedAt,
      timings,
      modelId: activeModel.id,
      verification,
    });
  } catch (err) {
    if (abortController.signal.aborted || err.name === "AbortError") {
      if (!res.writableEnded) {
        sendSSE(res, "error", { error: "Request cancelled or timed out." });
      }
    } else if (err.name === "TimeoutError") {
      console.warn("[AI Provider Timeout]", err.message);
      sendSSE(res, "error", {
        error: "AI provider timed out. Please try again or switch models.",
      });
    } else if (err.status === 429) {
      console.warn("[AI Provider 429]", err.message);
      sendSSE(res, "error", {
        error: "AI provider rate limit reached. Please wait a few seconds or switch models.",
        retryAfter: 10,
      });
    } else {
      console.error("[AI Assist Error]", err.message);
      sendSSE(res, "error", {
        error: err.message || "AI generation failed. Please try again.",
      });
    }
  } finally {
    inFlightRequests.delete(requestFingerprint);
    if (!res.writableEnded) {
      res.end();
    }
  }
};
