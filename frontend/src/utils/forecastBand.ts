import type {
  ISeriesPrimitive,
  ISeriesPrimitivePaneRenderer,
  SeriesAttachedParameter,
  Time,
} from "lightweight-charts";
import { ForecastPoint } from "../types/trading";

/** 예상 상단~하단 사이를 반투명하게 채우는 차트 프리미티브 */
export class ForecastBand implements ISeriesPrimitive<Time> {
  private attachedTo: SeriesAttachedParameter<Time> | null = null;
  private points: ForecastPoint[] = [];

  private readonly renderer: ISeriesPrimitivePaneRenderer = {
    draw: (target) => {
      const host = this.attachedTo;
      if (!host || this.points.length < 2) return;
      const toXY = (time: number, price: number) => ({
        x: host.chart.timeScale().timeToCoordinate(time as Time),
        y: host.series.priceToCoordinate(price),
      });
      const outline = [
        ...this.points.map((p) => toXY(p.time, p.upper)),
        ...[...this.points].reverse().map((p) => toXY(p.time, p.lower)),
      ];
      target.useMediaCoordinateSpace(({ context }) => {
        context.beginPath();
        let started = false;
        for (const { x, y } of outline) {
          if (x === null || y === null) continue;
          if (started) context.lineTo(x, y);
          else context.moveTo(x, y);
          started = true;
        }
        context.closePath();
        context.fillStyle = "rgba(139, 92, 246, 0.2)";
        context.fill();
      });
    },
  };

  private readonly views = [
    { zOrder: () => "bottom" as const, renderer: () => this.renderer },
  ];

  attached(param: SeriesAttachedParameter<Time>): void {
    this.attachedTo = param;
  }

  detached(): void {
    this.attachedTo = null;
  }

  paneViews() {
    return this.views;
  }

  setPoints(points: ForecastPoint[]): void {
    this.points = points;
    this.attachedTo?.requestUpdate();
  }
}
