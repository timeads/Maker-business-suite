import { SUBSCRIBER_STATUSES, type SubscriberStatus } from "./audience";
import { searchWords } from "./csv";

/** People shown on one page of Your list. */
export const LIST_PAGE_SIZE = 50;

/** What Your list's address bar holds: the search, the filters and the page. */
export type ListQuery = {
  q: string | null;
  status: SubscriberStatus | null;
  tag: string | null;
  page: number;
};

type Raw = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Reads the address bar; anything odd is dropped rather than refused. */
export function parseListQuery(raw: Raw): ListQuery {
  const status = one(raw.status);
  const tag = (one(raw.tag) ?? "").trim().toLowerCase().slice(0, 40);
  const page = Number.parseInt(one(raw.page) ?? "1", 10);
  return {
    q: searchWords(one(raw.q)),
    status: SUBSCRIBER_STATUSES.includes(status as SubscriberStatus)
      ? (status as SubscriberStatus)
      : null,
    tag: tag || null,
    page: Number.isFinite(page) && page >= 1 ? Math.min(page, 10_000) : 1,
  };
}

/** The address for the list with some of the query changed. A new filter starts at page 1. */
export function listHref(base: string, query: ListQuery, change: Partial<ListQuery>): string {
  const next = { ...query, ...("page" in change ? {} : { page: 1 }), ...change };
  const params = new URLSearchParams();
  if (next.q) params.set("q", next.q);
  if (next.status) params.set("status", next.status);
  if (next.tag) params.set("tag", next.tag);
  if (next.page > 1) params.set("page", String(next.page));
  const text = params.toString();
  return text ? `${base}?${text}` : base;
}

/** The rows a page covers, for a database range (both ends included). */
export function pageRange(page: number, size = LIST_PAGE_SIZE): [number, number] {
  const from = (Math.max(1, page) - 1) * size;
  return [from, from + size - 1];
}
