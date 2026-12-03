import React, { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Loader2,
  CheckCircle2,
  AlertTriangle,
  WifiOff,
  RefreshCw,
  X,
} from "lucide-react";
import { useAIActions, useAIHealth } from "../context/AIContext";
import { Button } from "./ui/button";

export const ServerStatusBanner = () => {
  const {
    serverStatus,
    retryCountdown,
    statusBannerDismissed,
    lastFailedPayload,
  } = useAIHealth();
  const {
    retryServerConnection,
    dismissStatusBanner,
    retryLastFailed,
  } = useAIActions();

  // Auto-dismiss the "ready" confirmation cleanly so it doesn't clutter the workspace
  useEffect(() => {
    if (serverStatus !== "ready" || statusBannerDismissed) return;
    const timer = setTimeout(() => {
      dismissStatusBanner();
    }, 2800);
    return () => clearTimeout(timer);
  }, [serverStatus, statusBannerDismissed, dismissStatusBanner]);

  const shouldShow =
    serverStatus !== "idle" && !statusBannerDismissed;

  const getStatusMeta = () => {
    switch (serverStatus) {
      case "checking":
        return {
          title: "Checking server availability...",
          subtitle: null,
          icon: <Loader2 size={14} className="animate-spin text-indigo-400 shrink-0" />,
          border: "border-zinc-800 bg-zinc-950/95 text-zinc-200",
          showRetry: false,
          dismissible: false,
        };
      case "waking":
        return {
          title: "Our server is waking up. This may take a little while.",
          subtitle:
            retryCountdown > 0
              ? `Next retry in ${retryCountdown} second${retryCountdown === 1 ? "" : "s"}. Cold start times vary; you can keep editing.`
              : "Server startup time may vary. You can keep editing while it connects.",
          icon: <Loader2 size={14} className="animate-spin text-amber-400 shrink-0" />,
          border: "border-amber-500/30 bg-zinc-950/95 text-amber-100",
          showRetry: true,
          dismissible: true,
        };
      case "reconnecting":
        return {
          title: "Reconnecting to server...",
          subtitle:
            retryCountdown > 0
              ? `Next retry in ${retryCountdown} second${retryCountdown === 1 ? "" : "s"}. Server startup time may vary.`
              : "Attempting connection now...",
          icon: <AlertTriangle size={14} className="text-amber-400 shrink-0" />,
          border: "border-amber-500/30 bg-zinc-950/95 text-amber-100",
          showRetry: true,
          dismissible: true,
        };
      case "ready":
        return {
          title: "Server is ready. You're good to go.",
          subtitle: null,
          icon: <CheckCircle2 size={14} className="text-emerald-400 shrink-0" />,
          border: "border-emerald-500/30 bg-zinc-950/95 text-emerald-100",
          showRetry: false,
          dismissible: true,
        };
      case "failed":
      default:
        return {
          title: "Unable to connect right now. Please try again.",
          subtitle:
            retryCountdown > 0
              ? `Next automatic retry in ${retryCountdown} second${retryCountdown === 1 ? "" : "s"}.`
              : "The editor remains usable offline.",
          icon: <WifiOff size={14} className="text-rose-400 shrink-0" />,
          border: "border-rose-500/30 bg-zinc-950/95 text-rose-100",
          showRetry: true,
          dismissible: true,
        };
    }
  };

  const meta = getStatusMeta();

  return (
    <AnimatePresence>
      {shouldShow && (
        <motion.div
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: -12, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10, scale: 0.98 }}
          transition={{ duration: 0.2, ease: "easeOut" }}
          className="fixed top-3 left-1/2 -translate-x-1/2 z-[60] max-w-[92vw] sm:max-w-lg pointer-events-auto"
        >
          <div
            className={`relative overflow-hidden rounded-xl border px-3.5 py-2.5 shadow-2xl shadow-black/70 backdrop-blur-md flex items-center gap-3 ${meta.border}`}
          >
            {/* Subtle animated top progress highlight when checking/waking/reconnecting */}
            {(serverStatus === "checking" ||
              serverStatus === "waking" ||
              serverStatus === "reconnecting") && (
              <motion.div
                className="absolute top-0 left-0 h-[2px] w-1/3 bg-gradient-to-r from-transparent via-indigo-400 to-transparent"
                animate={{ x: ["-100%", "400%"] }}
                transition={{ duration: 1.6, repeat: Infinity, ease: "linear" }}
              />
            )}

            {meta.icon}

            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium leading-snug">{meta.title}</p>
              {meta.subtitle && (
                <p className="text-[11px] text-zinc-400 leading-snug mt-0.5">
                  {meta.subtitle}
                </p>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {serverStatus === "ready" && lastFailedPayload && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    retryLastFailed();
                    dismissStatusBanner();
                  }}
                >
                  Retry AI
                </Button>
              )}

              {meta.showRetry && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={retryServerConnection}
                  title="Retry server connection now"
                >
                  <RefreshCw size={11} />
                  <span>Retry</span>
                </Button>
              )}

              {meta.dismissible && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  onClick={dismissStatusBanner}
                  aria-label="Dismiss server status"
                  title="Dismiss"
                >
                  <X size={13} />
                </Button>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
