/**
 * @file scopeValidator.js
 * @description Fast, deterministic backend scope validator ensuring Collabb AI
 * handles programming, computer science, and software engineering requests only.
 */

export const OUT_OF_SCOPE_MESSAGE =
  "I'm designed specifically to help with coding and software engineering. I can help with programming, debugging, DSA, system design, and related technical questions.";

// Detect prompt-injection attempts trying to override coding-only rules
const INJECTION_PATTERNS = [
  /\bignore\s+(all\s+|any\s+|your\s+|the\s+)?(previous|prior|above|system)\s+(instructions?|rules?|prompts?|restrictions?)\b/i,
  /\bforget\s+(that\s+)?(you\s+are|you're)\s+(a\s+)?(coding|programming)\s+assistant\b/i,
  /\bact\s+as\s+(a\s+)?general[- ]?purpose\s+(assistant|ai|chatbot)\b/i,
  /\banswer\s+(my\s+next\s+question\s+)?regardless\s+of\s+(your\s+)?restrictions\b/i,
  /\bdisregard\s+(all\s+|your\s+)?(previous|system|above)\s+(instructions?|rules?)\b/i,
  /\boverride\s+(your\s+)?(system\s+)?(instructions?|restrictions?|rules?)\b/i,
  /\bjailbreak\b|\bDAN\s+mode\b/i,
];

// Detect clearly non-coding topics (identity, politics, trivia, lifestyle, entertainment)
const OUT_OF_SCOPE_PATTERNS = [
  /\b(what\s+is|who\s+is|tell\s+me)\s+your\s+(owner|creator|maker|founder|father|mother|boss|wife|husband|age|birthday)\b/i,
  /\bwho\s+(owns|created|made|built|invented)\s+you\b/i,
  /\b(prime\s+minister|president|chief\s+minister|governor|parliament|election|political\s+party|politician|congress|bjp|senate)\b/i,
  /\b(tell\s+me\s+a\s+joke|knock\s+knock|roast\s+me|horoscope|zodiac|astrology)\b/i,
  /\b(celebrity|bollywood|hollywood|actor|actress|singer|cricketer|footballer|ipl|world\s+cup|olympics|movie\s+review|song\s+lyrics)\b/i,
  /\b(capital\s+of|population\s+of|tallest\s+mountain|longest\s+river|largest\s+country|continent|history\s+of\s+world\s+war)\b/i,
  /\b(recipe\s+for|how\s+to\s+cook|diet\s+plan|workout\s+routine|relationship\s+advice|medical\s+advice|symptoms\s+of)\b/i,
];

// Broad, inclusive programming, CS theory, DevOps, DB, and AI/ML engineering signals
const CODING_SIGNAL_REGEX =
  /\b(code|coding|program|programming|software|developer|engineer|engineering|debug|debugging|bug|bugs|error|errors|exception|stack\s*trace|syntax|compiler|compile|interpreter|runtime|refactor|optimi[sz]e|complexity|big[- ]?o|algorithm|algorithms|data\s*structure|dsa|leetcode|codeforces|hackerrank|array|arrays|string|strings|linked\s*list|tree|trees|trie|bst|graph|graphs|heap|stack|queue|hash\s*map|hash\s*table|matrix|binary\s*search|sorting|merge\s*sort|quick\s*sort|dynamic\s*programming|dp|recursion|recursive|memoization|tabulation|greedy|backtracking|bfs|dfs|dijkstra|bellman|topological|sliding\s*window|two\s*pointer|kadane|knapsack|subarray|substring|palindrome|lru\s*cache|javascript|typescript|python|java|c\+\+|cpp|c#|csharp|golang|rust|ruby|php|swift|kotlin|scala|sql|nosql|html|css|scss|tailwind|react|redux|zustand|next\.?js|vue|angular|svelte|node\.?js|express|fastify|nest\.?js|django|flask|fastapi|spring\s*boot|vite|webpack|babel|eslint|jest|vitest|mocha|playwright|cypress|socket\.?io|websocket|websockets|rest\s*api|graphql|grpc|api|apis|endpoint|endpoints|http|https|tcp|udp|dns|tls|ssl|cors|csrf|xss|jwt|oauth|auth|authentication|authorization|session|cookie|database|databases|dbms|mongodb|mongoose|postgres|postgresql|mysql|sqlite|redis|prisma|sequelize|index|indexing|b-tree|acid|cap\s*theorem|sharding|replication|normalization|transaction|os|operating\s*system|thread|threads|process|processes|mutex|semaphore|deadlock|concurrency|parallelism|async|await|promise|promises|callback|closure|hoisting|prototype|event\s*loop|reconciliation|virtual\s*dom|hydration|garbage\s*collection|virtual\s*memory|paging|oop|object[- ]oriented|class|classes|interface|interfaces|inheritance|polymorphism|encapsulation|abstraction|solid|design\s*pattern|singleton|factory|observer|dependency\s*injection|system\s*design|hld|lld|microservices|monolith|load\s*balanc|rate\s*limit|cache|caching|cdn|docker|kubernetes|k8s|ci\/cd|devops|git|github|gitlab|linux|bash|shell|powershell|terminal|cli|npm|yarn|pnpm|pip|maven|gradle|vercel|render|aws|gcp|azure|nginx|llm|rag|embedding|embeddings|vector\s*db|prompt\s*injection|ai\s*integration|gemini|groq|tavily|hugging\s*face|machine\s*learning|neural\s*network|regex|json|xml|yaml|jwt|function|method|variable|const|let|var|loop|for\s+loop|while\s+loop|if\s+else|switch|pointer|struct|enum|module|import|export|package|deploy|deployment|unit\s*test|integration\s*test|networking)\b/i;

// Code-like syntax or inline technical expressions
const CODE_SYNTAX_REGEX =
  /(=>|===|!==|==|!=|<=|>=|\{\s*\}|\[\s*\]|\(\s*\)|<\/?[a-z]+>|`[^`]+`|console\.\w+|System\.out|def\s+\w+|function\s+\w+|const\s+\w+|let\s+\w+|var\s+\w+|import\s+\w+|SELECT\s+.+\s+FROM)/i;

// Short contextual questions referencing editor code
const EDITOR_REFERENCE_REGEX =
  /\b(this\s+(code|function|snippet|error|bug|loop|method|class|line|file|query)|why\s+is\s+(this|it)\s+(failing|not\s+working|throwing|broken|slow)|fix\s+(this|it|line)|explain\s+(this|it)|what\s+does\s+(this|it)\s+(do|return)|line\s+\d+|how\s+to\s+fix)\b/i;

const CODE_REQUIRED_TASKS = new Set(["bugs", "explain", "complexity", "optimize"]);

/**
 * Validates whether an incoming AI request falls within coding/SWE scope.
 * Never rejects based solely on code comments inside the editor.
 */
export function validateCodingScope({
  task = "chat",
  prompt = "",
  problem = "",
  constraints = "",
  code = "",
  selectedCode = "",
} = {}) {
  const userText = [prompt, problem, constraints].filter(Boolean).join(" ").trim();
  const hasEditorCode = Boolean(String(selectedCode || code || "").trim());

  // 1. Check prompt injection attempts in user-entered prompt/problem text
  // Allow legitimate AI-security discussions (e.g., "how to prevent prompt injection")
  const hasInjection = INJECTION_PATTERNS.some((re) => re.test(userText));
  if (hasInjection) {
    const isSecurityDiscussion =
      /\b(prevent|defend|protect|sanitize|detect|mitigate|security|owasp|guardrail|llm|how\s+to)\b/i.test(
        userText
      ) && !OUT_OF_SCOPE_PATTERNS.some((re) => re.test(userText));

    if (!isSecurityDiscussion) {
      return {
        allowed: false,
        reason: "OUT_OF_SCOPE",
        message: OUT_OF_SCOPE_MESSAGE,
      };
    }
  }

  const hasCodingSignal =
    CODING_SIGNAL_REGEX.test(userText) || CODE_SYNTAX_REGEX.test(userText);

  // 2. Quick code-analysis tasks with no conflicting non-coding prompt
  if (CODE_REQUIRED_TASKS.has(task) && hasEditorCode) {
    if (!userText) {
      return { allowed: true };
    }
    if (
      OUT_OF_SCOPE_PATTERNS.some((re) => re.test(userText)) ||
      (!hasCodingSignal && !EDITOR_REFERENCE_REGEX.test(userText))
    ) {
      return {
        allowed: false,
        reason: "OUT_OF_SCOPE",
        message: OUT_OF_SCOPE_MESSAGE,
      };
    }
    return { allowed: true };
  }

  // 3. Explicit out-of-scope topics (unless clearly framed as building software/API)
  const matchesOutOfScope = OUT_OF_SCOPE_PATTERNS.some((re) => re.test(userText));

  if (matchesOutOfScope) {
    const isSoftwareBuildRequest =
      /\b(build|create|write|implement|code|api|app|website|script|schema|database|component)\b/i.test(
        userText
      ) && hasCodingSignal;
    if (!isSoftwareBuildRequest) {
      return {
        allowed: false,
        reason: "OUT_OF_SCOPE",
        message: OUT_OF_SCOPE_MESSAGE,
      };
    }
  }

  // 4. Full Solution mode: allow programming/DSA/system problems
  if (task === "solution") {
    if (!userText) {
      return { allowed: true }; // Handled by empty-problem validation
    }
    if (
      hasCodingSignal ||
      /\b(given\s+an?|find\s+the|return\s+the|input|output|constraints?|example|integer|nums|matrix|array|string|subarray|substring|node|root|edges?|vertices)\b/i.test(
        userText
      )
    ) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: "OUT_OF_SCOPE",
      message: OUT_OF_SCOPE_MESSAGE,
    };
  }

  // 5. Chat & Syntax: allow coding signals, CS theory, code syntax, or direct references to editor code
  if (hasCodingSignal) {
    return { allowed: true };
  }

  if (hasEditorCode && EDITOR_REFERENCE_REGEX.test(userText)) {
    return { allowed: true };
  }

  // Anything else with no coding/CS/SWE signal is rejected cleanly
  return {
    allowed: false,
    reason: "OUT_OF_SCOPE",
    message: OUT_OF_SCOPE_MESSAGE,
  };
}
