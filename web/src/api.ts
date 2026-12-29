export interface CompanyRecord {
  company_number: string;
  name: string;
  old_name: string;
  state: string;
  incorporated: string;
  status: string;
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
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/api/health");
  if (!res.ok) {
    throw new Error(`Health check failed (${res.status})`);
  }
  return (await res.json()) as HealthResponse;
}

export async function fetchSearch(
  params: { q: string; state: string; status: string; page: number },
  signal?: AbortSignal,
): Promise<SearchResponse> {
  const url = new URL("/api/search", window.location.origin);
  url.searchParams.set("q", params.q);
  if (params.state) url.searchParams.set("state", params.state);
  if (params.status) url.searchParams.set("status", params.status);
  url.searchParams.set("page", String(params.page));

  const res = await fetch(url.toString(), { signal });
  if (!res.ok) {
    throw new Error(`Search failed (${res.status})`);
  }
  return (await res.json()) as SearchResponse;
}

export async function fetchCompany(
  cin: string,
  signal?: AbortSignal,
): Promise<CompanyDetailResponse> {
  const res = await fetch(`/api/company/${encodeURIComponent(cin)}`, { signal });
  if (!res.ok) {
    if (res.status === 404) {
      throw new Error("NOT_FOUND");
    }
    throw new Error(`Company lookup failed (${res.status})`);
  }
  return (await res.json()) as CompanyDetailResponse;
}
