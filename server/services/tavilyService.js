/**
 * @file tavilyService.js
 * @description Optional Tavily web search tool for up-to-date docs, APIs, and frameworks.
 */

const TAVILY_ENDPOINT = "https://api.tavily.com/search";

const SEARCH_INTENT_REGEX =
  /\b(latest|current|newest|recent|2025|2026|docs|documentation|official\s+api|changelog|release\s+notes|breaking\s+change|deprecated|migration|upgrade|npm\s+package|vite\s*\d+|react\s*19|next\.?js\s*1[456]|tailwind\s*v?4|express\s*5|gemini\s+api|groq\s+api|tavily|hugging\s*face|error\s*code)\b/i;

const BASIC_ONLY_TASKS = new Set(["explain", "complexity", "optimize"]);

/**
 * Decides whether internet research via Tavily adds real value.
 * Avoids searching for basic programming questions or local-only code analysis.
 */
export function shouldSearchWithTavily({
  task,
  prompt = "",
  enableSearch = "auto",
}) {
  if (!process.env.TAVILY_KEY) return false;
  if (enableSearch === false) return false;
  if (enableSearch === true) return Boolean(prompt.trim());

  if (BASIC_ONLY_TASKS.has(task)) return false;

  // For syntax or general chat, only search if up-to-date docs/APIs/versions are referenced
  if (task === "syntax" || task === "chat" || task === "bugs") {
    return SEARCH_INTENT_REGEX.test(prompt);
  }

  return false;
}

/**
 * Builds a concise search query from user prompt + active language.
 */
function buildSearchQuery(prompt, language) {
  const cleaned = prompt.replace(/```[\s\S]*?```/g, "").trim();
  const base = cleaned.slice(0, 220);
  if (
    language &&
    language !== "unknown" &&
    !base.toLowerCase().includes(language.toLowerCase())
  ) {
    return `${language} ${base}`;
  }
  return base;
}

/**
 * Queries Tavily and returns trimmed snippets + source links.
 * Returns { contextText, sources } and never throws on transient failures.
 */
export async function searchWithTavily({ prompt, language, signal }) {
  const apiKey = process.env.TAVILY_KEY;
  if (!apiKey) return { contextText: "", sources: [] };

  const query = buildSearchQuery(prompt, language);
  if (!query) return { contextText: "", sources: [] };

  try {
    const combinedSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(8000)])
      : AbortSignal.timeout(8000);

    const response = await fetch(TAVILY_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        search_depth: "basic",
        max_results: 4,
        include_answer: false,
      }),
      signal: combinedSignal,
    });

    if (!response.ok) {
      console.warn(`[Tavily] HTTP ${response.status}`);
      return { contextText: "", sources: [] };
    }

    const data = await response.json();
    const results = Array.isArray(data.results) ? data.results.slice(0, 4) : [];
    if (results.length === 0) return { contextText: "", sources: [] };

    const sources = results.map((r) => ({
      title: r.title || r.url,
      url: r.url,
    }));

    const contextText = results
      .map((r, i) => {
        const snippet = String(r.content || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 450);
        return `[${i + 1}] ${r.title}\nURL: ${r.url}\nSnippet: ${snippet}`;
      })
      .join("\n\n");

    return { contextText, sources };
  } catch (err) {
    if (err.name === "AbortError" && signal?.aborted) {
      throw err;
    }
    console.warn("[Tavily] Search skipped:", err.message);
    return { contextText: "", sources: [] };
  }
}
