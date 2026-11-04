import type { AnalysisRecord, AnalysisResult, JobSnapshot, SystemInfo } from "./types";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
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

export const api = {
  system: () => fetch("/api/system", { cache: "no-store" }).then((r) => json<SystemInfo>(r)),
  health: () => fetch("/api/health", { cache: "no-store" }).then((r) => json<SystemInfo>(r)),
  list: (all = false) =>
    fetch(`/api/analyses${all ? "?all=true" : ""}`, { cache: "no-store" }).then((r) => json<{ analyses: AnalysisRecord[] }>(r)),
  record: (id: string) => fetch(`/api/analyses/${id}`, { cache: "no-store" }).then((r) => json<AnalysisRecord>(r)),
  result: (id: string) => fetch(`/api/analyses/${id}/result`, { cache: "no-store" }).then((r) => json<AnalysisResult>(r)),
  job: (jobId: string) => fetch(`/api/jobs/${jobId}`, { cache: "no-store" }).then((r) => json<JobSnapshot>(r)),
  cancel: (jobId: string) => fetch(`/api/jobs/${jobId}/cancel`, { method: "POST" }).then((r) => json<unknown>(r)),
  remove: (id: string) => fetch(`/api/analyses/${id}`, { method: "DELETE" }).then((r) => json<unknown>(r)),
  removeAll: () => fetch(`/api/analyses?confirm=delete-all`, { method: "DELETE" }).then((r) => json<{ deleted: number }>(r)),
  patch: (id: string, body: { retained?: boolean; title?: string }) =>
    fetch(`/api/analyses/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(
      (r) => json<AnalysisRecord>(r),
    ),
  reanalyse: (id: string, mode: "quick" | "deep", use_llm = true) =>
    fetch(`/api/analyses/${id}/reanalyse`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, use_llm }),
    }).then((r) => json<{ analysis_id: string; job_id: string }>(r)),
  settings: (history_enabled: boolean) =>
    fetch(`/api/settings`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ history_enabled }) }).then(
      (r) => json<{ history_enabled: boolean }>(r),
    ),
  probe: (id: string, text: string) =>
    fetch(`/api/analyses/${id}/probe`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) }).then(
      (r) =>
        json<{
          text: string;
          cosine: number;
          relative_affinity: number;
          percentile_among_descriptors: number;
          timeline: { times: number[]; cosine: number[] };
          semantics: string;
        }>(r),
    ),
  compare: (ids: string[], llm = false) =>
    fetch(`/api/compare`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, llm }) }).then((r) =>
      json<CompareResult>(r),
    ),
  visual: async (id: string, kind: string): Promise<Uint8Array> => {
    const res = await fetch(`/api/analyses/${id}/visual/${kind}`);
    if (!res.ok) throw new ApiError(res.status, `Visual '${kind}' unavailable`);
    return new Uint8Array(await res.arrayBuffer());
  },
};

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
  differences: { kind: string; dimension?: string; magnitude: number; text: string }[];
  pairwise: {
    a: string;
    b: string;
    profile_distance: number;
    similarity: number;
    dj_mix: { harmonic_match: boolean; tempo_compatible: boolean; camelot: string[] } | null;
  }[];
  llm_summary: string | null;
  llm_model?: string;
  llm_error?: string;
}

export function uploadAnalysis(
  file: File,
  opts: { mode: "quick" | "deep"; retain?: boolean; useLlm: boolean; reuse: boolean; remoteAudio?: boolean },
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<{ analysis_id: string; job_id: string | null; cached: boolean }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append("file", file);
    form.append("mode", opts.mode);
    if (opts.retain !== undefined) form.append("retain", String(opts.retain));
    form.append("use_llm", String(opts.useLlm));
    form.append("reuse", String(opts.reuse));
    form.append("use_remote_audio_llm", String(!!opts.remoteAudio));
    xhr.open("POST", "/api/analyses");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let body: { detail?: string; analysis_id?: string } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as { analysis_id: string; job_id: string | null; cached: boolean });
      else reject(new ApiError(xhr.status, body.detail || `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new ApiError(0, "Could not reach the SONORA analysis server. Is the backend running on port 8000?"));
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
): AsyncGenerator<{ type: string; text?: string; source?: string; model?: string; error?: string; intent?: string }> {
  const res = await fetch(`/api/analyses/${id}/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, history, engine }),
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

export const audioUrl = (id: string) => `/api/analyses/${id}/audio`;
