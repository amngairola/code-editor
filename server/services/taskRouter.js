/**
 * @file taskRouter.js
 * @description Task-based default model router and optional verification selector.
 */

import {
  DEFAULT_ROUTES,
  TASK_DEFAULT_MODELS,
  getEnabledModels,
  getModelById,
} from "../config/models.js";

const COMPLEX_CHAT_REGEX =
  /\b(dynamic programming|dp|graph|tree|trie|segment tree|dijkstra|bellman|backtrack|knapsack|complexity|prove|race condition|deadlock|memory leak|architecture|refactor|optimize|algorithm|leetcode|codeforces|edge case|time limit|space limit|concurrency|async)\b/i;

const SIMPLE_TASKS = new Set(["syntax", "explain", "complexity"]);

function pickFirstAvailable(preferredIds) {
  for (const id of preferredIds) {
    const model = getModelById(id);
    if (model) return model;
  }
  const enabled = getEnabledModels();
  return enabled[0] || null;
}

/**
 * Classifies whether a request is "simple" or "complex".
 */
export function classifyComplexity({ task, code = "", prompt = "", problem = "" }) {
  if (task === "solution") return "complex";
  if (SIMPLE_TASKS.has(task)) return "simple";

  const lineCount = code ? code.split("\n").length : 0;

  if (task === "bugs") {
    return lineCount > 60 || COMPLEX_CHAT_REGEX.test(prompt) ? "complex" : "simple";
  }

  if (task === "optimize") {
    return lineCount > 35 || COMPLEX_CHAT_REGEX.test(code + " " + prompt)
      ? "complex"
      : "simple";
  }

  if (
    problem.trim().length > 0 ||
    prompt.length > 350 ||
    lineCount > 50 ||
    COMPLEX_CHAT_REGEX.test(prompt)
  ) {
    return "complex";
  }

  return "simple";
}

function getPreferredAutoIds(task, complexity) {
  if (task === "syntax") {
    return [TASK_DEFAULT_MODELS.syntax, DEFAULT_ROUTES.small, DEFAULT_ROUTES.smallFallback];
  }
  if (task === "explain") {
    return [TASK_DEFAULT_MODELS.explain, DEFAULT_ROUTES.small, DEFAULT_ROUTES.smallFallback];
  }
  if (task === "complexity") {
    return [TASK_DEFAULT_MODELS.complexity, DEFAULT_ROUTES.smallFallback, DEFAULT_ROUTES.small];
  }
  if (task === "bugs") {
    return complexity === "complex"
      ? [TASK_DEFAULT_MODELS.bugs_complex, DEFAULT_ROUTES.large, DEFAULT_ROUTES.largeFallback]
      : [TASK_DEFAULT_MODELS.bugs_simple, DEFAULT_ROUTES.small, DEFAULT_ROUTES.smallFallback];
  }
  if (task === "optimize") {
    return complexity === "complex"
      ? [TASK_DEFAULT_MODELS.optimize_complex, DEFAULT_ROUTES.large, DEFAULT_ROUTES.largeFallback]
      : [TASK_DEFAULT_MODELS.optimize_simple, DEFAULT_ROUTES.small, DEFAULT_ROUTES.smallFallback];
  }
  if (task === "solution") {
    return [TASK_DEFAULT_MODELS.solution, DEFAULT_ROUTES.large, DEFAULT_ROUTES.largeFallback];
  }

  return complexity === "complex"
    ? [TASK_DEFAULT_MODELS.chat_complex, DEFAULT_ROUTES.large, DEFAULT_ROUTES.largeFallback]
    : [TASK_DEFAULT_MODELS.chat_simple, DEFAULT_ROUTES.small, DEFAULT_ROUTES.smallFallback];
}

/**
 * Resolves primary model, fallback model, complexity tier, and whether to verify.
 */
export function routeTask({
  task,
  selectedModel = "auto",
  code = "",
  prompt = "",
  problem = "",
  enableVerification = "auto",
}) {
  const complexity = classifyComplexity({ task, code, prompt, problem });
  const manualModel =
    selectedModel && selectedModel !== "auto"
      ? getModelById(selectedModel)
      : null;

  if (selectedModel && selectedModel !== "auto" && !manualModel) {
    const err = new Error(`Invalid or unavailable model selected: ${selectedModel}`);
    err.status = 400;
    throw err;
  }

  const primaryModel =
    manualModel || pickFirstAvailable(getPreferredAutoIds(task, complexity));

  if (!primaryModel) {
    const err = new Error("No AI providers are configured on the server.");
    err.status = 503;
    throw err;
  }

  const fallbackOrder =
    complexity === "complex"
      ? [DEFAULT_ROUTES.largeFallback, DEFAULT_ROUTES.large, DEFAULT_ROUTES.smallFallback]
      : [DEFAULT_ROUTES.smallFallback, DEFAULT_ROUTES.small];

  const fallbackModel =
    fallbackOrder
      .map((id) => getModelById(id))
      .find((m) => m && m.id !== primaryModel.id) || null;

  const crossProviderFallback =
    fallbackOrder
      .map((id) => getModelById(id))
      .find((m) => m && m.id !== primaryModel.id && m.provider !== primaryModel.provider) ||
    fallbackModel;

  let shouldVerify = false;
  if (enableVerification === true) {
    shouldVerify =
      complexity === "complex" ||
      task === "solution" ||
      task === "bugs" ||
      task === "optimize";
  } else if (enableVerification === "auto") {
    shouldVerify = task === "solution";
  }

  let verifierModel = null;
  if (shouldVerify) {
    const verifierCandidates =
      primaryModel.id === TASK_DEFAULT_MODELS.verifier
        ? [TASK_DEFAULT_MODELS.verifierAlt, DEFAULT_ROUTES.smallFallback]
        : [TASK_DEFAULT_MODELS.verifier, TASK_DEFAULT_MODELS.verifierAlt];
    verifierModel =
      verifierCandidates
        .map((id) => getModelById(id))
        .find((m) => m && m.id !== primaryModel.id) || null;
  }

  return {
    complexity,
    primaryModel,
    fallbackModel,
    crossProviderFallback,
    verifierModel,
    shouldVerify: Boolean(shouldVerify && verifierModel),
    isAuto: !manualModel,
  };
}
