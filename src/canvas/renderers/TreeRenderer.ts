import * as d3 from "d3";

import type { QuickRelationKind } from "../../types/domain";
import type {
  FilterState,
  LayoutEdge,
  LayoutNode,
  LayoutResult,
  LayoutUnion,
  ViewportTransform,
} from "../../types/graph";
import { formatLifespan, fullName } from "../../lib/dateFormat";
import { matchesFilter } from "../../store/useGenealogyStore";
import { CARD_HEIGHT, CARD_WIDTH } from "../layout/dagLayout";

export interface TreeRendererCallbacks {
  onSelectPerson: (id: string | null) => void;
  onSetFocalPerson: (id: string) => void;
  onQuickAdd: (personId: string, kind: QuickRelationKind) => void;
  onToggleCollapse: (personId: string) => void;
  onViewportChange: (transform: ViewportTransform) => void;
}

export interface TreeRenderState {
  layout: LayoutResult;
  selectedPersonId: string | null;
  filters: FilterState;
  hasActiveFilter: boolean;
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
  private rafPending = false;
  private pendingTransform: ViewportTransform = { x: 0, y: 0, k: 1 };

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
      .scaleExtent([0.14, 2.5])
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
    this.lastLayout = state.layout;
    this.renderEdges(state.layout.edges);
    this.renderUnions(state.layout.unions);
    this.renderNodes(state.layout.nodes, state.selectedPersonId, state.filters, state.hasActiveFilter);
    this.renderQuickOverlay(state.layout.nodes, state.selectedPersonId);
  }

  private renderEdges(edges: LayoutEdge[]): void {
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
  }

  private renderUnions(unions: LayoutUnion[]): void {
    const dots = this.unionsG
      .selectAll<SVGCircleElement, LayoutUnion>("circle.rl-union-dot")
      .data(unions, (d) => d.familyId);

    dots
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
  }

  private renderNodes(
    nodes: LayoutNode[],
    selectedPersonId: string | null,
    filters: FilterState,
    hasActiveFilter: boolean
  ): void {
    const groups = this.nodesG
      .selectAll<SVGGElement, LayoutNode>("g.rl-card-group")
      .data(nodes, (d) => d.person.id);

    const enter = groups
      .enter()
      .append("g")
      .attr("class", "rl-card-group")
      .on("click", (event: MouseEvent, d) => {
        event.stopPropagation();
        this.callbacks.onSelectPerson(d.person.id);
      })
      .on("dblclick", (event: MouseEvent, d) => {
        event.stopPropagation();
        this.callbacks.onSetFocalPerson(d.person.id);
      });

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

  public fitToView(animate = true): void {
    if (!this.lastLayout || this.lastLayout.nodes.length === 0) return;
    const { width, height } = this.svgEl.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;

    const b = this.lastLayout.bounds;
    const scale = Math.max(
      0.2,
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
    this.svg.on(".zoom", null);
  }
}
