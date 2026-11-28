"use client";

// WebGL lifecycle (client-only), resize handling and the engine ⇄ React
// state bridge. Loaded through next/dynamic with ssr:false.

import { useEffect, useRef, useState } from "react";
import type { SoundEngine } from "@/game/audio/soundEngine";
import { WeldDerbEngine, type HudState } from "@/game/engine";
import type { Quality, TimeOfDay } from "@/game/graphics/lighting";
import type { CityId } from "@/game/map/types";
import type { PlayerVehicleType } from "@/game/vehicles/physics";
import GameHUD from "./GameHUD";

export interface WeldDerbCanvasProps {
  cityId: CityId;
  vehicle: PlayerVehicleType;
  quality: Quality;
  timeOfDay: TimeOfDay;
  sound: SoundEngine;
  onExit: () => void;
}

export default function WeldDerbCanvas({ cityId, vehicle, quality, timeOfDay, sound, onExit }: WeldDerbCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<WeldDerbEngine | null>(null);
  const [hud, setHud] = useState<HudState | null>(null);
  const [error, setError] = useState<string | null>(null);

  // initial settings are captured once; later changes go through the HUD
  const initial = useRef({ cityId, vehicle, quality, timeOfDay });

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    // a fresh canvas per mount: a disposed WebGL context is never reused
    // (React strict-mode double mounts in dev)
    const canvas = document.createElement("canvas");
    canvas.className = "block h-full w-full";
    wrap.prepend(canvas);
    let eng: WeldDerbEngine | null = null;
    try {
      eng = new WeldDerbEngine(canvas, { ...initial.current, sound, onHud: setHud });
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : "WebGL indisponible");
      canvas.remove();
      return;
    }
    const resize = () => {
      const r = wrap.getBoundingClientRect();
      eng?.resize(r.width, r.height);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    window.addEventListener("orientationchange", resize);
    eng.start();
    setEngine(eng);
    // debug / automation handle (e.g. Playwright smoke tests)
    (window as unknown as { __weldDerb?: WeldDerbEngine }).__weldDerb = eng;
    // pause audio while the tab is hidden without overriding a manual mute
    let autoMuted = false;
    const onVisibility = () => {
      if (document.hidden && !sound.muted) {
        autoMuted = true;
        sound.setMuted(true);
      } else if (!document.hidden && autoMuted) {
        autoMuted = false;
        sound.setMuted(false);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      ro.disconnect();
      window.removeEventListener("orientationchange", resize);
      document.removeEventListener("visibilitychange", onVisibility);
      eng?.dispose();
      canvas.remove();
      setEngine(null);
    };
  }, [sound]);

  return (
    <div ref={wrapRef} className="fixed inset-0 overflow-hidden bg-black touch-none select-none">
      {error ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/90 p-6 text-center text-white">
          <p className="text-xl font-bold">WebGL non supporté 😢</p>
          <p className="text-sm opacity-70">{error}</p>
          <button className="rounded-xl bg-red-600 px-5 py-2 font-bold" onClick={onExit}>
            رجوع
          </button>
        </div>
      ) : (
        <GameHUD engine={engine} hud={hud} onExit={onExit} />
      )}
    </div>
  );
}
