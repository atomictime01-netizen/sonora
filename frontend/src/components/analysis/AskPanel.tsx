"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Square, X } from "lucide-react";
import { ApiError, api, askStream } from "@/lib/api";
import type { AnalysisResult } from "@/lib/types";
import { mmss } from "@/lib/format";
import { usePlayer } from "@/lib/player";
import { Chip, IconButton, Segmented, Spinner, cx } from "@/components/ui";
import { Markdown } from "./Markdown";

interface Msg {
  role: "user" | "assistant";
  content: string;
  source?: string;
  notice?: string;
  pending?: boolean;
}

function suggestions(result: AnalysisResult): string[] {
  const s = result.scores;
  const top = result.moods[0]?.name.toLowerCase();
  const second = result.moods[1]?.name.toLowerCase();
  const labels = result.sections.filter((x) => x.label).map((x) => x.label!.toLowerCase());
  const out = [
    s.valence.value < 45 ? "Why does this song feel sad?" : "Why does this feel positive?",
    s.danceability.value < 45 ? "Why is the danceability score low?" : "What makes it danceable?",
    top && second ? `Is this track more ${top} or ${second}?` : "What are the strongest moods?",
  ];
  if (labels.includes("intro") && (labels.includes("drop") || labels.includes("chorus")))
    out.push(`What changes between the intro and the ${labels.includes("drop") ? "drop" : "chorus"}?`);
  else out.push("What are the biggest differences between the first and second half?");
  if (s.emotional_intensity.value - s.energy.value >= 10) out.push("Why does it feel emotionally intense despite being quiet?");
  else out.push("What makes it sound cinematic?");
  return out;
}

export function AskPanel({ result, llm, onClose }: { result: AnalysisResult; llm: boolean; onClose?: () => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [engine, setEngine] = useState<"auto" | "local">(llm ? "auto" : "local");
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [probe, setProbe] = useState("");
  const [probeRes, setProbeRes] = useState<Awaited<ReturnType<typeof api.probe>> | null>(null);
  const [probeErr, setProbeErr] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const seek = usePlayer((s) => s.seek);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [msgs]);

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    setInput("");
    const history = msgs.filter((m) => !m.pending).map((m) => ({ role: m.role, content: m.content }));
    setMsgs((m) => [...m, { role: "user", content: question }, { role: "assistant", content: "", pending: true }]);
    setBusy(true);
    abort.current = new AbortController();
    try {
      for await (const ev of askStream(result.id, question, history, engine === "auto" ? "auto" : "local", abort.current.signal)) {
        setMsgs((m) => {
          const copy = [...m];
          const last = { ...copy[copy.length - 1] };
          if (ev.type === "text") last.content += ev.text ?? "";
          if (ev.type === "notice") {
            last.notice = ev.text;
            last.content = "";
          }
          if (ev.type === "done") {
            last.pending = false;
            last.source = ev.source === "local" ? "SONORA local engine" : `${ev.source === "claude" ? "Claude" : "Pollinations AI"} · ${ev.model}`;
          }
          copy[copy.length - 1] = last;
          return copy;
        });
      }
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : e instanceof Error && e.name === "AbortError" ? "Stopped." : "Something went wrong.";
      setMsgs((m) => {
        const copy = [...m];
        copy[copy.length - 1] = { role: "assistant", content: copy[copy.length - 1].content || msg, source: "error" };
        return copy;
      });
    } finally {
      setBusy(false);
      setMsgs((m) => m.map((x) => ({ ...x, pending: false })));
    }
  };

  const runProbe = async () => {
    if (probe.trim().length < 2) return;
    setProbing(true);
    setProbeErr(null);
    try {
      setProbeRes(await api.probe(result.id, probe.trim()));
    } catch (e) {
      setProbeErr(e instanceof Error ? e.message : "Probe failed");
    } finally {
      setProbing(false);
    }
  };

  const curve = probeRes?.timeline;
  const cmin = curve ? Math.min(...curve.cosine) : 0;
  const cmax = curve ? Math.max(...curve.cosine) : 1;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div>
          <h2 className="text-[13px] font-semibold text-ink">Ask SONORA</h2>
          <p className="text-[11px] text-ink-3">Answers come only from this analysis.</p>
        </div>
        <div className="flex items-center gap-2">
          <Segmented
            size="sm"
            label="Answer engine"
            value={engine}
            onChange={setEngine}
            options={[
              { id: "auto", label: "AI", title: llm ? "AI model (sends derived numbers, never audio)" : "Not configured on this server" },
              { id: "local", label: "Local", title: "SONORA's grounded rule-based engine — nothing leaves the machine" },
            ]}
          />
          {onClose && (
            <IconButton label="Close Ask SONORA" onClick={onClose}>
              <X size={15} />
            </IconButton>
          )}
        </div>
      </header>
      {engine === "auto" && !llm && (
        <p className="border-b border-line px-4 py-2 text-[11px] text-warn">No AI provider is configured on the server — questions are answered by the local engine.</p>
      )}

      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {msgs.length === 0 && (
          <div className="space-y-2">
            <p className="text-[12px] text-ink-3">Try one of these:</p>
            {suggestions(result).map((q) => (
              <button
                key={q}
                onClick={() => ask(q)}
                className="block w-full rounded-md border border-line-2 px-3 py-2 text-left text-[12px] text-ink-2 transition-colors hover:border-violet hover:text-ink"
              >
                {q}
              </button>
            ))}
          </div>
        )}
        {msgs.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="ml-8 rounded-lg bg-panel-3 px-3 py-2 text-[13px] text-ink">
              {m.content}
            </div>
          ) : (
            <div key={i} className="text-[13px] leading-relaxed text-ink-2">
              {m.notice && <p className="mb-2 text-[11px] text-warn">{m.notice}</p>}
              {m.content ? <Markdown text={m.content} /> : m.pending ? <Spinner /> : null}
              {m.source && (
                <p className={cx("mt-1.5 text-[10px]", m.source === "error" ? "text-[#ff8a8a]" : "text-ink-3")}>
                  {m.source === "error" ? "Request failed" : m.source}
                </p>
              )}
            </div>
          ),
        )}
      </div>

      <form
        className="border-t border-line p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(input);
        }}
      >
        <div className="flex items-end gap-2 rounded-lg border border-line-2 bg-sunken px-3 py-2 focus-within:border-violet">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void ask(input);
              }
            }}
            rows={2}
            maxLength={2000}
            placeholder="Why does the chorus hit harder?"
            aria-label="Ask a question about this recording"
            className="min-h-[38px] flex-1 resize-none bg-transparent text-[13px] text-ink placeholder:text-ink-3 focus:outline-none"
          />
          {busy ? (
            <IconButton label="Stop" type="button" onClick={() => abort.current?.abort()}>
              <Square size={13} fill="currentColor" />
            </IconButton>
          ) : (
            <button type="submit" aria-label="Send" disabled={!input.trim()} className="flex h-8 w-8 items-center justify-center rounded-md bg-violet text-white disabled:opacity-35">
              <ArrowUp size={15} />
            </button>
          )}
        </div>
      </form>

      <div className="border-t border-line px-4 py-3">
        <p className="mb-2 text-[12px] font-medium text-ink">Describe it in your own words</p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void runProbe();
          }}
        >
          <input
            value={probe}
            onChange={(e) => setProbe(e.target.value)}
            placeholder="e.g. late-night drive, rainy window"
            aria-label="Descriptor to test with CLAP"
            maxLength={120}
            className="h-8 min-w-0 flex-1 rounded-md border border-line-2 bg-sunken px-2.5 text-[12px] text-ink placeholder:text-ink-3 focus:border-violet focus:outline-none"
          />
          <button type="submit" disabled={probing || probe.trim().length < 2} className="h-8 rounded-md border border-line-2 px-3 text-[12px] text-ink-2 hover:border-line-3 disabled:opacity-40">
            {probing ? "…" : "Test"}
          </button>
        </form>
        {probeErr && <p className="mt-2 text-[11px] text-warn">{probeErr}</p>}
        {probeRes && curve && (
          <div className="mt-3">
            <p className="text-[12px] text-ink-2">
              “{probeRes.text}” fits better than <span className="num text-ink">{Math.round(probeRes.percentile_among_descriptors)}%</span> of
              SONORA&apos;s built-in descriptors <Chip tone="cyan">CLAP</Chip>
            </p>
            <svg viewBox="0 0 300 48" className="mt-2 w-full" role="img" aria-label="Where in the track the phrase fits best">
              {curve.cosine.map((c, i) => {
                const x = (curve.times[i] / result.track.duration) * 300;
                const h = 4 + ((c - cmin) / (cmax - cmin + 1e-6)) * 40;
                return (
                  <rect key={i} x={x - 3} y={46 - h} width={5} height={h} rx={1.5} fill="#3fd8f0" opacity={0.35 + (h / 44) * 0.65} className="cursor-pointer" onClick={() => seek(Math.max(0, curve.times[i] - 5), true)}>
                    <title>
                      {mmss(curve.times[i])} · cosine {c.toFixed(3)}
                    </title>
                  </rect>
                );
              })}
            </svg>
            <p className="mt-1 text-[10px] text-ink-3">Where it fits best across 10 s windows — click a bar to listen. {probeRes.semantics}</p>
          </div>
        )}
      </div>
    </div>
  );
}
