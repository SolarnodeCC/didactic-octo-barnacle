import { PRICE_TABLE, type CallModelDeps } from "@roi/models";
import {
  MAX_TOP_K,
  searchPublications,
  type IndexEntry,
  type VectorIndex,
} from "@roi/vector-store";

import { type SqlDatabase } from "../sql.js";
import { apiUsageStore } from "./search-usage.js";
import { type SearchPort } from "./search.js";

/**
 * Search in the Workers runtime (REQ-API-006, ADR 0157): the query is embedded through the
 * environment's AI Gateway with the model of the current index of the registry, and the index
 * bound as `PUBLICATION_VECTORS` is queried, among publications with an opportunity only (ADR 0198). Each attempt is recorded under the day's budget as a
 * `processing` call of the run `api-search-<day>`, which names no run row: search is not a run.
 */

export type SearchPortDeps = {
  Db: SqlDatabase;
  Ai: CallModelDeps["Ai"];
  /** The binding the registry names `PUBLICATION_VECTORS`. */
  Index: VectorIndex;
  /** `roi-<env>` (REQ-NFR-003). */
  GatewayId: string;
  Now: () => Date;
  NewId: () => string;
  Sleep: (ms: number) => Promise<void>;
};

/** Attempts per search embedding, provider errors included. */
const SEARCH_MAX_ATTEMPTS = 2;

type IndexRow = {
  id: string;
  binding: string;
  vectorize_name: string;
  model_name: string;
  model_version: string;
  dimensions: number;
  metric: IndexEntry["Metric"];
};

export function createSearchPort(deps: SearchPortDeps): SearchPort {
  return async (query) => {
    const row = await deps.Db.prepare(
      `SELECT id, binding, vectorize_name, model_name, model_version, dimensions, metric
       FROM embedding_index WHERE current = 1`,
    ).first<IndexRow>();
    // Search reads only the current index, and only through its own binding.
    if (row === null || row.binding !== "PUBLICATION_VECTORS") {
      return { Ok: false, Reason: "provider-error" };
    }
    const entry: IndexEntry = {
      Id: row.id,
      Binding: row.binding,
      VectorizeName: row.vectorize_name,
      ModelName: row.model_name,
      ModelVersion: row.model_version,
      Dimensions: row.dimensions,
      Metric: row.metric,
      Current: true,
    };
    return searchPublications(
      {
        Call: {
          Ai: deps.Ai,
          GatewayId: deps.GatewayId,
          Usage: apiUsageStore(deps.Db),
          Prices: PRICE_TABLE,
          MaxAttempts: SEARCH_MAX_ATTEMPTS,
          NewId: deps.NewId,
          Now: deps.Now,
          Sleep: deps.Sleep,
        },
        Current: { Entry: entry, Index: deps.Index },
        RunId: `api-search-${deps.Now().toISOString().slice(0, 10)}`,
        RunKind: "processing",
      },
      query,
      { topK: MAX_TOP_K, withOpportunity: true },
    );
  };
}
