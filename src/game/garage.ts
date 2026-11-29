export const paints = {
  "Casablanca Red": "#c81e1e",
  "Rabat Blue": "#295aab",
  "Marrakech Ochre": "#c88743",
  "Tangier Teal": "#187e80",
  "Night Carbon": "#252932",
};
export type Paint = keyof typeof paints;
export type Upgrade = "Turbo" | "Drift Grip" | "Nitro";
export function loadGarage() {
  const initial = {
    cash: 500,
    levels: { Turbo: 0, "Drift Grip": 0, Nitro: 0 },
    paint: "Casablanca Red" as Paint,
    unlocked: ["Casablanca Red"] as Paint[],
  };
  try {
    const data = JSON.parse(localStorage.getItem("weldderb:garage") || "null");
    if (
      data &&
      Number.isSafeInteger(data.cash) &&
      data.cash >= 0 &&
      data.paint in paints &&
      Array.isArray(data.unlocked) &&
      Object.keys(initial.levels).every(
        (k) =>
          Number.isInteger(data.levels?.[k]) &&
          data.levels[k] >= 0 &&
          data.levels[k] <= 3,
      )
    )
      return data as typeof initial;
  } catch {}
  return initial;
}
