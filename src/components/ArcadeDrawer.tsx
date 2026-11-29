"use client";

import { useEffect, useState } from "react";
import type { WeldDerbEngine } from "@/game/engine";
import { paints, type Paint, type Upgrade } from "@/game/garage";
import { cities, leaderboard, type Score } from "@/game/social/leaderboard";

export default function ArcadeDrawer({
  engine,
  cash,
  close,
}: {
  engine: WeldDerbEngine;
  cash: number;
  close: () => void;
}) {
  const [page, setPage] = useState<"garage" | "rank">("garage");
  const [nickname, setName] = useState("");
  const [city, setCity] = useState(cities[0]);
  const [rows, setRows] = useState<Score[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    if (page === "rank")
      leaderboard()
        .then((v) => {
          if (live) setRows(v);
        })
        .catch(() => {
          if (live) setStatus("تعذّر تحميل الترتيب");
        });
    return () => {
      live = false;
    };
  }, [page]);
  async function share() {
    const text = `جبت ${cash} DH فـ Weld Derb 2026 مع ${city}! واش تقدّر تفوتني؟ https://weld-derb.vercel.app/`;
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        setStatus("تنسخ التحدي");
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        setStatus(text);
    }
  }
  return (
    <section className="wd-drawer" aria-label="الكاراج" dir="rtl">
      <header>
        <button onClick={close} aria-label="Fermer">
          ×
        </button>
        <strong>{cash} DH</strong>
      </header>
      <nav>
        <button onClick={() => setPage("garage")}>الكاراج</button>
        <button onClick={() => setPage("rank")}>ترتيب المدن</button>
      </nav>
      {page === "garage" ? (
        <>
          <button onClick={() => engine.enableTestFunds()}>وضع التجربة (999,999 DH)</button>
          <h3>الموطور</h3>
          <div>
            {(["taxi", "sedan", "triporteur", "police", "c90"] as const).map(
              (v, i) => (
                <button key={v} onClick={() => engine.setVehicle(v)}>
                  {
                    [
                      "Petit Taxi",
                      "Sports Sedan",
                      "Triporteur",
                      "Police",
                      "C90",
                    ][i]
                  }
                </button>
              ),
            )}
          </div>
          <h3>الترقيات</h3>
          {(Object.keys(engine.garage.levels) as Upgrade[]).map((k) => {
            const level = engine.garage.levels[k],
              cost = (level + 1) * 150;
            return (
              <button
                key={k}
                disabled={level === 3 || cash < cost}
                onClick={() => engine.buyUpgrade(k)}
              >
                {k} · {level}/3 {level < 3 && `· ${cost} DH`}
              </button>
            );
          })}
          <h3>صباغة الطاكسي</h3>
          {(Object.keys(paints) as Paint[]).map((k) => (
            <button
              key={k}
              disabled={!engine.garage.unlocked.includes(k) && cash < 120}
              onClick={() => engine.choosePaint(k)}
            >
              <span style={{ color: paints[k] }}>●</span> {k}{" "}
              {engine.garage.paint === k
                ? "✓"
                : engine.garage.unlocked.includes(k)
                  ? ""
                  : "· 120 DH"}
            </button>
          ))}
        </>
      ) : (
        <>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!nickname.trim() || busy) return;
              setBusy(true);
              try {
                setRows(
                  await leaderboard({
                    nickname: nickname.trim(),
                    city,
                    score: cash,
                  }),
                );
                setStatus("تسجّل السكور");
              } catch {
                setStatus("تعذّر تسجيل السكور");
              } finally {
                setBusy(false);
              }
            }}
          >
            <input
              aria-label="الاسم"
              placeholder="الاسم"
              required
              maxLength={24}
              value={nickname}
              onChange={(e) => setName(e.target.value)}
            />
            <select
              aria-label="المدينة"
              value={city}
              onChange={(e) => setCity(e.target.value)}
            >
              {cities.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <button disabled={busy}>سجّل السكور</button>
          </form>
          <button onClick={share}>بارطاجي السكور</button>
          <ol>
            {rows.map((r, i) => (
              <li key={i}>
                {i + 1}. {r.nickname} · {r.city} <b>{r.score} DH</b>
              </li>
            ))}
          </ol>
        </>
      )}
      <output>{status}</output>
    </section>
  );
}
