import {
  fetchCompany,
  fetchHealth,
  fetchSearch,
  type CompanyDetailResponse,
  type SearchResponse,
} from "./api";
import { createCompanyRow, createCopyButton, el, formatCapital, formatDate } from "./render";
import { buildCompanyUrl, buildSearchUrl, parseRoute, type SearchState } from "./state";
import "./styles.css";

const EXAMPLE_QUERIES = [
  { label: "Chandika Textile", query: "chandika textile" },
  { label: "Everline Foods", query: "everline foods" },
  { label: "U63241UP2023PTC100000", query: "U63241UP2023PTC100000" },
];

const appRoot = document.getElementById("app") as HTMLElement;

let currentState: SearchState = { q: "", state: "", status: "", page: 1 };
let knownStates: string[] = [];
let knownStatuses: string[] = [];
let lastResponse: SearchResponse | null = null;
let debounceTimer: number | null = null;
let coldStartTimer: number | null = null;
let activeController: AbortController | null = null;

let searchInput: HTMLInputElement | null = null;
let clearBtn: HTMLButtonElement | null = null;
let stateSelect: HTMLSelectElement | null = null;
let statusSelect: HTMLSelectElement | null = null;
let statusBanner: HTMLDivElement | null = null;
let liveCount: HTMLParagraphElement | null = null;
let resultsContainer: HTMLElement | null = null;

function navigate(path: string, replace = false): void {
  if (replace) {
    window.history.replaceState({}, "", path);
  } else {
    window.history.pushState({}, "", path);
  }
  handleRoute();
}

function clearTimers(): void {
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (coldStartTimer !== null) {
    window.clearTimeout(coldStartTimer);
    coldStartTimer = null;
  }
}

function cancelInFlight(): void {
  if (activeController) {
    activeController.abort();
    activeController = null;
  }
}

function populateSelectOptions(
  select: HTMLSelectElement,
  placeholder: string,
  values: string[],
  selected: string,
): void {
  const existing = Array.from(select.options).map((o) => o.value);
  const expected = ["", ...values];
  if (
    existing.length === expected.length &&
    existing.every((v, idx) => v === expected[idx])
  ) {
    select.value = selected;
    return;
  }

  select.textContent = "";
  const defaultOpt = document.createElement("option");
  defaultOpt.value = "";
  defaultOpt.textContent = placeholder;
  select.appendChild(defaultOpt);

  for (const val of values) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = val;
    select.appendChild(opt);
  }
  select.value = selected;
}

function syncFilterControls(): void {
  if (stateSelect) {
    populateSelectOptions(stateSelect, "All states", knownStates, currentState.state);
  }
  if (statusSelect) {
    populateSelectOptions(statusSelect, "All statuses", knownStatuses, currentState.status);
  }
  if (clearBtn) {
    clearBtn.hidden = currentState.q.length === 0;
  }
}

function renderSearchShell(): void {
  appRoot.textContent = "";

  const header = el("header", "page-header");
  const titleLink = el("a", "brand-link", "Company search");
  titleLink.href = "/";
  titleLink.addEventListener("click", (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
    ev.preventDefault();
    navigate("/");
  });
  const title = el("h1", "page-title");
  title.appendChild(titleLink);
  header.appendChild(title);
  appRoot.appendChild(header);

  const form = el("form", "search-form");
  form.setAttribute("role", "search");
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    clearTimers();
    currentState.page = 1;
    updateUrlAndSearch(false);
  });

  const label = el("label", "sr-only", "Search by company name, former name, or CIN");
  label.htmlFor = "search-input";
  form.appendChild(label);

  const inputRow = el("div", "search-bar");
  searchInput = el("input", "search-input");
  searchInput.id = "search-input";
  searchInput.type = "search";
  searchInput.autocomplete = "off";
  searchInput.spellcheck = false;
  searchInput.placeholder = "Company name, former name, or CIN";
  searchInput.maxLength = 180;
  searchInput.value = currentState.q;

  searchInput.addEventListener("input", () => {
    if (!searchInput) return;
    currentState.q = searchInput.value;
    currentState.page = 1;
    if (clearBtn) clearBtn.hidden = currentState.q.length === 0;
    scheduleSearch();
  });

  clearBtn = el("button", "clear-btn", "Clear");
  clearBtn.type = "button";
  clearBtn.hidden = currentState.q.length === 0;
  clearBtn.setAttribute("aria-label", "Clear search");
  clearBtn.addEventListener("click", () => {
    currentState.q = "";
    currentState.page = 1;
    if (searchInput) {
      searchInput.value = "";
      searchInput.focus();
    }
    if (clearBtn) clearBtn.hidden = true;
    clearTimers();
    updateUrlAndSearch(false);
  });

  inputRow.appendChild(searchInput);
  inputRow.appendChild(clearBtn);
  form.appendChild(inputRow);

  const filtersRow = el("div", "filters-row");

  const stateWrap = el("div", "filter-group");
  const stateLabel = el("label", "filter-label", "State");
  stateLabel.htmlFor = "state-filter";
  stateSelect = el("select", "filter-select");
  stateSelect.id = "state-filter";
  stateSelect.addEventListener("change", () => {
    currentState.state = stateSelect?.value || "";
    currentState.page = 1;
    clearTimers();
    updateUrlAndSearch(false);
  });
  stateWrap.appendChild(stateLabel);
  stateWrap.appendChild(stateSelect);

  const statusWrap = el("div", "filter-group");
  const statusLabel = el("label", "filter-label", "Status");
  statusLabel.htmlFor = "status-filter";
  statusSelect = el("select", "filter-select");
  statusSelect.id = "status-filter";
  statusSelect.addEventListener("change", () => {
    currentState.status = statusSelect?.value || "";
    currentState.page = 1;
    clearTimers();
    updateUrlAndSearch(false);
  });
  statusWrap.appendChild(statusLabel);
  statusWrap.appendChild(statusSelect);

  filtersRow.appendChild(stateWrap);
  filtersRow.appendChild(statusWrap);
  form.appendChild(filtersRow);
  appRoot.appendChild(form);

  statusBanner = el("div", "status-banner");
  statusBanner.setAttribute("aria-live", "polite");
  statusBanner.hidden = true;
  appRoot.appendChild(statusBanner);

  liveCount = el("p", "result-count");
  liveCount.setAttribute("aria-live", "polite");
  appRoot.appendChild(liveCount);

  resultsContainer = el("section", "results-area");
  resultsContainer.setAttribute("aria-label", "Search results");
  appRoot.appendChild(resultsContainer);

  syncFilterControls();
}

function updateUrlAndSearch(appendPage: boolean): void {
  const newUrl = buildSearchUrl(currentState);
  window.history.replaceState({}, "", newUrl);
  runSearch(appendPage);
}

function scheduleSearch(): void {
  clearTimers();
  debounceTimer = window.setTimeout(() => {
    debounceTimer = null;
    updateUrlAndSearch(false);
  }, 220);
}

async function runSearch(appendPage: boolean): Promise<void> {
  if (!resultsContainer || !statusBanner || !liveCount) return;

  cancelInFlight();
  clearTimers();

  const controller = new AbortController();
  activeController = controller;

  statusBanner.textContent = "Searching…";
  statusBanner.hidden = false;

  coldStartTimer = window.setTimeout(() => {
    if (statusBanner && activeController === controller) {
      statusBanner.textContent = "Starting search, please wait a moment…";
      statusBanner.hidden = false;
    }
  }, 2000);

  try {
    const data = await fetchSearch(currentState, controller.signal);
    if (activeController !== controller) return;

    clearTimers();
    activeController = null;
    statusBanner.textContent = "";
    statusBanner.hidden = true;

    knownStates = data.states;
    knownStatuses = data.statuses;
    syncFilterControls();

    if (data.exact_company_redirect && !appendPage) {
      navigate(data.exact_company_redirect);
      return;
    }

    if (appendPage && lastResponse) {
      lastResponse = {
        ...data,
        results: [...lastResponse.results, ...data.results],
      };
    } else {
      lastResponse = data;
    }

    renderSearchResults(lastResponse);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return;
    }
    if (activeController !== controller) return;
    clearTimers();
    activeController = null;
    statusBanner.textContent = "";
    statusBanner.hidden = true;
    renderSearchError();
  }
}

function renderSearchError(): void {
  if (!resultsContainer || !liveCount) return;
  liveCount.textContent = "";
  resultsContainer.textContent = "";

  const box = el("div", "state-block");
  box.appendChild(el("p", "state-heading", "Search is temporarily unavailable."));
  const retryBtn = el("button", "action-btn", "Try again");
  retryBtn.type = "button";
  retryBtn.addEventListener("click", () => runSearch(false));
  box.appendChild(retryBtn);
  resultsContainer.appendChild(box);
}

function renderEmptyHome(): void {
  if (!resultsContainer || !liveCount) return;
  liveCount.textContent = "";
  resultsContainer.textContent = "";

  const block = el("div", "empty-home");
  const examples = el("div", "examples-row");
  examples.appendChild(el("span", "examples-label", "Try"));

  for (const ex of EXAMPLE_QUERIES) {
    const btn = el("button", "example-link", ex.label);
    btn.type = "button";
    btn.addEventListener("click", () => {
      currentState.q = ex.query;
      currentState.page = 1;
      if (searchInput) searchInput.value = ex.query;
      if (clearBtn) clearBtn.hidden = false;
      updateUrlAndSearch(false);
    });
    examples.appendChild(btn);
  }

  block.appendChild(examples);
  resultsContainer.appendChild(block);
}

function createDidYouMeanLine(suggestedQuery: string): HTMLElement {
  const line = el("p", "did-you-mean");
  line.appendChild(document.createTextNode("Did you mean "));

  const btn = el("button", "dym-btn", suggestedQuery);
  btn.type = "button";
  btn.addEventListener("click", () => {
    currentState.q = suggestedQuery;
    currentState.page = 1;
    if (searchInput) {
      searchInput.value = suggestedQuery;
      searchInput.focus();
    }
    if (clearBtn) clearBtn.hidden = false;
    updateUrlAndSearch(false);
  });

  line.appendChild(btn);
  line.appendChild(document.createTextNode("?"));
  return line;
}

function renderSearchResults(data: SearchResponse): void {
  if (!resultsContainer || !liveCount) return;
  resultsContainer.textContent = "";

  if (data.query_type === "empty" && !currentState.state && !currentState.status) {
    if (data.match_notice) {
      liveCount.textContent = data.match_notice;
    }
    renderEmptyHome();
    return;
  }

  if (data.query_type === "too_short" || data.query_type === "generic") {
    liveCount.textContent = "";
    const block = el("div", "state-block");
    block.appendChild(el("p", "state-copy", data.match_notice || "Enter at least 2 characters."));
    resultsContainer.appendChild(block);
    return;
  }

  if (data.corrected_query && data.corrected_query.toLowerCase() !== data.query.trim().toLowerCase()) {
    resultsContainer.appendChild(createDidYouMeanLine(data.corrected_query));
  }

  if (data.match_notice) {
    resultsContainer.appendChild(el("p", "notice-line", data.match_notice));
  }

  if (data.total === 0) {
    liveCount.textContent = "";
    const block = el("div", "state-block");

    if (data.query) {
      const heading = el("p", "state-heading");
      heading.appendChild(document.createTextNode("No results for "));
      heading.appendChild(el("strong", undefined, data.query));
      block.appendChild(heading);
    } else {
      block.appendChild(el("p", "state-heading", "No companies match these filters."));
    }

    if (data.hidden_by_filters > 0) {
      const clearFiltersBtn = el(
        "button",
        "text-btn",
        `Clear filters (${data.hidden_by_filters} more ${data.hidden_by_filters === 1 ? "result" : "results"})`,
      );
      clearFiltersBtn.type = "button";
      clearFiltersBtn.addEventListener("click", () => {
        currentState.state = "";
        currentState.status = "";
        currentState.page = 1;
        syncFilterControls();
        updateUrlAndSearch(false);
      });
      block.appendChild(clearFiltersBtn);
    } else {
      block.appendChild(el("p", "state-copy", "Try a shorter name, former name, or CIN."));
    }

    resultsContainer.appendChild(block);
  } else {
    liveCount.textContent = `${data.total} ${data.total === 1 ? "result" : "results"}`;
    const list = el("div", "results-list");
    for (const company of data.results) {
      const href = buildCompanyUrl(company.slug, company.company_number, currentState);
      list.appendChild(createCompanyRow(company, href, (url) => navigate(url)));
    }
    resultsContainer.appendChild(list);

    if (data.has_more) {
      const moreWrap = el("div", "more-wrap");
      const moreBtn = el("button", "action-btn", "Show more");
      moreBtn.type = "button";
      moreBtn.addEventListener("click", () => {
        currentState.page += 1;
        updateUrlAndSearch(true);
      });
      moreWrap.appendChild(moreBtn);
      resultsContainer.appendChild(moreWrap);
    }
  }

  if (data.related.length > 0) {
    const relatedSection = el("section", "related-section");
    relatedSection.appendChild(el("h2", "section-heading", "Related companies"));
    const relList = el("div", "results-list");
    for (const company of data.related) {
      const href = buildCompanyUrl(company.slug, company.company_number, currentState);
      relList.appendChild(
        createCompanyRow(company, href, (url) => navigate(url), { isRelated: true }),
      );
    }
    relatedSection.appendChild(relList);
    resultsContainer.appendChild(relatedSection);
  }
}

async function renderCompanyView(cin: string, backQuery: string): Promise<void> {
  cancelInFlight();
  clearTimers();
  appRoot.textContent = "";

  const backHref = backQuery ? `/${backQuery}` : "/";
  const backLink = el("a", "back-link", "← Back to search");
  backLink.href = backHref;
  backLink.addEventListener("click", (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
    ev.preventDefault();
    navigate(backHref);
  });
  appRoot.appendChild(backLink);

  const loading = el("p", "status-banner", "Loading…");
  appRoot.appendChild(loading);

  const controller = new AbortController();
  activeController = controller;

  try {
    const data = await fetchCompany(cin, controller.signal);
    if (activeController !== controller) return;
    activeController = null;
    loading.remove();
    renderCompanyDetail(data, backQuery);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return;
    if (activeController !== controller) return;
    activeController = null;
    loading.remove();

    const block = el("div", "state-block");
    if (err instanceof Error && err.message === "NOT_FOUND") {
      block.appendChild(el("h1", "page-title", "Company not found"));
      block.appendChild(el("p", "state-copy", `No record exists for ${cin}.`));
    } else {
      block.appendChild(el("h1", "page-title", "Could not load company"));
      const retryBtn = el("button", "action-btn", "Try again");
      retryBtn.type = "button";
      retryBtn.addEventListener("click", () => renderCompanyView(cin, backQuery));
      block.appendChild(retryBtn);
    }
    appRoot.appendChild(block);
  }
}

function renderCompanyDetail(data: CompanyDetailResponse, backQuery: string): void {
  const { company, same_name_companies: others } = data;
  document.title = `${company.name} — Company search`;

  const header = el("header", "detail-header");
  const titleRow = el("div", "detail-title-row");
  titleRow.appendChild(el("h1", "detail-title", company.name));
  titleRow.appendChild(
    el(
      "span",
      company.status === "Active" ? "status-label is-active" : "status-label",
      company.status,
    ),
  );
  header.appendChild(titleRow);

  if (company.old_name) {
    header.appendChild(el("p", "detail-old-name", `Formerly ${company.old_name}`));
  }
  appRoot.appendChild(header);

  const dl = el("dl", "detail-list");

  const addRow = (labelText: string, valueNode: HTMLElement) => {
    const row = el("div", "detail-row");
    row.appendChild(el("dt", "detail-term", labelText));
    const dd = el("dd", "detail-value");
    dd.appendChild(valueNode);
    row.appendChild(dd);
    dl.appendChild(row);
  };

  const numWrap = el("span", "meta-cin");
  numWrap.appendChild(el("span", "tabular", company.company_number));
  numWrap.appendChild(createCopyButton(company.company_number, "Copy"));
  addRow("CIN", numWrap);

  addRow("State", el("span", undefined, company.state));
  addRow("Incorporated", el("span", "tabular", formatDate(company.incorporated)));

  const capitalWrap = el("div", "capital-block");
  capitalWrap.appendChild(el("span", "tabular", formatCapital(company.paid_up_capital_inr)));
  if (
    Number.isFinite(company.paid_up_capital_adjusted_inr) &&
    company.paid_up_capital_adjusted_inr > 0 &&
    company.inflation_base_year > Number(company.incorporated.slice(0, 4))
  ) {
    capitalWrap.appendChild(
      el(
        "span",
        "capital-adjusted tabular",
        `${formatCapital(company.paid_up_capital_adjusted_inr)} in ${company.inflation_base_year} INR (inflation-adjusted)`,
      ),
    );
  }
  addRow("Paid-up capital", capitalWrap);

  appRoot.appendChild(dl);

  if (others.length > 0) {
    const section = el("section", "related-section");
    section.appendChild(el("h2", "section-heading", "Same registered name"));
    const list = el("div", "results-list");
    for (const other of others) {
      const baseHref = `/company/${encodeURIComponent(other.slug)}/${encodeURIComponent(other.company_number)}`;
      const href = backQuery ? `${baseHref}${backQuery}` : baseHref;
      list.appendChild(createCompanyRow(other, href, (url) => navigate(url)));
    }
    section.appendChild(list);
    appRoot.appendChild(section);
  }
}

function handleRoute(): void {
  const route = parseRoute(window.location.pathname, window.location.search);
  if (route.view === "company") {
    renderCompanyView(route.cin, route.backQuery);
    return;
  }

  document.title = "Company search";
  currentState = route.search;
  renderSearchShell();
  runSearch(false);
}

window.addEventListener("popstate", handleRoute);

fetchHealth()
  .then((health) => {
    if (health.states) knownStates = health.states;
    if (health.statuses) knownStatuses = health.statuses;
    syncFilterControls();
  })
  .catch(() => {
    // Non-fatal; search call handles unavailable backend
  });

handleRoute();
