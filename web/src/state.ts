import type { SearchFilterParams } from "./api";

export type SearchState = SearchFilterParams;

export type Route =
  | { view: "search"; search: SearchState }
  | { view: "records"; search: SearchState; sortBy: string; sortDir: "asc" | "desc" }
  | { view: "insights" }
  | { view: "company"; slug: string; cin: string; backQuery: string };

function parseCsvList(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseOptionalInt(raw: string | null): number | null {
  if (!raw || !raw.trim()) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

function parseSearchParams(params: URLSearchParams): SearchState {
  const rawPage = Number(params.get("page") || "1");
  const states = parseCsvList(params.get("states"));
  const singleState = params.get("state");
  if (singleState && !states.includes(singleState)) states.push(singleState);

  const statuses = parseCsvList(params.get("statuses"));
  const singleStatus = params.get("status");
  if (singleStatus && !statuses.includes(singleStatus)) statuses.push(singleStatus);

  return {
    q: params.get("q") || "",
    states,
    statuses,
    industry: params.get("industry") || "",
    date_from: params.get("date_from") || "",
    date_to: params.get("date_to") || "",
    cap_min: parseOptionalInt(params.get("cap_min")),
    cap_max: parseOptionalInt(params.get("cap_max")),
    page: Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1,
  };
}

export function parseRoute(pathname: string, searchStr: string): Route {
  const companyMatch = pathname.match(/^\/company\/([^/]+)\/([^/]+)\/?$/);
  if (companyMatch) {
    return {
      view: "company",
      slug: decodeURIComponent(companyMatch[1]),
      cin: decodeURIComponent(companyMatch[2]).toUpperCase(),
      backQuery: searchStr,
    };
  }

  const params = new URLSearchParams(searchStr);

  if (pathname === "/records" || pathname === "/records/") {
    const sortDir = params.get("sort_dir") === "desc" ? "desc" : "asc";
    return {
      view: "records",
      search: parseSearchParams(params),
      sortBy: params.get("sort_by") || "name",
      sortDir,
    };
  }

  if (pathname === "/insights" || pathname === "/insights/") {
    return { view: "insights" };
  }

  return {
    view: "search",
    search: parseSearchParams(params),
  };
}

export function buildSearchQuery(state: Partial<SearchState>): string {
  const params = new URLSearchParams();
  if (state.q && state.q.trim()) params.set("q", state.q.trim());
  if (state.states && state.states.length > 0) params.set("states", state.states.join(","));
  if (state.statuses && state.statuses.length > 0) params.set("statuses", state.statuses.join(","));
  if (state.industry) params.set("industry", state.industry);
  if (state.date_from) params.set("date_from", state.date_from);
  if (state.date_to) params.set("date_to", state.date_to);
  if (state.cap_min !== null && state.cap_min !== undefined) {
    params.set("cap_min", String(state.cap_min));
  }
  if (state.cap_max !== null && state.cap_max !== undefined) {
    params.set("cap_max", String(state.cap_max));
  }
  if (state.page && state.page > 1) params.set("page", String(state.page));
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function buildSearchUrl(state: Partial<SearchState>): string {
  return `/${buildSearchQuery(state)}`;
}

export function buildRecordsUrl(
  state: Partial<SearchState>,
  sortBy: string,
  sortDir: "asc" | "desc",
): string {
  const qs = new URLSearchParams(buildSearchQuery({ ...state, page: 1 }).replace(/^\?/, ""));
  if (sortBy && sortBy !== "name") qs.set("sort_by", sortBy);
  if (sortDir === "desc") qs.set("sort_dir", "desc");
  const str = qs.toString();
  return str ? `/records?${str}` : "/records";
}

export function buildCompanyUrl(
  slug: string,
  cin: string,
  backSearch?: Partial<SearchState>,
): string {
  const base = `/company/${encodeURIComponent(slug)}/${encodeURIComponent(cin)}`;
  if (!backSearch) return base;
  return `${base}${buildSearchQuery(backSearch)}`;
}
