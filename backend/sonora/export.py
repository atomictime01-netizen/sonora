"""Exports: CSV tables and a self-contained, printable HTML report."""

from __future__ import annotations

import csv
import html
import io
import math

from .analysis.explain import mmss

CSV_KINDS = ("summary", "timeline", "moods", "fingerprint", "sections", "events")


def to_csv(result: dict, kind: str) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    if kind == "summary":
        w.writerow(["dimension", "value_0_100", "category", "confidence", "confidence_label", "uncertainty_pm", "explanation"])
        for k, s in result["scores"].items():
            w.writerow([k, s["value"], s["category"], s["confidence"], s["confidence_label"], s["uncertainty"], s["explanation"]])
    elif kind == "timeline":
        tl = result.get("timeline") or {}
        dims = list((tl.get("windows") or [{}])[0].get("dims", {}).keys()) if tl.get("windows") else []
        w.writerow(["start_s", "end_s", "centre_s", *dims, "loudness_lufs", "onset_rate", "centroid_hz", "tension",
                    "vocal_presence", "local_key", "top_moods"])
        for r in tl.get("windows", []):
            f = r["features"]
            w.writerow([r["start"], r["end"], r["time"], *[r["dims"][d] for d in dims], f["loudness_lufs"], f["onset_rate"],
                        f["centroid_hz"], f["tension"], f["vocal_presence"], f["local_key"],
                        "; ".join(f"{m['name']} {m['score']}" for m in r["moods"])])
    elif kind == "moods":
        w.writerow(["mood", "group", "evidence_strength", "strength", "calibrated_probability", "uses_clap",
                    "evidence_agreement", "strongest_ranges"])
        for m in result["moods"]:
            w.writerow([m["name"], m["group"], m["score"], m["strength"], m.get("calibrated_probability"), m["uses_clap"],
                        m["evidence_agreement"], "; ".join(f"{t['start']}-{t['end']}" for t in m.get("timestamps", []))])
    elif kind == "fingerprint":
        w.writerow(["feature", "value", "unit", "kind", "group", "description"])
        for r in result["fingerprint_table"]:
            w.writerow([r["label"], r["value"], r["unit"], r["kind"], r["group"], r["description"]])
    elif kind == "sections":
        w.writerow(["name", "start_s", "end_s", "cluster", "label_confidence", "energy", "valence", "intensity", "loudness_lufs", "evidence"])
        for s in result.get("sections", []):
            w.writerow([s["name"], s["start"], s["end"], s["cluster"], s["label_confidence"], s["energy"], s["valence"],
                        s["intensity"], s["loudness_lufs"], " | ".join(s.get("evidence", []))])
    elif kind == "events":
        w.writerow(["time_s", "type", "label", "magnitude", "description"])
        for e in result.get("events", []):
            w.writerow([e["time"], e["type"], e["label"], e["magnitude"], e["description"]])
    else:
        raise ValueError(kind)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# HTML report
# ---------------------------------------------------------------------------

DIM_COLORS = {"energy": "#ff4d8d", "danceability": "#ffb547", "valence": "#37d6a6", "acousticness": "#a3d94a",
              "instrumentalness": "#5aa8ff", "emotional_intensity": "#a68bff"}


def _radar(scores: dict) -> str:
    keys = list(scores.keys())
    cx, cy, r = 150, 140, 105
    pts, axes, labels = [], [], []
    for i, k in enumerate(keys):
        ang = -math.pi / 2 + 2 * math.pi * i / len(keys)
        v = scores[k]["value"] / 100
        pts.append(f"{cx + r * v * math.cos(ang):.1f},{cy + r * v * math.sin(ang):.1f}")
        axes.append(f'<line x1="{cx}" y1="{cy}" x2="{cx + r * math.cos(ang):.1f}" y2="{cy + r * math.sin(ang):.1f}" stroke="#d8d8e0"/>')
        lx, ly = cx + (r + 22) * math.cos(ang), cy + (r + 14) * math.sin(ang)
        labels.append(f'<text x="{lx:.1f}" y="{ly:.1f}" text-anchor="middle" font-size="10" fill="#444">{html.escape(scores[k]["label"])} {scores[k]["value"]:.0f}</text>')
    rings = "".join(f'<circle cx="{cx}" cy="{cy}" r="{r * f}" fill="none" stroke="#ececf2"/>' for f in (0.25, 0.5, 0.75, 1))
    return (f'<svg viewBox="0 0 300 290" width="300" height="290" role="img" aria-label="Radar chart of the six dimensions">{rings}{"".join(axes)}'
            f'<polygon points="{" ".join(pts)}" fill="rgba(124,92,255,.22)" stroke="#7c5cff" stroke-width="2"/>{"".join(labels)}</svg>')


def _timeline_svg(result: dict) -> str:
    tl = result.get("timeline") or {}
    times = tl.get("times") or []
    if len(times) < 2:
        return ""
    W, H, pad = 680, 180, 28
    dur = result["track"]["duration"]
    paths = []
    for k in ("energy", "valence", "emotional_intensity", "danceability"):
        c = tl["curves"][k]
        d = " ".join(f"{'M' if i == 0 else 'L'}{pad + (t / dur) * (W - 2 * pad):.1f},{H - pad - (v / 100) * (H - 2 * pad):.1f}"
                     for i, (t, v) in enumerate(zip(times, c)))
        paths.append(f'<path d="{d}" fill="none" stroke="{DIM_COLORS[k]}" stroke-width="2"/>')
    grid = "".join(f'<line x1="{pad}" x2="{W - pad}" y1="{H - pad - f * (H - 2 * pad)}" y2="{H - pad - f * (H - 2 * pad)}" stroke="#eee"/>'
                   for f in (0, 0.5, 1))
    secs = "".join(
        f'<rect x="{pad + s["start"] / dur * (W - 2 * pad):.1f}" y="4" width="{max(1.0, (s["end"] - s["start"]) / dur * (W - 2 * pad)):.1f}" height="14" '
        f'fill="{"#efeaff" if i % 2 else "#e4f7fb"}"/><text x="{pad + s["start"] / dur * (W - 2 * pad) + 3:.1f}" y="14" font-size="8" fill="#555">{html.escape(s["name"])}</text>'
        for i, s in enumerate(result.get("sections", [])))
    legend = " ".join(f'<span style="color:{DIM_COLORS[k]}">■</span> {k.replace("_", " ")}' for k in ("energy", "valence", "emotional_intensity", "danceability"))
    ticks = "".join(f'<text x="{pad + (t / dur) * (W - 2 * pad):.1f}" y="{H - 8}" font-size="9" text-anchor="middle" fill="#777">{mmss(t)}</text>'
                    for t in [dur * f for f in (0, 0.25, 0.5, 0.75, 1)])
    return f'<svg viewBox="0 0 {W} {H}" width="100%" role="img" aria-label="Emotional timeline">{secs}{grid}{"".join(paths)}{ticks}</svg><p class="legend">{legend}</p>'


def to_html_report(result: dict) -> str:
    e = html.escape
    t = result["track"]
    scores = result["scores"]
    fp = result["fingerprint"]
    moods = result["moods"][:10]
    mood_rows = "".join(
        f'<tr><td>{e(m["name"])}</td><td>{e(m["group"])}</td><td><div class="bar"><span style="width:{m["score"]:.0f}%"></span></div></td>'
        f'<td class="num">{m["score"]:.0f}</td><td>{e(m["strength"])}</td></tr>' for m in moods)
    dim_rows = "".join(
        f'<tr><td><b style="color:{DIM_COLORS[k]}">{e(s["label"])}</b></td><td class="num">{s["value"]:.0f}</td><td>{e(s["category"])}</td>'
        f'<td>{e(s["confidence_label"])} (±{s["uncertainty"]:.0f})</td><td class="small">{e(s["explanation"])}</td></tr>' for k, s in scores.items())
    fp_rows = "".join(
        f'<tr><td>{e(r["label"])}</td><td class="num">{e(str(r["value"]))}{(" " + e(r["unit"])) if r["unit"] else ""}</td>'
        f'<td>{e(r["kind"])}</td><td class="small">{e(r["description"])}</td></tr>' for r in result["fingerprint_table"])
    expl = result.get("llm_explanation")
    if expl:
        body = e(expl["markdown"]).replace("\n## ", "\n<h3>").replace("\n", "<br>")
        explanation_html = f'<div class="expl">{body}</div><p class="small">Written by {e(expl["model"])} from SONORA\'s derived data (no audio was sent).</p>'
    else:
        ex = result["explanation"]
        explanation_html = "".join(f"<h3>{e(p['title'])}</h3><p>{e(p['text'])}</p>" for p in ex["paragraphs"])
        explanation_html += "<h3>Observations (measured)</h3><ul>" + "".join(f"<li>{e(o)}</li>" for o in ex["observations"]) + "</ul>"
    sections = "".join(f'<tr><td>{mmss(s["start"])}–{mmss(s["end"])}</td><td>{e(s["name"])}</td><td class="small">{e("; ".join(s.get("evidence", [])) or "—")}</td></tr>'
                       for s in result.get("sections", []))
    events = "".join(f'<tr><td>{mmss(ev["time"])}</td><td>{e(ev["label"])}</td><td class="small">{e(ev["description"])}</td></tr>'
                     for ev in result.get("events", []))
    disclosures = "".join(f"<li>{e(d)}</li>" for d in result.get("disclosures", []))
    title = e(t["title"] or "Untitled")
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SONORA report — {title}</title>
<style>
body{{font-family:Inter,system-ui,-apple-system,Segoe UI,sans-serif;color:#15151c;margin:0;background:#fafafc}}
main{{max-width:900px;margin:0 auto;padding:32px 24px 64px}}
h1{{font-size:28px;margin:4px 0 2px}} h2{{font-size:15px;letter-spacing:.08em;text-transform:uppercase;color:#6b5cff;margin:36px 0 10px;border-top:1px solid #e6e6ee;padding-top:18px}}
h3{{font-size:14px;margin:16px 0 4px}} .meta{{color:#666;font-size:13px}} .brand{{font-size:11px;letter-spacing:.3em;color:#888}}
table{{border-collapse:collapse;width:100%;font-size:13px}} td,th{{padding:6px 8px;border-bottom:1px solid #eee;vertical-align:top;text-align:left}}
.num{{font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}} .small{{font-size:12px;color:#555}}
.bar{{background:#eee;height:8px;border-radius:4px;width:160px}} .bar span{{display:block;height:8px;border-radius:4px;background:linear-gradient(90deg,#7c5cff,#22c4e8)}}
.grid{{display:grid;grid-template-columns:300px 1fr;gap:24px;align-items:start}} .legend{{font-size:12px;color:#555}}
.expl{{font-size:14px;line-height:1.55}} ul{{font-size:13px}}
@media print{{body{{background:#fff}} main{{padding:0}} h2{{break-after:avoid}} table{{break-inside:auto}}}}
@media (max-width:700px){{.grid{{grid-template-columns:1fr}}}}
</style></head><body><main>
<div class="brand">SONORA · ANALYSIS REPORT</div>
<h1>{title}</h1>
<div class="meta">{e(t.get('artist') or '')} · {mmss(t['duration'])} · {e(t['codec'] or '')} {t['sample_rate']} Hz · {t['channels']} ch ·
{e(result['analysis']['mode'].title())} analysis · {e(result['analysis']['created_at'][:19].replace('T', ' '))} UTC · engine {e(result['engine']['version'])}</div>
<h2>Core musical profile</h2>
<div class="grid"><div>{_radar(scores)}</div><table><tr><th>Dimension</th><th>Score</th><th>Category</th><th>Confidence</th><th>Why</th></tr>{dim_rows}</table></div>
<h2>Mood profile</h2><p class="small">Evidence strength 0–100 (uncalibrated){' · CLAP similarity included' if result['mood_summary'].get('clap_used') else ''}.</p>
<table><tr><th>Mood</th><th>Family</th><th></th><th>Score</th><th>Strength</th></tr>{mood_rows}</table>
<h2>Why does it sound this way?</h2>{explanation_html}
<h2>Emotional development</h2>{_timeline_svg(result) or '<p class="small">Timeline available in Deep analysis.</p>'}
<p>{e((result.get('narrative') or {}).get('text') or '')}</p>
{('<h3>Sections</h3><table>' + sections + '</table>') if sections else ''}
{('<h3>Transitions</h3><table>' + events + '</table>') if events else ''}
<h2>Acoustic fingerprint</h2>
<p class="small">BPM {fp.get('bpm')} · {e(str(fp.get('key')))} · {fp.get('integrated_lufs')} LUFS · LRA {fp.get('loudness_range_lu')} LU</p>
<table><tr><th>Feature</th><th>Value</th><th>Type</th><th>Description</th></tr>{fp_rows}</table>
<h2>Method & disclosures</h2><ul>{disclosures}</ul>
<p class="small">{e(result['analysis']['mode_description'])}</p>
</main></body></html>"""
