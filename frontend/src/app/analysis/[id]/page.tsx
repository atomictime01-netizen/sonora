import { Suspense } from "react";
import { AnalysisScreen } from "@/components/analysis/AnalysisScreen";

async function Loader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AnalysisScreen id={id} />;
}

export default function AnalysisPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<div className="px-8 py-16 text-[13px] text-ink-3">Loading analysis…</div>}>
      <Loader params={params} />
    </Suspense>
  );
}
