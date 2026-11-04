"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { FileAudio, Upload, X } from "lucide-react";
import { ApiError, BROWSER_STORAGE, api, uploadAnalysis } from "@/lib/api";
import { bytes, mmss } from "@/lib/format";
import type { SystemInfo } from "@/lib/types";
import { Button, Segmented, Toggle, cx } from "@/components/ui";

const EXT = [".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".oga", ".opus"];

interface Picked {
  file: File;
  duration: number | null;
}

function probeDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    a.preload = "metadata";
    const done = (v: number | null) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : null);
    a.onerror = () => done(null);
    a.src = url;
    setTimeout(() => done(null), 5000);
  });
}

export function UploadStage() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [sys, setSys] = useState<SystemInfo | null>(null);
  const [sysError, setSysError] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [mode, setMode] = useState<"quick" | "deep">("deep");
  const [retain, setRetain] = useState<boolean | null>(null);
  const [useLlm, setUseLlm] = useState(true);
  const [reuse, setReuse] = useState(true);
  const [remoteAudio, setRemoteAudio] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);

  // The app keeps this page alive in the background between visits. Clear the chosen file
  // whenever the page is left, so "New analysis" always starts empty.
  useEffect(() => {
    const field = input.current;
    return () => {
      setPicked(null);
      setProgress(null);
      setError(null);
      setDragging(false);
      if (field) field.value = "";
    };
  }, []);

  useEffect(() => {
    api
      .system()
      .then((s) => {
        setSys(s);
        setRetain((r) => (r === null ? s.storage.history_enabled : r));
      })
      .catch(() => setSysError(true));
  }, []);

  const maxMb = sys?.limits.max_upload_mb ?? 200;
  const maxDur = sys?.limits.max_duration_s ?? 720;

  const choose = useCallback(
    async (file: File | undefined) => {
      setError(null);
      if (!file) return;
      const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
      if (!EXT.includes(ext)) {
        setError(`“${file.name}” is not a supported format. Use MP3, WAV, FLAC, M4A, AAC or OGG/Opus.`);
        return;
      }
      if (file.size > maxMb * 1024 * 1024) {
        setError(`This file is ${bytes(file.size)}; the limit is ${maxMb} MB.`);
        return;
      }
      if (file.size === 0) {
        setError("This file is empty.");
        return;
      }
      const duration = await probeDuration(file);
      if (duration && duration > maxDur) {
        setError(`This recording is ${mmss(duration)} long; SONORA analyses up to ${Math.round(maxDur / 60)} minutes.`);
        return;
      }
      setPicked({ file, duration });
    },
    [maxMb, maxDur],
  );

  const start = async () => {
    if (!picked) return;
    setError(null);
    setProgress(0);
    abort.current = new AbortController();
    try {
      const res = await uploadAnalysis(
        picked.file,
        {
          mode,
          retain: retain ?? undefined,
          useLlm: useLlm && !!sys?.llm.configured,
          reuse,
          remoteAudio: remoteAudio && mode === "deep",
          duration: picked.duration,
        },
        (f) => setProgress(f),
        abort.current.signal,
      );
      router.push(`/analysis/${res.analysis_id}${res.cached ? "?cached=1" : ""}`);
    } catch (e) {
      setProgress(null);
      if (e instanceof ApiError && e.status === -1) return;
      setError(e instanceof Error ? e.message : "Upload failed.");
    }
  };

  const estimate = (d: number | null, m: "quick" | "deep") => {
    if (!d) return m === "quick" ? "about 15–30 s" : "about 1–3 min";
    // Measured on a 4-core laptop CPU: ~0.12 s per second of audio (quick), ~0.45 s (deep).
    const s = d * (m === "quick" ? 0.12 : 0.45) + (m === "quick" ? 6 : 15);
    return s < 60 ? `about ${Math.round(s / 5) * 5} s` : `about ${Math.round(s / 30) / 2} min`;
  };

  return (
    <div className="space-y-5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void choose(e.dataTransfer.files?.[0]);
        }}
        className={cx(
          "wave-field relative flex min-h-[220px] flex-col items-center justify-center rounded-xl border px-6 py-10 text-center transition-colors",
          dragging ? "border-cyan bg-cyan-wash" : "border-line-2 bg-panel hover:border-line-3",
        )}
      >
        <input
          ref={input}
          type="file"
          accept={EXT.join(",") + ",audio/*"}
          className="sr-only"
          onChange={(e) => void choose(e.target.files?.[0] ?? undefined)}
          aria-label="Choose an audio file"
        />
        {picked ? (
          <div className="flex w-full max-w-lg items-center gap-4 rounded-lg border border-line-2 bg-panel-2 px-4 py-3 text-left">
            <FileAudio size={28} className="shrink-0 text-cyan" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-medium text-ink">{picked.file.name}</p>
              <p className="num text-[12px] text-ink-3">
                {picked.file.name.split(".").pop()?.toUpperCase()} · {bytes(picked.file.size)}
                {picked.duration ? ` · ${mmss(picked.duration)}` : ""}
              </p>
            </div>
            <button
              aria-label="Remove file"
              onClick={() => {
                setPicked(null);
                if (input.current) input.current.value = "";
              }}
              className="rounded-md p-1.5 text-ink-3 hover:bg-panel-3 hover:text-ink"
              disabled={progress !== null}
            >
              <X size={16} />
            </button>
          </div>
        ) : (
          <>
            <Upload size={26} className="mb-3 text-ink-2" />
            <p className="text-[15px] font-medium text-ink">Drop a recording to analyse</p>
            <p className="mt-1 text-[13px] text-ink-3">
              MP3, WAV, FLAC, M4A, AAC or OGG/Opus · up to {maxMb} MB and {Math.round(maxDur / 60)} min
            </p>
            <Button className="mt-5" onClick={() => input.current?.click()}>
              Browse files
            </Button>
          </>
        )}
        {progress !== null && (
          <div className="mt-5 w-full max-w-lg">
            <div className="h-1 overflow-hidden rounded-full bg-panel-3">
              <div className="h-full bg-cyan transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <p className="num mt-2 text-[12px] text-ink-3">
              {progress < 1 ? `Uploading ${Math.round(progress * 100)}%` : "Validating and queuing analysis…"}
            </p>
          </div>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-[rgba(208,59,59,0.45)] bg-[rgba(208,59,59,0.08)] px-3 py-2 text-[13px] text-[#ffb0b0]"
        >
          {error}
        </p>
      )}
      {sysError && (
        <p role="alert" className="rounded-md border border-[rgba(250,178,25,0.35)] px-3 py-2 text-[13px] text-warn">
          The analysis server is not reachable. Start it with <code className="num">uvicorn sonora.main:app</code> in{" "}
          <code className="num">backend/</code>.
        </p>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.2fr_1fr]">
        <fieldset className="space-y-3">
          <legend className="mb-2 text-[13px] font-medium text-ink">Analysis depth</legend>
          <Segmented
            label="Analysis mode"
            value={mode}
            onChange={setMode}
            options={[
              { id: "quick", label: "Quick" },
              { id: "deep", label: "Deep" },
            ]}
          />
          <p className="text-[12px] leading-relaxed text-ink-3">
            {mode === "quick" ? (
              <>
                Signal measurements, Essentia model inference, the six dimensions, moods (without CLAP) and a coarse 10 s timeline.
                <span className="text-ink-2"> Estimated {estimate(picked?.duration ?? null, "quick")}.</span>
              </>
            ) : (
              <>
                Adds CLAP audio–text mood similarity and open-vocabulary descriptors, a 3 s-resolution emotional timeline, sections and
                transitions, CQT and chroma views, and a written explanation.
                <span className="text-ink-2"> Estimated {estimate(picked?.duration ?? null, "deep")}.</span>
              </>
            )}
          </p>
        </fieldset>
        <div className="space-y-3">
          {!BROWSER_STORAGE && (
            <Toggle
              checked={!!retain}
              onChange={setRetain}
              label="Keep in library"
              description={
                retain
                  ? "Stored on this machine until you delete it."
                  : `Deleted automatically after ${Math.round((sys?.storage.ephemeral_ttl_minutes ?? 120) / 60)} h.`
              }
            />
          )}
          <Toggle
            checked={useLlm && !!sys?.llm.configured}
            onChange={setUseLlm}
            label={`AI summary${sys?.llm.configured ? ` (${sys.llm.label})` : ""}`}
            description={
              sys?.llm.configured
                ? `Written after the results appear, at the end of the overview. Sends derived numbers only — never audio — to ${sys.llm.recipient}.`
                : "Unavailable: no AI provider configured on the server. SONORA's own explanation is used."
            }
          />
          <Toggle
            checked={reuse}
            onChange={setReuse}
            label="Reuse a previous identical analysis"
            description="Matches by file fingerprint (SHA-256)."
          />
          {sys?.remote_audio_llm.configured && (
            <Toggle
              checked={remoteAudio && mode === "deep"}
              onChange={setRemoteAudio}
              label={`Remote audio model caption${sys.remote_audio_llm.model ? ` (${sys.remote_audio_llm.model})` : ""}`}
              description="Deep only. Sends one 30-second excerpt of the audio to your configured remote server. Off by default."
            />
          )}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <Button variant="primary" onClick={start} disabled={!picked || progress !== null}>
          Analyse recording
        </Button>
        {progress !== null && progress < 1 && (
          <Button variant="ghost" onClick={() => abort.current?.abort()}>
            Cancel upload
          </Button>
        )}
        <p className="text-[12px] text-ink-3">
          {BROWSER_STORAGE
            ? `Your track is analysed on the SONORA server and deleted from it about ${sys?.storage.audio_retention_minutes ?? 15} minutes later. Your library is saved only in this browser.`
            : remoteAudio && mode === "deep"
              ? "A 30 s excerpt will be sent to your remote audio model; everything else stays local."
              : "Audio is analysed locally and never leaves this machine."}
        </p>
      </div>
    </div>
  );
}
