export const cities = [
  "الدار البيضاء",
  "الرباط",
  "مراكش",
  "طنجة",
  "فاس",
  "أكادير",
  "وجدة",
  "خريبكة",
  "برشيد",
  "مكناس",
];
export interface Score {
  nickname: string;
  city: string;
  score: number;
}
const key = "weldderb:scores";
const rivals = cities.map((city, i) => ({
  city,
  nickname: ["سلمى", "حمزة", "نورا", "أيوب", "ياسمين"][i % 5],
  score: 920 - 61 * i,
}));
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export async function leaderboard(entry?: Score): Promise<Score[]> {
  if (url && anon) {
    const headers = {
      apikey: anon,
      Authorization: `Bearer ${anon}`,
      "Content-Type": "application/json",
    };
    const endpoint = url.replace(/\/$/, "") + "/rest/v1/city_scores";
    if (entry) {
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(entry),
      });
      if (!response.ok) throw Error("Score upload failed");
    }
    const response = await fetch(
      endpoint + "?select=nickname,city,score&order=score.desc&limit=30",
      { headers, cache: "no-store" },
    );
    if (!response.ok) throw Error("Leaderboard unavailable");
    return response.json();
  }
  let rows: Score[] = [];
  try {
    rows = JSON.parse(localStorage.getItem(key) || "[]");
  } catch {}
  if (!Array.isArray(rows)) rows = [];
  if (entry) {
    rows = [...rows, entry].sort((a, b) => b.score - a.score).slice(0, 30);
    localStorage.setItem(key, JSON.stringify(rows));
  }
  return [...rows, ...rivals].sort((a, b) => b.score - a.score).slice(0, 30);
}
