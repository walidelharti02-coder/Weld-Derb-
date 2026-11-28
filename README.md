# Weld Derb 2026 — ولد الدرب

Mobile-first 3D open-world driving game in real Moroccan cities: **Casablanca** (default), **Rabat**, **Marrakech**, **Tanger**, **Fès**.
Next.js (App Router) + TypeScript (strict) + Tailwind CSS v4 + pure `three`.

## Run

```bash
npm install
npm run dev        # http://localhost:3000
npm run build && npm start
```

Checks: `npx tsc --noEmit` · `npm run lint` · `npm run build`.

Deploy on Vercel as-is (framework preset: Next.js). The WebGL canvas is mounted client-side only
(`next/dynamic(..., { ssr: false })`), so no `window`/`document` access happens during the server build.

## Environment (optional)

Copy `.env.example` → `.env.local`. Nothing is required:

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | Opt-in hook for Google Photorealistic 3D Tiles (`getGoogle3DTilesConfig()` in `src/game/map/moroccoMapLoader.ts`). Default OSM + procedural PBR mode never waits for it. |
| `NEXT_PUBLIC_OVERPASS_URL` | Override the Overpass endpoint (default `https://overpass-api.de/api/interpreter`). |

## How the map works

1. **Instant base map (< 2 s, offline-safe)** — Casablanca uses the pre-baked GeoJSON in
   `src/game/map/casablancaFallback.ts` (Corniche Aïn Diab, Hassan II esplanade, Bd Mohammed V, Habous, Derb Sultan…);
   other cities use the real arterials/landmarks in `cities.ts`. Both are densified with deterministic district street grids & blocks.
2. **Real OSM upgrade** — roads + building footprints for the city's focus area are fetched from Overpass with a hard **5 s timeout**,
   cached in `localStorage` (7 days, compact encoding), merged into the base map and the world is rebuilt live.
3. Roads are planarized into a graph used by AI traffic, police and the mission system.

## Controls

- **Mobile**: virtual steering wheel (or ◀ ▶ buttons, in ⚙️), GAZ / FREIN (hold to reverse) / DRIFT / FREIN MAIN / 📯 klaxon / 📷 caméra.
- **Desktop**: WASD / arrows · Space drift · Shift handbrake · H horn · C camera · M mission · R respawn · 1-3 vehicles.

## Structure

```
src/app/page.tsx                    entry screen + client-only launcher
src/components/WeldDerbCanvas.tsx   WebGL lifecycle, resize, state bridge
src/components/GameHUD.tsx          HUD, angled mini-map, touch controls, switchers
src/game/engine.ts                  rAF loop, fixed-timestep physics, cameras, wanted, missions
src/game/graphics/                  pbrTextures.ts, lighting.ts, effects.ts (skids/smoke/bloom/checkpoints)
src/game/map/                       cities.ts, casablancaFallback.ts, moroccoMapLoader.ts, types.ts
src/game/vehicles/                  vehicleFactory.ts, physics.ts, traffic.ts
src/game/world/                     worldBuilder.ts, landmarks.ts
src/game/audio/soundEngine.ts       procedural Web Audio
src/game/mission.ts                 مهمة التوصيل - Livraison Derb
```

Map data © OpenStreetMap contributors (ODbL). Landmark models are stylised procedural interpretations.
