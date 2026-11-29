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
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | Streams **Google Photorealistic 3D Tiles** of the real city (see below). Unset = instant OSM + procedural PBR city, zero errors. |
| `NEXT_PUBLIC_OVERPASS_URL` | Override the Overpass endpoint (default `https://overpass-api.de/api/interpreter`). |

## Google Photorealistic 3D Tiles (optional)

With a key, the game streams the real photogrammetry city around the active city's GPS origin
(`src/game/map/google3DTiles.ts`, `3d-tiles-renderer` + `GoogleCloudAuthPlugin`). The HUD badge shows
**`3D Satellite ✓`** once real tiles are under the car, or **`Local Map`** otherwise.

1. Google Cloud Console → create/select a project → enable the **Map Tiles API** (billing must be enabled).
2. Credentials → **Create API key** → restrict it: *Application restrictions* = **Websites** with your
   domains (`https://your-app.vercel.app/*`, `http://localhost:3000/*`); *API restrictions* = **Map Tiles API** only.
3. Local: put `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=...` in `.env.local` and restart `npm run dev`.
4. **Vercel**: Project → Settings → Environment Variables → add `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`
   (Production + Preview) → **Redeploy**. `NEXT_PUBLIC_*` values are inlined at build time, so a redeploy is required.

How it stays playable on phones:

- Tiles are re-oriented from ECEF into the game's East-Up-South metre frame (≈1 m error at 4 km);
  physics remains a flat plane at y = 0 and the tileset is shifted so the probed road surface sits on it.
- `errorTarget` 8 / 12 / 20 (Ultra / High / Medium), `lruCache.maxSize = 250`, `lruCache.maxBytesSize = 120 MB`,
  GPU unloading of off-screen tiles, compressed vertex attributes, `update()` throttled to every 1 / 2 / 3 frames,
  limited download/parse jobs. A bad key, quota error or offline network falls back to the local map.
- While real tiles are shown, procedural buildings are hidden and only the sea wall collides (flat driving plane).
- Google requires its attribution to stay visible: it is shown next to the badge.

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
src/game/graphics/                  pbrTextures.ts, lighting.ts, effects.ts (skids/smoke/bloom/checkpoints),
                                    clouds.ts (procedural cloud dome), wetAsphalt.ts (Fresnel wet roads + lamp streaks),
                                    vehicleFx.ts (contact shadows, headlight pools, brake bloom), ocean.ts (waves + shore foam)
src/game/map/                       cities.ts, casablancaFallback.ts, moroccoMapLoader.ts, google3DTiles.ts, types.ts
src/game/vehicles/                  vehicleFactory.ts, physics.ts, traffic.ts
src/game/world/                     worldBuilder.ts, landmarks.ts
src/game/audio/soundEngine.ts       procedural Web Audio
src/game/mission.ts                 مهمة التوصيل - Livraison Derb
```

Map data © OpenStreetMap contributors (ODbL). Landmark models are stylised procedural interpretations.
