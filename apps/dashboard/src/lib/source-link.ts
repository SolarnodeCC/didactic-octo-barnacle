import { acceptedArxivId, acceptedDoi } from "@roi/models";

/** The public page of a publication: the DOI when it has one, otherwise arXiv (REQ-DASH-001 AC1). */
export function publicationSource(publication: {
  Doi: string | null;
  ArxivId: string | null;
}): { Url: string; Label: string } | null {
  const doi = acceptedDoi(publication.Doi);
  if (doi !== null) {
    return { Url: `https://doi.org/${doi}`, Label: `DOI ${doi}` };
  }
  const arxivId = acceptedArxivId(publication.ArxivId);
  if (arxivId !== null) {
    return {
      Url: `https://arxiv.org/abs/${arxivId}`,
      Label: `arXiv ${arxivId}`,
    };
  }
  return null;
}
