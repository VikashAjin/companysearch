export interface SearchState {
  q: string;
  state: string;
  status: string;
  page: number;
}

export type Route =
  | { view: "search"; search: SearchState }
  | { view: "company"; slug: string; cin: string; backQuery: string };

export function parseRoute(pathname: string, searchStr: string): Route {
  const match = pathname.match(/^\/company\/([^/]+)\/([^/]+)\/?$/);
  if (match) {
    return {
      view: "company",
      slug: decodeURIComponent(match[1]),
      cin: decodeURIComponent(match[2]).toUpperCase(),
      backQuery: searchStr,
    };
  }

  const params = new URLSearchParams(searchStr);
  const rawPage = Number(params.get("page") || "1");
  return {
    view: "search",
    search: {
      q: params.get("q") || "",
      state: params.get("state") || "",
      status: params.get("status") || "",
      page: Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1,
    },
  };
}

export function buildSearchUrl(state: SearchState): string {
  const params = new URLSearchParams();
  if (state.q.trim()) params.set("q", state.q.trim());
  if (state.state) params.set("state", state.state);
  if (state.status) params.set("status", state.status);
  if (state.page > 1) params.set("page", String(state.page));
  const qs = params.toString();
  return qs ? `/?${qs}` : "/";
}

export function buildCompanyUrl(slug: string, cin: string, backSearch?: SearchState): string {
  const base = `/company/${encodeURIComponent(slug)}/${encodeURIComponent(cin)}`;
  if (!backSearch) return base;
  const searchUrl = buildSearchUrl(backSearch);
  const qIndex = searchUrl.indexOf("?");
  return qIndex >= 0 ? `${base}${searchUrl.slice(qIndex)}` : base;
}
