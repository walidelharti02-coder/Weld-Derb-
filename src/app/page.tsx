"use client";

// Entry screen + client-only game launcher. The WebGL canvas is loaded with
// next/dynamic({ ssr: false }) so three.js never touches window/document
// during the Next.js server build.

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { SoundEngine } from "@/game/audio/soundEngine";
import type { Quality, TimeOfDay } from "@/game/graphics/lighting";
import { CITY_LIST } from "@/game/map/cities";
import type { CityId } from "@/game/map/types";
import type { PlayerVehicleType } from "@/game/vehicles/physics";

const WeldDerbCanvas = dynamic(() => import("@/components/WeldDerbCanvas"), {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 flex flex-col items-center justify-center gap-3 bg-black text-white">
      <div className="h-10 w-10 animate-spin rounded-full border-4 border-amber-400 border-t-transparent" />
      <div className="text-lg font-bold">جاري التحميل… Chargement</div>
    </div>
  ),
});

const VEHICLES: { id: PlayerVehicleType; icon: string; name: string; ar: string; stats: string }[] = [
  { id: "c90", icon: "🏍️", name: "C90 Rouge", ar: "سي 90 الحمرا", stats: "Rapide · agile · penche dans les virages" },
  { id: "taxi", icon: "🚕", name: "Petit Taxi", ar: "طاكسي صغير", stats: "Drift arcade-sim · 158 km/h" },
  { id: "triporteur", icon: "🛺", name: "Triporteur", ar: "طريبورتور", stats: "Lourd · caisses du souk · drift hilarant" },
];

const QUALITIES: { id: Quality; hint: string }[] = [
  { id: "Ultra", hint: "PC / flagship" },
  { id: "High", hint: "Smartphone récent" },
  { id: "Medium", hint: "Mobile 30 FPS" },
];

const TODS: { id: TimeOfDay; label: string }[] = [
  { id: "golden", label: "🌅 Golden Hour" },
  { id: "rain", label: "شتا كازا" },
  { id: "night", label: "🌃 Nuit Neon" },
  { id: "midday", label: "☀️ Midi" },
];

interface Settings {
  cityId: CityId;
  vehicle: PlayerVehicleType;
  quality: Quality;
  timeOfDay: TimeOfDay;
}

const DEFAULTS: Settings = { cityId: "casablanca", vehicle: "taxi", quality: "High", timeOfDay: "golden" };

function guessQuality(): Quality {
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const cores = navigator.hardwareConcurrency || 4;
  if (!mobile && cores >= 8) return "Ultra";
  if (mobile && cores < 6) return "Medium";
  return "High";
}

export default function Home() {
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [playing, setPlaying] = useState(false);
  const sound = useRef<SoundEngine | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("weldderb:settings");
      if (raw) setSettings({ ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) });
      else setSettings((s) => ({ ...s, quality: guessQuality() }));
    } catch {
      setSettings((s) => ({ ...s, quality: guessQuality() }));
    }
  }, []);

  const update = (patch: Partial<Settings>) => {
    setSettings((s) => {
      const next = { ...s, ...patch };
      try {
        window.localStorage.setItem("weldderb:settings", JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const start = () => {
    // user gesture → unlock Web Audio (mobile Safari / Chrome policy)
    if (!sound.current) sound.current = new SoundEngine();
    sound.current.unlock();
    // landscape lock where supported (Android Chrome fullscreen)
    const el = document.documentElement;
    if (window.matchMedia("(pointer: coarse)").matches && el.requestFullscreen) {
      el.requestFullscreen()
        .then(() => {
          const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
          return o.lock?.("landscape");
        })
        .catch(() => undefined);
    }
    setPlaying(true);
  };

  if (playing && sound.current) {
    return (
      <WeldDerbCanvas
        cityId={settings.cityId}
        vehicle={settings.vehicle}
        quality={settings.quality}
        timeOfDay={settings.timeOfDay}
        sound={sound.current}
        onExit={() => {
          sound.current?.hornStop();
          if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
          setPlaying(false);
        }}
      />
    );
  }

  return (
    <main className="wd-zellige-bg min-h-dvh w-full overflow-y-auto">
      <div className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-6 px-4 py-6 sm:py-10">
        <header className="text-center">
          <div className="text-xs font-bold uppercase tracking-[0.4em] text-amber-300">Open world · Maroc · 2026</div>
          <h1 className="mt-2 bg-gradient-to-r from-red-500 via-amber-300 to-emerald-400 bg-clip-text text-5xl font-black italic tracking-tight text-transparent drop-shadow sm:text-7xl">
            Weld Derb 2026
          </h1>
          <div dir="rtl" className="mt-1 text-2xl font-black text-white/90 sm:text-3xl">
            ولد الدرب
          </div>
          <p className="mx-auto mt-2 max-w-xl text-sm text-white/70">
            Roule dans les vraies rues du Maroc — de la Corniche d&apos;Aïn Diab à Derb Sultan. Livraisons, drifts, et la police aux
            trousses. <span dir="rtl">يالاه نديرو دورة!</span>
          </p>
        </header>

        <section className="rounded-3xl border border-white/10 bg-black/50 p-4 backdrop-blur-md sm:p-6">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-widest text-amber-300">📍 Ville · المدينة</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {CITY_LIST.map((c) => (
              <button
                key={c.id}
                onClick={() => update({ cityId: c.id })}
                className={`rounded-2xl border px-3 py-3 text-left transition ${
                  settings.cityId === c.id ? "border-amber-400 bg-amber-400/20" : "border-white/10 bg-white/5 hover:bg-white/10"
                }`}
              >
                <div dir="rtl" className="text-lg font-black">
                  {c.nameAr}
                </div>
                <div className="text-sm font-bold">{c.name}</div>
                <div className="mt-1 line-clamp-2 text-[10px] text-white/60">{c.districts.map((d) => d.name).join(" · ")}</div>
              </button>
            ))}
          </div>

          <h2 className="mb-3 mt-6 text-sm font-bold uppercase tracking-widest text-amber-300">🔑 Véhicule · الطوموبيل</h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {VEHICLES.map((v) => (
              <button
                key={v.id}
                onClick={() => update({ vehicle: v.id })}
                className={`flex items-center gap-3 rounded-2xl border px-3 py-3 text-left transition ${
                  settings.vehicle === v.id ? "border-amber-400 bg-amber-400/20" : "border-white/10 bg-white/5 hover:bg-white/10"
                }`}
              >
                <span className="text-4xl">{v.icon}</span>
                <span>
                  <span className="block font-black">
                    {v.name} · <span dir="rtl">{v.ar}</span>
                  </span>
                  <span className="block text-xs text-white/60">{v.stats}</span>
                </span>
              </button>
            ))}
          </div>

          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-widest text-amber-300">🎛️ Graphismes</h2>
              <div className="flex gap-2">
                {QUALITIES.map((q) => (
                  <button
                    key={q.id}
                    onClick={() => update({ quality: q.id })}
                    className={`flex-1 rounded-xl border px-2 py-2 text-sm font-bold ${
                      settings.quality === q.id ? "border-amber-400 bg-amber-400 text-black" : "border-white/10 bg-white/5"
                    }`}
                  >
                    {q.id}
                    <span className="block text-[10px] font-normal opacity-70">{q.hint}</span>
                  </button>
                ))}
              </div>
            </div>
            <div>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-widest text-amber-300">🕰️ Ambiance</h2>
              <div className="flex gap-2">
                {TODS.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => update({ timeOfDay: t.id })}
                    className={`flex-1 rounded-xl border px-2 py-2 text-sm font-bold ${
                      settings.timeOfDay === t.id ? "border-amber-400 bg-amber-400 text-black" : "border-white/10 bg-white/5"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            onClick={start}
            className="mt-6 w-full rounded-2xl bg-gradient-to-r from-red-600 via-red-500 to-amber-500 py-4 text-2xl font-black shadow-[0_8px_30px_rgba(200,16,46,0.5)] transition active:scale-[0.98]"
          >
            <span dir="rtl">يالاه نبداو!</span> · Démarrer
          </button>
          <p className="mt-3 text-center text-[11px] text-white/50">
            Mobile: volant virtuel + pédales · PC: WASD / flèches, Espace = drift, Shift = frein à main, H = klaxon, C = caméra, M = mission.
            Cartes © OpenStreetMap contributors (ODbL).
          </p>
        </section>
      </div>
    </main>
  );
}
