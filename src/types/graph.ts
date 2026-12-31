import type {
  ChildRelationType,
  Family,
  FamilyChild,
  Gender,
  GenealogyMeta,
  LifeEvent,
  MediaAsset,
  Person,
  UnionType,
} from "./domain";

export interface GenealogyGraph {
  meta: GenealogyMeta;
  persons: Person[];
  families: Family[];
  familyChildren: FamilyChild[];
  events: LifeEvent[];
  mediaAssets: MediaAsset[];
  suggestedFocalId: string | null;
}

export type TreeMode = "hourglass" | "pagoda";

export interface FilterState {
  branch: string | null;
  gender: Gender | "ALL";
  livingStatus: "ALL" | "LIVING" | "DECEASED";
}

export interface NodePoint {
  x: number;
  y: number;
}

export interface LayoutOptions {
  focalPersonId: string | null;
  treeMode: TreeMode;
  ancestorDepth: number;
  descendantDepth: number;
  collapsedNodeIds: ReadonlySet<string>;
  manualPositions?: Readonly<Record<string, NodePoint>>;
}

export interface LayoutNode {
  person: Person;
  x: number;
  y: number;
  level: number;
  isFocal: boolean;
  isCollapsed: boolean;
  hasCollapsibleChildren: boolean;
  hiddenDescendantCount: number;
}

export interface LayoutUnion {
  familyId: string;
  family: Family;
  x: number;
  y: number;
  level: number;
  partnerIds: string[];
  childIds: string[];
}

export interface LayoutEdge {
  id: string;
  kind: "spouse" | "parent_child";
  familyId: string;
  sourceId: string;
  targetId: string;
  path: string;
  unionType?: UnionType;
  relationType?: ChildRelationType;
  label?: string;
  labelX?: number;
  labelY?: number;
}

export interface LayoutBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
}

export interface LayoutResult {
  nodes: LayoutNode[];
  unions: LayoutUnion[];
  edges: LayoutEdge[];
  bounds: LayoutBounds;
  focalNodeId: string | null;
  autoPositions?: Record<string, NodePoint>;
}

export interface ViewportTransform {
  x: number;
  y: number;
  k: number;
}
