import { describe, expect, it } from "vitest";
import { publicationSource } from "./source-link";

describe("REQ-DASH-001: source link", () => {
  it("REQ-DASH-001 AC1: prefers the DOI and falls back to arXiv", () => {
    expect(publicationSource({ Doi: "10.0000/example", ArxivId: "2401.12345" })).toEqual({
      Url: "https://doi.org/10.0000/example",
      Label: "DOI 10.0000/example",
    });
    expect(publicationSource({ Doi: null, ArxivId: "2401.12345" })).toEqual({
      Url: "https://arxiv.org/abs/2401.12345",
      Label: "arXiv 2401.12345",
    });
    expect(publicationSource({ Doi: null, ArxivId: null })).toBeNull();
  });

  it("REQ-DASH-001: does not link a DOI or arXiv id that is not an identifier", () => {
    expect(publicationSource({ Doi: '10.1000/x"><script>', ArxivId: null })).toBeNull();
    expect(publicationSource({ Doi: null, ArxivId: "not-an-id" })).toBeNull();
  });
});
