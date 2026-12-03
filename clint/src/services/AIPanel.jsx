import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Sparkles,
  PanelRightClose,
  Plus,
  Send,
  Square,
  Copy,
  Check,
  BookOpen,
  ShieldAlert,
  Activity,
  Zap,
  Code2,
  FileCheck2,
  Loader2,
  Globe,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  X,
  RefreshCw,
  SlidersHorizontal,
  Database,
  Clock,
} from "lucide-react";
import {
  useAIActions,
  useAIChat,
  useAIPanelUI,
} from "../context/AIContext";
import { AIResponseCard } from "./AIResponseCard";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Textarea } from "../components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";

const QUICK_ACTIONS = [
  { id: "explain", label: "Explain Code", icon: BookOpen },
  { id: "bugs", label: "Find Bugs", icon: ShieldAlert },
  { id: "complexity", label: "Complexity", icon: Activity },
  { id: "optimize", label: "Optimize", icon: Zap },
  { id: "syntax", label: "Syntax Help", icon: Code2 },
  { id: "solution", label: "Full Solution", icon: FileCheck2 },
];

export const AIPanel = ({
  codeRef,
  editorInstanceRef,
  currentLanguage,
  roomId,
}) => {
  const { isOpen } = useAIPanelUI();
  const {
    models,
    taskDefaults,
    selectedTask,
    selectedModel,
    enableVerification,
    activeMode,
    messages,
    isGenerating,
    liveStatus,
    cooldownRemainingSec,
    rateLimitMessage,
    cacheCount,
    serverStatus,
  } = useAIChat();
  const {
    togglePanel,
    setSelectedModel,
    setSelectedTask,
    setEnableVerification,
    setActiveMode,
    loadModels,
    newChat,
    cancelGeneration,
    sendRequest,
    clearCacheForRoom,
    retryServerConnection,
  } = useAIActions();

  const [input, setInput] = useState("");
  const [problemStatement, setProblemStatement] = useState("");
  const [problemConstraints, setProblemConstraints] = useState("");
  const [problemError, setProblemError] = useState("");
  const [copiedMsgId, setCopiedMsgId] = useState(null);
  const [selectionInfo, setSelectionInfo] = useState({ hasSelection: false, lines: 0 });

  const messagesContainerRef = useRef(null);
  const composerRef = useRef(null);

  useEffect(() => {
    if (isOpen && (serverStatus === "ready" || serverStatus === "idle")) {
      loadModels();
    }
  }, [isOpen, serverStatus, loadModels]);

  // Track Monaco selection only while panel is open (zero impact on editor sync)
  useEffect(() => {
    if (!isOpen) return;
    const editor = editorInstanceRef?.current;
    if (!editor) return;

    const updateSelection = () => {
      const sel = editor.getSelection();
      const model = editor.getModel();
      if (!sel || !model || sel.isEmpty()) {
        setSelectionInfo({ hasSelection: false, lines: 0 });
        return;
      }
      const selected = model.getValueInRange(sel);
      if (selected && selected.trim()) {
        setSelectionInfo({
          hasSelection: true,
          lines: selected.split("\n").length,
        });
      } else {
        setSelectionInfo({ hasSelection: false, lines: 0 });
      }
    };

    updateSelection();
    const disposable = editor.onDidChangeCursorSelection(updateSelection);
    return () => disposable?.dispose();
  }, [isOpen, editorInstanceRef]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, liveStatus]);

  const smallModels = useMemo(
    () => models.filter((m) => m.tier === "small"),
    [models]
  );
  const largeModels = useMemo(
    () => models.filter((m) => m.tier === "large"),
    [models]
  );

  // Active model indicator (shows exact resolved default when in Auto mode)
  const resolvedAutoModel = useMemo(() => {
    const defaultId = taskDefaults[selectedTask] || taskDefaults.chat;
    return models.find((m) => m.id === defaultId) || models[0] || null;
  }, [models, taskDefaults, selectedTask]);

  const manualModelObj = useMemo(
    () =>
      selectedModel !== "auto"
        ? models.find((m) => m.id === selectedModel) || null
        : null,
    [models, selectedModel]
  );

  const isServerBlocked =
    serverStatus !== "ready" && serverStatus !== "idle";
  const isActionDisabled =
    isGenerating || cooldownRemainingSec > 0 || isServerBlocked;

  const getEditorContext = () => {
    const editor = editorInstanceRef?.current;
    const model = editor?.getModel();
    const selection = editor?.getSelection();
    let selectedCode = "";

    if (editor && model && selection && !selection.isEmpty()) {
      selectedCode = model.getValueInRange(selection);
    }

    const fullCode = editor ? editor.getValue() : codeRef?.current || "";
    return {
      code: fullCode,
      selectedCode: selectedCode.trim() ? selectedCode : "",
    };
  };

  const handleQuickAction = (action) => {
    if (isActionDisabled) return;
    setSelectedTask(action.id);

    if (action.id === "solution") {
      setProblemError("");
      setActiveMode(activeMode === "solution" ? "chat" : "solution");
      return;
    }

    if (action.id === "syntax") {
      setActiveMode("syntax");
      if (input.trim()) {
        const { code, selectedCode } = getEditorContext();
        sendRequest({
          task: "syntax",
          userDisplayTitle: `Syntax Help (${currentLanguage})`,
          language: currentLanguage,
          code,
          selectedCode,
          prompt: input,
          roomId,
        });
        setInput("");
        setActiveMode("chat");
      } else {
        composerRef.current?.focus();
      }
      return;
    }

    setActiveMode("chat");
    const { code, selectedCode } = getEditorContext();
    sendRequest({
      task: action.id,
      userDisplayTitle: action.label,
      language: currentLanguage,
      code,
      selectedCode,
      prompt: input.trim(),
      roomId,
    });
    if (input.trim()) setInput("");
  };

  const handleSendChat = () => {
    if (isActionDisabled) return;
    const trimmed = input.trim();
    if (!trimmed) return;

    const { code, selectedCode } = getEditorContext();
    const task = activeMode === "syntax" ? "syntax" : "chat";

    sendRequest({
      task,
      userDisplayTitle:
        task === "syntax" ? `Syntax Help (${currentLanguage})` : "Question",
      language: currentLanguage,
      code,
      selectedCode,
      prompt: trimmed,
      roomId,
    });
    setInput("");
    if (activeMode === "syntax") setActiveMode("chat");
  };

  const handleSendSolution = (e) => {
    e.preventDefault();
    if (isActionDisabled) return;
    if (!problemStatement.trim()) {
      setProblemError("Please enter the complete problem statement first.");
      return;
    }
    setProblemError("");
    const { code, selectedCode } = getEditorContext();

    sendRequest({
      task: "solution",
      userDisplayTitle: `Full Solution (${currentLanguage})`,
      language: currentLanguage,
      code,
      selectedCode,
      problem: problemStatement,
      constraints: problemConstraints,
      prompt: input.trim(),
      roomId,
    });
    setActiveMode("chat");
    setInput("");
  };

  const handleRegenerate = (msg) => {
    if (isActionDisabled || !msg?.requestPayload) return;
    sendRequest({
      ...msg.requestPayload,
      bypassCache: true,
    });
  };

  const handleCopyFull = (id, text) => {
    navigator.clipboard.writeText(text);
    setCopiedMsgId(id);
    setTimeout(() => setCopiedMsgId(null), 1800);
  };

  const handleComposerKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendChat();
    }
  };

  return (
    <aside
      aria-label="AI Coding Assistant"
      aria-hidden={!isOpen}
      className={`relative bg-[#0b0b0e] flex flex-col transition-all duration-200 ease-out shrink-0 ${
        isOpen
          ? "fixed inset-y-0 right-0 z-50 w-full sm:w-[400px] md:static md:z-auto md:w-[390px] lg:w-[420px] md:h-screen md:sticky md:top-0 border-l border-zinc-800/90 shadow-2xl shadow-black/70 md:shadow-none"
          : "fixed inset-y-0 right-0 w-0 overflow-hidden pointer-events-none border-none opacity-0 md:static"
      }`}
    >
      {/* Subtle Aceternity-style streaming indicator bar */}
      {isGenerating && (
        <motion.div
          className="absolute top-0 left-0 h-[2px] w-1/3 bg-gradient-to-r from-transparent via-indigo-400 to-transparent z-20 pointer-events-none"
          animate={{ x: ["-100%", "400%"] }}
          transition={{ duration: 1.4, repeat: Infinity, ease: "linear" }}
        />
      )}

      {/* 1. AI Assistant Header */}
      <div className="flex items-center justify-between px-4 h-14 border-b border-zinc-800/80 bg-zinc-900/40 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-1.5 rounded-lg bg-indigo-500/15 border border-indigo-500/20 text-indigo-400">
            <Sparkles size={15} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-semibold text-zinc-100 tracking-wide uppercase">
                Collabb AI
              </h3>
              <Badge variant="default" className="font-mono lowercase">
                {currentLanguage}
              </Badge>
            </div>
            <p className="text-[11px] text-zinc-500 truncate">
              {selectionInfo.hasSelection
                ? `Using selection (${selectionInfo.lines} line${selectionInfo.lines > 1 ? "s" : ""})`
                : "Context: editor code"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={newChat}
              >
                <Plus size={13} />
                <span>New</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Start a new conversation</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={togglePanel}
                aria-label="Hide AI Assistant"
              >
                <PanelRightClose size={16} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Hide AI panel</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* 2. Model Selector & Settings Dropdown */}
      <div className="px-3.5 py-2.5 border-b border-zinc-800/70 bg-zinc-900/20 space-y-1.5 shrink-0">
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <Select value={selectedModel} onValueChange={setSelectedModel}>
              <SelectTrigger aria-label="Select AI Model">
                <SelectValue placeholder="Select model" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel>Routing Mode</SelectLabel>
                  <SelectItem value="auto">
                    Auto · Smart Task Routing
                  </SelectItem>
                </SelectGroup>

                {smallModels.length > 0 && (
                  <>
                    <SelectSeparator />
                    <SelectGroup>
                      <SelectLabel>Small Models (Fast · Low Latency)</SelectLabel>
                      {smallModels.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.providerName} · {m.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </>
                )}

                {largeModels.length > 0 && (
                  <>
                    <SelectSeparator />
                    <SelectGroup>
                      <SelectLabel>Large Models (Reasoning · DSA)</SelectLabel>
                      {largeModels.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.providerName} · {m.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </>
                )}
              </SelectContent>
            </Select>
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                title="Verification & cache options"
              >
                <SlidersHorizontal size={12} />
                <span>
                  {enableVerification === "auto"
                    ? "Verify: Auto"
                    : enableVerification
                    ? "Verify: On"
                    : "Verify: Off"}
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Second-Model Verification</DropdownMenuLabel>
              <DropdownMenuItem onClick={() => setEnableVerification("auto")}>
                <span>Auto (Full Solutions)</span>
                {enableVerification === "auto" && (
                  <Check size={12} className="text-indigo-400" />
                )}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setEnableVerification(true)}>
                <span>Always Verify Complex</span>
                {enableVerification === true && (
                  <Check size={12} className="text-indigo-400" />
                )}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setEnableVerification(false)}>
                <span>Off (Fastest)</span>
                {enableVerification === false && (
                  <Check size={12} className="text-indigo-400" />
                )}
              </DropdownMenuItem>
              <DropdownMenuLabel className="mt-1 border-t border-zinc-800 pt-1.5">
                Response Cache ({cacheCount})
              </DropdownMenuLabel>
              <DropdownMenuItem
                onClick={() => clearCacheForRoom(roomId)}
                disabled={cacheCount === 0}
              >
                <span className="flex items-center gap-1.5">
                  <Database size={12} />
                  Clear Room Cache
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Active provider/model display */}
        <div className="flex items-center justify-between text-[11px] text-zinc-500 px-0.5">
          <span className="truncate">
            {selectedModel === "auto" ? (
              resolvedAutoModel ? (
                <>
                  Auto default:{" "}
                  <span className="text-zinc-300">
                    {resolvedAutoModel.providerName} · {resolvedAutoModel.label}
                  </span>
                </>
              ) : (
                "Auto task routing active"
              )
            ) : manualModelObj ? (
              <>
                Manual:{" "}
                <span className="text-indigo-300">
                  {manualModelObj.providerName} · {manualModelObj.label}
                </span>
              </>
            ) : (
              "Manual model selected"
            )}
          </span>
          {cacheCount > 0 && (
            <span className="text-[10px] font-mono text-zinc-500 shrink-0">
              {cacheCount} cached
            </span>
          )}
        </div>
      </div>

      {/* 3. Quick Actions */}
      <div className="px-3.5 py-2.5 border-b border-zinc-800/70 bg-zinc-950/60 shrink-0">
        <div className="grid grid-cols-3 gap-1.5">
          {QUICK_ACTIONS.map((action) => {
            const Icon = action.icon;
            const isHighlighted =
              (action.id === "solution" && activeMode === "solution") ||
              (action.id === "syntax" && activeMode === "syntax") ||
              (selectedTask === action.id && activeMode === "chat");

            return (
              <Button
                key={action.id}
                type="button"
                variant="secondary"
                size="sm"
                disabled={isActionDisabled}
                onClick={() => handleQuickAction(action)}
                className={`justify-start px-2.5 ${
                  isHighlighted
                    ? "bg-indigo-500/15 border-indigo-500/40 text-indigo-300 hover:bg-indigo-500/20"
                    : "bg-zinc-900/70 border-zinc-800/90 text-zinc-300"
                }`}
              >
                <Icon size={13} className="text-indigo-400 shrink-0" />
                <span className="truncate">{action.label}</span>
              </Button>
            );
          })}
        </div>
      </div>

      {/* Server waking notice inside AI panel when unavailable */}
      {isServerBlocked && (
        <div className="mx-3.5 mt-3 p-2.5 rounded-lg border border-amber-500/30 bg-amber-950/20 text-xs text-amber-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Loader2 size={13} className="animate-spin text-amber-400 shrink-0" />
            <span className="truncate">
              Waiting for backend server before sending AI requests...
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={retryServerConnection}
            className="h-6 px-2 text-[10px]"
          >
            Retry
          </Button>
        </div>
      )}

      {/* 4. Conversation Area */}
      <div
        ref={messagesContainerRef}
        className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-4 custom-scrollbar"
      >
        {messages.length === 0 && activeMode !== "solution" && (
          <div className="mt-3 rounded-xl border border-zinc-800/80 bg-zinc-900/30 p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-zinc-100 text-xs font-semibold">
              <Sparkles size={14} className="text-indigo-400" />
              <span>AI Coding Assistant</span>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Ask syntax or debugging questions, analyze your{" "}
              <span className="text-indigo-300 font-mono">{currentLanguage}</span>{" "}
              code, or select a snippet in the editor to focus only on those lines.
            </p>
            <div className="pt-1 flex flex-wrap gap-1.5">
              <Badge variant="outline">Smart task defaults</Badge>
              <Badge variant="outline">Instant response cache</Badge>
              <Badge variant="outline">Optional verification</Badge>
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div key={msg.id} className="space-y-1.5">
            {msg.role === "user" ? (
              <div className="flex justify-end">
                <div className="max-w-[90%] rounded-xl rounded-tr-sm bg-indigo-600/20 border border-indigo-500/30 px-3.5 py-2.5 text-xs text-zinc-100 space-y-1">
                  <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-wider text-indigo-300">
                    <span>{msg.label}</span>
                    {msg.usedSelection && (
                      <Badge variant="default" className="text-[9px] px-1 py-0">
                        selection
                      </Badge>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap leading-relaxed text-zinc-200">
                    {msg.content}
                  </p>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3.5 space-y-2.5">
                {/* Assistant message metadata header */}
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-zinc-800/60">
                  <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                    {msg.meta ? (
                      <>
                        <span className="text-[11px] font-medium text-zinc-200">
                          {msg.meta.provider} · {msg.meta.modelLabel}
                        </span>
                        <Badge
                          variant={
                            msg.meta.tier === "large" ? "default" : "success"
                          }
                          className="font-mono"
                        >
                          {msg.meta.tier === "large" ? "Reasoning" : "Fast"}
                        </Badge>
                        {msg.isCached && (
                          <Badge variant="outline" className="text-zinc-400">
                            Cached
                          </Badge>
                        )}
                        {msg.meta.searchUsed && (
                          <Badge variant="outline" className="text-sky-300 border-sky-500/30 bg-sky-500/10">
                            <Globe size={10} />
                            Web
                          </Badge>
                        )}
                      </>
                    ) : (
                      <span className="text-[11px] text-zinc-400">
                        Collabb AI
                      </span>
                    )}
                  </div>

                  {!msg.isStreaming && (
                    <div className="flex items-center gap-1 shrink-0">
                      {msg.requestPayload && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              disabled={isActionDisabled}
                              onClick={() => handleRegenerate(msg)}
                              aria-label="Regenerate without cache"
                              className="h-6 w-6"
                            >
                              <RefreshCw size={11} />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>
                            Regenerate fresh (bypass cache)
                          </TooltipContent>
                        </Tooltip>
                      )}

                      {msg.content && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => handleCopyFull(msg.id, msg.content)}
                              className="h-6 px-1.5 text-[11px]"
                            >
                              {copiedMsgId === msg.id ? (
                                <>
                                  <Check size={11} className="text-emerald-400" />
                                  <span className="text-emerald-400">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy size={11} />
                                  <span>Copy</span>
                                </>
                              )}
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Copy complete response</TooltipContent>
                        </Tooltip>
                      )}
                    </div>
                  )}
                </div>

                {/* Live status stage */}
                {msg.isStreaming && liveStatus && (
                  <div className="flex items-center gap-2 text-[11px] text-indigo-300">
                    <Loader2 size={12} className="animate-spin shrink-0" />
                    <span>{liveStatus}</span>
                  </div>
                )}

                {/* Error block */}
                {msg.error && (
                  <div className="flex items-start justify-between gap-2 p-2.5 rounded-lg bg-red-950/40 border border-red-900/60 text-xs text-red-300">
                    <div className="flex items-start gap-2">
                      <AlertCircle
                        size={14}
                        className="shrink-0 mt-0.5 text-red-400"
                      />
                      <span>{msg.error}</span>
                    </div>
                    {msg.requestPayload && !isActionDisabled && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleRegenerate(msg)}
                        className="h-6 px-2 text-[10px] border-red-800/70 text-red-200 hover:bg-red-900/40 shrink-0"
                      >
                        Retry
                      </Button>
                    )}
                  </div>
                )}

                {/* Streamed / final markdown content */}
                {msg.content && (
                  <AIResponseCard
                    content={msg.content}
                    defaultLanguage={currentLanguage}
                  />
                )}

                {/* Tavily sources */}
                {msg.sources?.length > 0 && !msg.isStreaming && (
                  <div className="pt-2 border-t border-zinc-800/60 space-y-1">
                    <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                      Sources
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {msg.sources.map((src, i) => (
                        <a
                          key={i}
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] text-sky-300 hover:text-sky-200 bg-zinc-900 border border-zinc-800 px-2 py-0.5 rounded truncate max-w-[200px]"
                          title={src.title}
                        >
                          {src.title}
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                {/* Second-model verification note */}
                {msg.verification && (
                  <div
                    className={`mt-2 p-2.5 rounded-lg border text-xs space-y-1 ${
                      msg.verification.passed
                        ? "bg-emerald-950/25 border-emerald-800/50 text-emerald-200"
                        : "bg-amber-950/25 border-amber-800/50 text-amber-200"
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] font-medium">
                      <span className="flex items-center gap-1.5">
                        {msg.verification.passed ? (
                          <CheckCircle2 size={13} className="text-emerald-400" />
                        ) : (
                          <AlertTriangle size={13} className="text-amber-400" />
                        )}
                        Verification ({msg.verification.verifierModel})
                      </span>
                    </div>
                    <AIResponseCard
                      content={msg.verification.notes}
                      defaultLanguage={currentLanguage}
                    />
                  </div>
                )}

                {msg.elapsedMs !== null && !msg.isStreaming && (
                  <p className="text-[10px] text-zinc-600 font-mono text-right">
                    {msg.isCached
                      ? "instant · cache hit"
                      : `${(msg.elapsedMs / 1000).toFixed(2)}s`}
                  </p>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* 5. Dedicated Full Problem Solution Form */}
      {activeMode === "solution" && (
        <form
          onSubmit={handleSendSolution}
          className="mx-3.5 mb-2 p-3 rounded-xl border border-indigo-500/30 bg-zinc-900/90 space-y-2.5 shrink-0"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-indigo-300 flex items-center gap-1.5">
              <FileCheck2 size={13} />
              Full Problem Solution Mode
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setActiveMode("chat")}
              className="h-6 w-6"
              aria-label="Close problem form"
            >
              <X size={14} />
            </Button>
          </div>

          <Textarea
            rows={3}
            value={problemStatement}
            onChange={(e) => {
              setProblemStatement(e.target.value);
              if (problemError) setProblemError("");
            }}
            placeholder="Paste the complete problem statement (required)..."
            className="resize-y"
          />

          <Textarea
            rows={2}
            value={problemConstraints}
            onChange={(e) => setProblemConstraints(e.target.value)}
            placeholder="Optional: constraints & sample input/output..."
            className="resize-y py-1.5"
          />

          {problemError && (
            <p className="text-xs font-medium text-rose-400">{problemError}</p>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-500">
              Language:{" "}
              <span className="text-zinc-300 font-mono">{currentLanguage}</span>
            </span>
            <Button type="submit" size="sm" disabled={isActionDisabled}>
              {cooldownRemainingSec > 0
                ? `Wait ${cooldownRemainingSec}s`
                : "Generate Solution"}
            </Button>
          </div>
        </form>
      )}

      {/* 6. Chat Composer */}
      <div className="p-3.5 border-t border-zinc-800/80 bg-zinc-900/30 shrink-0 space-y-2">
        {activeMode === "syntax" && (
          <div className="flex items-center justify-between text-[11px] text-indigo-300 px-1">
            <span>Syntax Assistant mode ({currentLanguage})</span>
            <button
              type="button"
              onClick={() => setActiveMode("chat")}
              className="text-zinc-500 hover:text-zinc-300 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Cooldown / Rate limit notice */}
        {cooldownRemainingSec > 0 && !isGenerating && (
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900/90 border border-zinc-800 text-[11px] text-amber-300">
            <Clock size={12} className="shrink-0" />
            <span>
              {rateLimitMessage ||
                `Cooldown active — next request ready in ${cooldownRemainingSec}s.`}
            </span>
          </div>
        )}

        <div className="relative rounded-xl border border-zinc-800 bg-zinc-950 focus-within:border-indigo-500/60 transition-colors">
          <textarea
            ref={composerRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder={
              activeMode === "syntax"
                ? `Ask a ${currentLanguage} syntax question...`
                : `Ask about ${currentLanguage}, paste an error, or request hints...`
            }
            className="w-full bg-transparent px-3 pt-2.5 pb-9 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none resize-none max-h-36 custom-scrollbar"
          />

          <div className="absolute bottom-2 left-3 right-2 flex items-center justify-between">
            <span className="text-[10px] text-zinc-500">
              Enter to send · Shift+Enter newline
            </span>

            {isGenerating ? (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={cancelGeneration}
                title="Stop generating"
              >
                <Square size={10} className="fill-current" />
                <span>Stop</span>
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={handleSendChat}
                disabled={!input.trim() || isActionDisabled}
                title="Send message"
              >
                {cooldownRemainingSec > 0 ? (
                  <span>Wait {cooldownRemainingSec}s</span>
                ) : (
                  <>
                    <Send size={12} />
                    <span>Send</span>
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
};
