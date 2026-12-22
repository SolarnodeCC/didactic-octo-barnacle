/** The public page of a publication: the DOI when it has one, otherwise arXiv (REQ-DASH-001 AC1). */
export function publicationSource(publication: {
  Doi: string | null;
  ArxivId: string | null;
}): { Url: string; Label: string } | null {
  if (publication.Doi !== null && publication.Doi !== "") {
    return { Url: `https://doi.org/${publication.Doi}`, Label: `DOI ${publication.Doi}` };
  }
  if (publication.ArxivId !== null && publication.ArxivId !== "") {
    return {
      Url: `https://arxiv.org/abs/${publication.ArxivId}`,
      Label: `arXiv ${publication.ArxivId}`,
    };
  }
  return null;
}
