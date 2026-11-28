// Pre-baked Casablanca dataset (GeoJSON, WGS84 [lon, lat]).
// Hand-traced approximate real coordinates of the Aïn Diab Corniche, the
// Hassan II Mosque esplanade, downtown boulevards (Mohammed V, Hassan II,
// Zerktouni, Anfa…), the Ancienne Médina, Habous and Derb Sultan.
// Loads instantly (no network) and is procedurally densified at runtime with
// district street grids & building blocks (see moroccoMapLoader.ts).

import type { LandmarkKind, LonLat, RoadKind } from "./types";

export interface RoadFeature {
  type: "Feature";
  properties: { highway: RoadKind; name: string; nameAr?: string };
  geometry: { type: "LineString"; coordinates: LonLat[] };
}

export interface LandmarkFeature {
  type: "Feature";
  properties: {
    landmark: LandmarkKind;
    id: string;
    name: string;
    nameAr: string;
    rotation?: number;
    exclusion?: number;
    tint?: string;
  };
  geometry: { type: "Point"; coordinates: LonLat };
}

export interface WaterFeature {
  type: "Feature";
  properties: { natural: "water"; name: string };
  geometry: { type: "Polygon"; coordinates: LonLat[][] };
}

export type CasaFeature = RoadFeature | LandmarkFeature | WaterFeature;

export interface CasaFeatureCollection {
  type: "FeatureCollection";
  features: CasaFeature[];
}

const road = (highway: RoadKind, name: string, coordinates: LonLat[], nameAr?: string): RoadFeature => ({
  type: "Feature",
  properties: { highway, name, nameAr },
  geometry: { type: "LineString", coordinates },
});

const landmark = (
  kind: LandmarkKind,
  id: string,
  name: string,
  nameAr: string,
  coordinates: LonLat,
  extra: { rotation?: number; exclusion?: number; tint?: string } = {},
): LandmarkFeature => ({
  type: "Feature",
  properties: { landmark: kind, id, name, nameAr, ...extra },
  geometry: { type: "Point", coordinates },
});

export const CASABLANCA_FALLBACK: CasaFeatureCollection = {
  type: "FeatureCollection",
  features: [
    // ---------------------------------------------------------------- Atlantic
    {
      type: "Feature",
      properties: { natural: "water", name: "Océan Atlantique" },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-7.598, 33.6112], [-7.612, 33.6118], [-7.622, 33.6112], [-7.628, 33.6108],
            [-7.6312, 33.6112], [-7.6345, 33.6106], [-7.638, 33.6088], [-7.645, 33.6092],
            [-7.651, 33.61], [-7.6548, 33.6097], [-7.6582, 33.6078], [-7.6627, 33.6049],
            [-7.6687, 33.6014], [-7.6747, 33.5984], [-7.6802, 33.5962], [-7.6862, 33.5942],
            [-7.6962, 33.591], [-7.7025, 33.5885], [-7.705, 33.635], [-7.594, 33.635],
            [-7.598, 33.6112],
          ],
        ],
      },
    },

    // ------------------------------------------------------------ Corniche
    road("primary", "Boulevard de la Corniche", [
      [-7.6962, 33.5893], [-7.6905, 33.5912], [-7.686, 33.5926], [-7.683, 33.5936],
      [-7.68, 33.5946], [-7.6772, 33.5957], [-7.6745, 33.5968], [-7.6715, 33.5982],
      [-7.6685, 33.5998], [-7.6655, 33.6015], [-7.6625, 33.6033], [-7.6602, 33.6048],
      [-7.658, 33.6063], [-7.6545, 33.6082], [-7.651, 33.6085], [-7.6478, 33.6082],
      [-7.645, 33.6078], [-7.642, 33.6071], [-7.639, 33.6062],
    ], "كورنيش عين الدياب"),
    road("primary", "Boulevard Sidi Mohammed Ben Abdallah", [
      [-7.639, 33.6062], [-7.636, 33.6058], [-7.633, 33.6056], [-7.63, 33.6054],
      [-7.627, 33.605], [-7.624, 33.6042],
    ], "شارع سيدي محمد بن عبد الله"),
    road("primary", "Boulevard des Almohades", [
      [-7.624, 33.6042], [-7.62, 33.6048], [-7.616, 33.6052], [-7.612, 33.6055], [-7.607, 33.6058], [-7.601, 33.6062],
    ], "شارع الموحدين"),
    road("primary", "Boulevard de l'Océan Atlantique", [
      [-7.6962, 33.5893], [-7.6995, 33.5878],
    ]),

    // ------------------------------------------------------- Anfa / Maârif
    road("primary", "Boulevard Abdelkrim Al Khattabi", [
      [-7.68, 33.5946], [-7.676, 33.5925], [-7.671, 33.59], [-7.666, 33.5878], [-7.66, 33.5858],
      [-7.654, 33.5845], [-7.6485, 33.5838], [-7.644, 33.5842],
    ], "شارع عبد الكريم الخطابي"),
    road("secondary", "Boulevard de la Corniche — Anfa Supérieur", [
      [-7.6625, 33.6033], [-7.659, 33.6], [-7.6555, 33.597], [-7.652, 33.594],
      [-7.6475, 33.5915], [-7.643, 33.5898], [-7.6385, 33.5888], [-7.6335, 33.5885],
    ]),
    road("primary", "Boulevard Al Massira Al Khadra", [
      [-7.6335, 33.5885], [-7.6375, 33.5873], [-7.641, 33.586], [-7.644, 33.5842], [-7.648, 33.582], [-7.652, 33.58],
    ], "شارع المسيرة الخضراء"),
    road("primary", "Boulevard Zerktouni", [
      [-7.6345, 33.5995], [-7.6342, 33.596], [-7.634, 33.5925], [-7.6335, 33.5885], [-7.632, 33.585],
      [-7.6298, 33.5818], [-7.6275, 33.579],
    ], "شارع الزرقطوني"),
    road("primary", "Boulevard d'Anfa", [
      [-7.6255, 33.5972], [-7.6275, 33.594], [-7.6292, 33.5905], [-7.631, 33.5872], [-7.6335, 33.5885],
    ], "شارع أنفا"),
    road("secondary", "Boulevard Moulay Youssef", [
      [-7.6342, 33.596], [-7.63, 33.5955], [-7.6255, 33.5972], [-7.6225, 33.5958], [-7.6195, 33.5945],
    ]),
    road("secondary", "Boulevard Hassan Souktani", [
      [-7.636, 33.6058], [-7.6352, 33.603], [-7.6345, 33.5995],
    ]),
    road("secondary", "Boulevard Ziraoui", [
      [-7.6395, 33.5935], [-7.634, 33.5925], [-7.628, 33.5918], [-7.6232, 33.5915],
    ]),
    road("secondary", "Rue Ibnou Mounir (Maârif)", [
      [-7.644, 33.5842], [-7.6425, 33.581], [-7.64, 33.578], [-7.636, 33.5765],
    ]),
    road("secondary", "Boulevard Brahim Roudani", [
      [-7.6385, 33.5888], [-7.637, 33.585], [-7.635, 33.5815], [-7.6335, 33.578],
    ]),

    // ------------------------------------------------------------ Centre
    road("primary", "Boulevard Mohammed V", [
      [-7.6172, 33.5972], [-7.6155, 33.5965], [-7.6138, 33.5961], [-7.612, 33.5954], [-7.6098, 33.5944],
      [-7.6075, 33.5933], [-7.6052, 33.5921], [-7.603, 33.591], [-7.6005, 33.5898],
    ], "شارع محمد الخامس"),
    road("primary", "Avenue Hassan II", [
      [-7.6195, 33.5945], [-7.619, 33.5912], [-7.6185, 33.588], [-7.6175, 33.585],
      [-7.616, 33.5822], [-7.6145, 33.5792], [-7.6128, 33.5765],
    ], "شارع الحسن الثاني"),
    road("primary", "Avenue des FAR", [
      [-7.6172, 33.5972], [-7.6145, 33.5985], [-7.612, 33.6], [-7.609, 33.6015], [-7.606, 33.6028],
    ], "شارع الجيش الملكي"),
    road("secondary", "Boulevard Houphouët-Boigny", [
      [-7.6172, 33.5972], [-7.6178, 33.6005], [-7.6185, 33.6035], [-7.619, 33.605],
    ]),
    road("secondary", "Avenue Moulay Hassan Ier (Place Mohammed V)", [
      [-7.6195, 33.5945], [-7.6172, 33.5972],
    ], "ساحة محمد الخامس"),
    road("primary", "Boulevard Abdelmoumen", [
      [-7.6195, 33.5945], [-7.6225, 33.5915], [-7.6255, 33.589], [-7.6282, 33.5862], [-7.631, 33.5835], [-7.6335, 33.581],
    ], "شارع عبد المومن"),
    road("secondary", "Boulevard Rachidi", [
      [-7.6232, 33.5915], [-7.6205, 33.5905], [-7.619, 33.5912],
    ]),
    road("secondary", "Rue Prince Moulay Abdallah", [
      [-7.6155, 33.5965], [-7.6145, 33.594], [-7.6138, 33.5918],
    ]),
    road("secondary", "Rue Tahar Sebti", [
      [-7.6138, 33.5961], [-7.6115, 33.5985], [-7.6095, 33.6005],
    ]),
    road("secondary", "Boulevard de Paris", [
      [-7.6185, 33.588], [-7.615, 33.5895], [-7.6115, 33.5912], [-7.608, 33.5927], [-7.6052, 33.5921],
    ]),

    // ----------------------------------------------------- Ancienne Médina
    road("tertiary", "Rue Djemaa Chleuh", [
      [-7.6232, 33.6035], [-7.6205, 33.6025], [-7.618, 33.6012], [-7.6165, 33.5995],
    ], "زنقة جامع الشلوح"),
    road("tertiary", "Bab Marrakech — Rue Tnaker", [
      [-7.6185, 33.6035], [-7.6195, 33.6015], [-7.6205, 33.5995], [-7.6195, 33.5975],
    ], "باب مراكش"),

    // -------------------------------------------------- Habous & Derb Sultan
    road("primary", "Boulevard Al Fida", [
      [-7.6128, 33.5765], [-7.6095, 33.5778], [-7.606, 33.579], [-7.603, 33.5775], [-7.6005, 33.5755],
      [-7.598, 33.5735], [-7.5955, 33.5712],
    ], "شارع الفداء"),
    road("primary", "Boulevard Mohammed VI", [
      [-7.6145, 33.5792], [-7.6115, 33.5745], [-7.609, 33.5705], [-7.606, 33.5675],
    ], "شارع محمد السادس"),
    road("secondary", "Boulevard Victor Hugo", [
      [-7.6175, 33.585], [-7.6135, 33.584], [-7.609, 33.5825], [-7.605, 33.581], [-7.601, 33.5795], [-7.5975, 33.578],
    ]),
    road("secondary", "Boulevard Bahmad", [
      [-7.6052, 33.5921], [-7.605, 33.588], [-7.6045, 33.5845], [-7.605, 33.581], [-7.606, 33.579],
    ], "شارع باحماد"),
    road("tertiary", "Rue des Habous", [
      [-7.6122, 33.5812], [-7.611, 33.5802], [-7.6098, 33.5792], [-7.6088, 33.5783],
    ], "زنقة الحبوس"),
    road("tertiary", "Place Moulay Youssef (Habous)", [
      [-7.6115, 33.5788], [-7.6098, 33.5792], [-7.6082, 33.5799],
    ]),
    road("residential", "Derb Bouchentouf", [
      [-7.606, 33.579], [-7.6045, 33.5768], [-7.603, 33.5745], [-7.6012, 33.5722], [-7.5995, 33.57],
    ], "درب بوشنتوف"),
    road("residential", "Derb Carlotti", [
      [-7.6095, 33.5778], [-7.6075, 33.5755], [-7.6055, 33.5732], [-7.6035, 33.5712],
    ], "درب كرلوطي"),
    road("residential", "Derb Lihoudi", [
      [-7.6115, 33.5745], [-7.6085, 33.5738], [-7.6055, 33.5732], [-7.602, 33.5725], [-7.5985, 33.5718],
    ], "درب ليهودي"),
    road("residential", "Derb El Kabir", [
      [-7.609, 33.5705], [-7.6062, 33.5715], [-7.6035, 33.5712], [-7.6012, 33.5722], [-7.598, 33.5735],
    ], "درب الكبير"),
    road("residential", "Kissariat Derb Sultan", [
      [-7.6045, 33.5768], [-7.602, 33.5762], [-7.5995, 33.5752],
    ], "قيسارية درب السلطان"),

    // ---------------------------------------------------------- Landmarks
    landmark("hassan2", "hassan2", "Mosquée Hassan II", "مسجد الحسن الثاني", [-7.6327, 33.6083], { rotation: 0, exclusion: 190 }),
    landmark("lighthouse", "el-hank", "Phare d'El Hank", "منارة الهنك", [-7.6527, 33.6094], { exclusion: 30 }),
    landmark("twin", "twin-center", "Twin Center", "توين سنتر", [-7.6322, 33.5894], { rotation: 35, exclusion: 55 }),
    landmark("clocktower", "bab-marrakech", "Tour de l'Horloge", "برج الساعة", [-7.6178, 33.6032], { exclusion: 25 }),
    landmark("market", "marche-central", "Marché Central", "السوق المركزي", [-7.6128, 33.5972], { rotation: 25, exclusion: 40 }),
    landmark("gate", "habous-gate", "Bab Habous", "باب الحبوس", [-7.6105, 33.5806], { rotation: 45, exclusion: 30, tint: "#d9c39a" }),
    landmark("market", "derb-sultan-souk", "Souk Derb Sultan", "سوق درب السلطان", [-7.6028, 33.5768], { rotation: 36, exclusion: 40 }),
  ],
};
