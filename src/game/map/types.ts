// Shared map data model for Weld Derb 2026.
// Raw data is in GPS (lon/lat, GeoJSON order). Processed data is in local
// metres around the city origin: +x = east, -z = north (three.js convention).

export type CityId = "casablanca" | "rabat" | "marrakech" | "tangier" | "fes";
export type LonLat = [number, number];

export type RoadKind =
  | "primary"
  | "secondary"
  | "tertiary"
  | "residential"
  | "service"
  | "pedestrian";

export type BuildingUse = "residential" | "shop" | "cafe" | "bakery" | "civic";
export type RoofStyle = "flat" | "tiles";

export type LandmarkKind =
  | "hassan2"
  | "lighthouse"
  | "twin"
  | "clocktower"
  | "gate"
  | "minaret"
  | "tower"
  | "kasbah"
  | "market";

export interface RawRoad {
  id: string;
  kind: RoadKind;
  name?: string;
  pts: LonLat[];
}

export interface RawBuilding {
  id: string;
  pts: LonLat[];
  levels: number;
  use: BuildingUse;
  roof: RoofStyle;
}

export interface LandmarkDef {
  id: string;
  kind: LandmarkKind;
  name: string;
  nameAr: string;
  pos: LonLat;
  /** rotation in degrees (clockwise from north) */
  rotation?: number;
  scale?: number;
  /** metres around the landmark kept free of procedural streets/buildings */
  exclusion?: number;
  /** tint for gates/minarets */
  tint?: string;
}

export type MapSource = "fallback" | "procedural" | "osm" | "cache";

export interface RawMapData {
  cityId: CityId;
  source: MapSource;
  roads: RawRoad[];
  buildings: RawBuilding[];
  landmarks: LandmarkDef[];
  /** closed polygon of sea/river water (lon/lat) */
  sea?: LonLat[];
}

export interface Vec2 {
  x: number;
  z: number;
}

export interface Road {
  id: string;
  kind: RoadKind;
  name?: string;
  width: number;
  pts: Vec2[];
  length: number;
}

export interface OBB {
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  angle: number;
}

export interface Building {
  pts: Vec2[];
  height: number;
  use: BuildingUse;
  roof: RoofStyle;
  palette: number;
  obb: OBB;
}

export interface Landmark extends LandmarkDef {
  p: Vec2;
}

export interface RoadGraph {
  nodes: Vec2[];
  adj: number[][];
  /** road width of the widest road touching each node */
  nodeWidth: number[];
}

export interface Poi {
  id: string;
  name: string;
  nameAr: string;
  p: Vec2;
  kind: "shop" | "landmark" | "district";
}

export interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface GameMap {
  cityId: CityId;
  source: MapSource;
  roads: Road[];
  buildings: Building[];
  landmarks: Landmark[];
  sea: Vec2[] | null;
  cornicheShore: Vec2[];
  bounds: Bounds;
  spawn: { p: Vec2; heading: number };
  graph: RoadGraph;
  pois: Poi[];
}
