import {
  type MatrixPoint,
  type MatrixQuadrant,
  type MatrixResponse,
  type ScoreBand,
} from "@roi/models";
import { ScoreBadge } from "./primitives";

/**
 * The priority matrix (REQ-DASH-010, ADR 0162): Technical Feasibility on the x axis and Market
 * Potential on the y axis, two threshold lines, four named quadrants with their counts, and the
 * same points in a table as the accessible alternative. Server-rendered SVG: no script, and no
 * model call. Each point is a link to the detail; hover and focus show its values.
 */

const WIDTH = 520;
/** The strip above the plot where a hovered or focused point shows its values. */
const STRIP = 48;
const LEFT = 64;
const TOP = STRIP + 12;
const PLOT = 432;
const BOTTOM = TOP + PLOT;
const HEIGHT = BOTTOM + 44;

function x(value: number): number {
  return LEFT + (value / 100) * PLOT;
}

function y(value: number): number {
  return BOTTOM - (value / 100) * PLOT;
}

const BAND_FILL: Readonly<Record<ScoreBand, string>> = {
  Low: "fill-band-low",
  Medium: "fill-band-medium",
  High: "fill-band-high",
  Exceptional: "fill-band-exceptional",
};

/** A marker whose shape names the band, so the band does not rest on color (REQ-DASH-006). */
function Marker({ band, cx, cy }: { band: ScoreBand; cx: number; cy: number }) {
  const fill = `${BAND_FILL[band]} stroke-white`;
  switch (band) {
    case "Low":
      return <circle cx={cx} cy={cy} r={6} className={fill} />;
    case "Medium":
      return <rect x={cx - 5.5} y={cy - 5.5} width={11} height={11} className={fill} />;
    case "High":
      return (
        <polygon
          points={`${cx},${cy - 7} ${cx + 7},${cy + 6} ${cx - 7},${cy + 6}`}
          className={fill}
        />
      );
    case "Exceptional":
      return (
        <polygon
          points={`${cx},${cy - 8} ${cx + 8},${cy} ${cx},${cy + 8} ${cx - 8},${cy}`}
          className={fill}
        />
      );
  }
}

function name(point: MatrixPoint): string {
  return point.StartupName ?? point.Title;
}

function short(text: string): string {
  return text.length > 70 ? `${text.slice(0, 69)}…` : text;
}

function describe(point: MatrixPoint, quadrant: string): string {
  return `${name(point)}: score ${point.Score} ${point.Band}, Market Potential ${point.MarketPotential}, Technical Feasibility ${point.TechnicalFeasibility}, ${quadrant}`;
}

/** Where the name of each quadrant sits: in its outer corner. */
const CORNER: Readonly<Record<MatrixQuadrant, { X: number; Y: number; Anchor: "start" | "end" }>> =
  {
    "pursue-now": { X: LEFT + PLOT - 8, Y: TOP + 18, Anchor: "end" },
    "needs-technology": { X: LEFT + 8, Y: TOP + 18, Anchor: "start" },
    "quick-win": { X: LEFT + PLOT - 8, Y: BOTTOM - 10, Anchor: "end" },
    monitor: { X: LEFT + 8, Y: BOTTOM - 10, Anchor: "start" },
  };

function Point({ point, quadrant }: { point: MatrixPoint; quadrant: string }) {
  const cx = x(point.TechnicalFeasibility);
  const cy = y(point.MarketPotential);
  return (
    <a
      href={`/opportunities/${encodeURIComponent(point.Id)}`}
      aria-label={describe(point, quadrant)}
      className="group"
    >
      <title>{describe(point, quadrant)}</title>
      <Marker band={point.Band} cx={cx} cy={cy} />
      <circle
        cx={cx}
        cy={cy}
        r={12}
        className="fill-none stroke-ink opacity-0 group-hover:opacity-100 group-focus:opacity-100"
        strokeWidth={2.5}
      />
      {/* The values sit in the strip above the plot, where no point can cover them. */}
      <g className="hidden group-hover:block group-focus:block" aria-hidden="true">
        <rect x={0} y={0} width={WIDTH} height={STRIP} className="fill-white" />
        <text x={8} y={18} className="fill-ink text-sm font-semibold">
          {short(name(point))}
        </text>
        <text x={8} y={38} className="fill-muted text-xs">
          {`Score ${point.Score} ${point.Band} · Market Potential ${point.MarketPotential} · Technical Feasibility ${point.TechnicalFeasibility} · ${quadrant}`}
        </text>
      </g>
    </a>
  );
}

export function PriorityMatrix({ matrix }: { matrix: MatrixResponse }) {
  const { Config: config } = matrix;
  const count = (quadrant: MatrixQuadrant) =>
    matrix.Quadrants.find((entry) => entry.Quadrant === quadrant)?.Count ?? 0;
  return (
    <figure className="space-y-3">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="group"
        aria-label={`Priority matrix: Technical Feasibility across, Market Potential up, thresholds ${config.TechnicalFeasibility} and ${config.MarketPotential}`}
        className="w-full max-w-2xl rounded border border-line bg-white"
      >
        <text x={8} y={28} className="fill-muted text-xs" aria-hidden="true">
          Point at or tab to an opportunity to see its values.
        </text>
        <rect x={LEFT} y={TOP} width={PLOT} height={PLOT} className="fill-none stroke-line" />
        <line
          x1={x(config.TechnicalFeasibility)}
          x2={x(config.TechnicalFeasibility)}
          y1={TOP}
          y2={BOTTOM}
          className="stroke-muted"
          strokeDasharray="6 4"
        />
        <line
          x1={LEFT}
          x2={LEFT + PLOT}
          y1={y(config.MarketPotential)}
          y2={y(config.MarketPotential)}
          className="stroke-muted"
          strokeDasharray="6 4"
        />
        {/* Before the points, so a point is never hidden by a quadrant name. */}
        {matrix.Quadrants.map(({ Quadrant: quadrant }) => (
          <text
            key={quadrant}
            x={CORNER[quadrant].X}
            y={CORNER[quadrant].Y}
            textAnchor={CORNER[quadrant].Anchor}
            className="fill-ink stroke-white text-sm font-semibold [paint-order:stroke]"
            strokeWidth={4}
            aria-hidden="true"
          >
            {`${config.Names[quadrant]} (${count(quadrant)})`}
          </text>
        ))}
        {[0, 50, 100].map((tick) => (
          <g key={tick} aria-hidden="true" className="fill-muted text-xs">
            <text x={x(tick)} y={BOTTOM + 16} textAnchor="middle">
              {tick}
            </text>
            <text x={LEFT - 8} y={y(tick) + 4} textAnchor="end">
              {tick}
            </text>
          </g>
        ))}
        <text
          x={LEFT + PLOT / 2}
          y={HEIGHT - 8}
          textAnchor="middle"
          className="fill-ink text-sm"
          aria-hidden="true"
        >
          Technical Feasibility
        </text>
        <text
          x={16}
          y={TOP + PLOT / 2}
          textAnchor="middle"
          transform={`rotate(-90 16 ${TOP + PLOT / 2})`}
          className="fill-ink text-sm"
          aria-hidden="true"
        >
          Market Potential
        </text>
        {matrix.Points.map((point) => (
          <Point key={point.Id} point={point} quadrant={config.Names[point.Quadrant]} />
        ))}
      </svg>
      <figcaption className="text-sm text-muted">
        Thresholds in use: Market Potential {config.MarketPotential}, Technical Feasibility{" "}
        {config.TechnicalFeasibility}. A value equal to a threshold counts as high. Shapes: circle
        Low, square Medium, triangle High, diamond Exceptional.
      </figcaption>
    </figure>
  );
}

/** The same points with their quadrant: the accessible alternative to the chart (AC5). */
export function MatrixTable({ matrix }: { matrix: MatrixResponse }) {
  return (
    <div className="overflow-x-auto" role="region" aria-labelledby="matrix-table" tabIndex={0}>
      <table className="w-full border-collapse text-left">
        <caption id="matrix-table" className="mb-2 text-left font-semibold">
          The plotted opportunities with their quadrant
        </caption>
        <thead>
          <tr className="border-b border-line">
            <th scope="col" className="py-2 pr-4">
              Opportunity
            </th>
            <th scope="col" className="py-2 pr-4">
              Score
            </th>
            <th scope="col" className="py-2 pr-4">
              Market Potential
            </th>
            <th scope="col" className="py-2 pr-4">
              Technical Feasibility
            </th>
            <th scope="col" className="py-2">
              Quadrant
            </th>
          </tr>
        </thead>
        <tbody>
          {matrix.Points.map((point) => (
            <tr key={point.Id} className="border-b border-line align-top">
              <td className="break-anywhere py-2 pr-4">
                <a
                  href={`/opportunities/${encodeURIComponent(point.Id)}`}
                  className="text-accent underline underline-offset-2"
                >
                  {name(point)}
                </a>
              </td>
              <td className="py-2 pr-4">
                <ScoreBadge band={point.Band} score={point.Score} />
              </td>
              <td className="py-2 pr-4">{point.MarketPotential}</td>
              <td className="py-2 pr-4">{point.TechnicalFeasibility}</td>
              <td className="py-2">{matrix.Config.Names[point.Quadrant]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
