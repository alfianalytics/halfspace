import { useEffect, useMemo, useRef, useState } from "react";
import { createHttpClientTransport, type UIMessage } from "@anvia/client";
import { useChat } from "@anvia/react";
import {
  ChatProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
} from "@anvia/react-ui";
import { rootRouteId, useBlocker, useRouter } from "@tanstack/react-router";
import {
  Activity,
  Brain,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  Send,
  Square,
} from "lucide-react";
import { takePendingMessage } from "../lib/pending-message";
import { ToolCall } from "./tool-call";

const baseUrl = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

export type ChatScreenProps = {
  sessionId: string;
  initialMessages?: UIMessage[];
};

type TraceItem = {
  traceId: string;
  sessionId: string;
  timestamp: string;
  durationMs: number;
  workflowSteps: string[];
  mcpToolsCalled: string[];
  ragDocsCited: string[];
  modelId: string;
};

function ReasoningBlock({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const trimmed = text.trim();
  if (!trimmed) return null;

  return (
    <div className="my-2 border-y border-[#334155] bg-[#0B1120]/60 text-xs">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="w-full flex items-center justify-between gap-3 px-2 py-1.5 text-left hover:bg-[#1E293B]/40 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Brain className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
          <span className="font-tech text-[10px] uppercase tracking-widest text-[#94A3B8]">
            Analyst Reasoning Process
          </span>
          <span className="font-tech text-[10px] text-[#64748B] truncate">
            ({trimmed.length} chars)
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 font-tech text-[10px] text-[#64748B]">
          <span>{open ? "HIDE" : "SHOW"}</span>
          {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </div>
      </button>
      {open && (
        <div className="border-t border-[#334155] px-3 py-2.5 bg-[#0B1120] font-tech text-[11px] text-[#94A3B8] whitespace-pre-wrap leading-relaxed max-h-64 overflow-y-auto">
          {trimmed}
        </div>
      )}
    </div>
  );
}

export function ChatScreen({ sessionId, initialMessages = [] }: ChatScreenProps) {
  const router = useRouter();
  const [traces, setTraces] = useState<TraceItem[]>([]);
  const [showTraceDrawer, setShowTraceDrawer] = useState(false);
  const [backgroundRunning, setBackgroundRunning] = useState(false);
  const [variantsByTurn, setVariantsByTurn] = useState<Record<string, UIMessage[]>>(() => {
    try {
      const raw = localStorage.getItem(`halfspace_variants_${sessionId}`);
      return raw ? (JSON.parse(raw) as { variants?: Record<string, UIMessage[]> }).variants ?? {} : {};
    } catch {
      return {};
    }
  });
  const [activeIdxByTurn, setActiveIdxByTurn] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(`halfspace_variants_${sessionId}`);
      return raw ? (JSON.parse(raw) as { activeIdx?: Record<string, number> }).activeIdx ?? {} : {};
    } catch {
      return {};
    }
  });
  const pendingRegenTurnRef = useRef<string | null>(null);

  async function fetchSessionTraces() {
    try {
      const res = await fetch(`${baseUrl}/api/traces?sessionId=${encodeURIComponent(sessionId)}`);
      if (!res.ok) return;
      const data = await res.json();
      setTraces(data.traces ?? []);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    void fetchSessionTraces();
  }, [sessionId]);

  const transport = useMemo(
    () =>
      createHttpClientTransport({
        endpoint: baseUrl + "/api/chat",
        body: ({ request, headers }) => {
          if (!headers.has("content-type")) {
            headers.set("content-type", "application/json");
          }
          return JSON.stringify({
            ...request,
            metadata: { ...request.metadata, sessionId },
          });
        },
      }),
    [sessionId],
  );

  const chat = useChat({
    transport,
    initialMessages,
    onEvent: (event) => {
      if (event.type === "run_end") {
        void router.invalidate({
          filter: (match) => match.routeId === rootRouteId,
        });
        void fetchSessionTraces();
      }
    },
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      const text = takePendingMessage(sessionId);
      if (text) {
        void chat.sendMessage({ text });
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [sessionId, chat]);

  const streaming = chat.status === "submitted" || chat.status === "streaming";
  const latestTrace = traces[0];

  // Poll backend status when returning to a session that is still running in the background
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function checkStatus() {
      if (streaming) {
        setBackgroundRunning(false);
        return;
      }
      try {
        const res = await fetch(`${baseUrl}/api/session/${encodeURIComponent(sessionId)}/status`);
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { isRunning: boolean };
        if (cancelled) return;
        setBackgroundRunning(data.isRunning);
        if (data.isRunning) {
          void router.invalidate();
          timer = setTimeout(() => void checkStatus(), 2500);
        }
      } catch {
        // ignore
      }
    }

    void checkStatus();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [sessionId, streaming, router]);

  async function handleStopAll() {
    chat.stop();
    try {
      await fetch(`${baseUrl}/api/session/${encodeURIComponent(sessionId)}/stop`, { method: "POST" });
      setBackgroundRunning(false);
      await router.invalidate();
    } catch {
      // ignore
    }
  }

  function persistVariants(nextVariants: Record<string, UIMessage[]>, nextActive: Record<string, number>) {
    try {
      localStorage.setItem(
        `halfspace_variants_${sessionId}`,
        JSON.stringify({ variants: nextVariants, activeIdx: nextActive }),
      );
    } catch {
      // ignore storage quota errors
    }
  }

  function getTurnKey(messages: readonly UIMessage[], assistantIdx: number): string {
    for (let i = assistantIdx - 1; i >= 0; i--) {
      if (messages[i]?.role === "user") return messages[i]!.id;
    }
    return `turn-${assistantIdx}`;
  }

  // Capture newly regenerated assistant response once streaming finishes
  useEffect(() => {
    if (streaming || !pendingRegenTurnRef.current) return;
    const turnKey = pendingRegenTurnRef.current;
    pendingRegenTurnRef.current = null;

    const lastIdx = chat.messages.length - 1;
    const latestMsg = chat.messages[lastIdx];
    if (!latestMsg || latestMsg.role !== "assistant") return;

    setVariantsByTurn((prev) => {
      const existing = prev[turnKey] ?? [];
      const alreadyStored = existing.some((m) => m.id === latestMsg.id);
      const nextList = alreadyStored ? existing : [...existing, latestMsg];
      const nextVariants = { ...prev, [turnKey]: nextList };
      setActiveIdxByTurn((prevIdx) => {
        const nextIdx = { ...prevIdx, [turnKey]: Math.max(0, nextList.length - 1) };
        persistVariants(nextVariants, nextIdx);
        return nextIdx;
      });
      return nextVariants;
    });
  }, [streaming, chat.messages]);

  async function handleRegenerate(assistantIdx: number) {
    if (streaming) return;
    const currentMsg = chat.messages[assistantIdx];
    if (!currentMsg || currentMsg.role !== "assistant") return;
    const turnKey = getTurnKey(chat.messages, assistantIdx);

    setVariantsByTurn((prev) => {
      const existing = prev[turnKey] ?? [];
      const nextList = existing.some((m) => m.id === currentMsg.id) ? existing : [...existing, currentMsg];
      const nextVariants = { ...prev, [turnKey]: nextList };
      persistVariants(nextVariants, activeIdxByTurn);
      return nextVariants;
    });

    pendingRegenTurnRef.current = turnKey;
    await chat.regenerate();
  }

  function handleSwitchVariant(turnKey: string, assistantIdx: number, targetIdx: number) {
    const list = variantsByTurn[turnKey];
    if (!list || targetIdx < 0 || targetIdx >= list.length) return;
    const chosen = list[targetIdx]!;
    const nextActive = { ...activeIdxByTurn, [turnKey]: targetIdx };
    setActiveIdxByTurn(nextActive);
    persistVariants(variantsByTurn, nextActive);
    chat.setMessages((prev) => prev.map((m, idx) => (idx === assistantIdx ? chosen : m)));
  }

  // Navigation Guard: Ask user "Lanjut di Background" vs "Stop & Pindah" when AI is running
  const blocker = useBlocker({
    shouldBlockFn: () => streaming,
    withResolver: true,
    enableBeforeUnload: false,
  });

  return (
    <ChatProvider controller={chat}>
      <ThreadPrimitive.Root className="relative flex flex-col h-full w-full bg-[#0F172A]">
        {/* Navigation Confirmation Modal when AI is still running */}
        {blocker.status === "blocked" && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
            <div className="w-full max-w-md border border-[#334155] bg-[#0F172A] p-5 space-y-4 shadow-2xl">
              <div className="space-y-1.5 border-b border-[#334155] pb-3">
                <div className="font-tech text-[10px] uppercase tracking-widest text-[#38BDF8]">
                  Active Run Confirmation
                </div>
                <h3 className="font-editorial text-lg font-bold text-[#F8FAFC]">
                  AI masih berjalan di sesi ini
                </h3>
                <p className="text-xs text-[#94A3B8] leading-relaxed">
                  Proses analisis atau simulasi belum selesai. Apakah kamu ingin tetap menjalankannya di background (hasil tersimpan otomatis saat kamu kembali) atau menghentikannya sekarang?
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => blocker.reset()}
                  className="px-3 py-1.5 border border-[#334155] bg-[#0B1120] hover:border-[#94A3B8] text-xs font-medium text-[#CBD5E1] cursor-pointer transition-colors"
                >
                  Tetap di Sini
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void handleStopAll().then(() => blocker.proceed());
                  }}
                  className="px-3 py-1.5 border border-[#FF6350]/60 bg-[#FF6350]/15 hover:bg-[#FF6350] text-xs font-bold text-[#FF6350] hover:text-[#0F172A] cursor-pointer transition-colors"
                >
                  Stop &amp; Pindah
                </button>
                <button
                  type="button"
                  onClick={() => blocker.proceed()}
                  className="px-3.5 py-1.5 bg-[#6EE7B7] hover:bg-[#34D399] text-xs font-bold text-[#0F172A] cursor-pointer transition-colors"
                >
                  Lanjut di Background
                </button>
              </div>
            </div>
          </div>
        )}
        {/* Editorial Top Session Header */}
        <header className="flex items-center justify-between px-6 py-3 border-b border-[#334155] bg-[#0B1120] shrink-0">
          <div className="flex items-center gap-3">
            <span className="w-2 h-2 rounded-full bg-[#6EE7B7]" />
            <span className="font-editorial text-base font-bold text-[#F8FAFC]">
              Halfspace Brief
            </span>
            <span className="text-[#334155]">|</span>
            <span className="font-tech text-[11px] text-[#94A3B8]">{sessionId}</span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowTraceDrawer((p) => !p)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#334155] bg-[#0F172A] hover:border-[#6EE7B7]/60 text-[#CBD5E1] font-tech text-[11px] transition-colors cursor-pointer"
            >
              <Activity className="w-3.5 h-3.5 text-[#6EE7B7]" />
              <span>
                Trace ({traces.length}
                {latestTrace ? ` • ${latestTrace.modelId}` : ""})
              </span>
              <ChevronDown className="w-3 h-3" />
            </button>
            <div className="font-tech text-[11px] text-[#64748B] uppercase">
              {chat.status}
            </div>
          </div>
        </header>

        {/* Collapsible Observability Trace Drawer */}
        {showTraceDrawer && (
          <div className="border-b border-[#334155] bg-[#0B1120] px-6 py-3 text-xs space-y-2 max-h-48 overflow-y-auto">
            <div className="flex items-center justify-between font-tech text-[10px] text-[#94A3B8]">
              <span className="text-[#F8FAFC] font-bold uppercase tracking-wider">
                Anvia Lens &amp; In-App Workflow Trace
              </span>
              <span>SERVICE: halfspace-liga1-agent</span>
            </div>
            {traces.length === 0 ? (
              <div className="text-[#64748B] py-1 font-tech text-[11px]">No runs recorded yet.</div>
            ) : (
              <div className="divide-y divide-[#334155] border-y border-[#334155]">
                {traces.map((t) => (
                  <div key={t.traceId} className="py-2 flex flex-wrap items-center justify-between gap-2 font-tech text-[11px]">
                    <div className="flex items-center gap-2.5">
                      <span className="text-[#6EE7B7] font-bold">{t.traceId}</span>
                      <span className="text-[#64748B]">{new Date(t.timestamp).toLocaleTimeString()}</span>
                      <span className="text-[#38BDF8]">{t.modelId}</span>
                    </div>
                    <div className="text-[#94A3B8] truncate">
                      Tools: <span className="text-[#F8FAFC]">{t.mcpToolsCalled.join(", ")}</span> • RAG:{" "}
                      <span className="text-[#6EE7B7]">{t.ragDocsCited.join(", ")}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Background Running Banner (when returning to a session still running on server) */}
        {backgroundRunning && !streaming && (
          <div className="px-6 py-2 border-b border-[#38BDF8]/40 bg-[#38BDF8]/10 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-tech text-[11px] text-[#38BDF8]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>AI MASIH BERJALAN DI BACKGROUND... MENYINKRONKAN HASIL OTOMATIS</span>
            </div>
            <button
              type="button"
              onClick={() => void handleStopAll()}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#FF6350] hover:bg-[#F87171] text-[#0F172A] font-tech text-[10px] font-bold cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              STOP
            </button>
          </div>
        )}

        {/* Message Viewport */}
        <ThreadPrimitive.Viewport className="flex-1 overflow-y-auto px-6 py-6">
          <div className="max-w-4xl mx-auto space-y-6">
            <ThreadPrimitive.Empty className="py-16 text-center space-y-2 border-y border-[#334155]">
              <div className="font-tech text-[10px] uppercase tracking-widest text-[#6EE7B7]">
                Ready for Brief
              </div>
              <h2 className="font-editorial text-xl font-bold text-[#F8FAFC]">
                Tanyakan Team Style, Pre-Match XI, Scouting, atau Laporan Pemain
              </h2>
              <p className="text-xs text-[#94A3B8] max-w-md mx-auto">
                Data ditarik langsung dari PostgreSQL (8 Liga / 23 Musim) dan Hybrid News &amp; Regulation RAG.
              </p>
            </ThreadPrimitive.Empty>

            <ThreadPrimitive.Messages className="space-y-6">
              {(message) => {
                if (message.role === "user") {
                  return (
                    <MessagePrimitive.Root key={message.id} className="flex justify-end">
                      <div className="max-w-[82%] border-l-2 border-[#6EE7B7] bg-[#1E293B]/70 px-4 py-3 rounded-r text-sm text-[#F8FAFC] leading-relaxed">
                        <div className="font-tech text-[10px] uppercase tracking-wider text-[#6EE7B7] mb-1">
                          Analyst Brief
                        </div>
                        <MessagePrimitive.Parts />
                      </div>
                    </MessagePrimitive.Root>
                  );
                }

                const messageIndex = chat.messages.findIndex((m) => m.id === message.id);
                const turnKey = getTurnKey(chat.messages, messageIndex);
                const variants = variantsByTurn[turnKey] ?? [];
                const totalVariants = variants.length;
                const activeIdx = Math.min(
                  Math.max(0, activeIdxByTurn[turnKey] ?? Math.max(0, totalVariants - 1)),
                  Math.max(0, totalVariants - 1),
                );
                const isLastMessage = messageIndex === chat.messages.length - 1;

                return (
                  <MessagePrimitive.Root key={message.id} className="border-t border-[#334155]/70 pt-5">
                    <div className="space-y-2 text-sm text-[#E2E8F0] leading-relaxed">
                      <div className="font-tech text-[10px] uppercase tracking-widest text-[#38BDF8]">
                        Halfspace Intelligence Report
                      </div>
                      <MessagePrimitive.Parts>
                        {(part) => {
                          if (part.type === "tool") {
                            return <ToolCall part={part} />;
                          }
                          if (part.type === "reasoning") {
                            return <ReasoningBlock text={part.text} />;
                          }
                          if (part.type === "text") {
                            return (
                              <MessagePrimitive.Markdown className="prose prose-invert max-w-none space-y-3 [&_img]:hidden [&_p]:leading-relaxed [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1 [&_a]:text-[#38BDF8] [&_a]:underline [&_code]:font-tech [&_code]:bg-[#1E293B] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-xs [&_code]:text-[#6EE7B7] [&_pre]:bg-[#0B1120] [&_pre]:border [&_pre]:border-[#334155] [&_pre]:p-3.5 [&_pre]:rounded [&_pre]:overflow-x-auto [&_h1]:font-editorial [&_h1]:text-xl [&_h1]:font-bold [&_h2]:font-editorial [&_h2]:text-lg [&_h2]:font-bold [&_h3]:text-sm [&_h3]:font-bold [&_table]:w-full [&_table]:border-collapse [&_th]:border-b [&_th]:border-[#334155] [&_th]:py-1.5 [&_th]:text-left [&_th]:font-tech [&_th]:text-xs [&_td]:border-b [&_td]:border-[#334155]/50 [&_td]:py-1.5 [&_td]:text-xs">
                                {part.text}
                              </MessagePrimitive.Markdown>
                            );
                          }
                          return <MessagePrimitive.Part />;
                        }}
                      </MessagePrimitive.Parts>

                      {/* Response Variant Switcher (Response 1 vs Response 2) & Regenerate */}
                      {(!streaming || !isLastMessage) && (totalVariants > 1 || isLastMessage) && (
                        <div className="pt-2 flex flex-wrap items-center gap-2">
                          {totalVariants > 1 && (
                            <div className="inline-flex items-center gap-1 rounded border border-[#334155] bg-[#0B1120] px-1.5 py-0.5 font-tech text-[10px] text-[#CBD5E1]">
                              <button
                                type="button"
                                disabled={activeIdx <= 0}
                                onClick={() => handleSwitchVariant(turnKey, messageIndex, activeIdx - 1)}
                                className="p-0.5 hover:text-[#6EE7B7] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                                title="Response sebelumnya"
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                              </button>
                              <span className="px-1 text-[#94A3B8]">
                                Response <strong className="text-[#F8FAFC]">{activeIdx + 1}</strong> / {totalVariants}
                              </span>
                              <button
                                type="button"
                                disabled={activeIdx >= totalVariants - 1}
                                onClick={() => handleSwitchVariant(turnKey, messageIndex, activeIdx + 1)}
                                className="p-0.5 hover:text-[#6EE7B7] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                                title="Response berikutnya"
                              >
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}

                          {isLastMessage && (
                            <button
                              type="button"
                              disabled={streaming}
                              onClick={() => void handleRegenerate(messageIndex)}
                              className="inline-flex items-center gap-1.5 rounded border border-[#334155] bg-[#0B1120] hover:border-[#38BDF8]/60 hover:text-[#38BDF8] px-2.5 py-1 font-tech text-[10px] text-[#94A3B8] transition-colors cursor-pointer disabled:opacity-40"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Regenerate
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </MessagePrimitive.Root>
                );
              }}
            </ThreadPrimitive.Messages>

            <ThreadPrimitive.Error className="border border-[#FF6350]/50 bg-[#FF6350]/10 px-4 py-3 text-xs text-[#FF6350] rounded" />
          </div>
        </ThreadPrimitive.Viewport>

        {/* Bottom Composer */}
        <div className="px-6 py-4 border-t border-[#334155] bg-[#0B1120]">
          <div className="max-w-4xl mx-auto">
            <ComposerPrimitive.Root className="flex items-end gap-3 border border-[#334155] bg-[#0F172A] px-4 py-2.5 rounded focus-within:border-[#6EE7B7] transition-colors">
              <ComposerPrimitive.TextareaInput
                placeholder="Lanjutkan analisis (misal: 'Bandingkan dengan gelandang Persija', atau 'Export visual card-nya')..."
                rows={1}
                className="flex-1 bg-transparent text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none resize-none max-h-36 leading-relaxed"
              />
              {streaming ? (
                <ComposerPrimitive.Stop className="inline-flex items-center gap-1.5 rounded bg-[#FF6350] hover:bg-[#F87171] text-[#0F172A] px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer shrink-0">
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop
                </ComposerPrimitive.Stop>
              ) : (
                <ComposerPrimitive.Submit className="inline-flex items-center gap-1.5 rounded bg-[#6EE7B7] hover:bg-[#34D399] disabled:opacity-40 text-[#0F172A] px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer shrink-0">
                  <Send className="w-3.5 h-3.5" />
                  Kirim
                </ComposerPrimitive.Submit>
              )}
            </ComposerPrimitive.Root>
          </div>
        </div>
      </ThreadPrimitive.Root>
    </ChatProvider>
  );
}
