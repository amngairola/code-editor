/**
 * @file aiProvider.js
 * @description Unified streaming & non-streaming adapter for Groq, Gemini, and Hugging Face.
 */

import { PROVIDERS } from "../config/models.js";

function combineSignals(userSignal, timeoutMs) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!userSignal) return timeoutSignal;
  return AbortSignal.any([userSignal, timeoutSignal]);
}

function normalizeMessages(systemPrompt, messages = [], userPrompt = "") {
  const normalized = [];
  for (const m of messages) {
    if (!m?.content || (m.role !== "user" && m.role !== "assistant")) continue;
    normalized.push({ role: m.role, content: String(m.content) });
  }
  if (userPrompt) {
    normalized.push({ role: "user", content: userPrompt });
  }
  return { systemPrompt, normalized };
}

async function parseOpenAISSE(response, onChunk) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload);
        const delta = parsed.choices?.[0]?.delta?.content;
        if (delta) {
          fullText += delta;
          if (onChunk) onChunk(delta);
        }
      } catch {
        // Ignore partial SSE lines across chunk boundaries
      }
    }
  }
  return fullText;
}

async function parseGeminiSSE(response, onChunk) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;
      try {
        const parsed = JSON.parse(payload);
        const parts = parsed.candidates?.[0]?.content?.parts || [];
        for (const part of parts) {
          if (part.thought) continue;
          if (part.text) {
            fullText += part.text;
            if (onChunk) onChunk(part.text);
          }
        }
      } catch {
        // Ignore partial SSE JSON
      }
    }
  }
  return fullText;
}

async function callOpenAICompatible({
  baseUrl,
  apiKey,
  modelConfig,
  systemPrompt,
  messages,
  userPrompt,
  temperature,
  stream,
  onChunk,
  signal,
}) {
  const { normalized } = normalizeMessages(systemPrompt, messages, userPrompt);
  const fullMessages = systemPrompt
    ? [{ role: "system", content: systemPrompt }, ...normalized]
    : normalized;

  const body = {
    model: modelConfig.model,
    messages: fullMessages,
    temperature,
    max_tokens: modelConfig.maxTokens || 2048,
    stream,
  };

  if (modelConfig.reasoningEffort) {
    body.reasoning_effort = modelConfig.reasoningEffort;
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    let message = `${modelConfig.providerName} error (${response.status})`;
    try {
      const parsed = JSON.parse(errText);
      message = parsed.error?.message || parsed.error || message;
    } catch {
      if (errText) message = `${message}: ${errText.slice(0, 160)}`;
    }
    const err = new Error(message);
    err.status = response.status;
    throw err;
  }

  if (stream) {
    return parseOpenAISSE(response, onChunk);
  }

  const data = await response.json();
  return data.choices?.[0]?.message?.content || "";
}

async function callGemini({
  modelConfig,
  systemPrompt,
  messages,
  userPrompt,
  temperature,
  stream,
  onChunk,
  signal,
}) {
  const apiKey = process.env.GEMINI_API_KEY;
  const { normalized } = normalizeMessages(systemPrompt, messages, userPrompt);

  const contents = normalized.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));

  const body = {
    contents,
    generationConfig: {
      temperature,
      maxOutputTokens: modelConfig.maxTokens || 2048,
    },
  };

  if (systemPrompt) {
    body.systemInstruction = { parts: [{ text: systemPrompt }] };
  }

  const action = stream ? "streamGenerateContent?alt=sse&" : "generateContent?";
  const url = `${PROVIDERS.gemini.baseUrl}/models/${modelConfig.model}:${action}key=${apiKey}`;

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    let message = `Gemini error (${response.status})`;
    try {
      const parsed = JSON.parse(errText);
      message = parsed.error?.message || message;
    } catch {
      if (errText) message = `${message}: ${errText.slice(0, 160)}`;
    }
    const err = new Error(message);
    err.status = response.status;
    throw err;
  }

  if (stream) {
    return parseGeminiSSE(response, onChunk);
  }

  const data = await response.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  return parts
    .filter((p) => !p.thought && p.text)
    .map((p) => p.text)
    .join("");
}

/**
 * Streams or completes a chat request against any configured provider.
 */
export async function generateCompletion({
  modelConfig,
  systemPrompt,
  messages = [],
  userPrompt = "",
  temperature = 0.2,
  stream = true,
  onChunk = null,
  signal = null,
  timeoutMs = null,
}) {
  const effectiveSignal = combineSignals(
    signal,
    timeoutMs || modelConfig.timeoutMs || 30000
  );

  if (modelConfig.provider === "groq") {
    return callOpenAICompatible({
      baseUrl: PROVIDERS.groq.baseUrl,
      apiKey: process.env.GROQ_API_KEY,
      modelConfig,
      systemPrompt,
      messages,
      userPrompt,
      temperature,
      stream,
      onChunk,
      signal: effectiveSignal,
    });
  }

  if (modelConfig.provider === "huggingface") {
    return callOpenAICompatible({
      baseUrl: PROVIDERS.huggingface.baseUrl,
      apiKey: process.env.HUGGINGFACEHUB_API_TOKEN,
      modelConfig,
      systemPrompt,
      messages,
      userPrompt,
      temperature,
      stream,
      onChunk,
      signal: effectiveSignal,
    });
  }

  if (modelConfig.provider === "gemini") {
    return callGemini({
      modelConfig,
      systemPrompt,
      messages,
      userPrompt,
      temperature,
      stream,
      onChunk,
      signal: effectiveSignal,
    });
  }

  throw new Error(`Unsupported AI provider: ${modelConfig.provider}`);
}
