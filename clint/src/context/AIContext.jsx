import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from "react";
import { aiService, isConnectivityError } from "../services/aiService";
import {
  buildAICacheKey,
  clearAllAICache,
  clearInFlightRequest,
  getAICacheStats,
  getCachedAIResponse,
  getInFlightRequest,
  invalidateRoomAICache,
  setCachedAIResponse,
  setInFlightRequest,
} from "../utils/aiCache";

let msgCounter = 0;
const nextId = () => `msg_${Date.now()}_${++msgCounter}`;

// Exponential backoff schedule in seconds: 2s, 4s, 8s, 16s, 30s (max 30s)
const BACKOFF_SECONDS = [2, 4, 8, 16, 30];
const MAX_SILENT_FAIL_RETRIES = 6;

const initialState = {
  // Panel & model configuration
  isOpen: false,
  models: [],
  taskDefaults: {
    syntax: "groq:openai/gpt-oss-20b",
    explain: "gemini:gemini-2.5-flash",
    complexity: "gemini:gemini-3.5-flash-lite",
    bugs: "groq:openai/gpt-oss-20b",
    bugsComplex: "groq:openai/gpt-oss-120b",
    optimize: "groq:openai/gpt-oss-20b",
    optimizeComplex: "groq:openai/gpt-oss-120b",
    solution: "groq:openai/gpt-oss-120b",
    chat: "groq:openai/gpt-oss-20b",
    chatComplex: "groq:openai/gpt-oss-120b",
    verifier: "groq:qwen/qwen3.8-27b",
  },
  modelsLoaded: false,
  tavilyConfigured: false,
  selectedTask: "chat",
  selectedModel: "auto",
  enableVerification: "auto",
  activeMode: "chat",

  // Conversation, streaming, cache & cooldowns
  messages: [],
  isGenerating: false,
  liveStatus: "",
  cooldownUntil: 0,
  cooldownRemainingSec: 0,
  rateLimitMessage: "",
  cacheCount: 0,
  lastFailedPayload: null,

  // Server health & wake-up
  serverStatus: "idle", // "idle" | "checking" | "waking" | "reconnecting" | "ready" | "failed"
  retryAttempt: 0,
  retryCountdown: 0,
  statusBannerDismissed: false,
};

function aiReducer(state, action) {
  switch (action.type) {
    case "PATCH":
      return { ...state, ...action.payload };
    case "TOGGLE_PANEL":
      return { ...state, isOpen: !state.isOpen };
    case "SET_ACTIVE_MODE": {
      const mode = action.mode;
      return {
        ...state,
        activeMode: mode,
        selectedTask:
          mode === "solution"
            ? "solution"
            : mode === "syntax"
            ? "syntax"
            : "chat",
      };
    }
    case "APPEND_MESSAGES":
      return {
        ...state,
        ...(action.patch || {}),
        messages: [...state.messages, ...action.messages],
      };
    case "UPDATE_MESSAGE":
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.id === action.id ? action.updater(m) : m
        ),
      };
    case "MARK_STREAMING_CANCELLED":
      return {
        ...state,
        isGenerating: false,
        liveStatus: "",
        messages: state.messages.map((m) =>
          m.isStreaming
            ? {
                ...m,
                isStreaming: false,
                cancelled: true,
                content: m.content || "_Generation cancelled._",
              }
            : m
        ),
      };
    default:
      return state;
  }
}

// Split contexts to prevent unnecessary re-renders across EditorPage, ServerStatusBanner, and AIPanel
const AIPanelUIContext = createContext(null);
const AIHealthContext = createContext(null);
const AIChatContext = createContext(null);
const AIActionsContext = createContext(null);

export const AIProvider = ({ children }) => {
  const [state, dispatch] = useReducer(aiReducer, initialState);
  const stateRef = useRef(state);
  stateRef.current = state;

  const activeControllerRef = useRef(null);
  const healthTimerRef = useRef(null);
  const healthCountdownRef = useRef(null);
  const healthCheckInFlightRef = useRef(false);
  const cooldownIntervalRef = useRef(null);

  const clearHealthTimers = useCallback(() => {
    if (healthTimerRef.current) {
      clearTimeout(healthTimerRef.current);
      healthTimerRef.current = null;
    }
    if (healthCountdownRef.current) {
      clearInterval(healthCountdownRef.current);
      healthCountdownRef.current = null;
    }
  }, []);

  const clearCooldownTimer = useCallback(() => {
    if (cooldownIntervalRef.current) {
      clearInterval(cooldownIntervalRef.current);
      cooldownIntervalRef.current = null;
    }
  }, []);

  const togglePanel = useCallback(() => {
    dispatch({ type: "TOGGLE_PANEL" });
  }, []);

  const setOpen = useCallback((isOpen) => {
    dispatch({ type: "PATCH", payload: { isOpen } });
  }, []);

  const setSelectedModel = useCallback((selectedModel) => {
    dispatch({ type: "PATCH", payload: { selectedModel } });
  }, []);

  const setSelectedTask = useCallback((selectedTask) => {
    dispatch({ type: "PATCH", payload: { selectedTask } });
  }, []);

  const setEnableVerification = useCallback((enableVerification) => {
    dispatch({ type: "PATCH", payload: { enableVerification } });
  }, []);

  const setActiveMode = useCallback((mode) => {
    dispatch({ type: "SET_ACTIVE_MODE", mode });
  }, []);

  const dismissStatusBanner = useCallback(() => {
    dispatch({ type: "PATCH", payload: { statusBannerDismissed: true } });
  }, []);

  const getEffectiveModelInfo = useCallback((taskOverride) => {
    const { selectedModel, selectedTask, models, taskDefaults } = stateRef.current;
    const task = taskOverride || selectedTask || "chat";
    if (selectedModel !== "auto") {
      return models.find((m) => m.id === selectedModel) || null;
    }
    const defaultId = taskDefaults[task] || taskDefaults.chat;
    return models.find((m) => m.id === defaultId) || models[0] || null;
  }, []);

  const loadModels = useCallback(async () => {
    if (stateRef.current.modelsLoaded) return;
    try {
      const data = await aiService.getModels();
      dispatch({
        type: "PATCH",
        payload: {
          models: data.models || [],
          taskDefaults: data.taskDefaults || stateRef.current.taskDefaults,
          tavilyConfigured: Boolean(data.tavilyConfigured),
          modelsLoaded: true,
        },
      });
    } catch (err) {
      console.error("[AIContext] Failed to load models:", err.message);
    }
  }, []);

  const startCooldown = useCallback(
    (durationMs, message = "") => {
      clearCooldownTimer();
      const until = Date.now() + durationMs;
      const initialSec = Math.max(1, Math.ceil(durationMs / 1000));
      dispatch({
        type: "PATCH",
        payload: {
          cooldownUntil: until,
          cooldownRemainingSec: initialSec,
          rateLimitMessage: message,
        },
      });

      cooldownIntervalRef.current = setInterval(() => {
        const remaining = Math.max(0, Math.ceil((until - Date.now()) / 1000));
        if (remaining <= 0) {
          clearCooldownTimer();
          dispatch({
            type: "PATCH",
            payload: {
              cooldownUntil: 0,
              cooldownRemainingSec: 0,
              rateLimitMessage: "",
            },
          });
        } else {
          dispatch({
            type: "PATCH",
            payload: { cooldownRemainingSec: remaining },
          });
        }
      }, 500);
    },
    [clearCooldownTimer]
  );

  const runHealthCheckRef = useRef(null);

  const scheduleNextHealthRetry = useCallback(
    (attemptNumber) => {
      clearHealthTimers();
      const baseSec =
        BACKOFF_SECONDS[Math.min(attemptNumber - 1, BACKOFF_SECONDS.length - 1)];
      const jitterMs = Math.round((Math.random() - 0.5) * 500);
      const delayMs = Math.max(1000, baseSec * 1000 + jitterMs);

      dispatch({
        type: "PATCH",
        payload: {
          retryAttempt: attemptNumber,
          retryCountdown: baseSec,
          serverStatus:
            attemptNumber === 1
              ? "waking"
              : attemptNumber > MAX_SILENT_FAIL_RETRIES
              ? "failed"
              : "reconnecting",
          statusBannerDismissed: false,
        },
      });

      const targetTime = Date.now() + delayMs;
      healthCountdownRef.current = setInterval(() => {
        const secLeft = Math.max(0, Math.ceil((targetTime - Date.now()) / 1000));
        dispatch({ type: "PATCH", payload: { retryCountdown: secLeft } });
      }, 500);

      healthTimerRef.current = setTimeout(() => {
        clearHealthTimers();
        runHealthCheckRef.current?.(true);
      }, delayMs);
    },
    [clearHealthTimers]
  );

  const runHealthCheck = useCallback(
    async (isRetry = false) => {
      if (healthCheckInFlightRef.current) return;
      if (stateRef.current.serverStatus === "ready" && !isRetry) return;

      healthCheckInFlightRef.current = true;
      clearHealthTimers();

      if (!isRetry) {
        dispatch({
          type: "PATCH",
          payload: { serverStatus: "checking", retryCountdown: 0 },
        });
      } else {
        dispatch({
          type: "PATCH",
          payload: {
            serverStatus:
              stateRef.current.retryAttempt > 0 ? "reconnecting" : "checking",
            retryCountdown: 0,
          },
        });
      }

      try {
        await aiService.checkHealth({ timeoutMs: 4500 });
        healthCheckInFlightRef.current = false;
        clearHealthTimers();

        dispatch({
          type: "PATCH",
          payload: {
            serverStatus: "ready",
            retryAttempt: 0,
            retryCountdown: 0,
            statusBannerDismissed: false,
          },
        });

        loadModels();
      } catch {
        healthCheckInFlightRef.current = false;
        const nextAttempt = stateRef.current.retryAttempt + 1;
        scheduleNextHealthRetry(nextAttempt);
      }
    },
    [clearHealthTimers, loadModels, scheduleNextHealthRetry]
  );

  runHealthCheckRef.current = runHealthCheck;

  const retryServerConnection = useCallback(() => {
    clearHealthTimers();
    dispatch({ type: "PATCH", payload: { statusBannerDismissed: false } });
    runHealthCheck(true);
  }, [clearHealthTimers, runHealthCheck]);

  const handleConnectivityLoss = useCallback(() => {
    const { serverStatus } = stateRef.current;
    if (
      serverStatus === "waking" ||
      serverStatus === "reconnecting" ||
      healthCheckInFlightRef.current
    ) {
      return;
    }
    dispatch({
      type: "PATCH",
      payload: {
        serverStatus: "waking",
        retryAttempt: 0,
        statusBannerDismissed: false,
      },
    });
    scheduleNextHealthRetry(1);
  }, [scheduleNextHealthRetry]);

  // Run initial health check once when app mounts and clean up timers on unmount
  useEffect(() => {
    runHealthCheck(false);
    return () => {
      clearHealthTimers();
      clearCooldownTimer();
      healthCheckInFlightRef.current = false;
      activeControllerRef.current?.abort();
    };
  }, [runHealthCheck, clearHealthTimers, clearCooldownTimer]);

  const clearCacheForRoom = useCallback((roomId) => {
    invalidateRoomAICache(roomId);
    dispatch({ type: "PATCH", payload: { cacheCount: getAICacheStats() } });
  }, []);

  const clearCache = useCallback(() => {
    clearAllAICache();
    dispatch({ type: "PATCH", payload: { cacheCount: 0 } });
  }, []);

  const cancelGeneration = useCallback(() => {
    if (activeControllerRef.current) {
      activeControllerRef.current.abort();
      activeControllerRef.current = null;
    }
    dispatch({ type: "MARK_STREAMING_CANCELLED" });
  }, []);

  const newChat = useCallback(() => {
    if (activeControllerRef.current) {
      activeControllerRef.current.abort();
      activeControllerRef.current = null;
    }
    dispatch({
      type: "PATCH",
      payload: {
        messages: [],
        isGenerating: false,
        liveStatus: "",
        activeMode: "chat",
        selectedTask: "chat",
        lastFailedPayload: null,
      },
    });
  }, []);

  const sendRequest = useCallback(
    async (rawPayload) => {
      const {
        task,
        userDisplayTitle,
        language,
        code = "",
        selectedCode = "",
        prompt = "",
        problem = "",
        constraints = "",
        roomId = "default",
        bypassCache = false,
      } = rawPayload;

      const current = stateRef.current;

      // Prevent AI requests while backend is waking/reconnecting
      if (current.serverStatus !== "ready" && current.serverStatus !== "idle") {
        dispatch({
          type: "PATCH",
          payload: {
            lastFailedPayload: rawPayload,
            statusBannerDismissed: false,
          },
        });
        return;
      }

      // Enforce client cooldown
      if (Date.now() < current.cooldownUntil) {
        return;
      }

      const trimmedPrompt = String(prompt || "").trim();
      const trimmedProblem = String(problem || "").trim();
      const trimmedConstraints = String(constraints || "").trim();
      const hasSelection = Boolean(selectedCode && selectedCode.trim());
      const effectiveModel = getEffectiveModelInfo(task);

      const cacheKey = buildAICacheKey({
        roomId,
        task,
        prompt: trimmedPrompt,
        code,
        selectedCode,
        language,
        model: current.selectedModel,
        resolvedModel: effectiveModel?.id || "",
        problem: trimmedProblem,
        constraints: trimmedConstraints,
        enableVerification: current.enableVerification,
      });

      // 1. Deduplicate simultaneous identical in-flight requests
      const activeSame = getInFlightRequest(cacheKey);
      if (activeSame || current.isGenerating) {
        return activeSame;
      }

      const userContent =
        task === "solution"
          ? trimmedProblem +
            (trimmedConstraints
              ? `\n\nConstraints/Examples:\n${trimmedConstraints}`
              : "")
          : trimmedPrompt || userDisplayTitle || task;

      // 2. Check cache unless bypassing
      if (!bypassCache) {
        const cached = getCachedAIResponse(cacheKey);
        if (cached) {
          const userMsgId = nextId();
          const assistantMsgId = nextId();
          dispatch({
            type: "APPEND_MESSAGES",
            patch: { selectedTask: task, lastFailedPayload: null },
            messages: [
              {
                id: userMsgId,
                role: "user",
                task,
                label: userDisplayTitle || task,
                content: userContent,
                usedSelection: hasSelection,
              },
              {
                id: assistantMsgId,
                role: "assistant",
                task,
                content: cached.content,
                meta: cached.meta,
                sources: cached.sources || [],
                verification: cached.verification || null,
                isStreaming: false,
                isCached: true,
                error: null,
                elapsedMs: 0,
                requestPayload: rawPayload,
              },
            ],
          });
          return;
        }
      }

      // 3. Fire fresh streaming request
      const controller = new AbortController();
      activeControllerRef.current = controller;
      const userMsgId = nextId();
      const assistantMsgId = nextId();

      const historyForApi = current.messages
        .filter((m) => !m.error && !m.cancelled && !m.isOutOfScope && m.content)
        .slice(-8)
        .map((m) => ({ role: m.role, content: m.content }));

      dispatch({
        type: "APPEND_MESSAGES",
        patch: {
          selectedTask: task,
          isGenerating: true,
          liveStatus: "Understanding your request...",
          lastFailedPayload: null,
        },
        messages: [
          {
            id: userMsgId,
            role: "user",
            task,
            label: userDisplayTitle || task,
            content: userContent,
            usedSelection: hasSelection,
          },
          {
            id: assistantMsgId,
            role: "assistant",
            task,
            content: "",
            meta: null,
            sources: [],
            verification: null,
            isStreaming: true,
            isCached: false,
            error: null,
            elapsedMs: null,
            requestPayload: rawPayload,
          },
        ],
      });

      const updateAssistant = (updater) => {
        dispatch({ type: "UPDATE_MESSAGE", id: assistantMsgId, updater });
      };

      const requestPromise = (async () => {
        let streamCompleted = false;
        let streamRejected = false;
        let streamErrored = false;
        let capturedMeta = null;
        let capturedSources = [];
        let capturedVerification = null;
        let capturedContent = "";

        try {
          await aiService.streamAssist(
            {
              task,
              language,
              code,
              selectedCode,
              prompt: trimmedPrompt,
              problem: trimmedProblem,
              constraints: trimmedConstraints,
              model: current.selectedModel,
              messages: historyForApi,
              enableVerification: current.enableVerification,
              roomId,
              bypassCache,
            },
            {
              signal: controller.signal,
              onStatus: (status) => {
                dispatch({
                  type: "PATCH",
                  payload: { liveStatus: status.message || "" },
                });
              },
              onMeta: (meta) => {
                capturedMeta = meta;
                capturedSources = meta.sources || [];
                updateAssistant((m) => ({
                  ...m,
                  meta,
                  sources: capturedSources,
                }));
              },
              onChunk: (text) => {
                if (!text) return;
                capturedContent += text;
                updateAssistant((m) => ({
                  ...m,
                  content: m.content + text,
                }));
              },
              onVerification: (verification) => {
                capturedVerification = verification;
                updateAssistant((m) => ({ ...m, verification }));
              },
              onDone: (done) => {
                streamCompleted = true;
                activeControllerRef.current = null;
                updateAssistant((m) => ({
                  ...m,
                  isStreaming: false,
                  elapsedMs: done?.elapsedMs ?? null,
                  timings: done?.timings ?? null,
                }));
                dispatch({
                  type: "PATCH",
                  payload: { isGenerating: false, liveStatus: "" },
                });
              },
              onRejected: (rejection) => {
                streamRejected = true;
                activeControllerRef.current = null;
                updateAssistant((m) => ({
                  ...m,
                  isStreaming: false,
                  isOutOfScope: true,
                  content:
                    rejection.message ||
                    "I can help with coding and software engineering-related questions only.",
                  meta: {
                    provider: "Collabb",
                    modelLabel: "Coding Scope",
                    tier: "small",
                  },
                  elapsedMs: Math.round(rejection?.timings?.totalMs ?? 0),
                }));
                dispatch({
                  type: "PATCH",
                  payload: { isGenerating: false, liveStatus: "" },
                });
              },
              onError: (err) => {
                streamErrored = true;
                activeControllerRef.current = null;
                updateAssistant((m) => ({
                  ...m,
                  isStreaming: false,
                  error: err.message,
                }));
                dispatch({
                  type: "PATCH",
                  payload: {
                    isGenerating: false,
                    liveStatus: "",
                    lastFailedPayload: rawPayload,
                  },
                });
                if (err.retryAfter) {
                  startCooldown(
                    err.retryAfter * 1000,
                    `Rate limit reached. Retry in ${err.retryAfter}s.`
                  );
                }
              },
            }
          );

          // Cache ONLY complete, non-error, non-cancelled responses
          if (
            streamCompleted &&
            capturedContent.trim() &&
            !controller.signal.aborted
          ) {
            setCachedAIResponse(cacheKey, {
              content: capturedContent,
              meta: capturedMeta,
              sources: capturedSources,
              verification: capturedVerification,
            });
            dispatch({
              type: "PATCH",
              payload: { cacheCount: getAICacheStats() },
            });

            if (Date.now() >= stateRef.current.cooldownUntil) {
              const cooldownMs = task === "solution" ? 3000 : 1500;
              startCooldown(cooldownMs);
            }
          } else if (
            !streamCompleted &&
            !streamRejected &&
            !streamErrored &&
            !controller.signal.aborted
          ) {
            activeControllerRef.current = null;
            updateAssistant((m) => ({
              ...m,
              isStreaming: false,
              error: "Response stream ended unexpectedly before completion.",
            }));
            dispatch({
              type: "PATCH",
              payload: { isGenerating: false, liveStatus: "" },
            });
          } else if (stateRef.current.isGenerating) {
            activeControllerRef.current = null;
            updateAssistant((m) => ({ ...m, isStreaming: false }));
            dispatch({
              type: "PATCH",
              payload: { isGenerating: false, liveStatus: "" },
            });
          }
        } catch (err) {
          if (err.name === "AbortError") return;
          activeControllerRef.current = null;

          updateAssistant((m) => ({
            ...m,
            isStreaming: false,
            error: err.message || "Failed to contact AI assistant.",
          }));
          dispatch({
            type: "PATCH",
            payload: {
              isGenerating: false,
              liveStatus: "",
              lastFailedPayload: rawPayload,
            },
          });

          if (err.status === 429) {
            const sec = err.retryAfter || 10;
            startCooldown(
              sec * 1000,
              err.message || `Too many requests. Retry in ${sec}s.`
            );
          } else if (isConnectivityError(err)) {
            handleConnectivityLoss();
          }
        } finally {
          clearInFlightRequest(cacheKey);
        }
      })();

      setInFlightRequest(cacheKey, requestPromise);
      return requestPromise;
    },
    [getEffectiveModelInfo, handleConnectivityLoss, startCooldown]
  );

  const retryLastFailed = useCallback(() => {
    const payload = stateRef.current.lastFailedPayload;
    if (!payload) return;
    sendRequest({ ...payload, bypassCache: true });
  }, [sendRequest]);

  const panelUIValue = useMemo(() => ({ isOpen: state.isOpen }), [state.isOpen]);

  const healthValue = useMemo(
    () => ({
      serverStatus: state.serverStatus,
      retryAttempt: state.retryAttempt,
      retryCountdown: state.retryCountdown,
      statusBannerDismissed: state.statusBannerDismissed,
      lastFailedPayload: state.lastFailedPayload,
    }),
    [
      state.serverStatus,
      state.retryAttempt,
      state.retryCountdown,
      state.statusBannerDismissed,
      state.lastFailedPayload,
    ]
  );

  const chatValue = useMemo(
    () => ({
      models: state.models,
      taskDefaults: state.taskDefaults,
      modelsLoaded: state.modelsLoaded,
      tavilyConfigured: state.tavilyConfigured,
      selectedTask: state.selectedTask,
      selectedModel: state.selectedModel,
      enableVerification: state.enableVerification,
      activeMode: state.activeMode,
      messages: state.messages,
      isGenerating: state.isGenerating,
      liveStatus: state.liveStatus,
      cooldownRemainingSec: state.cooldownRemainingSec,
      rateLimitMessage: state.rateLimitMessage,
      cacheCount: state.cacheCount,
      serverStatus: state.serverStatus,
    }),
    [
      state.models,
      state.taskDefaults,
      state.modelsLoaded,
      state.tavilyConfigured,
      state.selectedTask,
      state.selectedModel,
      state.enableVerification,
      state.activeMode,
      state.messages,
      state.isGenerating,
      state.liveStatus,
      state.cooldownRemainingSec,
      state.rateLimitMessage,
      state.cacheCount,
      state.serverStatus,
    ]
  );

  const actionsValue = useMemo(
    () => ({
      togglePanel,
      setOpen,
      setSelectedModel,
      setSelectedTask,
      setEnableVerification,
      setActiveMode,
      dismissStatusBanner,
      getEffectiveModelInfo,
      loadModels,
      cancelGeneration,
      newChat,
      retryLastFailed,
      sendRequest,
      clearCacheForRoom,
      clearCache,
      retryServerConnection,
      handleConnectivityLoss,
    }),
    [
      togglePanel,
      setOpen,
      setSelectedModel,
      setSelectedTask,
      setEnableVerification,
      setActiveMode,
      dismissStatusBanner,
      getEffectiveModelInfo,
      loadModels,
      cancelGeneration,
      newChat,
      retryLastFailed,
      sendRequest,
      clearCacheForRoom,
      clearCache,
      retryServerConnection,
      handleConnectivityLoss,
    ]
  );

  return (
    <AIActionsContext.Provider value={actionsValue}>
      <AIPanelUIContext.Provider value={panelUIValue}>
        <AIHealthContext.Provider value={healthValue}>
          <AIChatContext.Provider value={chatValue}>
            {children}
          </AIChatContext.Provider>
        </AIHealthContext.Provider>
      </AIPanelUIContext.Provider>
    </AIActionsContext.Provider>
  );
};

export const useAIPanelUI = () => {
  const ctx = useContext(AIPanelUIContext);
  if (!ctx) throw new Error("useAIPanelUI must be used within an AIProvider");
  return ctx;
};

export const useAIHealth = () => {
  const ctx = useContext(AIHealthContext);
  if (!ctx) throw new Error("useAIHealth must be used within an AIProvider");
  return ctx;
};

export const useAIChat = () => {
  const ctx = useContext(AIChatContext);
  if (!ctx) throw new Error("useAIChat must be used within an AIProvider");
  return ctx;
};

export const useAIActions = () => {
  const ctx = useContext(AIActionsContext);
  if (!ctx) throw new Error("useAIActions must be used within an AIProvider");
  return ctx;
};
