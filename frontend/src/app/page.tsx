import { UploadStage } from "@/components/upload/UploadStage";
import { RecentList } from "@/components/library/RecentList";
import { DIMENSIONS, DIM_COLOR, DIM_LABEL } from "@/lib/palette";

const WHAT = [
  ["Six dimensions", "Energy, danceability, valence, acousticness, instrumentalness and emotional intensity — each with its evidence and ± uncertainty."],
  ["Mood intelligence", "32 moods across four families plus open-vocabulary descriptors, with the classifier and similarity evidence behind every score."],
  ["Acoustic fingerprint", "Tempo, key, EBU R128 loudness, spectral shape, harmony, groove and production measurements."],
  ["Emotional timeline", "Overlapping-window analysis, sections, transitions and a narrative of how the recording develops."],
];

export default function Home() {
  return (
    <div className="mx-auto max-w-[1180px] px-5 pb-10 pt-8 md:px-8 md:pt-12">
      <div className="grid grid-cols-1 gap-10 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div>
          <h1 className="max-w-2xl text-[30px] font-semibold leading-[1.15] tracking-[-0.02em] text-ink md:text-[36px]">
            Understand the science behind the sound.
          </h1>
          <p className="mt-3 max-w-2xl text-[14px] leading-relaxed text-ink-2">
            Drop in a mix, a reference or a track you are studying. SONORA measures it, runs trained music models over it, and shows
            you why it feels the way it does — while you listen.
          </p>
          <div className="mt-8">
            <UploadStage />
          </div>
        </div>
        <aside className="space-y-6 xl:pt-2">
          <div>
            <h2 className="mb-3 text-[13px] font-semibold text-ink">What you get</h2>
            <dl className="space-y-3">
              {WHAT.map(([t, d]) => (
                <div key={t}>
                  <dt className="text-[13px] text-ink">{t}</dt>
                  <dd className="text-[12px] leading-relaxed text-ink-3">{d}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div>
            <h2 className="mb-2 text-[13px] font-semibold text-ink">The scales</h2>
            <ul className="space-y-1.5">
              {DIMENSIONS.map((d) => (
                <li key={d} className="flex items-center gap-2 text-[12px] text-ink-2">
                  <span className="h-2 w-2 rounded-full" style={{ background: DIM_COLOR[d] }} aria-hidden />
                  {DIM_LABEL[d]}
                  <span className="ml-auto num text-ink-3">0–100</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>

      <section className="mt-14">
        <h2 className="mb-3 text-[15px] font-semibold text-ink">Recent analyses</h2>
        <RecentList />
      </section>
    </div>
  );
}
