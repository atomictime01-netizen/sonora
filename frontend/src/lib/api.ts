import type { AnalysisRecord, AnalysisResult, JobSnapshot, SystemInfo } from "./types";
import { localdb, requestPersistence } from "./localdb";

/*
  Two deployments share this client:

  - server storage (default, local single-user): the SONORA server keeps the library;
    the browser talks to it through the Next.js /api rewrite.
  - browser storage (NEXT_PUBLIC_SONORA_STORAGE=browser, the hosted site): the server is a
    shared, temporary analysis engine (NEXT_PUBLIC_SONORA_API_URL). Each visitor's library —
    audio, results, visuals — lives in their own browser (IndexedDB). When the server has
    forgotten an analysis, the browser restores it before calling features that need it.
*/

export const BROWSER_STORAGE = process.env.NEXT_PUBLIC_SONORA_STORAGE === "browser";
const API_BASE = (process.env.NEXT_PUBLIC_SONORA_API_URL ?? "").replace(/\/+$/, "");
const url = (path: string) => `${API_BASE}${path}`;

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** A random per-browser key. The server scopes every analysis to it on a public instance. */
function clientKey(): string {
  const KEY = "sonora.client";
  try {
    let k = localStorage.getItem(KEY);
    if (!k || !/^[0-9a-f]{32,64}$/.test(k)) {
      const bytes = crypto.getRandomValues(new Uint8Array(20));
      k = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      localStorage.setItem(KEY, k);
    }
    return k;
  } catch {
    // Storage blocked: a per-tab key still keeps the visitor's analyses private.
    const w = window as unknown as { __sonoraKey?: string };
    w.__sonoraKey ??= Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => b.toString(16).padStart(2, "0")).join("");
    return w.__sonoraKey;
  }
}

function call(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (typeof window !== "undefined") headers.set("X-Sonora-Client", clientKey());
  return fetch(url(path), { cache: "no-store", ...init, headers });
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, detail || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

const jsonBody = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

// ---------------------------------------------------------------------------------------------
// server calls (identical in both deployments)
// ---------------------------------------------------------------------------------------------

const server = {
  list: (all = false) => call(`/api/analyses${all ? "?all=true" : ""}`).then((r) => json<{ analyses: AnalysisRecord[] }>(r)),
  record: (id: string) => call(`/api/analyses/${id}`).then((r) => json<AnalysisRecord & { has_audio?: boolean }>(r)),
  result: (id: string) => call(`/api/analyses/${id}/result`).then((r) => json<AnalysisResult>(r)),
  visual: async (id: string, kind: string): Promise<Uint8Array> => {
    const res = await call(`/api/analyses/${id}/visual/${kind}`);
    if (!res.ok) throw new ApiError(res.status, `Visual '${kind}' unavailable`);
    return new Uint8Array(await res.arrayBuffer());
  },
  clap: async (id: string): Promise<Blob | null> => {
    const res = await call(`/api/analyses/${id}/clap`);
    return res.ok ? res.blob() : null;
  },
  remove: (id: string) => call(`/api/analyses/${id}`, { method: "DELETE" }).then((r) => json<unknown>(r)),
  removeAll: () => call(`/api/analyses?confirm=delete-all`, { method: "DELETE" }).then((r) => json<{ deleted: number }>(r)),
  patch: (id: string, body: { retained?: boolean; title?: string }) =>
    call(`/api/analyses/${id}`, { ...jsonBody(body), method: "PATCH" }).then((r) => json<AnalysisRecord>(r)),
  reanalyse: (id: string, mode: "quick" | "deep", use_llm: boolean) =>
    call(`/api/analyses/${id}/reanalyse`, jsonBody({ mode, use_llm })).then((r) => json<{ analysis_id: string; job_id: string }>(r)),
};

// ---------------------------------------------------------------------------------------------
// browser library helpers
// ---------------------------------------------------------------------------------------------

/** Copy a finished analysis from the server into this browser. */
async function saveLocally(id: string, rec: AnalysisRecord): Promise<AnalysisRecord> {
  const result = await server.result(id);
  await localdb.putResult(id, result);
  const kinds = Object.keys(result.visuals ?? {});
  await Promise.all(
    kinds.map(async (k) => {
      try {
        await localdb.putBlob(`${id}:visual:${k}`, await server.visual(id, k));
      } catch {
        /* a missing visual only hides that view */
      }
    }),
  );
  if (result.analysis.mode === "deep") {
    const clap = await server.clap(id).catch(() => null);
    if (clap) await localdb.putBlob(`${id}:clap`, clap);
  }
  const local = await localdb.getRecord(id);
  const merged: AnalysisRecord = {
    ...(local ?? rec),
    ...rec,
    retained: true,
    job: null,
  };
  await localdb.putRecord(merged);
  return merged;
}

/**
 * Make sure the server has what a feature needs (its copy may have expired, or the server
 * restarted). Restores the result, and optionally CLAP data and the audio, from this browser.
 */
async function ensureOnServer(id: string, need: { audio?: boolean; clap?: boolean } = {}) {
  if (!BROWSER_STORAGE) return;
  let rec: (AnalysisRecord & { has_audio?: boolean }) | null = null;
  try {
    rec = await server.record(id);
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
  }
  const busy = rec && (rec.status === "queued" || rec.status === "running");
  if (busy) return;
  const missingResult = !rec || rec.status !== "complete";
  const missingAudio = !!need.audio && !rec?.has_audio;
  if (!missingResult && !missingAudio && !need.clap) return;
  const form = new FormData();
  const result = await localdb.getResult(id);
  if (missingResult) {
    if (!result) throw new ApiError(404, "This analysis is not stored in this browser.");
    form.append("result", new Blob([JSON.stringify(result)], { type: "application/json" }), "result.json");
  }
  if (need.clap) {
    const clap = await localdb.getBlob(`${id}:clap`);
    if (clap) form.append("clap", clap, "clap.npz");
  }
  if (missingAudio) {
    const audio = await localdb.getBlob(`${id}:audio`);
    if (!audio) throw new ApiError(404, "The audio for this analysis is not stored in this browser.");
    const local = await localdb.getRecord(id);
    form.append("audio", audio, local?.filename ?? result?.track.filename ?? `audio.${local?.format ?? "mp3"}`);
  }
  if ([...form.keys()].length === 0) return;
  await call(`/api/analyses/${id}/restore`, {
    method: "POST",
    body: form,
  }).then((r) => json<unknown>(r));
}

/** Run a server call; if the server no longer knows the analysis, restore it and retry once. */
async function withServerCopy<T>(id: string, fn: () => Promise<T>, need: { audio?: boolean; clap?: boolean } = {}): Promise<T> {
  try {
    if (need.audio || need.clap) await ensureOnServer(id, need);
    return await fn();
  } catch (e) {
    if (BROWSER_STORAGE && e instanceof ApiError && (e.status === 404 || e.status === 409 || e.status === 410)) {
      await ensureOnServer(id, need);
      return fn();
    }
    throw e;
  }
}

const isRunning = (s: AnalysisRecord["status"]) => s === "queued" || s === "running";

/** Server record → local record, saving the finished analysis into the browser when it completes. */
async function syncRecord(id: string): Promise<AnalysisRecord> {
  const local = await localdb.getRecord(id);
  if (local && local.status === "complete" && !isRunning(local.status) && (await localdb.getResult(id))) {
    // Already in the library. Only ask the server if a re-analysis may be running.
    if (!local.job_id) return local;
  }
  let rec: AnalysisRecord;
  try {
    rec = await server.record(id);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404 && local) {
      if (isRunning(local.status)) {
        const failed = {
          ...local,
          status: "failed" as const,
          error: "The server lost this analysis (it restarted). Re-analyse to try again.",
          job_id: null,
        };
        await localdb.putRecord(failed);
        return failed;
      }
      if (local.job_id) await localdb.putRecord({ ...local, job_id: null });
      return { ...local, job_id: null };
    }
    throw e;
  }
  if (rec.status === "complete") {
    const fresh = !local || local.status !== "complete" || local.updated_at !== rec.updated_at || !(await localdb.getResult(id));
    const saved = fresh ? await saveLocally(id, rec) : local!;
    if (saved.job_id) await localdb.putRecord({ ...saved, job_id: null });
    return { ...saved, job_id: null };
  }
  if (local)
    await localdb.putRecord({
      ...local,
      status: rec.status,
      error: rec.error,
      mode: rec.mode,
      job_id: rec.job_id,
      updated_at: rec.updated_at,
    });
  else await localdb.putRecord({ ...rec, retained: true });
  return { ...(local ?? rec), ...rec, retained: true };
}

// ---------------------------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------------------------

export const api = {
  system: () => call("/api/system").then((r) => json<SystemInfo>(r)),
  health: () => call("/api/health").then((r) => json<SystemInfo>(r)),

  list: async (all = false): Promise<{ analyses: AnalysisRecord[] }> => {
    if (!BROWSER_STORAGE) return server.list(all);
    const rows = await localdb.listRecords();
    // Refresh analyses that were still running when this browser last looked.
    const refreshed = await Promise.all(rows.map((r) => (isRunning(r.status) ? syncRecord(r.id).catch(() => r) : r)));
    return { analyses: refreshed };
  },

  record: (id: string) => (BROWSER_STORAGE ? syncRecord(id) : server.record(id)),

  result: async (id: string) => {
    if (!BROWSER_STORAGE) return server.result(id);
    const local = await localdb.getResult(id);
    if (local) return local;
    const res = await server.result(id);
    await localdb.putResult(id, res);
    return res;
  },

  job: (jobId: string) => call(`/api/jobs/${jobId}`).then((r) => json<JobSnapshot>(r)),
  cancel: (jobId: string) => call(`/api/jobs/${jobId}/cancel`, { method: "POST" }).then((r) => json<unknown>(r)),

  remove: async (id: string) => {
    if (!BROWSER_STORAGE) return server.remove(id);
    releaseAudio(id);
    await localdb.remove(id);
    await server.remove(id).catch(() => undefined);
    return { deleted: id };
  },

  removeAll: async () => {
    if (!BROWSER_STORAGE) return server.removeAll();
    const n = (await localdb.listRecords()).length;
    await localdb.clear();
    await server.removeAll().catch(() => undefined);
    return { deleted: n };
  },

  patch: async (id: string, body: { retained?: boolean; title?: string }) => {
    if (!BROWSER_STORAGE) return server.patch(id, body);
    const local = await localdb.getRecord(id);
    if (!local) throw new ApiError(404, "Analysis not found");
    const next = { ...local, ...(body.title ? { title: body.title } : {}) };
    await localdb.putRecord(next);
    return next;
  },

  reanalyse: async (id: string, mode: "quick" | "deep", use_llm = true) => {
    if (!BROWSER_STORAGE) return server.reanalyse(id, mode, use_llm);
    const res = await withServerCopy(id, () => server.reanalyse(id, mode, use_llm), { audio: true });
    const local = await localdb.getRecord(id);
    if (local)
      await localdb.putRecord({
        ...local,
        status: "queued",
        mode,
        job_id: res.job_id,
      });
    return res;
  },

  settings: (history_enabled: boolean) =>
    BROWSER_STORAGE
      ? Promise.resolve({ history_enabled: true })
      : call(`/api/settings`, {
          ...jsonBody({ history_enabled }),
          method: "PUT",
        }).then((r) => json<{ history_enabled: boolean }>(r)),

  /** The AI-written summary, generated on request after the results are shown, then kept with the result. */
  summary: async (id: string): Promise<NonNullable<AnalysisResult["llm_explanation"]>> => {
    const res = await withServerCopy(id, () =>
      call(`/api/analyses/${id}/summary`, { method: "POST" }).then((r) => json<NonNullable<AnalysisResult["llm_explanation"]>>(r)),
    );
    if (BROWSER_STORAGE) {
      const local = await localdb.getResult(id);
      if (local) await localdb.putResult(id, { ...local, llm_explanation: res });
    }
    return res;
  },

  probe: (id: string, text: string) =>
    withServerCopy(
      id,
      () =>
        call(`/api/analyses/${id}/probe`, jsonBody({ text })).then((r) =>
          json<{
            text: string;
            cosine: number;
            relative_affinity: number;
            percentile_among_descriptors: number;
            timeline: { times: number[]; cosine: number[] };
            semantics: string;
          }>(r),
        ),
      { clap: BROWSER_STORAGE },
    ),

  compare: async (ids: string[], llm = false) => {
    if (BROWSER_STORAGE) await Promise.all(ids.map((id) => ensureOnServer(id)));
    return call(`/api/compare`, jsonBody({ ids, llm })).then((r) => json<CompareResult>(r));
  },

  visual: async (id: string, kind: string): Promise<Uint8Array> => {
    if (!BROWSER_STORAGE) return server.visual(id, kind);
    const local = await localdb.getBlob<Uint8Array>(`${id}:visual:${kind}`);
    if (local) return local;
    const data = await server.visual(id, kind);
    await localdb.putBlob(`${id}:visual:${kind}`, data);
    return data;
  },

  /** Exports. JSON comes straight from the browser's copy; tables and the report are rendered by the server. */
  exportFile: async (id: string, kind: "report" | "json" | `${string}.csv`): Promise<{ blob: Blob; filename: string }> => {
    if (kind === "json" && BROWSER_STORAGE) {
      const result = await api.result(id);
      return {
        blob: new Blob([JSON.stringify(result, null, 1)], {
          type: "application/json",
        }),
        filename: `${safeName(result.track.title)}.sonora.json`,
      };
    }
    const path =
      kind === "report"
        ? `/api/analyses/${id}/report.html?download=true`
        : kind === "json"
          ? `/api/analyses/${id}/export/json`
          : `/api/analyses/${id}/export/${kind}`;
    const res = await withServerCopy(id, async () => {
      const r = await call(path);
      if (!r.ok) throw new ApiError(r.status, `Export failed (${r.status})`);
      return r;
    });
    const cd = res.headers.get("Content-Disposition") ?? "";
    const filename = /filename="([^"]+)"/.exec(cd)?.[1] ?? `sonora-${kind}`;
    return { blob: await res.blob(), filename };
  },
};

function safeName(title: string) {
  return (
    (title || "sonora")
      .replace(/[^\w\- ]+/g, "_")
      .slice(0, 60)
      .trim()
      .replace(/ /g, "_") || "sonora"
  );
}

// ---------------------------------------------------------------------------------------------
// audio
// ---------------------------------------------------------------------------------------------

const audioUrls = new Map<string, string>();

function releaseAudio(id: string) {
  const u = audioUrls.get(id);
  if (u) URL.revokeObjectURL(u);
  audioUrls.delete(id);
}

/** Where the player should load a track from: the server, or this browser's copy. */
export async function audioSrc(id: string): Promise<string | null> {
  if (!BROWSER_STORAGE) return `/api/analyses/${id}/audio`;
  const cached = audioUrls.get(id);
  if (cached) return cached;
  const blob = await localdb.getBlob(`${id}:audio`);
  if (!blob) return null;
  const u = URL.createObjectURL(blob);
  audioUrls.set(id, u);
  return u;
}

export interface CompareTrack {
  letter: string;
  id: string;
  title: string;
  artist: string | null;
  duration: number;
  mode: string;
  scores: Record<string, number>;
  confidence: Record<string, string>;
  moods: { id: string; name: string; score: number; group: string }[];
  bpm: number | null;
  key: string | null;
  camelot: string | null;
  integrated_lufs: number | null;
  loudness_range_lu: number | null;
  spectral_centroid_hz: number | null;
  harmonicity: number | null;
  onset_rate_per_s: number | null;
  pulse_clarity: number | null;
  groove_consistency: number | null;
  syncopation: number | null;
  tonal_tension: number | null;
  band_energy_share: Record<string, number> | null;
  timeline: Record<string, number[]>;
  instrumentation: string[];
}

export interface CompareResult {
  tracks: CompareTrack[];
  differences: {
    kind: string;
    dimension?: string;
    magnitude: number;
    text: string;
  }[];
  pairwise: {
    a: string;
    b: string;
    profile_distance: number;
    similarity: number;
    dj_mix: {
      harmonic_match: boolean;
      tempo_compatible: boolean;
      camelot: string[];
    } | null;
  }[];
  llm_summary: string | null;
  llm_model?: string;
  llm_error?: string;
}

export function uploadAnalysis(
  file: File,
  opts: {
    mode: "quick" | "deep";
    retain?: boolean;
    useLlm: boolean;
    reuse: boolean;
    remoteAudio?: boolean;
    duration?: number | null;
  },
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<{ analysis_id: string; job_id: string | null; cached: boolean }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append("file", file);
    form.append("mode", opts.mode);
    if (opts.retain !== undefined && !BROWSER_STORAGE) form.append("retain", String(opts.retain));
    form.append("use_llm", String(opts.useLlm));
    form.append("reuse", String(opts.reuse));
    form.append("use_remote_audio_llm", String(!!opts.remoteAudio));
    xhr.open("POST", url("/api/analyses"));
    xhr.setRequestHeader("X-Sonora-Client", clientKey());
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = async () => {
      let body: {
        detail?: string;
        analysis_id?: string;
        job_id?: string | null;
        cached?: boolean;
      } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status < 200 || xhr.status >= 300) return reject(new ApiError(xhr.status, body.detail || `Upload failed (${xhr.status})`));
      const res = body as {
        analysis_id: string;
        job_id: string | null;
        cached: boolean;
      };
      if (BROWSER_STORAGE) {
        try {
          requestPersistence();
          await localdb.putBlob(`${res.analysis_id}:audio`, file);
          const existing = await localdb.getRecord(res.analysis_id);
          if (!existing) {
            const now = new Date().toISOString();
            const ext = file.name.split(".").pop()?.toLowerCase() ?? null;
            await localdb.putRecord({
              id: res.analysis_id,
              status: res.cached ? "complete" : "queued",
              mode: opts.mode,
              title: file.name.replace(/\.[^.]+$/, ""),
              artist: null,
              filename: file.name,
              duration: opts.duration ?? null,
              format: ext,
              size_bytes: file.size,
              created_at: now,
              updated_at: now,
              retained: true,
              summary: null,
              error: null,
              job_id: res.job_id,
              engine_version: null,
              stale_engine: false,
              probe: null,
            });
          }
        } catch (e) {
          return reject(
            new ApiError(
              0,
              `The analysis started, but this browser could not save the audio (${e instanceof Error ? e.message : "storage error"}).`,
            ),
          );
        }
      }
      resolve(res);
    };
    xhr.onerror = () => reject(new ApiError(0, "Could not reach the SONORA analysis server."));
    xhr.onabort = () => reject(new ApiError(-1, "Upload cancelled"));
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(form);
  });
}

export async function* askStream(
  id: string,
  question: string,
  history: { role: string; content: string }[],
  engine: "auto" | "local" | "ai",
  signal?: AbortSignal,
): AsyncGenerator<{
  type: string;
  text?: string;
  source?: string;
  model?: string;
  error?: string;
  intent?: string;
}> {
  await ensureOnServer(id);
  const res = await call(`/api/analyses/${id}/ask`, {
    ...jsonBody({ question, history, engine }),
    signal,
  });
  if (!res.ok || !res.body) {
    let detail = `Request failed (${res.status})`;
    try {
      detail = (await res.json()).detail ?? detail;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, detail);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n\n")) >= 0) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const line = chunk.split("\n").find((l) => l.startsWith("data: "));
      if (line) yield JSON.parse(line.slice(6));
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Geometry Dash levels (made by the separate gd-maker project on the machine that runs the server)
// ---------------------------------------------------------------------------------------------

export interface GdCapabilities {
  available: boolean;
  reason: string;
  difficulties: string[];
  modes: string[];
  decorations: { id: "bare" | "copied" | "ai"; available: boolean; note?: string }[];
  max_count: number;
  styles: { id: string; about: string }[];
  lengths: number[];
  presses: string[];
  other_modes: string[];
  amounts: string[];
  designer: "language model" | "rules";
}

export interface GdOptions {
  difficulty: string;
  modes: string[];
  decoration: "bare" | "copied" | "ai";
  count: number;
  seed: number;
  song_id: number;
  name: string;
  length_s: number;
  presses: string;
  other_modes: string;
  style: string;
  amount: string;
  pulses: boolean;
}

export interface GdScene {
  energy: "low" | "mid" | "high";
  background: string;
  ground: string;
  fill: string;
  outline: string;
  glow: string;
  accent: string;
  danger: string;
  motifs: string[];
}

export interface GdDecoration {
  design: { source: "model" | "rules"; title: string; concept: string; kit: string; scenes: GdScene[] } | null;
  look: string | null;
  brief_refused: string | null;
  added: number | null;
  kept: boolean;
}

/** A real level a copied piece comes from. The dataset has no creator names, only the creator's player ID. */
export interface GdSourceLevel {
  level_id: number;
  name: string | null;
  player_id: string | null;
  stars: number | null;
  pieces: number;
  seconds: number;
  modes: string[];
}

export interface GdPiece {
  t: number;
  seconds: number;
  mode: string;
  level_id: number;
  stars: number | null;
  name: string | null;
}

/** Copied decoration: what of the source levels went into the file, and how that file was checked. */
export interface GdCopied {
  pieces: number | null;
  objects: number | null;
  decoration: number | null;
  colours: number | null;
  plain_pieces: number;
  check: "replay" | "search" | "failed";
}

export interface GdLevel {
  index: number;
  seed: number;
  file: string | null;
  files: string[];
  exit_code: number;
  report: {
    playable?: boolean;
    synced?: boolean;
    sync?: { targets: number; hit: number } | null;
    seconds?: number;
    modes?: string[];
    unchecked_object_classes?: number;
    duration_s?: number | null;
    install?: string | null;
    look?: string | null;
    copied?: GdCopied;
    credits?: { levels: GdSourceLevel[]; pieces: GdPiece[] };
    decoration?: GdDecoration;
  };
}

export interface GdJob {
  id: string;
  analysis_id: string;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  message: string;
  progress: number;
  options: GdOptions;
  levels: GdLevel[];
  log: string[];
  error: string | null;
  design_note: string | null;
  created?: number;
}

export const gd = {
  capabilities: () => call("/api/gd/capabilities").then((r) => json<GdCapabilities>(r)),
  start: (id: string, options: GdOptions) => {
    const run = () => call(`/api/analyses/${id}/gd-levels`, jsonBody(options)).then((r) => json<GdJob>(r));
    return BROWSER_STORAGE ? withServerCopy(id, run, { audio: true }) : run();
  },
  job: (jobId: string) => call(`/api/gd-levels/${jobId}`).then((r) => json<GdJob>(r)),
  /** Levels made for this analysis so far, newest first. Empty when the server does not know the analysis. */
  list: (id: string) =>
    call(`/api/analyses/${id}/gd-levels`)
      .then((r) => json<GdJob[]>(r))
      .catch(() => [] as GdJob[]),
  zipUrl: (jobId: string) => url(`/api/gd-levels/${jobId}/levels.zip`),
  cancel: (jobId: string) => call(`/api/gd-levels/${jobId}/cancel`, { method: "POST" }).then((r) => json<unknown>(r)),
  fileUrl: (jobId: string, index: number, name: string) => url(`/api/gd-levels/${jobId}/files/${index}/${name}`),
};
