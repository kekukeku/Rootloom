import * as d3 from "d3";

import type { Gender } from "../../types/domain";
import type { FanLayoutResult, FanSector } from "../layout/fanLayout";
import { formatShortYear, fullName } from "../../lib/dateFormat";

export interface FanRendererCallbacks {
  onSelectPerson: (id: string) => void;
  onSetFocalPerson: (id: string) => void;
  onFillPlaceholder: (childPersonId: string, expectedGender: Gender) => void;
}

export class FanRenderer {
  private readonly svgEl: SVGSVGElement;
  private readonly svg: d3.Selection<SVGSVGElement, unknown, null, undefined>;
  private readonly rootG: d3.Selection<SVGGElement, unknown, null, undefined>;
  private readonly zoom: d3.ZoomBehavior<SVGSVGElement, unknown>;
  private readonly callbacks: FanRendererCallbacks;
  private lastLayout: FanLayoutResult | null = null;

  constructor(svgEl: SVGSVGElement, callbacks: FanRendererCallbacks) {
    this.svgEl = svgEl;
    this.callbacks = callbacks;
    this.svg = d3.select(svgEl);
    this.svg.selectAll("*").remove();

    this.rootG = this.svg.append("g").attr("class", "rl-fan-root");

    this.zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.25, 3])
      .on("zoom", (event: d3.D3ZoomEvent<SVGSVGElement, unknown>) => {
        this.rootG.attr("transform", event.transform.toString());
      });

    this.svg.call(this.zoom).on("dblclick.zoom", null);
  }

  public render(layout: FanLayoutResult, selectedPersonId: string | null): void {
    this.lastLayout = layout;
    this.rootG.selectAll("*").remove();

    if (!layout.focalPerson) return;

    const arcGen = d3
      .arc<FanSector>()
      .innerRadius((d) => d.innerRadius)
      .outerRadius((d) => d.outerRadius)
      .startAngle((d) => d.startAngle)
      .endAngle((d) => d.endAngle)
      .padAngle(0.008)
      .padRadius(140)
      .cornerRadius(4);

    // Draw sectors
    const sectorG = this.rootG
      .selectAll<SVGGElement, FanSector>("g.rl-fan-sector")
      .data(layout.sectors, (d) => String(d.ahnentafel))
      .enter()
      .append("g")
      .attr("class", "rl-fan-sector")
      .style("cursor", (d) =>
        d.person || d.childPersonId ? "pointer" : "default"
      )
      .on("click", (event: MouseEvent, d) => {
        event.stopPropagation();
        if (d.person) {
          this.callbacks.onSelectPerson(d.person.id);
        } else if (d.childPersonId) {
          this.callbacks.onFillPlaceholder(d.childPersonId, d.expectedGender);
        }
      })
      .on("dblclick", (event: MouseEvent, d) => {
        event.stopPropagation();
        if (d.person) {
          this.callbacks.onSetFocalPerson(d.person.id);
        }
      });

    sectorG
      .append("path")
      .attr("d", (d) => arcGen(d) ?? "")
      .attr("fill", (d) => {
        if (d.isPlaceholder) return "transparent";
        if (d.person?.id === selectedPersonId) return "var(--accent-vermilion-soft)";
        if (d.lineage === "paternal") {
          return d.generation % 2 === 1
            ? "var(--bg-card)"
            : "var(--accent-indigo-soft)";
        }
        return d.generation % 2 === 1
          ? "var(--bg-card)"
          : "var(--accent-vermilion-soft)";
      })
      .attr("stroke", (d) => {
        if (d.person?.id === selectedPersonId) return "var(--accent-vermilion)";
        if (d.isPlaceholder) return "var(--border-strong)";
        return d.lineage === "paternal"
          ? "var(--accent-indigo)"
          : "var(--accent-vermilion)";
      })
      .attr("stroke-width", (d) =>
        d.person?.id === selectedPersonId ? 2 : d.isPlaceholder ? 1 : 0.9
      )
      .attr("stroke-dasharray", (d) => (d.isPlaceholder ? "4,3" : null))
      .attr("opacity", (d) => (d.isPlaceholder ? 0.65 : 1));

    // Labels for filled sectors and direct placeholders
    sectorG.each((d, i, nodes) => {
      const midAngle = (d.startAngle + d.endAngle) / 2;
      const midRadius = (d.innerRadius + d.outerRadius) / 2;
      const arcSpan = (d.endAngle - d.startAngle) * midRadius;

      if (arcSpan < 18) return; // Avoid unreadable clutter on ultra-narrow outer wedges

      const g = d3.select(nodes[i]);
      const x = Math.sin(midAngle) * midRadius;
      const y = -Math.cos(midAngle) * midRadius;

      let deg = (midAngle * 180) / Math.PI;
      if (deg > 90 && deg < 270) deg += 180;
      else if (deg < -90 && deg > -270) deg += 180;

      const labelG = g
        .append("g")
        .attr("transform", `translate(${x}, ${y}) rotate(${deg})`)
        .style("pointer-events", "none");

      if (d.person) {
        const fontSize = d.generation <= 2 ? 12.5 : d.generation <= 4 ? 10.5 : 9;
        labelG
          .append("text")
          .attr("class", "font-serif-archival")
          .attr("text-anchor", "middle")
          .attr("dominant-baseline", "central")
          .attr("y", arcSpan > 36 && d.generation <= 4 ? -5 : 0)
          .attr("font-size", fontSize)
          .attr("font-weight", 600)
          .attr("fill", "var(--ink-primary)")
          .text(fullName(d.person));

        if (arcSpan > 36 && d.generation <= 4) {
          const b = formatShortYear(d.person.birthDate);
          const dd = formatShortYear(d.person.deathDate);
          const span = b || dd ? `${b ?? "?"}–${dd ?? (d.person.isLiving ? "" : "?")}` : "";
          if (span) {
            labelG
              .append("text")
              .attr("text-anchor", "middle")
              .attr("dominant-baseline", "central")
              .attr("y", 9)
              .attr("font-size", 8.5)
              .attr("fill", "var(--ink-muted)")
              .text(span);
          }
        }
      } else if (d.childPersonId && arcSpan > 28) {
        labelG
          .append("text")
          .attr("text-anchor", "middle")
          .attr("dominant-baseline", "central")
          .attr("font-size", d.generation <= 3 ? 10 : 8.5)
          .attr("fill", "var(--ink-muted)")
          .text(d.expectedGender === "M" ? "+ 补录父" : "+ 补录母");
      }
    });

    // Center focal medallion
    const centerG = this.rootG
      .append("g")
      .attr("class", "rl-fan-center")
      .style("cursor", "pointer")
      .on("click", (event: MouseEvent) => {
        event.stopPropagation();
        this.callbacks.onSelectPerson(layout.focalPerson!.id);
      });

    centerG
      .append("circle")
      .attr("r", 54)
      .attr("fill", "var(--accent-vermilion)")
      .attr("stroke", "var(--bg-card)")
      .attr("stroke-width", 2.5);

    centerG
      .append("text")
      .attr("class", "font-serif-archival")
      .attr("text-anchor", "middle")
      .attr("dominant-baseline", "central")
      .attr("y", -6)
      .attr("font-size", 16)
      .attr("font-weight", 700)
      .attr("fill", "#FAF8F5")
      .text(fullName(layout.focalPerson));

    const focalGen = layout.focalPerson.generationNum;
    centerG
      .append("text")
      .attr("text-anchor", "middle")
      .attr("dominant-baseline", "central")
      .attr("y", 14)
      .attr("font-size", 10)
      .attr("fill", "rgba(250,248,245,0.86)")
      .text(
        focalGen !== null
          ? `第${focalGen}世${layout.focalPerson.generationChar ? `·${layout.focalPerson.generationChar}` : ""}`
          : "中心焦点"
      );
  }

  public fitToView(animate = true): void {
    if (!this.lastLayout) return;
    const { width, height } = this.svgEl.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;

    const r = this.lastLayout.outerRadius + 40;
    const scale = Math.max(0.35, Math.min(1.15, Math.min(width / (r * 2), height / (r * 1.45))));
    const tx = width / 2;
    const ty = height * 0.68;
    const transform = d3.zoomIdentity.translate(tx, ty).scale(scale);

    if (animate) {
      this.svg.transition().duration(300).call(this.zoom.transform, transform);
    } else {
      this.svg.call(this.zoom.transform, transform);
    }
  }

  public dispose(): void {
    this.svg.on(".zoom", null);
  }
}
