// Real Moroccan city definitions: GPS bounding boxes, famous districts,
// landmarks and main arterials. Coordinates are WGS84, [lon, lat] order for
// geometry (GeoJSON convention). Values are approximate real-world positions.

import type { CityId, LandmarkDef, LonLat, RoadKind } from "./types";

export type DistrictStyle = "modern" | "medina" | "villa" | "popular";

export interface District {
  id: string;
  name: string;
  nameAr: string;
  lat: number;
  lon: number;
  /** radius in metres of the procedural infill area */
  radius: number;
  /** street grid rotation in degrees */
  gridAngle: number;
  /** street spacing in metres */
  spacing: number;
  style: DistrictStyle;
  levels: [number, number];
}

export interface ArterialDef {
  name: string;
  kind: RoadKind;
  pts: LonLat[];
}

export interface BBox {
  s: number;
  w: number;
  n: number;
  e: number;
}

export interface CityDef {
  id: CityId;
  name: string;
  nameAr: string;
  origin: { lat: number; lon: number };
  /** whole playable area */
  bbox: BBox;
  /** small area fetched from Overpass (keeps payload mobile-friendly) */
  osmFocus: BBox;
  spawn: { pos: LonLat; lookAt: LonLat };
  districts: District[];
  /** palette weights: [whitewash, ochre/sand, terracotta] */
  palette: [number, number, number];
  /** used by procedural cities (Casablanca uses casablancaFallback.ts) */
  arterials: ArterialDef[];
  landmarks: LandmarkDef[];
  sea?: LonLat[];
}

const box = (lat: number, lon: number, halfMeters: number): BBox => {
  const dLat = halfMeters / 110574;
  const dLon = halfMeters / (111320 * Math.cos((lat * Math.PI) / 180));
  return { s: lat - dLat, n: lat + dLat, w: lon - dLon, e: lon + dLon };
};

export const CITIES: Record<CityId, CityDef> = {
  casablanca: {
    id: "casablanca",
    name: "Casablanca",
    nameAr: "الدار البيضاء",
    origin: { lat: 33.594, lon: -7.645 },
    bbox: { s: 33.566, w: -7.7, n: 33.615, e: -7.596 },
    osmFocus: box(33.6045, -7.6345, 650),
    spawn: { pos: [-7.658, 33.6063], lookAt: [-7.6602, 33.6048] },
    palette: [0.62, 0.3, 0.08],
    districts: [
      { id: "ain-diab", name: "Aïn Diab", nameAr: "عين الدياب", lat: 33.5895, lon: -7.6795, radius: 560, gridAngle: 24, spacing: 85, style: "villa", levels: [2, 4] },
      { id: "anfa", name: "Anfa", nameAr: "أنفا", lat: 33.5915, lon: -7.6505, radius: 600, gridAngle: 12, spacing: 90, style: "villa", levels: [2, 4] },
      { id: "maarif", name: "Maârif", nameAr: "المعاريف", lat: 33.5835, lon: -7.6395, radius: 480, gridAngle: -8, spacing: 68, style: "modern", levels: [4, 7] },
      { id: "hassan2", name: "Esplanade Hassan II", nameAr: "ساحة مسجد الحسن الثاني", lat: 33.6035, lon: -7.6345, radius: 260, gridAngle: 4, spacing: 80, style: "modern", levels: [3, 6] },
      { id: "medina", name: "Ancienne Médina", nameAr: "المدينة القديمة", lat: 33.6022, lon: -7.6195, radius: 300, gridAngle: 18, spacing: 34, style: "medina", levels: [2, 4] },
      { id: "centre", name: "Bd Mohammed V", nameAr: "شارع محمد الخامس", lat: 33.5925, lon: -7.6145, radius: 600, gridAngle: 32, spacing: 74, style: "modern", levels: [4, 8] },
      { id: "habous", name: "Habous", nameAr: "الحبوس", lat: 33.5797, lon: -7.6102, radius: 220, gridAngle: 45, spacing: 40, style: "medina", levels: [2, 3] },
      { id: "derb-sultan", name: "Derb Sultan", nameAr: "درب السلطان", lat: 33.5755, lon: -7.6025, radius: 640, gridAngle: 36, spacing: 52, style: "popular", levels: [3, 5] },
    ],
    arterials: [],
    landmarks: [],
  },

  rabat: {
    id: "rabat",
    name: "Rabat",
    nameAr: "الرباط",
    origin: { lat: 34.018, lon: -6.838 },
    bbox: { s: 33.99, w: -6.87, n: 34.036, e: -6.81 },
    osmFocus: box(34.0225, -6.829, 650),
    spawn: { pos: [-6.8215, 34.027], lookAt: [-6.8290, 34.03] },
    palette: [0.7, 0.25, 0.05],
    districts: [
      { id: "hassan", name: "Hassan", nameAr: "حسان", lat: 34.0215, lon: -6.8255, radius: 380, gridAngle: 20, spacing: 72, style: "modern", levels: [3, 6] },
      { id: "medina", name: "Médina de Rabat", nameAr: "المدينة العتيقة", lat: 34.0255, lon: -6.8355, radius: 320, gridAngle: 8, spacing: 34, style: "medina", levels: [2, 3] },
      { id: "centre", name: "Centre-ville", nameAr: "وسط المدينة", lat: 34.0155, lon: -6.8335, radius: 480, gridAngle: 28, spacing: 75, style: "modern", levels: [4, 7] },
      { id: "agdal", name: "Agdal", nameAr: "أكدال", lat: 34.0, lon: -6.851, radius: 560, gridAngle: -14, spacing: 76, style: "modern", levels: [4, 6] },
    ],
    arterials: [
      { name: "Corniche du Bouregreg", kind: "primary", pts: [[-6.817, 34.0232], [-6.8215, 34.027], [-6.829, 34.03], [-6.833, 34.0316]] },
      { name: "Avenue Mohammed V", kind: "primary", pts: [[-6.8345, 34.028], [-6.8355, 34.02], [-6.838, 34.013]] },
      { name: "Avenue Hassan II", kind: "primary", pts: [[-6.845, 34.0245], [-6.835, 34.0235], [-6.825, 34.0225], [-6.818, 34.0215]] },
      { name: "Avenue de France", kind: "secondary", pts: [[-6.838, 34.013], [-6.845, 34.005], [-6.851, 33.999], [-6.856, 33.993]] },
      { name: "Avenue Ibn Sina", kind: "secondary", pts: [[-6.856, 34.004], [-6.848, 33.994]] },
      { name: "Corniche de Rabat", kind: "primary", pts: [[-6.8375, 34.0322], [-6.842, 34.0298], [-6.852, 34.0258], [-6.862, 34.0205]] },
      { name: "Avenue Tarik Ibn Ziad", kind: "secondary", pts: [[-6.833, 34.0316], [-6.8375, 34.0322]] },
    ],
    landmarks: [
      { id: "hassan-tower", kind: "tower", name: "Tour Hassan", nameAr: "صومعة حسان", pos: [-6.8225, 34.024], exclusion: 110 },
      { id: "oudayas", kind: "kasbah", name: "Kasbah des Oudayas", nameAr: "قصبة الوداية", pos: [-6.8362, 34.0308], exclusion: 70 },
      { id: "bab-rouah", kind: "gate", name: "Bab Rouah", nameAr: "باب الرواح", pos: [-6.84, 34.0135], exclusion: 35, tint: "#c98a52" },
    ],
    sea: [
      [-6.875, 34.015], [-6.864, 34.021], [-6.8525, 34.027], [-6.842, 34.031], [-6.836, 34.0335],
      [-6.83, 34.0318], [-6.824, 34.0288], [-6.817, 34.0252], [-6.811, 34.0207], [-6.806, 34.016],
      [-6.802, 34.02], [-6.812, 34.028], [-6.82, 34.034], [-6.828, 34.038],
      [-6.82, 34.07], [-6.88, 34.07], [-6.88, 34.015],
    ],
  },

  marrakech: {
    id: "marrakech",
    name: "Marrakech",
    nameAr: "مراكش",
    origin: { lat: 31.628, lon: -8.0 },
    bbox: { s: 31.61, w: -8.025, n: 31.645, e: -7.975 },
    osmFocus: box(31.6265, -7.996, 650),
    spawn: { pos: [-8.0105, 31.6345], lookAt: [-8.001, 31.628] },
    palette: [0.05, 0.25, 0.7],
    districts: [
      { id: "gueliz", name: "Guéliz", nameAr: "كليز", lat: 31.635, lon: -8.0115, radius: 620, gridAngle: 30, spacing: 80, style: "modern", levels: [3, 6] },
      { id: "medina", name: "Médina — Remparts", nameAr: "المدينة - الأسوار", lat: 31.6285, lon: -7.9875, radius: 560, gridAngle: 10, spacing: 32, style: "medina", levels: [2, 3] },
      { id: "hivernage", name: "Hivernage", nameAr: "الحي الشتوي", lat: 31.6212, lon: -8.0085, radius: 400, gridAngle: -20, spacing: 95, style: "villa", levels: [2, 4] },
    ],
    arterials: [
      { name: "Avenue Mohammed V", kind: "primary", pts: [[-8.018, 31.64], [-8.0105, 31.6345], [-8.001, 31.628], [-7.995, 31.6245]] },
      { name: "Boulevard El Yarmouk", kind: "primary", pts: [[-7.999, 31.635], [-7.998, 31.629], [-7.996, 31.6215], [-7.99, 31.618]] },
      { name: "Avenue Mohammed VI", kind: "primary", pts: [[-8.004, 31.625], [-8.014, 31.617], [-8.02, 31.6125]] },
      { name: "Avenue Hassan II", kind: "secondary", pts: [[-8.018, 31.632], [-8.012, 31.6365], [-8.005, 31.64]] },
      { name: "Route des Remparts", kind: "secondary", pts: [[-7.999, 31.635], [-7.99, 31.638], [-7.98, 31.636]] },
      { name: "Rue Bab Agnaou", kind: "tertiary", pts: [[-7.995, 31.6245], [-7.9891, 31.6252], [-7.9895, 31.6188]] },
    ],
    landmarks: [
      { id: "koutoubia", kind: "minaret", name: "Koutoubia", nameAr: "الكتبية", pos: [-7.9936, 31.6237], exclusion: 80, scale: 1, tint: "#c58b5f" },
      { id: "jemaa", kind: "market", name: "Jemaa el-Fna", nameAr: "جامع الفنا", pos: [-7.9891, 31.6258], exclusion: 80 },
      { id: "bab-agnaou", kind: "gate", name: "Bab Agnaou", nameAr: "باب أكناو", pos: [-7.9895, 31.6183], exclusion: 35, tint: "#b8754a" },
      { id: "bab-doukkala", kind: "gate", name: "Bab Doukkala", nameAr: "باب دكالة", pos: [-7.999, 31.6338], exclusion: 35, tint: "#b8754a" },
    ],
  },

  tangier: {
    id: "tangier",
    name: "Tanger",
    nameAr: "طنجة",
    origin: { lat: 35.781, lon: -5.808 },
    bbox: { s: 35.765, w: -5.835, n: 35.795, e: -5.775 },
    osmFocus: box(35.7835, -5.811, 650),
    spawn: { pos: [-5.8, 35.7811], lookAt: [-5.807, 35.7842] },
    palette: [0.75, 0.2, 0.05],
    districts: [
      { id: "ville", name: "Bd Pasteur", nameAr: "شارع باستور", lat: 35.7785, lon: -5.8125, radius: 480, gridAngle: 22, spacing: 70, style: "modern", levels: [3, 7] },
      { id: "kasbah", name: "Kasbah & Médina", nameAr: "القصبة والمدينة", lat: 35.7868, lon: -5.8115, radius: 280, gridAngle: 12, spacing: 30, style: "medina", levels: [2, 4] },
      { id: "corniche", name: "Corniche / Malabata", nameAr: "الكورنيش - ملاباطا", lat: 35.7755, lon: -5.7955, radius: 480, gridAngle: -18, spacing: 78, style: "modern", levels: [3, 6] },
      { id: "marshan", name: "Marshan", nameAr: "مرشان", lat: 35.7878, lon: -5.823, radius: 330, gridAngle: 5, spacing: 85, style: "villa", levels: [2, 3] },
    ],
    arterials: [
      { name: "Avenue Mohammed VI (Corniche)", kind: "primary", pts: [[-5.807, 35.7842], [-5.801, 35.7818], [-5.7925, 35.7788], [-5.7825, 35.7773], [-5.776, 35.7772]] },
      { name: "Boulevard Pasteur", kind: "primary", pts: [[-5.814, 35.779], [-5.808, 35.777], [-5.8, 35.7745]] },
      { name: "Rue de la Liberté", kind: "secondary", pts: [[-5.814, 35.779], [-5.8125, 35.7845]] },
      { name: "Route de la Kasbah", kind: "secondary", pts: [[-5.8125, 35.7845], [-5.816, 35.788], [-5.8132, 35.7893]] },
      { name: "Route du Marshan", kind: "secondary", pts: [[-5.8125, 35.7845], [-5.82, 35.787], [-5.827, 35.7885]] },
      { name: "Avenue d'Espagne", kind: "secondary", pts: [[-5.8125, 35.7845], [-5.807, 35.7842]] },
    ],
    landmarks: [
      { id: "kasbah", kind: "kasbah", name: "Kasbah de Tanger", nameAr: "قصبة طنجة", pos: [-5.8132, 35.7893], exclusion: 60 },
      { id: "grand-socco", kind: "clocktower", name: "Grand Socco", nameAr: "السوق الكبير", pos: [-5.8125, 35.7845], exclusion: 30 },
      { id: "mosquee-m5", kind: "minaret", name: "Mosquée Mohammed V", nameAr: "مسجد محمد الخامس", pos: [-5.8115, 35.7745], exclusion: 45, scale: 0.8, tint: "#e8e2d4" },
    ],
    sea: [
      [-5.835, 35.7925], [-5.818, 35.7915], [-5.812, 35.7905], [-5.808, 35.788], [-5.805, 35.7858],
      [-5.8, 35.7832], [-5.792, 35.78], [-5.782, 35.7788], [-5.77, 35.779],
      [-5.77, 35.82], [-5.835, 35.82],
    ],
  },

  fes: {
    id: "fes",
    name: "Fès",
    nameAr: "فاس",
    origin: { lat: 34.051, lon: -4.993 },
    bbox: { s: 34.03, w: -5.012, n: 34.072, e: -4.97 },
    osmFocus: box(34.06, -4.9855, 650),
    spawn: { pos: [-4.992, 34.053], lookAt: [-4.988, 34.058] },
    palette: [0.15, 0.7, 0.15],
    districts: [
      { id: "fes-bali", name: "Fès el-Bali — Bab Bou Jloud", nameAr: "فاس البالي - باب بوجلود", lat: 34.063, lon: -4.979, radius: 440, gridAngle: 14, spacing: 28, style: "medina", levels: [2, 4] },
      { id: "batha", name: "Batha", nameAr: "البطحاء", lat: 34.0598, lon: -4.9875, radius: 240, gridAngle: -6, spacing: 34, style: "medina", levels: [2, 3] },
      { id: "ville-nouvelle", name: "Ville Nouvelle", nameAr: "المدينة الجديدة", lat: 34.04, lon: -5.0015, radius: 660, gridAngle: 35, spacing: 84, style: "modern", levels: [3, 6] },
    ],
    arterials: [
      { name: "Avenue Hassan II", kind: "primary", pts: [[-5.005, 34.035], [-5.0, 34.041], [-4.996, 34.047]] },
      { name: "Avenue des Français", kind: "primary", pts: [[-4.996, 34.047], [-4.992, 34.053], [-4.988, 34.058], [-4.9845, 34.0612]] },
      { name: "Avenue Mohammed V", kind: "secondary", pts: [[-4.998, 34.036], [-5.008, 34.045]] },
      { name: "Route du Nord", kind: "secondary", pts: [[-4.9845, 34.0612], [-4.988, 34.066], [-4.98, 34.07]] },
      { name: "Talaa Kebira", kind: "pedestrian", pts: [[-4.9837, 34.0617], [-4.98, 34.0628], [-4.9765, 34.0638]] },
    ],
    landmarks: [
      { id: "bab-boujloud", kind: "gate", name: "Bab Bou Jloud", nameAr: "باب بوجلود", pos: [-4.9837, 34.0617], exclusion: 35, tint: "#2f6fbf" },
      { id: "dar-makhzen", kind: "gate", name: "Dar el-Makhzen", nameAr: "دار المخزن", pos: [-4.993, 34.0545], exclusion: 40, tint: "#d4a23a" },
      { id: "qarawiyyin", kind: "minaret", name: "Al Quaraouiyine", nameAr: "جامع القرويين", pos: [-4.9737, 34.0646], exclusion: 40, scale: 0.55, tint: "#e5ddc6" },
    ],
  },
};

export const CITY_LIST: CityDef[] = [
  CITIES.casablanca,
  CITIES.rabat,
  CITIES.marrakech,
  CITIES.tangier,
  CITIES.fes,
];
