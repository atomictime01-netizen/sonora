"use client";

import { useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { audioSampleRate, getAnalyser, getAudio, usePlayer } from "@/lib/player";

/*
  NCS-style audio sphere: a glowing ball of dots that ripples with the music.

  ~18k points sit on latitude rings of a unit sphere. A vertex shader pushes each point along
  its normal with layered 3D simplex noise whose strength follows the live bass, mids and
  highs (plus a kick-drum swell), and brightens points near the silhouette so the rim glows
  like the reference. Additive blending makes overlapping dots bloom without post-processing.
*/

// 3D simplex noise — Ian McEwan, Ashima Arts (MIT licence), the standard GLSL implementation.
const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+10.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.5-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 105.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

const VERTEX = /* glsl */ `
uniform float uTime, uBass, uMid, uHigh, uKick, uSize, uPixelRatio;
attribute float aRand;
varying float vAlpha;
${NOISE}
void main(){
  vec3 n = normalize(position);
  float t = uTime;
  // Broad, slow folds carry the bass; finer layers stay small so the surface flows, not spikes.
  float d = snoise(n * 1.1 + vec3(0.0, t * 0.15, t * 0.09)) * (0.06 + 0.24 * uBass)
          + snoise(n * 2.3 + vec3(t * 0.24)) * (0.02 + 0.08 * uMid)
          + snoise(n * 5.0 - vec3(t * 0.5)) * (0.022 * uHigh);
  vec3 p = n * (1.0 + d + uKick * 0.07);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vec3 vn = normalize(normalMatrix * n);
  float rim = 1.0 - abs(dot(vn, normalize(-mv.xyz)));
  vAlpha = 0.16 + pow(rim, 2.2) * 0.95 + max(d, 0.0) * 0.6 + aRand * 0.08;
  gl_PointSize = uSize * uPixelRatio * (0.8 + rim * 0.9) * (3.2 / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlpha;
void main(){
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.05, d);
  gl_FragColor = vec4(uColor * (0.55 + 0.9 * a), a * vAlpha * uOpacity);
}`;

function sphereGeometry(rings = 120, perRing = 300) {
  const pos: number[] = [];
  const rnd: number[] = [];
  for (let r = 1; r < rings; r++) {
    const theta = (r / rings) * Math.PI;
    const count = Math.max(6, Math.round(perRing * Math.sin(theta)));
    // A slight per-ring twist gives the diagonal "woven" lines of the reference.
    const twist = r * 0.045;
    for (let k = 0; k < count; k++) {
      const phi = (k / count) * Math.PI * 2 + twist;
      pos.push(Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi));
      rnd.push(Math.random());
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aRand", new THREE.Float32BufferAttribute(rnd, 1));
  return g;
}

export interface SphereColour {
  /** Called every frame with the playhead (s); returns the dot colour. */
  at: (t: number) => THREE.Color;
}

function Sphere({ trackId, colour, energyAt }: { trackId: string; colour: SphereColour; energyAt: (t: number) => number }) {
  const group = useRef<THREE.Group>(null);
  const { gl } = useThree();
  const geometry = useMemo(() => sphereGeometry(), []);
  const makeMaterial = (size: number, opacity: number) =>
    new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uBass: { value: 0 },
        uMid: { value: 0 },
        uHigh: { value: 0 },
        uKick: { value: 0 },
        uSize: { value: size },
        uPixelRatio: { value: Math.min(2, gl.getPixelRatio()) },
        uColor: { value: new THREE.Color("#39ff5a") },
        uOpacity: { value: opacity },
      },
    });
  // Two passes over the same dots: crisp cores and a wide, faint halo that reads as glow.
  const core = useMemo(() => makeMaterial(2.4, 1), []); // eslint-disable-line react-hooks/exhaustive-deps
  const glow = useMemo(() => makeMaterial(9, 0.1), []); // eslint-disable-line react-hooks/exhaustive-deps

  const audio = useRef({
    freq: null as Uint8Array<ArrayBuffer> | null,
    bands: null as [number, number][] | null,
    bass: 0,
    mid: 0,
    high: 0,
    slow: 0,
    kick: 0,
    t: 0,
  });

  useFrame((_, dt) => {
    const a = audio.current;
    const player = usePlayer.getState();
    const active = player.track?.id === trackId;
    const playing = active && player.playing;
    const t = active ? getAudio().currentTime : 0;
    const an = playing ? getAnalyser() : null;
    let bass = 0;
    let mid = 0;
    let high = 0;
    if (an) {
      if (!a.freq || a.freq.length !== an.frequencyBinCount) {
        a.freq = new Uint8Array(an.frequencyBinCount);
        const bin = (f: number) => Math.max(1, Math.round((f / (audioSampleRate() / 2)) * an.frequencyBinCount));
        a.bands = [
          [bin(30), bin(160)],
          [bin(250), bin(2000)],
          [bin(4000), bin(12000)],
        ];
      }
      an.getByteFrequencyData(a.freq);
      const avg = ([b0, b1]: [number, number]) => {
        let s = 0;
        for (let b = b0; b <= b1; b++) s += a.freq![b];
        return s / ((b1 - b0 + 1) * 255);
      };
      [bass, mid, high] = a.bands!.map(avg);
      bass = Math.pow(bass, 1.4);
      mid = Math.pow(mid, 1.2);
      high = Math.min(1, high * 1.6);
    }
    const k = playing ? 0.35 : 0.04;
    a.bass += (bass - a.bass) * k;
    a.mid += (mid - a.mid) * k;
    a.high += (high - a.high) * k;
    a.slow += (bass - a.slow) * 0.03;
    a.kick = Math.max(a.kick * 0.86, Math.min(1, Math.max(0, bass - a.slow * 1.05) * 4));
    // Time runs faster when the music is busier, so calm passages drift and loud ones churn.
    a.t += dt * (playing ? 0.45 + 0.8 * a.mid + 0.5 * a.bass : 0.25);

    const colourNow = colour.at(t);
    for (const m of [core, glow]) {
      m.uniforms.uTime.value = a.t;
      m.uniforms.uBass.value = a.bass;
      m.uniforms.uMid.value = a.mid;
      m.uniforms.uHigh.value = a.high;
      m.uniforms.uKick.value = a.kick;
      (m.uniforms.uColor.value as THREE.Color).copy(colourNow);
    }
    if (group.current) {
      const e = energyAt(t);
      group.current.rotation.y += dt * (0.06 + 0.22 * e) * (playing ? 1 : 0.4);
      group.current.rotation.x = Math.sin(a.t * 0.11) * 0.25;
      const s = 1 + a.kick * 0.04;
      group.current.scale.setScalar(s);
    }
  });

  return (
    <group ref={group}>
      <points geometry={geometry} material={glow} />
      <points geometry={geometry} material={core} />
    </group>
  );
}

export default function NcsSphere({
  trackId,
  colour,
  energyAt,
}: {
  trackId: string;
  colour: SphereColour;
  energyAt: (t: number) => number;
}) {
  return (
    <Canvas
      camera={{ position: [0, 0, 3.4], fov: 45 }}
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      style={{ background: "transparent" }}
    >
      <Sphere trackId={trackId} colour={colour} energyAt={energyAt} />
    </Canvas>
  );
}
