export type DimensionKey = "energy" | "danceability" | "valence" | "acousticness" | "instrumentalness" | "emotional_intensity";

export interface Component {
  key: string;
  label: string;
  source: "model" | "signal" | "derived";
  value: number | null;
  weight: number;
  reliability: number;
  raw: string | null;
}

export interface DimensionScore {
  key: DimensionKey;
  label: string;
  value: number;
  category: string;
  confidence: number;
  confidence_label: "high" | "medium" | "low";
  uncertainty: number;
  agreement: number;
  coverage: number;
  model_evidence_share: number;
  components: Component[];
  missing_components: string[];
  explanation: string;
  description: string;
  nature: string;
  method: string;
}

export interface MoodEvidence {
  key: string;
  label: string;
  weight: number;
  value: number | null;
  kind: string;
}

export interface Mood {
  id: string;
  name: string;
  group: "Positive" | "Negative" | "Energy" | "Atmospheric";
  description: string;
  score: number;
  strength: "strong" | "detected" | "possible" | "weak";
  evidence_coverage: number;
  evidence_agreement: number;
  evidence: MoodEvidence[];
  uses_trained_models: boolean;
  uses_clap: boolean;
  calibrated_probability: number | null;
  explanation: string;
  timestamps: { start: number; end: number; peak: number; peak_time: number }[];
  supporting_features: { label: string; value: string; kind: string }[];
}

export interface TimelineWindow {
  start: number;
  end: number;
  time: number;
  dims: Record<DimensionKey, number>;
  moods: { id: string; name: string; score: number }[];
  features: {
    loudness_lufs: number | null;
    onset_rate: number;
    centroid_hz: number;
    percussive_ratio: number;
    tension: number;
    local_key: string | null;
    mode: string | null;
    vocal_presence: number | null;
    arousal: number | null;
    valence_raw: number | null;
  };
}

export interface Timeline {
  window_s: number;
  hop_s: number;
  times: number[];
  curves: Record<DimensionKey, number[]> & {
    loudness_lufs: (number | null)[];
    tension: number[];
    vocal_presence: (number | null)[];
    brightness_hz: number[];
  };
  windows: TimelineWindow[];
  track_short_term_median_lufs: number | null;
}

export interface Section {
  start: number;
  end: number;
  duration: number;
  cluster: string;
  occurrence: number;
  repeats: number;
  name: string;
  neutral_name: string;
  label: string | null;
  label_confidence: number | null;
  evidence: string[];
  energy: number | null;
  valence: number | null;
  intensity: number | null;
  danceability: number | null;
  vocal_presence: number | null;
  loudness_lufs: number | null;
}

export interface TrackEvent {
  time: number;
  type: string;
  label: string;
  magnitude: number;
  description: string;
}

export interface VisualMeta {
  frames: number;
  bins: number;
  fps: number;
  min: number;
  max: number;
  unit: string;
  freq_scale: string;
  freqs_hz?: number[];
  sr?: number;
  n_fft?: number;
  fmax?: number;
  fmin_hz?: number;
  bins_per_octave?: number;
  labels?: string[];
}

export interface FingerprintRow {
  key: string;
  label: string;
  value: number | string;
  unit: string | null;
  description: string;
  kind: "measured" | "derived" | "estimated";
  interpretation: string | null;
  group: string;
}

export interface AnalysisResult {
  schema: string;
  id: string;
  track: {
    title: string;
    artist: string | null;
    album: string | null;
    filename: string | null;
    duration: number;
    container: string;
    codec: string;
    codec_long: string;
    sample_rate: number;
    channels: number;
    channel_layout: string | null;
    bit_rate: number | null;
    bits_per_sample: number | null;
    size_bytes: number;
    sha256: string | null;
  };
  scores: Record<DimensionKey, DimensionScore>;
  moods: Mood[];
  mood_summary: {
    detected: string[];
    blends: { moods: string[]; strength: number; label: string }[];
    open_vocabulary: { term: string; affinity: number }[];
    clap_used: boolean;
    calibrated: boolean;
    score_semantics: string;
  };
  fingerprint: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  fingerprint_table: FingerprintRow[];
  instrumentation: { instrument: string; activation: number; relative_strength: number }[];
  styles: { genre: string; style: string; activation: number }[];
  vocals: { voice_probability: number | null; vocal_time_share: number | null; vocal_prominence: number | null };
  model_outputs: {
    classifier_probabilities: Record<string, number>;
    arousal_valence: { valence: number; arousal: number; per_model: Record<string, { valence: number; arousal: number }> } | null;
    engagement: number | null;
    approachability: number | null;
    mtg_moodtheme_top: { tag: string; activation: number; relative_strength: number }[];
    msd_tags_top: { tag: string; activation: number }[];
    clap_similarity_top: { concept: string; cosine: number }[];
  };
  signal_indicators: Record<string, number | null>;
  timeline: Timeline;
  sections: Section[];
  events: TrackEvent[];
  loudness_curve: { hop_s: number; window_s: number; values: number[] };
  audio_llm_caption: {
    model: string | null;
    endpoint_host: string;
    excerpt: { start_s: number; duration_s: number };
    text: string;
    disclosure: string;
  } | null;
  beats: number[];
  narrative: { text: string; beats: { time: number; text: string }[]; energy_arc?: string; intensity_arc?: string };
  explanation: {
    source: string;
    summary: string;
    paragraphs: { title: string; kind: string; text: string }[];
    observations: string[];
    interpretations: string[];
    caveats: string[];
  };
  llm_explanation: { source: string; model: string; markdown: string; created_at: string; data_sent: string } | null;
  visuals: Partial<Record<"stft" | "mel" | "cqt" | "chroma", VisualMeta>>;
  engine: {
    version: string;
    models: {
      essentia: { available: boolean; license: string; cards: Record<string, unknown>[] };
      clap: { id: string; used: boolean; license: string };
      llm: { used: boolean; model: string | null };
    };
    reference_corpus: { name: string; tracks: number } | null;
    calibration: unknown;
  };
  analysis: {
    mode: "quick" | "deep";
    mode_description: string;
    created_at: string;
    processing_s: number;
    stage_timings_s: Record<string, number>;
    warnings: string[];
    config: Record<string, unknown>;
    ai_summary?: boolean;
  };
  disclosures: string[];
}

export interface StageSnapshot {
  key: string;
  label: string;
  status: "pending" | "running" | "done" | "skipped" | "failed";
  progress: number;
  detail: string | null;
  duration_s: number | null;
}

export interface JobSnapshot {
  job_id: string;
  analysis_id: string;
  mode: "quick" | "deep";
  status: "queued" | "running" | "complete" | "failed" | "cancelled";
  error: string | null;
  queue_position: number | null;
  elapsed_s: number | null;
  overall: number;
  current_stage: string | null;
  stages: StageSnapshot[];
  warnings: string[];
}

export interface AnalysisRecord {
  id: string;
  status: "queued" | "running" | "complete" | "failed" | "cancelled";
  mode: "quick" | "deep";
  title: string | null;
  artist: string | null;
  filename: string | null;
  duration: number | null;
  format: string | null;
  size_bytes: number | null;
  created_at: string;
  updated_at: string;
  retained: boolean;
  summary: { scores: Record<DimensionKey, number>; moods: string[]; bpm: number | null; key: string | null } | null;
  error: string | null;
  job_id: string | null;
  engine_version: string | null;
  stale_engine: boolean;
  probe: {
    codec: string;
    sample_rate: number;
    channels: number;
    bit_rate: number | null;
    container: string;
    duration: number;
  } | null;
  job?: JobSnapshot | null;
}

export interface SystemInfo {
  status: string;
  version: string;
  engine: string;
  warm: boolean;
  models: { essentia: boolean; clap: boolean; clap_loaded: boolean; llm: boolean; remote_audio_llm: boolean };
  modes: Record<"quick" | "deep", string>;
  limits: { max_upload_mb: number; max_duration_s: number; min_duration_s: number; formats: string[]; uploads_per_hour: number };
  essentia: { license: string; cards: Record<string, any>[]; status: Record<string, boolean> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  clap: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  llm: { configured: boolean; provider: string; label: string; recipient: string; model: string | null; effort: string; data_sent: string };
  remote_audio_llm: { configured: boolean; model: string | null };
  evaluated_not_shipped: { id: string; reason: string }[];
  storage: {
    analyses: number;
    bytes: number;
    location: string;
    ephemeral_ttl_minutes: number;
    audio_retention_minutes?: number;
    history_enabled: boolean;
  };
  public?: boolean;
  privacy: string[];
}
