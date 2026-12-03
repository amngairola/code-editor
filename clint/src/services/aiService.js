const BACKEND_URL =
  import.meta.env.VITE_REACT_APP_BACKEND_URL || "http://localhost:3000";

export function isConnectivityError(err) {
  if (!err) return false;
  if (err.isConnectivityError) return true;
  if (err.name === "TimeoutError") return true;
  if (err.name === "TypeError") return true; // fetch network failures in browsers
  const msg = String(err.message || "").toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed") ||
    msg.includes("err_connection_refused") ||
    msg.includes("timed out")
  );
}

export const aiService = {
  /**
   * Lightweight backend health check (no AI/DB calls).
   */
  checkHealth: async ({ timeoutMs = 4500, signal } = {}) => {
    const combinedSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs);

    try {
      const response = await fetch(`${BACKEND_URL}/api/health`, {
        method: "GET",
        cache: "no-store",
        signal: combinedSignal,
      });

      if (!response.ok) {
        const err = new Error(`Health check returned HTTP ${response.status}`);
        err.status = response.status;
        // 502/503/504 indicate sleeping/starting gateway rather than app logic error
        err.isConnectivityError = response.status >= 502 && response.status <= 504;
        throw err;
      }

      return response.json();
    } catch (err) {
      if (err.name === "AbortError" && signal?.aborted) throw err;
      err.isConnectivityError =
        err.isConnectivityError ?? isConnectivityError(err);
      throw err;
    }
  },

  /**
   * Fetch verified models, per-task defaults, and provider availability.
   */
  getModels: async () => {
    const response = await fetch(`${BACKEND_URL}/api/ai/models`);
    if (!response.ok) {
      throw new Error("Failed to load available AI models.");
    }
    return response.json();
  },

  /**
   * Stream an AI coding assistant request via Server-Sent Events (SSE).
   */
  streamAssist: async (
    payload,
    { onStatus, onMeta, onChunk, onVerification, onDone, onRejected, onError, signal } = {}
  ) => {
    let response;
    try {
      response = await fetch(`${BACKEND_URL}/api/ai/assist`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (networkErr) {
      if (networkErr.name === "AbortError") throw networkErr;
      networkErr.isConnectivityError = true;
      throw networkErr;
    }

    if (!response.ok) {
      let errMessage = `Request failed (${response.status})`;
      let retryAfter = Number(response.headers.get("Retry-After")) || 0;
      try {
        const errBody = await response.json();
        errMessage = errBody.error || errMessage;
        if (errBody.retryAfter) retryAfter = Number(errBody.retryAfter);
      } catch {
        // Ignore non-JSON error body
      }
      const err = new Error(errMessage);
      err.status = response.status;
      if (retryAfter > 0) err.retryAfter = retryAfter;
      if (response.status >= 502 && response.status <= 504) {
        err.isConnectivityError = true;
      }
      throw err;
    }

    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const jsonData = await response.json();
      if (jsonData?.allowed === false) {
        onRejected?.(jsonData);
        return;
      }
    }

    if (!response.body) {
      throw new Error("Streaming response body is unavailable.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    const dispatchEvent = (eventName, rawData) => {
      if (!rawData) return;
      let parsed;
      try {
        parsed = JSON.parse(rawData);
      } catch {
        return;
      }

      switch (eventName) {
        case "status":
          onStatus?.(parsed);
          break;
        case "meta":
          onMeta?.(parsed);
          break;
        case "chunk":
          onChunk?.(parsed.text || "");
          break;
        case "verification":
          onVerification?.(parsed);
          break;
        case "done":
          onDone?.(parsed);
          break;
        case "error": {
          const streamErr = new Error(parsed.error || "AI generation failed.");
          if (parsed.retryAfter) streamErr.retryAfter = Number(parsed.retryAfter);
          onError?.(streamErr);
          break;
        }
        default:
          break;
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() || "";

      for (const frame of frames) {
        if (!frame.trim()) continue;
        let eventName = "message";
        const dataLines = [];

        for (const line of frame.split("\n")) {
          if (line.startsWith("event:")) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).trim());
          }
        }

        if (dataLines.length > 0) {
          dispatchEvent(eventName, dataLines.join("\n"));
        }
      }
    }
  },
};
