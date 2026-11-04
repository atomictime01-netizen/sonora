"use client";

import { useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { Section, VisualMeta } from "@/lib/types";
import { lut, type ColormapName } from "@/lib/colormaps";
import { getAudio, usePlayer } from "@/lib/player";
import { mmss } from "@/lib/format";

const WIDTH = 16;
const DEPTH = 7;

export type LandscapeMode = "surface" | "wireframe" | "points";

/** Downsample the mel matrix to (cols x rows) intensities in 0-1, max-pooled. */
function grid(data: Uint8Array, meta: VisualMeta, cols: number, rows: number) {
  const out = new Float32Array(cols * rows);
  const fPer = meta.frames / cols;
  const bPer = meta.bins / rows;
  for (let c = 0; c < cols; c++) {
    const f0 = Math.floor(c * fPer);
    const f1 = Math.max(f0 + 1, Math.floor((c + 1) * fPer));
    for (let r = 0; r < rows; r++) {
      const b0 = Math.floor(r * bPer);
      const b1 = Math.max(b0 + 1, Math.floor((r + 1) * bPer));
      let v = 0;
      for (let f = f0; f < f1; f++) for (let b = b0; b < b1; b++) v = Math.max(v, data[f * meta.bins + b]);
      out[c * rows + r] = v / 255;
    }
  }
  return out;
}

function Terrain({ values, cols, rows, mode, heightScale, colormap }: { values: Float32Array; cols: number; rows: number; mode: LandscapeMode; heightScale: number; colormap: ColormapName }) {
  const geometry = useMemo(() => {
    const geo = new THREE.PlaneGeometry(WIDTH, DEPTH, cols - 1, rows - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const L = lut(colormap);
    for (let j = 0; j < rows; j++) {
      const freqIdx = rows - 1 - j; // far rows = high frequencies
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        const v = values[i * rows + freqIdx];
        pos.setY(k, Math.pow(v, 1.8) * heightScale);
        const l = Math.round(v * 255) * 4;
        colors[k * 3] = L[l] / 255;
        colors[k * 3 + 1] = L[l + 1] / 255;
        colors[k * 3 + 2] = L[l + 2] / 255;
      }
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
  }, [values, cols, rows, heightScale, colormap]);

  if (mode === "points")
    return (
      <points geometry={geometry}>
        <pointsMaterial size={0.05} vertexColors sizeAttenuation />
      </points>
    );
  return (
    <mesh geometry={geometry}>
      {mode === "wireframe" ? (
        <meshBasicMaterial vertexColors wireframe />
      ) : (
        <meshStandardMaterial vertexColors roughness={0.55} metalness={0.15} side={THREE.DoubleSide} />
      )}
    </mesh>
  );
}

function Playhead({ trackId, duration, sections, heightScale }: { trackId: string; duration: number; sections: Section[]; heightScale: number }) {
  const plane = useRef<THREE.Mesh>(null);
  const band = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const active = usePlayer.getState().track?.id === trackId;
    const t = active ? getAudio().currentTime : 0;
    const x = (t / Math.max(duration, 1e-6)) * WIDTH - WIDTH / 2;
    if (plane.current) {
      plane.current.position.x = x;
      plane.current.visible = active && t > 0;
    }
    if (band.current) {
      const s = sections.find((sec) => t >= sec.start && t < sec.end);
      band.current.visible = !!s && active && t > 0;
      if (s) {
        const x0 = (s.start / duration) * WIDTH - WIDTH / 2;
        const x1 = (s.end / duration) * WIDTH - WIDTH / 2;
        band.current.position.x = (x0 + x1) / 2;
        band.current.scale.x = Math.max(0.01, x1 - x0);
      }
    }
  });
  return (
    <>
      <mesh ref={plane} position={[0, heightScale / 2, 0]}>
        <boxGeometry args={[0.03, heightScale * 1.1, DEPTH]} />
        <meshBasicMaterial color="#3fd8f0" transparent opacity={0.55} />
      </mesh>
      <mesh ref={band} position={[0, 0.01, DEPTH / 2 + 0.25]}>
        <boxGeometry args={[1, 0.02, 0.35]} />
        <meshBasicMaterial color="#8b6cff" transparent opacity={0.8} />
      </mesh>
    </>
  );
}

export function Landscape3D({
  trackId,
  data,
  meta,
  duration,
  sections,
  mode,
  heightScale,
  colormap,
}: {
  trackId: string;
  data: Uint8Array;
  meta: VisualMeta;
  duration: number;
  sections: Section[];
  mode: LandscapeMode;
  heightScale: number;
  colormap: ColormapName;
}) {
  const cols = Math.min(meta.frames, 420);
  const rows = 64;
  const values = useMemo(() => grid(data, meta, cols, rows), [data, meta, cols]);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * duration);
  return (
    <Canvas camera={{ position: [0, 7.5, 11], fov: 42 }} dpr={[1, 2]} gl={{ preserveDrawingBuffer: true, antialias: true }}>
      <color attach="background" args={["#07070b"]} />
      <ambientLight intensity={0.55} />
      <directionalLight position={[4, 10, 6]} intensity={1.1} />
      <directionalLight position={[-6, 4, -4]} intensity={0.35} color="#8b6cff" />
      <Terrain values={values} cols={cols} rows={rows} mode={mode} heightScale={heightScale} colormap={colormap} />
      <Playhead trackId={trackId} duration={duration} sections={sections} heightScale={heightScale} />
      <gridHelper args={[WIDTH, 16, "#2a2a36", "#1a1a24"]} position={[0, -0.01, 0]} scale={[1, 1, DEPTH / WIDTH]} />
      {ticks.map((t) => (
        <Html key={t} position={[(t / duration) * WIDTH - WIDTH / 2, 0, DEPTH / 2 + 0.7]} center style={{ pointerEvents: "none" }}>
          <span className="num whitespace-nowrap text-[10px] text-ink-3">{mmss(t)}</span>
        </Html>
      ))}
      <Html position={[WIDTH / 2 + 0.9, 0, DEPTH / 2]} center style={{ pointerEvents: "none" }}>
        <span className="whitespace-nowrap text-[10px] text-ink-3">low</span>
      </Html>
      <Html position={[WIDTH / 2 + 0.9, 0, -DEPTH / 2]} center style={{ pointerEvents: "none" }}>
        <span className="whitespace-nowrap text-[10px] text-ink-3">high freq.</span>
      </Html>
      <OrbitControls enableDamping dampingFactor={0.08} minDistance={4} maxDistance={30} maxPolarAngle={Math.PI / 2.05} />
    </Canvas>
  );
}
