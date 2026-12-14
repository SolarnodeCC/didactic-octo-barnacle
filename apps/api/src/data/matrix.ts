import {
  LIST_PAGE_SIZE_DEFAULT,
  MATRIX_CONFIG,
  MATRIX_MAX_POINTS,
  MATRIX_QUADRANTS,
  type MatrixQuery,
  type MatrixResponse,
  quadrantOf,
} from "@roi/models";

import { listItems } from "./list.js";
import { type OrgScope } from "../auth/scoped.js";

/**
 * `GET /api/v1/matrix` (REQ-DASH-010, ADR 0162): the complete opportunities that match the list
 * filters, ranked as the list, each placed by the Market Potential and Technical Feasibility of
 * its current score. Hidden and incomplete opportunities are never placed (AC6). The answer
 * carries the thresholds and names in use and the count per quadrant over all points it holds.
 */
export async function matrix(scope: OrgScope, query: MatrixQuery): Promise<MatrixResponse> {
  const rows = await listItems(
    scope,
    { ...query, limit: LIST_PAGE_SIZE_DEFAULT },
    null,
    MATRIX_MAX_POINTS + 1,
  );
  const points = rows.slice(0, MATRIX_MAX_POINTS).map((item) => ({
    Id: item.Id,
    Title: item.Title,
    StartupName: item.StartupName,
    Score: item.Score,
    Band: item.Band,
    MarketPotential: item.Categories.MarketPotential,
    TechnicalFeasibility: item.Categories.TechnicalFeasibility,
    Quadrant: quadrantOf(item.Categories.MarketPotential, item.Categories.TechnicalFeasibility),
  }));
  return {
    Config: MATRIX_CONFIG,
    Quadrants: MATRIX_QUADRANTS.map((quadrant) => ({
      Quadrant: quadrant,
      Count: points.filter((point) => point.Quadrant === quadrant).length,
    })),
    Points: points,
    Truncated: rows.length > MATRIX_MAX_POINTS,
  };
}
