export interface DatasetBounds {
  min_date: string;
  max_date: string;
  min_capital: number;
  max_capital: number;
}

export interface CompanyRecord {
  company_number: string;
  name: string;
  old_name: string;
  state: string;
  incorporated: string;
  status: string;
  industry: string;
  paid_up_capital_inr: number;
  paid_up_capital_adjusted_inr: number;
  inflation_base_year: number;
  slug: string;
  same_name_count: number;
  matched_field?: string;
  match_reason?: string;
  highlight_terms?: string[];
  similarity?: number;
  close_number?: boolean;
}

export interface SearchSuggestion {
  company_number: string;
  name: string;
  old_name: string;
  state: string;
  status: string;
  slug: string;
  matched_field?: string;
}

export interface SearchResponse {
  query: string;
  query_type: "empty" | "too_short" | "generic" | "number" | "name" | "browse";
  results: CompanyRecord[];
  related: CompanyRecord[];
  total: number;
  hidden_by_filters: number;
  corrected_query: string | null;
  exact_company_redirect: string | null;
  match_notice: string | null;
  page: number;
  has_more: boolean;
  states: string[];
  statuses: string[];
  industries: string[];
  bounds: DatasetBounds;
}

export interface RecordsResponse {
  total: number;
  sort_by: string;
  sort_dir: "asc" | "desc";
  records: CompanyRecord[];
  states: string[];
  statuses: string[];
  industries: string[];
  bounds: DatasetBounds;
}

export interface StateSummary {
  state: string;
  count: number;
  percent: number;
  active_count: number;
  total_capital: number;
}

export interface IndustrySummary {
  industry: string;
  count: number;
  percent: number;
  total_capital: number;
}

export interface TreemapCompany {
  company_number: string;
  name: string;
  slug: string;
  status: string;
  industry: string;
  paid_up_capital_inr: number;
}

export interface TreemapStateGroup {
  state: string;
  count: number;
  total_capital: number;
  companies: TreemapCompany[];
}

export interface InsightsResponse {
  total_records: number;
  total_capital: number;
  states: StateSummary[];
  industries: IndustrySummary[];
  treemap: TreemapStateGroup[];
  bounds: DatasetBounds;
}

export interface CompanyDetailResponse {
  company: CompanyRecord;
  same_name_companies: CompanyRecord[];
}

export interface HealthResponse {
  status: string;
  loaded: boolean;
  count: number;
  semantic_ready: boolean;
  states?: string[];
  statuses?: string[];
  industries?: string[];
  bounds?: DatasetBounds;
}

export interface SearchFilterParams {
  q: string;
  states: string[];
  statuses: string[];
  industry: string;
  date_from: string;
  date_to: string;
  cap_min: number | null;
  cap_max: number | null;
  page: number;
}

function appendFilterParams(url: URL, params: Partial<SearchFilterParams>): void {
  if (params.q !== undefined) url.searchParams.set("q", params.q);
  if (params.states && params.states.length > 0) {
    url.searchParams.set("states", params.states.join(","));
  }
  if (params.statuses && params.statuses.length > 0) {
    url.searchParams.set("statuses", params.statuses.join(","));
  }
  if (params.industry) url.searchParams.set("industry", params.industry);
  if (params.date_from) url.searchParams.set("date_from", params.date_from);
  if (params.date_to) url.searchParams.set("date_to", params.date_to);
  if (params.cap_min !== null && params.cap_min !== undefined) {
    url.searchParams.set("cap_min", String(params.cap_min));
  }
  if (params.cap_max !== null && params.cap_max !== undefined) {
    url.searchParams.set("cap_max", String(params.cap_max));
  }
  if (params.page !== undefined) url.searchParams.set("page", String(params.page));
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/api/health");
  if (!res.ok) throw new Error(`Health check failed (${res.status})`);
  return (await res.json()) as HealthResponse;
}

export async function fetchSuggest(q: string, signal?: AbortSignal): Promise<SearchSuggestion[]> {
  const url = new URL("/api/suggest", window.location.origin);
  url.searchParams.set("q", q);
  url.searchParams.set("limit", "6");
  const res = await fetch(url.toString(), { signal });
  if (!res.ok) return [];
  const data = (await res.json()) as { suggestions: SearchSuggestion[] };
  return data.suggestions || [];
}

export async function fetchSearch(
  params: SearchFilterParams,
  signal?: AbortSignal,
): Promise<SearchResponse> {
  const url = new URL("/api/search", window.location.origin);
  appendFilterParams(url, params);
  const res = await fetch(url.toString(), { signal });
  if (!res.ok) throw new Error(`Search failed (${res.status})`);
  return (await res.json()) as SearchResponse;
}

export async function fetchRecords(
  params: Partial<SearchFilterParams> & { sort_by?: string; sort_dir?: "asc" | "desc" },
  signal?: AbortSignal,
): Promise<RecordsResponse> {
  const url = new URL("/api/records", window.location.origin);
  appendFilterParams(url, { ...params, page: undefined });
  if (params.sort_by) url.searchParams.set("sort_by", params.sort_by);
  if (params.sort_dir) url.searchParams.set("sort_dir", params.sort_dir);
  const res = await fetch(url.toString(), { signal });
  if (!res.ok) throw new Error(`Records fetch failed (${res.status})`);
  return (await res.json()) as RecordsResponse;
}

export async function fetchInsights(signal?: AbortSignal): Promise<InsightsResponse> {
  const res = await fetch("/api/insights", { signal });
  if (!res.ok) throw new Error(`Insights fetch failed (${res.status})`);
  return (await res.json()) as InsightsResponse;
}

export async function fetchCompany(
  cin: string,
  signal?: AbortSignal,
): Promise<CompanyDetailResponse> {
  const res = await fetch(`/api/company/${encodeURIComponent(cin)}`, { signal });
  if (!res.ok) {
    if (res.status === 404) throw new Error("NOT_FOUND");
    throw new Error(`Company lookup failed (${res.status})`);
  }
  return (await res.json()) as CompanyDetailResponse;
}
