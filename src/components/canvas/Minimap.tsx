import type { LayoutResult, ViewportTransform } from "../../types/graph";
import { CARD_HEIGHT, CARD_WIDTH } from "../../canvas/layout/dagLayout";

interface MinimapProps {
  layout: LayoutResult;
  viewport: ViewportTransform;
  containerWidth: number;
  containerHeight: number;
  onPanTo: (worldX: number, worldY: number) => void;
}

const MAP_W = 168;
const MAP_H = 104;

export function Minimap({
  layout,
  viewport,
  containerWidth,
  containerHeight,
  onPanTo,
}: MinimapProps) {
  const b = layout.bounds;
  if (b.width <= 0 || b.height <= 0) return null;

  const scale = Math.min(MAP_W / b.width, MAP_H / b.height) * 0.88;
  const offsetX = (MAP_W - b.width * scale) / 2 - b.minX * scale;
  const offsetY = (MAP_H - b.height * scale) / 2 - b.minY * scale;

  const toMapX = (wx: number) => wx * scale + offsetX;
  const toMapY = (wy: number) => wy * scale + offsetY;

  // Viewport rectangle in world coordinates
  const vx = -viewport.x / viewport.k;
  const vy = -viewport.y / viewport.k;
  const vw = containerWidth / viewport.k;
  const vh = containerHeight / viewport.k;

  const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const wx = (mx - offsetX) / scale;
    const wy = (my - offsetY) / scale;
    onPanTo(wx, wy);
  };

  return (
    <div className="pointer-events-auto absolute bottom-5 right-5 z-20 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]/92 p-1 shadow-[var(--shadow-float)] backdrop-blur-sm">
      <svg
        width={MAP_W}
        height={MAP_H}
        onClick={handleClick}
        className="block cursor-crosshair rounded-lg bg-[var(--bg-elevated)]/60"
        aria-label="迷你地图"
      >
        {layout.nodes.map((n) => (
          <rect
            key={n.person.id}
            x={toMapX(n.x - CARD_WIDTH / 2)}
            y={toMapY(n.y - CARD_HEIGHT / 2)}
            width={Math.max(3, CARD_WIDTH * scale)}
            height={Math.max(2, CARD_HEIGHT * scale)}
            rx={1.5}
            fill={n.isFocal ? "var(--accent-vermilion)" : "var(--accent-indigo)"}
            opacity={n.isFocal ? 0.95 : 0.45}
          />
        ))}
        <rect
          x={toMapX(vx)}
          y={toMapY(vy)}
          width={Math.max(8, vw * scale)}
          height={Math.max(6, vh * scale)}
          fill="var(--accent-vermilion-soft)"
          stroke="var(--accent-vermilion)"
          strokeWidth={1.2}
          rx={2}
        />
      </svg>
    </div>
  );
}
