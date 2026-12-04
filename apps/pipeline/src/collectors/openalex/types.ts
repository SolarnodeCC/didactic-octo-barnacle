import { z } from "zod";

/**
 * The OpenAlex fields the mapper and the scope filter read (REQ-DATA-001). An OpenAlex
 * response is untrusted, so every work is parsed with this schema before any code reads
 * it (REQ-NFR-021 AC14). Fields are optional and may be null, as OpenAlex sends them;
 * unknown fields are dropped. Only `id` is required: without it a work cannot be stored.
 */
const OptionalText = z.string().nullish();

export const OpenAlexAuthorshipSchema = z.object({
  author_position: OptionalText,
  author: z
    .object({
      id: OptionalText,
      display_name: OptionalText,
      orcid: OptionalText,
    })
    .nullish(),
  institutions: z.array(z.object({ display_name: OptionalText })).nullish(),
});

export type OpenAlexAuthorship = z.infer<typeof OpenAlexAuthorshipSchema>;

export const OpenAlexTopicSchema = z.object({
  display_name: OptionalText,
  field: z.object({ display_name: OptionalText }).nullish(),
  subfield: z.object({ display_name: OptionalText }).nullish(),
});

export type OpenAlexTopic = z.infer<typeof OpenAlexTopicSchema>;

/** Token to the character positions where it appears (`abstract.ts`). */
export const AbstractInvertedIndexSchema = z.record(
  z.string(),
  z.array(z.number().int().nonnegative()),
);

export const OpenAlexWorkSchema = z.object({
  id: z.string().min(1),
  title: OptionalText,
  display_name: OptionalText,
  /** OpenAlex work type, for example `article` or `dataset` (ADR 0048). */
  type: OptionalText,
  publication_date: OptionalText,
  doi: OptionalText,
  ids: z
    .object({
      openalex: OptionalText,
      doi: OptionalText,
      doi_url: OptionalText,
      arxiv: OptionalText,
    })
    .nullish(),
  abstract_inverted_index: AbstractInvertedIndexSchema.nullish(),
  authorships: z.array(OpenAlexAuthorshipSchema).nullish(),
  topics: z.array(OpenAlexTopicSchema).nullish(),
  primary_topic: OpenAlexTopicSchema.nullish(),
  cited_by_count: z.number().int().nonnegative().nullish(),
  language: OptionalText,
  is_retracted: z.boolean().nullish(),
  open_access: z
    .object({
      is_oa: z.boolean().nullish(),
      oa_url: OptionalText,
      any_repository_has_fulltext: z.boolean().nullish(),
    })
    .nullish(),
  primary_location: z
    .object({
      license: OptionalText,
      pdf_url: OptionalText,
      landing_page_url: OptionalText,
    })
    .nullish(),
});

export type OpenAlexWork = z.infer<typeof OpenAlexWorkSchema>;

/**
 * The envelope of a page. `results` must be a list and the cursor a string or null;
 * otherwise the whole page is unreadable. Each item is checked on its own afterwards.
 */
export const OpenAlexPageResponseSchema = z.object({
  results: z.array(z.unknown()).nullish(),
  meta: z.object({ next_cursor: OptionalText }).nullish(),
});
