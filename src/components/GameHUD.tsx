"use client";

// Next-gen mobile HUD: angled live mini-map, cash / wanted / FPS / quality /
// city switcher, mission panel, speedometer, virtual steering wheel or
// pedals, gas / brake / drift / handbrake / horn / camera buttons.

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { HudState, WeldDerbEngine } from "@/game/engine";
import type { Quality, TimeOfDay } from "@/game/graphics/lighting";
import ArcadeDrawer from "./ArcadeDrawer";
import { CITY_LIST } from "@/game/map/cities";
import type { CityId } from "@/game/map/types";
import type { PlayerVehicleType } from "@/game/vehicles/physics";

interface Props {
  engine: WeldDerbEngine | null;
  hud: HudState | null;
  onExit: () => void;
}

const QUALITIES: Quality[] = ["Ultra", "High", "Medium"];
const TODS: { id: TimeOfDay; icon: string; label: string }[] = [
  { id: "golden", icon: "🌅", label: "Golden Hour" },
  { id: "rain", icon: "🌧️", label: "شتا كازا" },
  { id: "night", icon: "🌃", label: "Nuit Neon" },
  { id: "midday", icon: "☀️", label: "Midi" },
];
const VEHICLES: { id: PlayerVehicleType; icon: string; label: string; ar: string }[] = [
  { id: "c90", icon: "🏍️", label: "C90", ar: "سي 90" },
  { id: "taxi", icon: "🚕", label: "Petit Taxi", ar: "طاكسي صغير" },
  { id: "triporteur", icon: "🛺", label: "Triporteur", ar: "طريبورتور" },
];

const glass = "bg-black/45 backdrop-blur-md border border-white/10 shadow-lg";

// ------------------------------------------------------------ hold button

function HoldButton({
  onChange,
  className,
  children,
  label,
}: {
  onChange: (down: boolean) => void;
  className: string;
  children: ReactNode;
  label: string;
}) {
  const [down, setDown] = useState(false);
  const set = (v: boolean) => {
    setDown(v);
    onChange(v);
  };
  return (
    <button
      aria-label={label}
      className={`${className} ${down ? "scale-95 brightness-125" : ""} touch-none select-none transition-transform duration-75 active:scale-95`}
      onPointerDown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        set(true);
      }}
      onPointerUp={() => set(false)}
      onPointerCancel={() => set(false)}
      onLostPointerCapture={() => set(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}

// ------------------------------------------------------------ steering wheel

function SteeringWheel({ engine }: { engine: WeldDerbEngine | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [angle, setAngle] = useState(0);
  const start = useRef<{ a: number; id: number } | null>(null);
  const MAX = 120;

  const pointerAngle = (e: ReactPointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return 0;
    return (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI;
  };
  const apply = (deg: number) => {
    const d = Math.max(-MAX, Math.min(MAX, deg));
    setAngle(d);
    if (engine) engine.touch.steer = d / MAX;
  };
  return (
    <div
      ref={ref}
      className="relative h-32 w-32 touch-none select-none rounded-full sm:h-36 sm:w-36"
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        start.current = { a: pointerAngle(e) - angle, id: e.pointerId };
      }}
      onPointerMove={(e) => {
        if (!start.current || start.current.id !== e.pointerId) return;
        let d = pointerAngle(e) - start.current.a;
        while (d > 180) d -= 360;
        while (d < -180) d += 360;
        apply(d);
      }}
      onPointerUp={() => {
        start.current = null;
        apply(0);
      }}
      onPointerCancel={() => {
        start.current = null;
        apply(0);
      }}
    >
      <svg viewBox="0 0 100 100" className="h-full w-full drop-shadow-xl" style={{ transform: `rotate(${angle}deg)` }}>
        <circle cx="50" cy="50" r="44" fill="none" stroke="rgba(20,20,20,0.75)" strokeWidth="11" />
        <circle cx="50" cy="50" r="44" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="2" />
        <circle cx="50" cy="50" r="13" fill="rgba(200,16,46,0.9)" />
        <path d="M50 37 L50 8 M38 55 L12 66 M62 55 L88 66" stroke="rgba(20,20,20,0.8)" strokeWidth="8" strokeLinecap="round" />
        <rect x="46" y="4" width="8" height="9" rx="2" fill="#f2b705" />
        <text x="50" y="54" textAnchor="middle" fontSize="9" fill="#fff" fontWeight="bold">
          WD
        </text>
      </svg>
    </div>
  );
}

function SteerButtons({ engine }: { engine: WeldDerbEngine | null }) {
  const state = useRef({ l: false, r: false });
  const upd = () => {
    if (engine) engine.touch.steer = (state.current.r ? 1 : 0) - (state.current.l ? 1 : 0);
  };
  return (
    <div className="flex gap-3">
      <HoldButton
        label="gauche"
        className={`${glass} h-24 w-20 rounded-2xl text-4xl text-white`}
        onChange={(d) => {
          state.current.l = d;
          upd();
        }}
      >
        ◀
      </HoldButton>
      <HoldButton
        label="droite"
        className={`${glass} h-24 w-20 rounded-2xl text-4xl text-white`}
        onChange={(d) => {
          state.current.r = d;
          upd();
        }}
      >
        ▶
      </HoldButton>
    </div>
  );
}

// ------------------------------------------------------------ mini-map

function MiniMap({ engine }: { engine: WeldDerbEngine | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!engine) return;
    let raf = 0;
    let last = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - last < 33) return;
      last = now;
      const c = ref.current;
      if (!c) return;
      const g = c.getContext("2d");
      if (!g) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const size = c.clientWidth;
      if (c.width !== Math.round(size * dpr)) {
        c.width = Math.round(size * dpr);
        c.height = Math.round(size * dpr);
      }
      const W = c.width;
      const R = W / 2;
      const f = engine.getMinimap();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, W);
      g.save();
      g.beginPath();
      g.arc(R, R, R - 2, 0, Math.PI * 2);
      g.clip();
      g.fillStyle = "#1d1812";
      g.fillRect(0, 0, W, W);
      const viewMeters = 280;
      const ppm = R / viewMeters;
      const rot = -Math.PI / 2 - Math.atan2(Math.cos(f.yaw), Math.sin(f.yaw));
      g.translate(R, R);
      g.rotate(rot);
      if (f.base) {
        const b = f.base;
        const zoom = ppm / b.scale;
        const px = (f.x - b.minX) * b.scale;
        const pz = (f.z - b.minZ) * b.scale;
        const half = (R * 1.45) / zoom;
        const sx = Math.max(0, px - half);
        const sy = Math.max(0, pz - half);
        const sw = Math.min(b.canvas.width - sx, half * 2 - (sx - (px - half)));
        const sh = Math.min(b.canvas.height - sy, half * 2 - (sy - (pz - half)));
        if (sw > 0 && sh > 0) g.drawImage(b.canvas, sx, sy, sw, sh, (sx - px) * zoom, (sy - pz) * zoom, sw * zoom, sh * zoom);
      }
      const toLocal = (x: number, z: number) => [(x - f.x) * ppm, (z - f.z) * ppm] as const;
      if(f.route.length){
        g.beginPath();
        f.route.forEach((p,i)=>{const [x,y]=toLocal(p.x,p.z);if(i===0)g.moveTo(x,y);else g.lineTo(x,y);});
        g.strokeStyle="#4ae5b9";g.lineWidth=2.5*dpr;g.lineJoin="round";g.stroke();
      }
      g.fillStyle = "rgba(220,220,220,0.7)";
      for (const t of f.traffic) {
        const [x, y] = toLocal(t.x, t.z);
        g.fillRect(x - 1.5 * dpr, y - 1.5 * dpr, 3 * dpr, 3 * dpr);
      }
      const blink = Math.floor(now / 200) % 2 === 0;
      for (const p of f.police) {
        const [x, y] = toLocal(p.x, p.z);
        g.fillStyle = blink ? "#ff2a3a" : "#2a6aff";
        g.beginPath();
        g.arc(x, y, 4 * dpr, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
      // waypoint (inside or clamped to the edge)
      if (f.target) {
        const dx = (f.target.x - f.x) * ppm;
        const dz = (f.target.z - f.z) * ppm;
        const cs = Math.cos(rot);
        const sn = Math.sin(rot);
        let x = dx * cs - dz * sn;
        let y = dx * sn + dz * cs;
        const d = Math.hypot(x, y);
        const edge = R - 10 * dpr;
        const outside = d > edge;
        if (outside) {
          x = (x / d) * edge;
          y = (y / d) * edge;
        }
        g.save();
        g.translate(R + x, R + y);
        g.fillStyle = "#3dff8a";
        g.strokeStyle = "#0b3";
        g.lineWidth = 2;
        if (outside) {
          g.rotate(Math.atan2(y, x) + Math.PI / 2);
          g.beginPath();
          g.moveTo(0, -8 * dpr);
          g.lineTo(6 * dpr, 6 * dpr);
          g.lineTo(-6 * dpr, 6 * dpr);
          g.closePath();
          g.fill();
        } else {
          g.beginPath();
          g.arc(0, 0, 6 * dpr, 0, Math.PI * 2);
          g.fill();
          g.stroke();
        }
        g.restore();
      }
      // player arrow
      g.save();
      g.translate(R, R);
      g.fillStyle = "#f2b705";
      g.strokeStyle = "#000";
      g.lineWidth = 1.5 * dpr;
      g.beginPath();
      g.moveTo(0, -9 * dpr);
      g.lineTo(6.5 * dpr, 7 * dpr);
      g.lineTo(0, 3.5 * dpr);
      g.lineTo(-6.5 * dpr, 7 * dpr);
      g.closePath();
      g.fill();
      g.stroke();
      g.restore();
      // ring + north marker
      g.strokeStyle = "rgba(242,183,5,0.8)";
      g.lineWidth = 3 * dpr;
      g.beginPath();
      g.arc(R, R, R - 2 * dpr, 0, Math.PI * 2);
      g.stroke();
      const nx = R + Math.cos(rot - Math.PI / 2) * (R - 12 * dpr);
      const ny = R + Math.sin(rot - Math.PI / 2) * (R - 12 * dpr);
      g.fillStyle = "#fff";
      g.font = `bold ${11 * dpr}px sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText("N", nx, ny);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [engine]);
  return (
    <div className="pointer-events-none [perspective:420px]">
      <canvas
        ref={ref}
        className="h-28 w-28 rounded-full sm:h-36 sm:w-36"
        style={{ transform: "rotateX(28deg)", transformOrigin: "50% 100%" }}
      />
    </div>
  );
}

// ------------------------------------------------------------ HUD

export default function GameHUD({ engine, hud, onExit }: Props) {
  const [drawer,setDrawer] = useState(false);
  const [mode,setMode] = useState("delivery");
  const [menu, setMenu] = useState(false);
  const [steerMode, setSteerMode] = useState<"wheel" | "buttons">("buttons");
  const [toast, setToast] = useState<string | null>(null);
  const lastToast = useRef(0);

  useEffect(() => {
    try {
      const m = window.localStorage.getItem("weldderb:steer");
      if (m === "buttons" || m === "wheel") setSteerMode(m);
    } catch {
      /* storage blocked */
    }
  }, []);

  useEffect(() => {
    if (hud?.toast && hud.toast.id !== lastToast.current) {
      lastToast.current = hud.toast.id;
      setToast(hud.toast.text);
    } else if (!hud?.toast) setToast(null);
  }, [hud?.toast]);

  const setTouch = useCallback(
    (key: "throttle" | "brake" | "drift" | "handbrake", v: boolean) => {
      if (!engine) return;
      if (key === "throttle" || key === "brake") engine.touch[key] = v ? 1 : 0;
      else engine.touch[key] = v;
    },
    [engine],
  );

  const changeSteer = (m: "wheel" | "buttons") => {
    setSteerMode(m);
    if (engine) engine.touch.steer = 0;
    try {
      window.localStorage.setItem("weldderb:steer", m);
    } catch {
      /* ignore */
    }
  };

  const m = hud?.mission;
  const active = m && (m.phase === "pickup" || m.phase === "dropoff");
  const stars = hud?.wanted ?? 0;
  const rpmFrac = hud ? Math.min(1, hud.rpm / hud.rpmMax) : 0;

  return (
    <div className="pointer-events-none absolute inset-0 text-white" style={{ padding: "env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)" }}>
      {drawer && engine && <ArcadeDrawer engine={engine} cash={hud?.cash ?? 0} close={()=>setDrawer(false)}/>}
      {(hud?.boosted || (hud?.drifting && hud.speedKmh>70)) && <div className="wd-speed"/>}
      {hud?.timeOfDay==="golden" && <div className="wd-rays"/>}
      {/* wanted screen flash */}
      {stars > 0 && <div className="wd-police-flash pointer-events-none absolute inset-0" />}

      {/* ------------------------------------------------ top-left */}
      <div className="absolute left-2 top-2 flex max-w-[55vw] flex-col gap-1.5 sm:left-3 sm:top-3">
        <div className={`${glass} rounded-xl px-3 py-1.5`}>
          <div className="text-[10px] font-black uppercase tracking-[0.2em] text-amber-300">Weld Derb 2026</div>
          <div dir="auto" className="truncate text-sm font-bold leading-tight sm:text-base">
            {hud ? `${hud.cityLabel.split(" · ")[0]} - ${hud.districtLabel.split(" · ")[0]}` : "…"}
          </div>
          <div className="truncate text-[10px] opacity-70">
            {hud?.districtLabel.split(" · ")[1]} · {hud?.mapStatus}
          </div>
          <div className="mt-1 flex items-center gap-1">
            <span
              data-testid="map-badge"
              className={`rounded-full px-2 py-0.5 text-[10px] font-black tracking-wide ${
                hud?.tiles === "active" ? "bg-emerald-500/90 text-black" : "bg-white/15 text-white/80"
              }`}
              title={hud?.tiles === "active" ? "Google Photorealistic 3D Tiles" : "OSM + procedural PBR"}
            >
              {hud?.tiles === "active" ? "3D Satellite ✓" : hud?.tiles === "loading" ? "Local Map · 3D…" : "Local Map"}
            </span>
            {hud?.tilesCredit ? <span className="truncate text-[9px] opacity-60">© {hud.tilesCredit}</span> : null}
          </div>
        </div>
        <div className="pointer-events-auto flex gap-1">
          {VEHICLES.map((v) => (
            <button
              key={v.id}
              onClick={() => engine?.setVehicle(v.id)}
              className={`${glass} rounded-lg px-2 py-1 text-lg ${hud?.vehicle === v.id ? "ring-2 ring-amber-400" : "opacity-75"}`}
              title={`${v.label} — ${v.ar}`}
            >
              {v.icon}
            </button>
          ))}
          <button
            onClick={() => {
              const order: TimeOfDay[] = ["golden", "rain", "night", "midday"];
              const next = order[(order.indexOf(hud?.timeOfDay ?? "golden") + 1) % 3];
              engine?.setTimeOfDay(next);
            }}
            className={`${glass} rounded-lg px-2 py-1 text-lg`}
            title="Heure"
          >
            {TODS.find((t) => t.id === hud?.timeOfDay)?.icon ?? "🌅"}
          </button>
        </div>

        {/* mission panel */}
        {m && active ? (
          <div
            className={`${glass} rounded-xl px-3 py-2 ${m.phase === "success" ? "ring-2 ring-emerald-400" : m.phase === "failed" ? "ring-2 ring-red-500" : ""}`}
          >
            <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-amber-300">
              <span dir="rtl">مهمة التوصيل</span>
              <span>x{m.combo.toFixed(1)}</span>
            </div>
            {active ? (
              <>
                <div dir="auto" className="text-sm font-bold">
                  {m.phase === "pickup" ? "📦 جيب: " : "🏁 وصّل: "}
                  {m.targetNameAr}
                </div>
                <div className="text-[11px] opacity-80">
                  {m.cargoFr} · {m.targetName} · {Math.round(m.distance)} m
                </div>
                <div className={`text-2xl font-black tabular-nums ${m.timeLeft < 10 ? "animate-pulse text-red-400" : ""}`}>
                  ⏱ {Math.floor(m.timeLeft / 60)}:{String(Math.floor(m.timeLeft % 60)).padStart(2, "0")}
                </div>
              </>
            ) : m.phase === "success" ? (
              <div className="text-lg font-black text-emerald-300">+{m.lastReward} DH 🎉</div>
            ) : (
              <div className="text-lg font-black text-red-400">⌛ فشلات!</div>
            )}
          </div>
        ) : (
          <div className="pointer-events-auto flex flex-col items-start gap-1">
          <select className="rounded bg-black/70 p-1 text-xs" aria-label="Mode" value={mode} onChange={e=>setMode(e.target.value)}>
            <option value="delivery">مهمة التوصيل</option><option value="drift">تحدي الدريفت</option><option value="escape">الهروب من البوليس</option>
          </select>
          <button
            onClick={() => mode==="delivery"?engine?.startMission():engine?.startChallenge(mode==="drift"?"drift":"escape")}
            className="pointer-events-auto w-fit rounded-xl bg-gradient-to-r from-amber-500 to-red-600 px-3 py-2 text-left text-sm font-black shadow-lg active:scale-95"
          >
            <span dir="rtl">{mode==="delivery"?"🚚 مهمة التوصيل":mode==="drift"?"تحدي الدريفت":"الهروب من البوليس"}</span>
            <span className="block text-[10px] font-semibold opacity-90">{hud?.mode==="drift"?`${hud.challengeTime}s · ${hud.challengeScore} pts`:hud?.mode==="escape"?`${hud.challengeTime}s · ★ ${stars}`:"Démarrer"}</span>
          </button></div>
        )}
      </div>

      {/* ------------------------------------------------ top-right */}
      <div className="pointer-events-auto absolute right-2 top-2 flex flex-col items-end gap-1.5 sm:right-3 sm:top-3">
        <div className="flex items-center gap-1.5">
          <div className={`${glass} rounded-xl px-3 py-1 text-lg font-black tabular-nums text-emerald-300`}>
            {(hud?.cash ?? 0).toLocaleString("fr-FR")} <span className="text-xs">DH</span>
          </div>
          <button className={glass+" rounded-lg px-2"} onClick={()=>setDrawer(true)}>الكاراج</button>
          <button onClick={() => setMenu((v) => !v)} className={`${glass} rounded-xl px-2.5 py-1 text-lg`} aria-label="menu">
            ⚙️
          </button>
        </div>
        <div className={`${glass} flex items-center gap-1 rounded-xl px-2 py-0.5 text-xl`}>
          {[1, 2, 3, 4, 5].map((i) => (
            <span key={i} className={i <= stars ? "wd-star-on" : "opacity-25 grayscale"}>
              ★
            </span>
          ))}
        </div>
        <div className={`${glass} flex items-center gap-1 rounded-xl p-1 text-[11px] font-bold`}>
          <span className={`px-1 tabular-nums ${hud && hud.fps < 30 ? "text-red-400" : "text-lime-300"}`}>{hud?.fps ?? 0} FPS</span>
          {menu && QUALITIES.map((q) => (
            <button
              key={q}
              onClick={() => engine?.setQuality(q)}
              className={`rounded-md px-1.5 py-0.5 ${hud?.quality === q ? "bg-amber-400 text-black" : "bg-white/10"}`}
            >
              {q}
            </button>
          ))}
        </div>
        {menu && <select aria-label="Ville"
          value={hud?.cityId ?? "casablanca"}
          onChange={(e) => engine?.setCity(e.target.value as CityId)}
          className={`${glass} rounded-xl px-2 py-1 text-sm font-bold text-white outline-none`}
        >
          {CITY_LIST.map((c) => (
            <option key={c.id} value={c.id} className="bg-neutral-900">
              {c.nameAr} · {c.name}
            </option>
          ))}
        </select>}

        {menu && (
          <div className={`${glass} mt-1 flex w-56 flex-col gap-2 rounded-2xl p-3 text-sm`}>
            <div className="text-xs font-bold uppercase tracking-widest text-amber-300">Réglages · الإعدادات</div>
            <div className="flex gap-1">
              {TODS.map((t) => (
                <button
                  key={t.id}
                  onClick={() => engine?.setTimeOfDay(t.id)}
                  className={`flex-1 rounded-lg px-1 py-1 text-[11px] ${hud?.timeOfDay === t.id ? "bg-amber-400 text-black" : "bg-white/10"}`}
                >
                  {t.icon}
                  <br />
                  {t.label}
                </button>
              ))}
            </div>
            <label className="flex items-center justify-between">
              <span>✨ Bloom</span>
              <input type="checkbox" disabled={hud?.quality !== "Ultra"} checked={hud?.bloom ?? false} onChange={(e) => engine?.setBloom(e.target.checked)} />
            </label>
            <label className="flex items-center justify-between">
              <span>🔇 Son coupé</span>
              <input type="checkbox" checked={hud?.muted ?? false} onChange={(e) => engine?.setMuted(e.target.checked)} />
            </label>
            <div className="flex gap-1">
              <button onClick={() => changeSteer("wheel")} className={`flex-1 rounded-lg py-1 ${steerMode === "wheel" ? "bg-amber-400 text-black" : "bg-white/10"}`}>
                🎡 Volant
              </button>
              <button onClick={() => changeSteer("buttons")} className={`flex-1 rounded-lg py-1 ${steerMode === "buttons" ? "bg-amber-400 text-black" : "bg-white/10"}`}>
                ◀▶ Boutons
              </button>
            </div>
            <button onClick={() => engine?.respawn()} className="rounded-lg bg-white/10 py-1">
              ↩️ Respawn (R)
            </button>
            <button onClick={onExit} className="rounded-lg bg-red-600/80 py-1 font-bold">
              🚪 Menu principal
            </button>
            <div className="text-[10px] leading-snug opacity-60">
              Clavier: WASD/Flèches · Espace drift · Shift frein à main · H klaxon · C caméra · M mission · 1-3 véhicules. Res x
              {hud?.pixelScale.toFixed(2)}
            </div>
          </div>
        )}
      </div>

      {/* ------------------------------------------------ toast */}
      {toast && (
        <div className="absolute left-1/2 top-16 -translate-x-1/2 sm:top-4">
          <div dir="auto" className={`${glass} wd-toast max-w-[80vw] rounded-2xl px-4 py-2 text-center text-sm font-bold sm:text-base`}>
            {toast}
          </div>
        </div>
      )}

      {/* ------------------------------------------------ speedometer */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 text-center portrait:bottom-44">
        <div className="text-5xl font-black italic leading-none tabular-nums drop-shadow-[0_2px_6px_rgba(0,0,0,0.8)] sm:text-6xl">
          {hud?.speedKmh ?? 0}
        </div>
        <div className="text-[10px] font-bold tracking-widest opacity-80">
          KM/H · {hud?.gear === 0 ? "R" : `G${hud?.gear ?? 1}`}
        </div>
        <div className="mx-auto mt-1 h-1.5 w-28 overflow-hidden rounded-full bg-white/20">
          <div className={`h-full ${rpmFrac > 0.85 ? "bg-red-500" : "bg-amber-400"}`} style={{ width: `${rpmFrac * 100}%` }} />
        </div>
        {hud?.drifting && <div className="mt-1 text-sm font-black text-orange-400 drop-shadow">🔥 DRIFT {hud.driftScore}</div>}
      </div>

      {/* ------------------------------------------------ bottom-left: map + steering */}
      <div className="absolute bottom-3 left-2 flex items-end gap-3 portrait:flex-col portrait:items-start sm:left-4">
        <MiniMap engine={engine} />
        <div className="pointer-events-auto">{steerMode === "wheel" ? <SteeringWheel engine={engine} /> : <SteerButtons engine={engine} />}</div>
      </div>

      {/* ------------------------------------------------ bottom-right: pedals */}
      <div className="pointer-events-auto absolute bottom-3 right-2 flex items-end gap-2 sm:right-4">
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <button onClick={() => engine?.toggleCamera()} className={`${glass} h-11 w-11 rounded-full text-lg`} aria-label="caméra">
              📷
            </button>
            <HoldButton
              label="klaxon"
              onChange={(d) => (d ? engine?.hornDown() : engine?.hornUp())}
              className={`${glass} h-11 w-11 rounded-full text-lg`}
            >
              📯
            </HoldButton>
          </div>
          <button className="rounded-xl bg-cyan-900/90 py-2 font-black disabled:opacity-60" disabled={(hud?.nitro??0)<25} onClick={()=>engine?.activateNitro()}>NITRO {Math.floor(hud?.nitro??0)}%</button>
          <HoldButton label="drift" onChange={(d) => setTouch("drift", d)} className="h-14 w-24 rounded-2xl border border-orange-300/50 bg-orange-500/70 text-sm font-black shadow-lg">
            DRIFT
            <span className="block text-[10px]">دريفت</span>
          </HoldButton>
          <HoldButton label="frein à main" onChange={(d) => setTouch("handbrake", d)} className={`${glass} h-11 w-24 rounded-2xl text-xs font-black`}>
            🅿️ FREIN MAIN
          </HoldButton>
        </div>
        <div className="flex flex-col items-center gap-2">
          <HoldButton label="accélérateur" onChange={(d) => setTouch("throttle", d)} className="h-28 w-20 rounded-2xl border border-emerald-200/50 bg-emerald-500/75 text-sm font-black shadow-lg">
            ⛽
            <span className="block">GAZ</span>
          </HoldButton>
          <HoldButton label="frein" onChange={(d) => setTouch("brake", d)} className="h-16 w-20 rounded-2xl border border-red-200/50 bg-red-600/75 text-sm font-black shadow-lg">
            FREIN
            <span className="block text-[10px]">R ⟲</span>
          </HoldButton>
        </div>
      </div>

      {hud?.loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-lg font-bold">جاري التحميل… Chargement</div>
      )}
    </div>
  );
}
