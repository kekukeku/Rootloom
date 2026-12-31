import * as d3 from "d3";

import type { QuickRelationKind } from "../../types/domain";
import type {
  FilterState,
  GenealogyGraph,
  LayoutEdge,
  LayoutNode,
  LayoutResult,
  LayoutUnion,
  NodePoint,
  ViewportTransform,
} from "../../types/graph";
import { formatLifespan, fullName } from "../../lib/dateFormat";
import { matchesFilter } from "../../store/useGenealogyStore";
import { CARD_HEIGHT, CARD_WIDTH } from "../layout/dagLayout";
import type { IncrementalLayoutUpdater } from "../layout/dagLayout";

export interface TreeRendererCallbacks {
  onSelectPerson: (id: string | null) => void;
  onSetFocalPerson: (id: string) => void;
  onQuickAdd: (personId: string, kind: QuickRelationKind) => void;
  onToggleCollapse: (personId: string) => void;
  onViewportChange: (transform: ViewportTransform) => void;
  onMovePerson: (personId: string, pos: NodePoint) => void;
}

export interface TreeRenderState {
  graph: GenealogyGraph;
  layout: LayoutResult;
  selectedPersonId: string | null;
  filters: FilterState;
  hasActiveFilter: boolean;
  avatarUrls: Record<string, string>;
  manualPersonIds: ReadonlySet<string>;
  layoutUpdater?: IncrementalLayoutUpdater;
}

interface QuickBtnSpec {
  kind: QuickRelationKind;
  label: string;
  cx: number;
  cy: number;
  width: number;
}

const QUICK_BUTTONS: QuickBtnSpec[] = [
  { kind: "parents", label: "+ 父母", cx: 0, cy: -CARD_HEIGHT / 2 - 22, width: 66 },
  { kind: "child", label: "+ 子女", cx: 0, cy: CARD_HEIGHT / 2 + 22, width: 66 },
  { kind: "spouse", label: "+ 配偶", cx: CARD_WIDTH / 2 + 40, cy: 0, width: 66 },
  { kind: "sibling", label: "+ 同辈", cx: -CARD_WIDTH / 2 - 40, cy: 0, width: 66 },
];

export class TreeRenderer {
  private readonly svgEl: SVGSVGElement;
  private readonly svg: d3.Selection<SVGSVGElement, unknown, null, undefined>;
  private readonly rootG: d3.Selection<SVGGElement, unknown, null, undefined>;
  private readonly edgesG: d3.Selection<SVGGElement, unknown, null, undefined>;
  private readonly unionsG: d3.Selection<SVGGElement, unknown, null, undefined>;
  private readonly nodesG: d3.Selection<SVGGElement, unknown, null, undefined>;
  private readonly overlayG: d3.Selection<SVGGElement, unknown, null, undefined>;
  private readonly zoom: d3.ZoomBehavior<SVGSVGElement, unknown>;
  private readonly callbacks: TreeRendererCallbacks;
  private lastLayout: LayoutResult | null = null;
  private layoutUpdater: IncrementalLayoutUpdater | null = null;
  private rafPending = false;
  private pendingTransform: ViewportTransform = { x: 0, y: 0, k: 1 };
  private effectivePositions = new Map<string, NodePoint>();
  private manualIds = new Set<string>();
  private selectedPersonId: string | null = null;
  private cardEls = new Map<string, SVGGElement>();
  private unionEls = new Map<string, SVGCircleElement>();
  private edgeEls = new Map<
    string,
    {
      group: SVGGElement;
      path: SVGPathElement;
      badgeBg: SVGCircleElement;
      badgeText: SVGTextElement;
    }
  >();
  private topologyKey = "";
  private activeDrag: {
    personId: string;
    startClientX: number;
    startClientY: number;
    moved: boolean;
    currentPos: NodePoint;
    pendingPos: NodePoint | null;
    rafId: number | null;
  } | null = null;
  private lastDragEndAt = -Infinity;
  private resetState: {
    movedIds: string[];
    startPositions: Map<string, NodePoint>;
    currentPositions: Map<string, NodePoint>;
    timer: d3.Timer | null;
    topologyKey: string;
    onComplete: () => void;
  } | null = null;

  constructor(svgEl: SVGSVGElement, callbacks: TreeRendererCallbacks) {
    this.svgEl = svgEl;
    this.callbacks = callbacks;
    this.svg = d3.select(svgEl);
    this.svg.selectAll("*").remove();

    // Defs: archival dot pattern & subtle card shadow
    const defs = this.svg.append("defs");
    const pattern = defs
      .append("pattern")
      .attr("id", "rl-dot-grid")
      .attr("width", 28)
      .attr("height", 28)
      .attr("patternUnits", "userSpaceOnUse");
    pattern
      .append("circle")
      .attr("cx", 14)
      .attr("cy", 14)
      .attr("r", 1.1)
      .attr("fill", "var(--dot-grid)");

    defs
      .append("clipPath")
      .attr("id", "rl-avatar-clip")
      .append("rect")
      .attr("x", -CARD_WIDTH / 2 + 14)
      .attr("y", -22)
      .attr("width", 40)
      .attr("height", 40)
      .attr("rx", 8)
      .attr("ry", 8);

    this.svg
      .append("rect")
      .attr("width", "100%")
      .attr("height", "100%")
      .attr("fill", "url(#rl-dot-grid)")
      .style("cursor", "grab")
      .on("click", () => {
        this.callbacks.onSelectPerson(null);
      });

    this.rootG = this.svg.append("g").attr("class", "rl-scene-root");
    this.edgesG = this.rootG.append("g").attr("class", "rl-edges");
    this.unionsG = this.rootG.append("g").attr("class", "rl-unions");
    this.nodesG = this.rootG.append("g").attr("class", "rl-nodes");
    this.overlayG = this.rootG.append("g").attr("class", "rl-overlay");

    this.zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.08, 2.5])
      .on("zoom", (event: d3.D3ZoomEvent<SVGSVGElement, unknown>) => {
        const { x, y, k } = event.transform;
        this.rootG.attr("transform", `translate(${x}, ${y}) scale(${k})`);
        this.pendingTransform = { x, y, k };
        if (!this.rafPending) {
          this.rafPending = true;
          window.requestAnimationFrame(() => {
            this.rafPending = false;
            this.callbacks.onViewportChange(this.pendingTransform);
          });
        }
      });

    this.svg.call(this.zoom).on("dblclick.zoom", null);
  }

  public render(state: TreeRenderState): void {
    const layout = state.layout;
    this.lastLayout = layout;
    this.layoutUpdater = state.layoutUpdater ?? null;
    this.manualIds = new Set(state.manualPersonIds);
    this.selectedPersonId = state.selectedPersonId;

    const nextTopologyKey = this.computeTopologyKey(layout);
    if (this.resetState && nextTopologyKey !== this.resetState.topologyKey) {
      this.cancelResetAnimation();
    }
    this.topologyKey = nextTopologyKey;

    this.effectivePositions = new Map<string, NodePoint>();
    for (const n of layout.nodes) {
      this.effectivePositions.set(n.person.id, { x: n.x, y: n.y });
    }

    this.renderEdges(layout.edges);
    this.renderUnions(layout.unions);
    this.renderNodes(
      layout.nodes,
      state.selectedPersonId,
      state.filters,
      state.hasActiveFilter,
      state.avatarUrls
    );
    this.renderQuickOverlay(layout.nodes, state.selectedPersonId);

    if (this.activeDrag && this.activeDrag.moved) {
      this.overlayG.style("display", "none");
      this.applyLiveDragPosition(
        this.activeDrag.personId,
        this.activeDrag.currentPos
      );
    }

    if (this.resetState) {
      const positions = new Map<string, NodePoint>();
      for (const id of this.resetState.movedIds) {
        const p = this.resetState.currentPositions.get(id);
        if (p) positions.set(id, { x: p.x, y: p.y });
      }
      this.applyResetPositions(this.resetState.movedIds, positions);
    }
  }

  private renderEdges(edges: LayoutEdge[]): void {
    this.edgeEls.clear();
    const edgeGroups = this.edgesG
      .selectAll<SVGGElement, LayoutEdge>("g.rl-edge")
      .data(edges, (d) => d.id);

    const enter = edgeGroups.enter().append("g").attr("class", "rl-edge");
    enter.append("path").attr("class", "rl-edge-path").attr("fill", "none");
    enter.append("circle").attr("class", "rl-edge-badge-bg");
    enter
      .append("text")
      .attr("class", "rl-edge-badge-text")
      .attr("text-anchor", "middle")
      .attr("dominant-baseline", "central")
      .attr("font-size", 9.5)
      .attr("font-weight", 600);

    const merged = enter.merge(edgeGroups);
    merged
      .select<SVGPathElement>("path.rl-edge-path")
      .attr("d", (d) => d.path)
      .attr("stroke", (d) =>
        d.kind === "spouse" ? "var(--edge-spouse)" : "var(--edge-line)"
      )
      .attr("stroke-width", (d) => (d.kind === "spouse" ? 1.8 : 1.4))
      .attr("stroke-dasharray", (d) => {
        if (d.kind === "spouse" && d.unionType === "divorced") return "5,4";
        if (d.kind === "spouse" && d.unionType === "partnership") return "3,3";
        if (
          d.kind === "parent_child" &&
          d.relationType &&
          d.relationType !== "biological"
        ) {
          return "5,3";
        }
        return null;
      })
      .attr("stroke-linecap", "round")
      .attr("opacity", (d) => (d.kind === "spouse" ? 0.85 : 0.72));

    merged
      .select<SVGCircleElement>("circle.rl-edge-badge-bg")
      .attr("cx", (d) => d.labelX ?? 0)
      .attr("cy", (d) => d.labelY ?? 0)
      .attr("r", (d) => (d.label ? 8.5 : 0))
      .attr("fill", "var(--bg-card)")
      .attr("stroke", (d) =>
        d.kind === "spouse" ? "var(--edge-spouse)" : "var(--accent-indigo)"
      )
      .attr("stroke-width", 1.1)
      .attr("opacity", (d) => (d.label ? 1 : 0));

    merged
      .select<SVGTextElement>("text.rl-edge-badge-text")
      .attr("x", (d) => d.labelX ?? 0)
      .attr("y", (d) => d.labelY ?? 0)
      .attr("fill", (d) =>
        d.kind === "spouse" ? "var(--edge-spouse)" : "var(--accent-indigo)"
      )
      .text((d) => d.label ?? "");

    edgeGroups.exit().remove();

    const self = this;
    merged.each(function (d) {
      const group = this as SVGGElement;
      const path = group.querySelector<SVGPathElement>("path.rl-edge-path");
      const badgeBg = group.querySelector<SVGCircleElement>(
        "circle.rl-edge-badge-bg"
      );
      const badgeText = group.querySelector<SVGTextElement>(
        "text.rl-edge-badge-text"
      );
      if (path && badgeBg && badgeText) {
        self.edgeEls.set(d.id, { group, path, badgeBg, badgeText });
      }
    });
  }

  private renderUnions(unions: LayoutUnion[]): void {
    this.unionEls.clear();
    const dots = this.unionsG
      .selectAll<SVGCircleElement, LayoutUnion>("circle.rl-union-dot")
      .data(unions, (d) => d.familyId);

    const mergedDots = dots
      .enter()
      .append("circle")
      .attr("class", "rl-union-dot")
      .attr("r", 3.5)
      .merge(dots)
      .attr("cx", (d) => d.x)
      .attr("cy", (d) => d.y)
      .attr("fill", (d) =>
        d.family.unionType === "divorced"
          ? "var(--bg-card)"
          : "var(--edge-spouse)"
      )
      .attr("stroke", "var(--edge-spouse)")
      .attr("stroke-width", 1.2);

    dots.exit().remove();

    const self = this;
    mergedDots.each(function (d) {
      self.unionEls.set(d.familyId, this as SVGCircleElement);
    });
  }

  private renderNodes(
    nodes: LayoutNode[],
    selectedPersonId: string | null,
    filters: FilterState,
    hasActiveFilter: boolean,
    avatarUrls: Record<string, string>
  ): void {
    this.cardEls.clear();
    const groups = this.nodesG
      .selectAll<SVGGElement, LayoutNode>("g.rl-card-group")
      .data(nodes, (d) => d.person.id);

    const enter = groups
      .enter()
      .append("g")
      .attr("class", "rl-card-group")
      .style("cursor", "grab")
      .on("click", (event: MouseEvent, d) => {
        event.stopPropagation();
        if (this.isJustDragged()) return;
        this.callbacks.onSelectPerson(d.person.id);
      })
      .on("dblclick", (event: MouseEvent, d) => {
        event.stopPropagation();
        if (this.isJustDragged()) return;
        this.callbacks.onSetFocalPerson(d.person.id);
      })
      .call(
        d3
          .drag<SVGGElement, LayoutNode>()
          .container(() => this.nodesG.node()!)
          .filter((event: MouseEvent) => {
            if (event.ctrlKey || event.button) return false;
            const target = event.target as Element | null;
            return !target?.closest?.(".rl-collapse-btn");
          })
          .subject((_event, d) => {
            const live = this.getLivePosition(d.person.id);
            return live ? { x: live.x, y: live.y } : { x: d.x, y: d.y };
          })
          .clickDistance(4)
          .on("start", (event, d) => this.handleDragStart(event, d))
          .on("drag", (event, d) => this.handleDrag(event, d))
          .on("end", (event, d) => this.handleDragEnd(event, d))
      );

    // Main card rect
    enter
      .append("rect")
      .attr("class", "rl-card-rect")
      .attr("x", -CARD_WIDTH / 2)
      .attr("y", -CARD_HEIGHT / 2)
      .attr("width", CARD_WIDTH)
      .attr("height", CARD_HEIGHT)
      .attr("rx", 10)
      .attr("ry", 10);

    // Subtle top accent stripe for focal/living/gender cue
    enter
      .append("rect")
      .attr("class", "rl-card-stripe")
      .attr("x", -CARD_WIDTH / 2)
      .attr("y", -CARD_HEIGHT / 2)
      .attr("width", 4)
      .attr("height", CARD_HEIGHT)
      .attr("rx", 2);

    // Seal / Avatar box
    enter
      .append("rect")
      .attr("class", "rl-seal-box")
      .attr("x", -CARD_WIDTH / 2 + 14)
      .attr("y", -22)
      .attr("width", 40)
      .attr("height", 40)
      .attr("rx", 8);

    enter
      .append("image")
      .attr("class", "rl-seal-avatar")
      .attr("x", -CARD_WIDTH / 2 + 14)
      .attr("y", -22)
      .attr("width", 40)
      .attr("height", 40)
      .attr("preserveAspectRatio", "xMidYMid slice")
      .attr("clip-path", "url(#rl-avatar-clip)")
      .style("display", "none");

    enter
      .append("text")
      .attr("class", "rl-seal-char font-serif-archival")
      .attr("x", -CARD_WIDTH / 2 + 34)
      .attr("y", -1)
      .attr("text-anchor", "middle")
      .attr("dominant-baseline", "central")
      .attr("font-size", 19)
      .attr("font-weight", 700);

    // Name text
    enter
      .append("text")
      .attr("class", "rl-name font-serif-archival")
      .attr("x", -CARD_WIDTH / 2 + 64)
      .attr("y", -13)
      .attr("font-size", 15.5)
      .attr("font-weight", 700)
      .attr("fill", "var(--ink-primary)");

    // Lifespan
    enter
      .append("text")
      .attr("class", "rl-life")
      .attr("x", -CARD_WIDTH / 2 + 64)
      .attr("y", 7)
      .attr("font-size", 11)
      .attr("fill", "var(--ink-muted)");

    // Generation + branch meta row
    enter
      .append("text")
      .attr("class", "rl-meta")
      .attr("x", -CARD_WIDTH / 2 + 64)
      .attr("y", 25)
      .attr("font-size", 10.5)
      .attr("font-weight", 500)
      .attr("fill", "var(--accent-indigo)");

    // Living/Deceased corner indicator
    enter
      .append("text")
      .attr("class", "rl-status-tag")
      .attr("x", CARD_WIDTH / 2 - 12)
      .attr("y", -CARD_HEIGHT / 2 + 16)
      .attr("text-anchor", "end")
      .attr("font-size", 9.5)
      .attr("font-weight", 600);

    // Collapse / Expand pill
    const collapseG = enter
      .append("g")
      .attr("class", "rl-collapse-btn")
      .attr("transform", `translate(0, ${CARD_HEIGHT / 2})`)
      .style("cursor", "pointer")
      .on("click", (event: MouseEvent, d) => {
        event.stopPropagation();
        this.callbacks.onToggleCollapse(d.person.id);
      });

    collapseG
      .append("rect")
      .attr("x", -14)
      .attr("y", -9)
      .attr("width", 28)
      .attr("height", 18)
      .attr("rx", 9)
      .attr("fill", "var(--bg-card)")
      .attr("stroke", "var(--border-strong)")
      .attr("stroke-width", 1);

    collapseG
      .append("text")
      .attr("class", "rl-collapse-text")
      .attr("text-anchor", "middle")
      .attr("dominant-baseline", "central")
      .attr("font-size", 9.5)
      .attr("font-weight", 600)
      .attr("fill", "var(--ink-secondary)");

    const merged = enter.merge(groups);

    merged
      .attr("transform", (d) => `translate(${d.x}, ${d.y})`)
      .style("opacity", (d) => {
        if (!hasActiveFilter) return 1;
        return matchesFilter(
          d.person.gender,
          d.person.branchName,
          d.person.isLiving,
          filters
        )
          ? 1
          : 0.24;
      });

    merged
      .select<SVGRectElement>("rect.rl-card-rect")
      .attr("fill", (d) =>
        d.person.isLiving ? "var(--bg-card)" : "var(--bg-elevated)"
      )
      .attr("stroke", (d) => {
        if (d.person.id === selectedPersonId) return "var(--accent-vermilion)";
        if (d.isFocal) return "var(--accent-vermilion)";
        return d.person.isLiving ? "var(--border-subtle)" : "var(--border-strong)";
      })
      .attr("stroke-width", (d) => {
        if (d.person.id === selectedPersonId) return 2.2;
        if (d.isFocal) return 1.8;
        return 1.1;
      })
      .style("filter", "drop-shadow(0 2px 6px rgba(31, 35, 40, 0.06))");

    merged
      .select<SVGRectElement>("rect.rl-card-stripe")
      .attr("fill", (d) => {
        if (d.isFocal) return "var(--accent-vermilion)";
        if (d.person.gender === "M") return "var(--accent-indigo)";
        if (d.person.gender === "F") return "var(--accent-gold)";
        return "var(--border-strong)";
      })
      .attr("opacity", (d) => (d.person.isLiving ? 0.92 : 0.45));

    merged
      .select<SVGRectElement>("rect.rl-seal-box")
      .attr("fill", (d) => {
        if (!d.person.isLiving) return "rgba(120,120,120,0.12)";
        if (d.person.gender === "F") return "var(--accent-vermilion-soft)";
        return "var(--accent-indigo-soft)";
      });

    merged
      .select<SVGTextElement>("text.rl-seal-char")
      .attr("fill", (d) => {
        if (!d.person.isLiving) return "var(--ink-secondary)";
        if (d.person.gender === "F") return "var(--accent-vermilion)";
        return "var(--accent-indigo)";
      })
      .text((d) => {
        const name = fullName(d.person);
        return (d.person.surname || name).slice(0, 1);
      });

    merged.each(function (d) {
      const group = d3.select(this);
      const url = d.person.avatarAssetHash
        ? avatarUrls[d.person.avatarAssetHash]
        : undefined;
      const img = group.select<SVGImageElement>("image.rl-seal-avatar");
      const currentHref = img.attr("href");
      if (url) {
        if (currentHref !== url) img.attr("href", url);
        img.style("display", "");
      } else {
        if (currentHref) img.attr("href", null);
        img.style("display", "none");
      }
      group
        .select<SVGTextElement>("text.rl-seal-char")
        .style("display", url ? "none" : "");
    });

    merged
      .select<SVGTextElement>("text.rl-name")
      .text((d) => {
        const n = fullName(d.person);
        return d.person.courtesyName ? `${n}` : n;
      });

    merged
      .select<SVGTextElement>("text.rl-life")
      .text((d) => formatLifespan(d.person));

    merged
      .select<SVGTextElement>("text.rl-meta")
      .text((d) => {
        const bits: string[] = [];
        if (d.person.generationNum !== null) {
          bits.push(
            d.person.generationChar
              ? `${d.person.generationNum}世·${d.person.generationChar}`
              : `第${d.person.generationNum}世`
          );
        }
        if (d.person.branchName) bits.push(d.person.branchName);
        return bits.join(" · ") || "未分房支";
      });

    merged
      .select<SVGTextElement>("text.rl-status-tag")
      .attr("fill", (d) =>
        d.isFocal
          ? "var(--accent-vermilion)"
          : d.person.isLiving
            ? "var(--accent-indigo)"
            : "var(--ink-muted)"
      )
      .text((d) => {
        if (d.isFocal) return "中心";
        return d.person.isLiving ? "" : "故";
      });

    merged
      .select<SVGGElement>("g.rl-collapse-btn")
      .style("display", (d) =>
        d.hasCollapsibleChildren && d.person.id !== selectedPersonId
          ? "inline"
          : "none"
      )
      .select("text.rl-collapse-text")
      .text((d) => (d.isCollapsed ? `+${d.hiddenDescendantCount || ""}` : "−"));

    groups.exit().remove();

    const self = this;
    merged.each(function (d) {
      self.cardEls.set(d.person.id, this as SVGGElement);
    });
  }

  private renderQuickOverlay(
    nodes: LayoutNode[],
    selectedPersonId: string | null
  ): void {
    const selectedNode = selectedPersonId
      ? nodes.find((n) => n.person.id === selectedPersonId) ?? null
      : null;

    this.overlayG.selectAll("*").remove();
    if (!selectedNode) return;

    const g = this.overlayG
      .append("g")
      .attr("class", "rl-overlay-anchor")
      .attr("transform", `translate(${selectedNode.x}, ${selectedNode.y})`);

    for (const spec of QUICK_BUTTONS) {
      const btn = g
        .append("g")
        .attr("class", "rl-quick-btn")
        .attr("transform", `translate(${spec.cx}, ${spec.cy})`)
        .on("click", (event: MouseEvent) => {
          event.stopPropagation();
          this.callbacks.onQuickAdd(selectedNode.person.id, spec.kind);
        });

      btn
        .append("rect")
        .attr("x", -spec.width / 2)
        .attr("y", -12)
        .attr("width", spec.width)
        .attr("height", 24)
        .attr("rx", 12)
        .attr("fill", "var(--bg-card)")
        .attr("stroke", "var(--accent-vermilion)")
        .attr("stroke-width", 1.15)
        .style("filter", "drop-shadow(0 2px 6px rgba(31,35,40,0.12))");

      btn
        .append("text")
        .attr("text-anchor", "middle")
        .attr("dominant-baseline", "central")
        .attr("font-size", 11)
        .attr("font-weight", 600)
        .attr("fill", "var(--accent-vermilion)")
        .text(spec.label);
    }
  }

  private isJustDragged(): boolean {
    return performance.now() - this.lastDragEndAt < 300;
  }

  private getLivePosition(personId: string): NodePoint | undefined {
    if (this.activeDrag && this.activeDrag.personId === personId) {
      return this.activeDrag.currentPos;
    }
    const eff = this.effectivePositions.get(personId);
    if (eff) return eff;
    const node = this.lastLayout?.nodes.find((n) => n.person.id === personId);
    return node ? { x: node.x, y: node.y } : undefined;
  }

  private handleDragStart(
    event: d3.D3DragEvent<SVGGElement, LayoutNode, NodePoint>,
    d: LayoutNode
  ): void {
    this.cancelResetAnimation(true);
    const src = event.sourceEvent as MouseEvent | undefined;
    const pos = this.getLivePosition(d.person.id) ?? { x: d.x, y: d.y };
    this.activeDrag = {
      personId: d.person.id,
      startClientX: src?.clientX ?? 0,
      startClientY: src?.clientY ?? 0,
      moved: false,
      currentPos: pos,
      pendingPos: null,
      rafId: null,
    };
  }

  private handleDrag(
    event: d3.D3DragEvent<SVGGElement, LayoutNode, NodePoint>,
    d: LayoutNode
  ): void {
    const drag = this.activeDrag;
    if (!drag || drag.personId !== d.person.id) return;
    const src = event.sourceEvent as MouseEvent | undefined;
    const dx = (src?.clientX ?? drag.startClientX) - drag.startClientX;
    const dy = (src?.clientY ?? drag.startClientY) - drag.startClientY;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) <= 4) return;
      drag.moved = true;
      this.overlayG.style("display", "none");
      const cardEl = this.cardEls.get(drag.personId);
      if (cardEl) cardEl.style.cursor = "grabbing";
    }

    const pos = { x: event.x, y: event.y };
    drag.currentPos = pos;
    drag.pendingPos = pos;
    if (drag.rafId === null) {
      drag.rafId = window.requestAnimationFrame(() => {
        const cur = this.activeDrag;
        if (!cur) return;
        cur.rafId = null;
        if (cur.pendingPos) {
          const p = cur.pendingPos;
          cur.pendingPos = null;
          this.applyLiveDragPosition(cur.personId, p);
        }
      });
    }
  }

  private handleDragEnd(
    _event: d3.D3DragEvent<SVGGElement, LayoutNode, NodePoint>,
    d: LayoutNode
  ): void {
    const drag = this.activeDrag;
    if (!drag || drag.personId !== d.person.id) return;
    this.activeDrag = null;
    if (drag.rafId !== null) {
      window.cancelAnimationFrame(drag.rafId);
      drag.rafId = null;
    }
    if (!drag.moved) {
      drag.pendingPos = null;
      return;
    }

    const finalPos = drag.pendingPos ?? drag.currentPos;
    drag.pendingPos = null;
    const cardEl = this.cardEls.get(drag.personId);
    if (cardEl) cardEl.style.cursor = "grab";
    this.applyLiveDragPosition(drag.personId, { x: finalPos.x, y: finalPos.y });
    this.overlayG.style("display", null);
    this.updateOverlayPosition(drag.personId, finalPos);
    this.lastDragEndAt = performance.now();
    this.callbacks.onMovePerson(drag.personId, {
      x: finalPos.x,
      y: finalPos.y,
    });
  }

  private applyLiveDragPosition(personId: string, pos: NodePoint): void {
    this.effectivePositions.set(personId, { x: pos.x, y: pos.y });
    const cardEl = this.cardEls.get(personId);
    if (cardEl) {
      cardEl.setAttribute("transform", `translate(${pos.x}, ${pos.y})`);
    }
    const manual = new Set(this.manualIds);
    manual.add(personId);
    this.recomputeGeometryForPersons([personId], manual);
  }

  private recomputeGeometryForPersons(
    personIds: string[],
    manualIds: ReadonlySet<string>
  ): void {
    const updater = this.layoutUpdater;
    if (!updater || personIds.length === 0) return;
    const affected = updater.getAffectedFamilyIds(personIds);
    if (affected.length === 0) return;
    const geom = updater.computeGeometry(
      affected,
      this.effectivePositions,
      manualIds
    );
    this.applyGeometryUpdate(geom);
  }

  private applyGeometryUpdate(geom: {
    unions: LayoutUnion[];
    edges: LayoutEdge[];
  }): void {
    for (const u of geom.unions) {
      const el = this.unionEls.get(u.familyId);
      if (!el) continue;
      el.setAttribute("cx", String(u.x));
      el.setAttribute("cy", String(u.y));
    }
    for (const e of geom.edges) {
      const els = this.edgeEls.get(e.id);
      if (!els) continue;
      els.path.setAttribute("d", e.path);
      const lx = e.labelX ?? 0;
      const ly = e.labelY ?? 0;
      els.badgeBg.setAttribute("cx", String(lx));
      els.badgeBg.setAttribute("cy", String(ly));
      els.badgeText.setAttribute("x", String(lx));
      els.badgeText.setAttribute("y", String(ly));
    }
  }

  private applyResetPositions(
    movedIds: string[],
    positions: Map<string, NodePoint>
  ): void {
    for (const [id, pos] of positions.entries()) {
      this.effectivePositions.set(id, { x: pos.x, y: pos.y });
      const cardEl = this.cardEls.get(id);
      if (cardEl) {
        cardEl.setAttribute("transform", `translate(${pos.x}, ${pos.y})`);
      }
    }
    if (this.selectedPersonId) {
      const selectedPos = positions.get(this.selectedPersonId);
      if (selectedPos) {
        this.updateOverlayPosition(this.selectedPersonId, selectedPos);
      }
    }
    // ponytail: keep adaptive Bézier routing active while cards are still mid-flight so lines never jump to bridge/inverted elbows before arriving at auto positions
    this.recomputeGeometryForPersons(movedIds, new Set(movedIds));
  }

  private updateOverlayPosition(personId: string, pos: NodePoint): void {
    if (this.selectedPersonId !== personId) return;
    const anchor = this.overlayG.select<SVGGElement>(
      "g.rl-overlay-anchor"
    );
    if (!anchor.empty()) {
      anchor.attr("transform", `translate(${pos.x}, ${pos.y})`);
    }
  }

  private computeTopologyKey(layout: LayoutResult): string {
    let key = layout.focalNodeId ?? "";
    for (const n of layout.nodes) key += `|n:${n.person.id}`;
    for (const e of layout.edges) key += `|e:${e.id}`;
    return key;
  }

  private cancelResetAnimation(flushCompletion = false): void {
    if (!this.resetState) return;
    const prev = this.resetState;
    this.resetState = null;
    prev.timer?.stop();
    if (flushCompletion) {
      prev.onComplete();
    }
  }

  public animateResetToAuto(onComplete: () => void): void {
    this.cancelResetAnimation();
    if (this.activeDrag) {
      if (this.activeDrag.rafId !== null) {
        window.cancelAnimationFrame(this.activeDrag.rafId);
      }
      this.activeDrag = null;
      this.overlayG.style("display", null);
    }

    const layout = this.lastLayout;
    const auto = layout?.autoPositions;
    if (!layout || !auto) {
      onComplete();
      return;
    }

    const movedIds: string[] = [];
    const startPositions = new Map<string, NodePoint>();
    for (const n of layout.nodes) {
      const id = n.person.id;
      if (!this.manualIds.has(id)) continue;
      const target = auto[id];
      if (!target) continue;
      const cur = this.effectivePositions.get(id) ?? { x: n.x, y: n.y };
      if (
        Math.abs(cur.x - target.x) < 0.01 &&
        Math.abs(cur.y - target.y) < 0.01
      ) {
        continue;
      }
      movedIds.push(id);
      startPositions.set(id, { x: cur.x, y: cur.y });
    }

    if (movedIds.length === 0 || movedIds.length > 150) {
      onComplete();
      return;
    }

    const currentPositions = new Map(startPositions);
    const topologyKey =
      this.topologyKey || this.computeTopologyKey(layout);
    const duration = 240;
    const resetState = {
      movedIds,
      startPositions,
      currentPositions,
      timer: null as d3.Timer | null,
      topologyKey,
      onComplete,
    };
    const timer = d3.timer((elapsed) => {
      if (this.resetState !== resetState) {
        resetState.timer?.stop();
        return;
      }
      const progress = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const positions = new Map<string, NodePoint>();
      for (const id of movedIds) {
        const start = startPositions.get(id)!;
        const target = auto[id]!;
        const pos = {
          x: start.x + (target.x - start.x) * eased,
          y: start.y + (target.y - start.y) * eased,
        };
        currentPositions.set(id, pos);
        positions.set(id, pos);
      }
      this.applyResetPositions(movedIds, positions);
      if (progress >= 1) {
        resetState.timer?.stop();
        this.resetState = null;
        onComplete();
      }
    });
    resetState.timer = timer;
    this.resetState = resetState;
  }

  public fitToView(animate = true): void {
    if (!this.lastLayout || this.lastLayout.nodes.length === 0) return;
    const { width, height } = this.svgEl.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;

    const b = this.lastLayout.bounds;
    const scale = Math.max(
      0.08,
      Math.min(1.15, Math.min(width / b.width, height / b.height) * 0.9)
    );
    const centerX = (b.minX + b.maxX) / 2;
    const centerY = (b.minY + b.maxY) / 2;
    const transform = d3.zoomIdentity
      .translate(width / 2 - centerX * scale, height / 2 - centerY * scale)
      .scale(scale);

    if (animate) {
      this.svg.transition().duration(320).call(this.zoom.transform, transform);
    } else {
      this.svg.call(this.zoom.transform, transform);
    }
  }

  public centerOnPerson(personId: string, scale = 1, animate = true): void {
    if (!this.lastLayout) return;
    const node = this.lastLayout.nodes.find((n) => n.person.id === personId);
    if (!node) return;
    const { width, height } = this.svgEl.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;

    const transform = d3.zoomIdentity
      .translate(width / 2 - node.x * scale, height / 2 - node.y * scale)
      .scale(scale);

    if (animate) {
      this.svg.transition().duration(300).call(this.zoom.transform, transform);
    } else {
      this.svg.call(this.zoom.transform, transform);
    }
  }

  public panToWorld(worldX: number, worldY: number): void {
    const { width, height } = this.svgEl.getBoundingClientRect();
    const cur = d3.zoomTransform(this.svgEl);
    const transform = d3.zoomIdentity
      .translate(width / 2 - worldX * cur.k, height / 2 - worldY * cur.k)
      .scale(cur.k);
    this.svg.call(this.zoom.transform, transform);
  }

  public zoomBy(factor: number): void {
    this.svg.transition().duration(200).call(this.zoom.scaleBy, factor);
  }

  public dispose(): void {
    this.cancelResetAnimation();
    if (this.activeDrag && this.activeDrag.rafId !== null) {
      window.cancelAnimationFrame(this.activeDrag.rafId);
    }
    this.activeDrag = null;
    this.svg.on(".zoom", null);
  }
}
