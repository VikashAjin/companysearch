import {
  fetchCompany,
  fetchHealth,
  fetchInsights,
  fetchRecords,
  fetchSearch,
  fetchSuggest,
  type CompanyDetailResponse,
  type DatasetBounds,
  type SearchResponse,
  type SearchSuggestion,
} from "./api";
import { renderInsightsView } from "./insights";
import {
  createCompanyRow,
  createCopyButton,
  createStatusIndicator,
  el,
  formatCapital,
  formatDate,
} from "./render";
import {
  buildCompanyUrl,
  buildRecordsUrl,
  buildSearchUrl,
  parseRoute,
  type SearchState,
} from "./state";
import "./styles.css";

const DISCLAIMER_STORAGE_KEY = "company_search_disclaimer_accepted";
const FILESURE_URL = ["https:", "", "www.filesure.in", ""].join("/");

const TYPING_PLACEHOLDERS = [
  "Company name — Chandika Textiles",
  "Former name — Everline Foods",
  "CIN — U63241UP2023PTC100000",
  "Industry — Software or Agro",
];

let typingTimer: number | null = null;
let typingPhraseIdx = 0;
let typingCharIdx = 0;
let typingDeleting = false;

const appRoot = document.getElementById("app") as HTMLElement;

let currentState: SearchState = emptyState();
let knownStates: string[] = [];
let knownStatuses: string[] = [];
let knownIndustries: string[] = [];
let knownBounds: DatasetBounds = {
  min_date: "1985-01-01",
  max_date: "2024-12-31",
  min_capital: 200_000,
  max_capital: 50_000_000,
};

let lastResponse: SearchResponse | null = null;
let debounceTimer: number | null = null;
let suggestTimer: number | null = null;
let coldStartTimer: number | null = null;
let activeController: AbortController | null = null;
let suggestController: AbortController | null = null;

// Active search controls
let searchInput: HTMLInputElement | null = null;
let clearBtn: HTMLButtonElement | null = null;
let suggestList: HTMLUListElement | null = null;
let activeSuggestIdx = -1;
let currentSuggestions: SearchSuggestion[] = [];
let industrySelect: HTMLSelectElement | null = null;
let stateSelect: HTMLSelectElement | null = null;
let statusSelect: HTMLSelectElement | null = null;
let statusBanner: HTMLDivElement | null = null;
let liveCount: HTMLParagraphElement | null = null;
let resultsContainer: HTMLElement | null = null;

function emptyState(): SearchState {
  return {
    q: "",
    states: [],
    statuses: [],
    industry: "",
    date_from: "",
    date_to: "",
    cap_min: null,
    cap_max: null,
    page: 1,
  };
}

function hasAnyFilter(s: SearchState): boolean {
  return Boolean(
    s.states.length > 0 ||
      s.statuses.length > 0 ||
      s.industry ||
      s.date_from ||
      s.date_to ||
      s.cap_min !== null ||
      s.cap_max !== null,
  );
}

function navigate(path: string, replace = false): void {
  if (replace) {
    window.history.replaceState({}, "", path);
  } else {
    window.history.pushState({}, "", path);
  }
  handleRoute();
}

function stopPlaceholderTyping(): void {
  if (typingTimer !== null) {
    window.clearTimeout(typingTimer);
    typingTimer = null;
  }
}

function startPlaceholderTyping(): void {
  stopPlaceholderTyping();
  if (!searchInput) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    searchInput.placeholder = "Company name, former name, or CIN";
    return;
  }
  if (currentState.q.length > 0 || document.activeElement === searchInput) {
    searchInput.placeholder = "Company name, former name, or CIN";
    return;
  }

  const tick = () => {
    if (!searchInput || !searchInput.isConnected) {
      stopPlaceholderTyping();
      return;
    }
    if (currentState.q.length > 0 || document.activeElement === searchInput) {
      searchInput.placeholder = "Company name, former name, or CIN";
      stopPlaceholderTyping();
      return;
    }

    const phrase = TYPING_PLACEHOLDERS[typingPhraseIdx];
    let delay = 55;

    if (!typingDeleting) {
      typingCharIdx += 1;
      searchInput.placeholder = `${phrase.slice(0, typingCharIdx)}|`;
      if (typingCharIdx >= phrase.length) {
        typingDeleting = true;
        delay = 1600;
      }
    } else {
      typingCharIdx -= 1;
      searchInput.placeholder = `${phrase.slice(0, Math.max(0, typingCharIdx))}|`;
      delay = 28;
      if (typingCharIdx <= 0) {
        typingDeleting = false;
        typingPhraseIdx = (typingPhraseIdx + 1) % TYPING_PLACEHOLDERS.length;
        delay = 320;
      }
    }

    typingTimer = window.setTimeout(tick, delay);
  };

  typingTimer = window.setTimeout(tick, 250);
}

function clearTimers(): void {
  stopPlaceholderTyping();
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (suggestTimer !== null) {
    window.clearTimeout(suggestTimer);
    suggestTimer = null;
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
  if (suggestController) {
    suggestController.abort();
    suggestController = null;
  }
}

function renderTopNav(active: "search" | "records" | "insights"): HTMLElement {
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

  const nav = el("nav", "top-nav");
  nav.setAttribute("aria-label", "Primary navigation");

  const addTab = (id: "search" | "records" | "insights", label: string, href: string) => {
    const a = el("a", active === id ? "nav-tab is-active" : "nav-tab", label);
    a.href = href;
    if (active === id) a.setAttribute("aria-current", "page");
    a.addEventListener("click", (ev) => {
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
      ev.preventDefault();
      navigate(href);
    });
    nav.appendChild(a);
  };

  addTab("search", "Search", "/");
  addTab("records", "All records", "/records");
  addTab("insights", "Insights", "/insights");
  header.appendChild(nav);

  return header;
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

function syncBasicControls(): void {
  if (stateSelect) {
    const single = currentState.states.length === 1 ? currentState.states[0] : "";
    populateSelectOptions(stateSelect, "All states", knownStates, single);
  }
  if (statusSelect) {
    const single = currentState.statuses.length === 1 ? currentState.statuses[0] : "";
    populateSelectOptions(statusSelect, "All statuses", knownStatuses, single);
  }
  if (industrySelect) {
    populateSelectOptions(industrySelect, "All industries", knownIndustries, currentState.industry);
  }
  if (clearBtn) {
    clearBtn.hidden = currentState.q.length === 0;
  }
}

function hideSuggestions(): void {
  currentSuggestions = [];
  activeSuggestIdx = -1;
  if (suggestList) {
    suggestList.hidden = true;
    suggestList.textContent = "";
  }
  if (searchInput) {
    searchInput.setAttribute("aria-expanded", "false");
    searchInput.removeAttribute("aria-activedescendant");
  }
}

function renderSuggestions(items: SearchSuggestion[]): void {
  if (!suggestList || !searchInput) return;
  currentSuggestions = items;
  activeSuggestIdx = -1;
  suggestList.textContent = "";

  if (items.length === 0) {
    suggestList.hidden = true;
    searchInput.setAttribute("aria-expanded", "false");
    return;
  }

  items.forEach((item, idx) => {
    const li = document.createElement("li");
    li.id = `suggest-opt-${idx}`;
    li.className = "suggest-item";
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", "false");

    const nameSpan = el("span", "suggest-name", item.name);
    const metaSpan = el("span", "suggest-meta tabular", `${item.state} · ${item.status}`);
    li.appendChild(nameSpan);
    li.appendChild(metaSpan);

    li.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      hideSuggestions();
      navigate(buildCompanyUrl(item.slug, item.company_number, currentState));
    });

    suggestList!.appendChild(li);
  });

  suggestList.hidden = false;
  searchInput.setAttribute("aria-expanded", "true");
}

function moveSuggestHighlight(delta: number): void {
  if (!suggestList || !searchInput || currentSuggestions.length === 0) return;
  const total = currentSuggestions.length;
  activeSuggestIdx = (activeSuggestIdx + delta + total) % total;
  const children = Array.from(suggestList.children) as HTMLElement[];
  children.forEach((node, idx) => {
    const active = idx === activeSuggestIdx;
    node.classList.toggle("is-active", active);
    node.setAttribute("aria-selected", active ? "true" : "false");
  });
  searchInput.setAttribute("aria-activedescendant", `suggest-opt-${activeSuggestIdx}`);
}

function scheduleSuggest(): void {
  if (suggestTimer !== null) {
    window.clearTimeout(suggestTimer);
    suggestTimer = null;
  }
  if (suggestController) {
    suggestController.abort();
    suggestController = null;
  }
  const q = currentState.q.trim();
  if (q.length < 2) {
    hideSuggestions();
    return;
  }
  suggestTimer = window.setTimeout(async () => {
    const controller = new AbortController();
    suggestController = controller;
    try {
      const items = await fetchSuggest(q, controller.signal);
      if (suggestController !== controller) return;
      renderSuggestions(items);
    } catch {
      // Ignore abort / transient suggest errors
    }
  }, 150);
}

function buildAdvancedFiltersBox(onApply: () => void): HTMLElement {
  const details = el("details", "advanced-filters");
  if (
    currentState.states.length > 1 ||
    currentState.statuses.length > 1 ||
    currentState.date_from ||
    currentState.date_to ||
    currentState.cap_min !== null ||
    currentState.cap_max !== null
  ) {
    details.open = true;
  }

  const summary = el("summary", "advanced-summary", "More filters");
  details.appendChild(summary);

  const body = el("div", "advanced-body");

  // Date range
  const dateGroup = el("div", "adv-group");
  dateGroup.appendChild(el("span", "adv-label", "Incorporated between"));
  const dateRow = el("div", "adv-row");
  const fromInput = el("input", "filter-input");
  fromInput.type = "date";
  fromInput.min = knownBounds.min_date;
  fromInput.max = knownBounds.max_date;
  fromInput.value = currentState.date_from;
  fromInput.setAttribute("aria-label", "Incorporated from date");
  fromInput.addEventListener("change", () => {
    currentState.date_from = fromInput.value;
    currentState.page = 1;
    onApply();
  });

  const toInput = el("input", "filter-input");
  toInput.type = "date";
  toInput.min = knownBounds.min_date;
  toInput.max = knownBounds.max_date;
  toInput.value = currentState.date_to;
  toInput.setAttribute("aria-label", "Incorporated to date");
  toInput.addEventListener("change", () => {
    currentState.date_to = toInput.value;
    currentState.page = 1;
    onApply();
  });
  dateRow.appendChild(fromInput);
  dateRow.appendChild(el("span", "adv-to", "to"));
  dateRow.appendChild(toInput);
  dateGroup.appendChild(dateRow);
  body.appendChild(dateGroup);

  // Paid-up capital slider
  const capGroup = el("div", "adv-group");
  const minBound = knownBounds.min_capital || 200_000;
  const maxBound = knownBounds.max_capital || 50_000_000;
  const curMin = currentState.cap_min ?? minBound;
  const curMax = currentState.cap_max ?? maxBound;

  const capLabel = el(
    "span",
    "adv-label tabular",
    `Paid-up capital: ${formatCapital(curMin)} – ${formatCapital(curMax)}`,
  );
  capGroup.appendChild(capLabel);

  const sliderRow = el("div", "slider-row");
  const minSlider = el("input", "cap-slider");
  minSlider.type = "range";
  minSlider.min = String(minBound);
  minSlider.max = String(maxBound);
  minSlider.step = "100000";
  minSlider.value = String(curMin);
  minSlider.setAttribute("aria-label", "Minimum paid-up capital");

  const maxSlider = el("input", "cap-slider");
  maxSlider.type = "range";
  maxSlider.min = String(minBound);
  maxSlider.max = String(maxBound);
  maxSlider.step = "100000";
  maxSlider.value = String(curMax);
  maxSlider.setAttribute("aria-label", "Maximum paid-up capital");

  const syncSliderLabel = () => {
    const a = Number(minSlider.value);
    const b = Number(maxSlider.value);
    capLabel.textContent = `Paid-up capital: ${formatCapital(Math.min(a, b))} – ${formatCapital(Math.max(a, b))}`;
  };
  minSlider.addEventListener("input", syncSliderLabel);
  maxSlider.addEventListener("input", syncSliderLabel);

  const commitSliders = () => {
    const a = Number(minSlider.value);
    const b = Number(maxSlider.value);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    currentState.cap_min = lo > minBound ? lo : null;
    currentState.cap_max = hi < maxBound ? hi : null;
    currentState.page = 1;
    onApply();
  };
  minSlider.addEventListener("change", commitSliders);
  maxSlider.addEventListener("change", commitSliders);

  sliderRow.appendChild(minSlider);
  sliderRow.appendChild(maxSlider);
  capGroup.appendChild(sliderRow);
  body.appendChild(capGroup);

  // Multi-select States
  if (knownStates.length > 0) {
    const stGroup = el("div", "adv-group");
    stGroup.appendChild(el("span", "adv-label", "States (multi-select)"));
    const chipRow = el("div", "chip-grid");
    for (const st of knownStates) {
      const lbl = el("label", "chip-check");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = currentState.states.includes(st);
      cb.addEventListener("change", () => {
        if (cb.checked) {
          if (!currentState.states.includes(st)) currentState.states.push(st);
        } else {
          currentState.states = currentState.states.filter((x) => x !== st);
        }
        currentState.page = 1;
        syncBasicControls();
        onApply();
      });
      lbl.appendChild(cb);
      lbl.appendChild(document.createTextNode(st));
      chipRow.appendChild(lbl);
    }
    stGroup.appendChild(chipRow);
    body.appendChild(stGroup);
  }

  // Multi-select Statuses
  if (knownStatuses.length > 0) {
    const suGroup = el("div", "adv-group");
    suGroup.appendChild(el("span", "adv-label", "Statuses (multi-select)"));
    const chipRow = el("div", "chip-grid");
    for (const su of knownStatuses) {
      const lbl = el("label", "chip-check");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = currentState.statuses.includes(su);
      cb.addEventListener("change", () => {
        if (cb.checked) {
          if (!currentState.statuses.includes(su)) currentState.statuses.push(su);
        } else {
          currentState.statuses = currentState.statuses.filter((x) => x !== su);
        }
        currentState.page = 1;
        syncBasicControls();
        onApply();
      });
      lbl.appendChild(cb);
      lbl.appendChild(document.createTextNode(su));
      chipRow.appendChild(lbl);
    }
    suGroup.appendChild(chipRow);
    body.appendChild(suGroup);
  }

  const resetBtn = el("button", "text-btn", "Reset all filters");
  resetBtn.type = "button";
  resetBtn.addEventListener("click", () => {
    currentState = { ...emptyState(), q: currentState.q };
    renderSearchShell();
    updateUrlAndSearch(false);
  });
  body.appendChild(resetBtn);

  details.appendChild(body);
  return details;
}

function renderSearchShell(): void {
  appRoot.textContent = "";
  appRoot.appendChild(renderTopNav("search"));

  const form = el("form", "search-form");
  form.setAttribute("role", "search");
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    hideSuggestions();
    clearTimers();
    currentState.page = 1;
    updateUrlAndSearch(false);
  });

  const heroTitle = el("h2", "landing-hero-title", "Finder for Finance");
  form.appendChild(heroTitle);

  const label = el("label", "sr-only", "Search by company name, former name, or CIN");
  label.htmlFor = "search-input";
  form.appendChild(label);

  const inputWrap = el("div", "search-combo");
  const inputRow = el("div", "search-bar");
  searchInput = el("input", "search-input");
  searchInput.id = "search-input";
  searchInput.type = "search";
  searchInput.autocomplete = "off";
  searchInput.spellcheck = false;
  searchInput.placeholder = "Company name, former name, or CIN";
  searchInput.maxLength = 180;
  searchInput.value = currentState.q;
  searchInput.setAttribute("role", "combobox");
  searchInput.setAttribute("aria-autocomplete", "list");
  searchInput.setAttribute("aria-expanded", "false");
  searchInput.setAttribute("aria-controls", "suggest-listbox");

  searchInput.addEventListener("input", () => {
    if (!searchInput) return;
    currentState.q = searchInput.value;
    currentState.page = 1;
    if (clearBtn) clearBtn.hidden = currentState.q.length === 0;
    if (currentState.q.length > 0) {
      stopPlaceholderTyping();
      searchInput.placeholder = "Company name, former name, or CIN";
    }
    scheduleSuggest();
    scheduleSearch();
  });

  searchInput.addEventListener("focus", () => {
    stopPlaceholderTyping();
    if (searchInput) searchInput.placeholder = "Company name, former name, or CIN";
  });

  searchInput.addEventListener("keydown", (ev) => {
    if (currentSuggestions.length === 0) return;
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      moveSuggestHighlight(1);
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      moveSuggestHighlight(-1);
    } else if (ev.key === "Escape") {
      hideSuggestions();
    } else if (ev.key === "Enter" && activeSuggestIdx >= 0) {
      ev.preventDefault();
      const chosen = currentSuggestions[activeSuggestIdx];
      hideSuggestions();
      navigate(buildCompanyUrl(chosen.slug, chosen.company_number, currentState));
    }
  });

  searchInput.addEventListener("blur", () => {
    window.setTimeout(() => hideSuggestions(), 120);
    if (currentState.q.length === 0) {
      startPlaceholderTyping();
    }
  });

  clearBtn = el("button", "clear-btn", "Clear");
  clearBtn.type = "button";
  clearBtn.hidden = currentState.q.length === 0;
  clearBtn.setAttribute("aria-label", "Clear search");
  clearBtn.addEventListener("click", () => {
    currentState.q = "";
    currentState.page = 1;
    hideSuggestions();
    if (searchInput) {
      searchInput.value = "";
      searchInput.focus();
    }
    if (clearBtn) clearBtn.hidden = true;
    clearTimers();
    updateUrlAndSearch(false);
  });

  const searchBtn = el("button", "search-btn", "Search");
  searchBtn.type = "submit";

  inputRow.appendChild(searchInput);
  inputRow.appendChild(clearBtn);
  inputRow.appendChild(searchBtn);
  inputWrap.appendChild(inputRow);

  suggestList = document.createElement("ul");
  suggestList.id = "suggest-listbox";
  suggestList.className = "suggest-list";
  suggestList.setAttribute("role", "listbox");
  suggestList.hidden = true;
  inputWrap.appendChild(suggestList);

  form.appendChild(inputWrap);

  const filtersRow = el("div", "filters-row");

  const stateWrap = el("div", "filter-group");
  const stateLabel = el("label", "filter-label", "State");
  stateLabel.htmlFor = "state-filter";
  stateSelect = el("select", "filter-select");
  stateSelect.id = "state-filter";
  stateSelect.addEventListener("change", () => {
    const val = stateSelect?.value || "";
    currentState.states = val ? [val] : [];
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
    const val = statusSelect?.value || "";
    currentState.statuses = val ? [val] : [];
    currentState.page = 1;
    clearTimers();
    updateUrlAndSearch(false);
  });
  statusWrap.appendChild(statusLabel);
  statusWrap.appendChild(statusSelect);

  const indWrap = el("div", "filter-group");
  const indLabel = el("label", "filter-label", "Industry");
  indLabel.htmlFor = "industry-filter";
  industrySelect = el("select", "filter-select");
  industrySelect.id = "industry-filter";
  industrySelect.addEventListener("change", () => {
    currentState.industry = industrySelect?.value || "";
    currentState.page = 1;
    clearTimers();
    updateUrlAndSearch(false);
  });
  indWrap.appendChild(indLabel);
  indWrap.appendChild(industrySelect);

  filtersRow.appendChild(stateWrap);
  filtersRow.appendChild(statusWrap);
  filtersRow.appendChild(indWrap);
  form.appendChild(filtersRow);

  form.appendChild(
    buildAdvancedFiltersBox(() => {
      clearTimers();
      updateUrlAndSearch(false);
    }),
  );

  if (!currentState.q.trim() && !hasAnyFilter(currentState)) {
    form.classList.add("is-landing");
  }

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

  syncBasicControls();
  if (currentState.q.length === 0) {
    startPlaceholderTyping();
  }
}

function updateUrlAndSearch(appendPage: boolean): void {
  window.history.replaceState({}, "", buildSearchUrl(currentState));
  runSearch(appendPage);
}

function scheduleSearch(): void {
  if (debounceTimer !== null) window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(() => {
    debounceTimer = null;
    updateUrlAndSearch(false);
  }, 220);
}

async function runSearch(appendPage: boolean): Promise<void> {
  if (!resultsContainer || !statusBanner || !liveCount) return;

  if (activeController) {
    activeController.abort();
    activeController = null;
  }
  if (coldStartTimer !== null) {
    window.clearTimeout(coldStartTimer);
    coldStartTimer = null;
  }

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

    if (coldStartTimer !== null) {
      window.clearTimeout(coldStartTimer);
      coldStartTimer = null;
    }
    activeController = null;
    statusBanner.textContent = "";
    statusBanner.hidden = true;

    knownStates = data.states;
    knownStatuses = data.statuses;
    knownIndustries = data.industries || knownIndustries;
    if (data.bounds) knownBounds = data.bounds;
    syncBasicControls();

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
    if (err instanceof DOMException && err.name === "AbortError") return;
    if (activeController !== controller) return;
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

  const form = document.querySelector(".search-form");
  if (form) form.classList.add("is-landing");

  const landing = el("div", "landing-shell");

  const infoBox = el("div", "search-info-box");
  const typesWrap = el("div", "search-types");
  typesWrap.appendChild(el("span", "search-types-label", "Search by"));
  typesWrap.appendChild(el("span", "search-type-tag", "Company name"));
  typesWrap.appendChild(el("span", "search-type-tag", "CIN"));
  infoBox.appendChild(typesWrap);

  const exampleBtn = el("button", "example-search-btn", "Try example: Chandika Textile");
  exampleBtn.type = "button";
  exampleBtn.addEventListener("click", () => {
    const query = "chandika textile";
    currentState.q = query;
    currentState.page = 1;
    stopPlaceholderTyping();
    if (searchInput) searchInput.value = query;
    if (clearBtn) clearBtn.hidden = false;
    updateUrlAndSearch(false);
  });
  infoBox.appendChild(exampleBtn);
  landing.appendChild(infoBox);

  // Push secondary features below the fold so the top stays calm and uncluttered
  const spacer = el("div", "landing-spacer");
  const scrollCue = el("button", "scroll-cue", "Explore insights & rankings ↓");
  scrollCue.type = "button";
  const grid = el("div", "feature-grid");
  scrollCue.addEventListener("click", () => {
    grid.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  spacer.appendChild(scrollCue);
  landing.appendChild(spacer);

  const addCard = (
    title: string,
    summary: string,
    cta: string,
    href: string,
    accentClass: string,
  ) => {
    const card = el("a", `feature-card ${accentClass}`);
    card.href = href;
    card.addEventListener("click", (ev) => {
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
      ev.preventDefault();
      navigate(href);
    });
    card.appendChild(el("h2", "feature-title", title));
    card.appendChild(el("p", "feature-desc", summary));
    card.appendChild(el("span", "feature-cta", `${cta} →`));
    grid.appendChild(card);
  };

  addCard(
    "Capital treemap",
    "All companies sized by paid-up capital and grouped by state.",
    "Open treemap",
    "/insights",
    "is-treemap",
  );
  addCard(
    "Full ranking",
    "Sortable table of every record by capital, date, state, or status.",
    "Browse all records",
    "/records",
    "is-ranking",
  );
  addCard(
    "State map",
    "Geographic share of registered companies across all 10 states.",
    "View map",
    "/insights#state-map",
    "is-map",
  );

  landing.appendChild(grid);
  resultsContainer.appendChild(landing);
  startPlaceholderTyping();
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

  const formEl = document.querySelector(".search-form");
  if (data.query_type === "empty" && !hasAnyFilter(currentState)) {
    if (data.match_notice) liveCount.textContent = data.match_notice;
    renderEmptyHome();
    return;
  }
  if (formEl) formEl.classList.remove("is-landing");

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
        currentState = { ...emptyState(), q: currentState.q };
        renderSearchShell();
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

async function renderRecordsView(
  search: SearchState,
  sortBy: string,
  sortDir: "asc" | "desc",
): Promise<void> {
  cancelInFlight();
  clearTimers();
  appRoot.textContent = "";
  appRoot.appendChild(renderTopNav("records"));

  const controls = el("div", "records-controls");
  const filterInput = el("input", "search-input");
  filterInput.type = "search";
  filterInput.placeholder = "Filter records by name, CIN, or former name";
  filterInput.value = search.q;
  filterInput.setAttribute("aria-label", "Filter all records");

  let filterTimer: number | null = null;
  filterInput.addEventListener("input", () => {
    if (filterTimer !== null) window.clearTimeout(filterTimer);
    filterTimer = window.setTimeout(() => {
      navigate(buildRecordsUrl({ ...search, q: filterInput.value }, sortBy, sortDir), true);
    }, 220);
  });
  controls.appendChild(filterInput);
  appRoot.appendChild(controls);

  const area = el("div", "records-area");
  area.appendChild(el("p", "status-banner", "Loading records…"));
  appRoot.appendChild(area);

  const controller = new AbortController();
  activeController = controller;

  try {
    const data = await fetchRecords({ ...search, sort_by: sortBy, sort_dir: sortDir }, controller.signal);
    if (activeController !== controller) return;
    activeController = null;
    area.textContent = "";

    area.appendChild(el("p", "result-count", `${data.total} ${data.total === 1 ? "record" : "records"}`));

    const tableWrap = el("div", "table-card");
    const table = el("table", "sortable-table");

    const thead = document.createElement("thead");
    const hrow = document.createElement("tr");

    const columns: Array<{ key: string; label: string }> = [
      { key: "name", label: "Company" },
      { key: "industry", label: "Industry" },
      { key: "state", label: "State" },
      { key: "status", label: "Status" },
      { key: "incorporated", label: "Incorporated" },
      { key: "paid_up_capital_inr", label: "Capital" },
      { key: "company_number", label: "CIN" },
    ];

    for (const col of columns) {
      const th = document.createElement("th");
      const isSorted = data.sort_by === col.key;
      th.setAttribute(
        "aria-sort",
        isSorted ? (data.sort_dir === "asc" ? "ascending" : "descending") : "none",
      );

      const arrow = isSorted ? (data.sort_dir === "asc" ? " ↑" : " ↓") : " ↕";
      const btn = el("button", isSorted ? "sort-btn is-sorted" : "sort-btn", `${col.label}${arrow}`);
      btn.type = "button";
      btn.addEventListener("click", () => {
        const nextDir: "asc" | "desc" =
          isSorted && data.sort_dir === "asc" ? "desc" : "asc";
        navigate(buildRecordsUrl(search, col.key, nextDir));
      });
      th.appendChild(btn);
      hrow.appendChild(th);
    }
    thead.appendChild(hrow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const rec of data.records) {
      const tr = document.createElement("tr");

      const tdName = document.createElement("td");
      const link = el("a", "table-link", rec.name);
      const href = buildCompanyUrl(rec.slug, rec.company_number, search);
      link.href = href;
      link.addEventListener("click", (ev) => {
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
        ev.preventDefault();
        navigate(href);
      });
      tdName.appendChild(link);
      tr.appendChild(tdName);

      tr.appendChild(el("td", undefined, rec.industry));
      tr.appendChild(el("td", undefined, rec.state));

      const tdStatus = document.createElement("td");
      tdStatus.appendChild(createStatusIndicator(rec.status));
      tr.appendChild(tdStatus);

      tr.appendChild(el("td", "tabular nowrap", formatDate(rec.incorporated)));
      tr.appendChild(el("td", "tabular nowrap", formatCapital(rec.paid_up_capital_inr)));
      tr.appendChild(el("td", "tabular nowrap cin-cell", rec.company_number));

      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    area.appendChild(tableWrap);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return;
    area.textContent = "";
    const box = el("div", "state-block");
    box.appendChild(el("p", "state-heading", "Could not load records."));
    const retry = el("button", "action-btn", "Try again");
    retry.type = "button";
    retry.addEventListener("click", () => renderRecordsView(search, sortBy, sortDir));
    box.appendChild(retry);
    area.appendChild(box);
  }
}

async function renderInsightsPage(): Promise<void> {
  cancelInFlight();
  clearTimers();
  appRoot.textContent = "";
  appRoot.appendChild(renderTopNav("insights"));

  const area = el("div", "insights-area");
  area.appendChild(el("p", "status-banner", "Loading visualisations…"));
  appRoot.appendChild(area);

  const controller = new AbortController();
  activeController = controller;

  try {
    const data = await fetchInsights(controller.signal);
    if (activeController !== controller) return;
    activeController = null;
    renderInsightsView(
      area,
      data,
      (slug, cin) => navigate(buildCompanyUrl(slug, cin)),
      (state) => navigate(buildSearchUrl({ states: [state] })),
      (industry) => navigate(buildSearchUrl({ industry })),
    );
    const hash = window.location.hash.replace(/^#/, "");
    if (hash) {
      window.requestAnimationFrame(() => {
        const target = document.getElementById(hash);
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      });
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return;
    area.textContent = "";
    const box = el("div", "state-block");
    box.appendChild(el("p", "state-heading", "Could not load visualisations."));
    const retry = el("button", "action-btn", "Try again");
    retry.type = "button";
    retry.addEventListener("click", () => renderInsightsPage());
    box.appendChild(retry);
    area.appendChild(box);
  }
}

async function renderCompanyView(cin: string, backQuery: string): Promise<void> {
  cancelInFlight();
  clearTimers();
  appRoot.textContent = "";
  appRoot.appendChild(renderTopNav("search"));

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

const STATUS_DESCRIPTIONS: Record<string, string> = {
  Active: "Currently registered and operating; allowed to conduct business normally.",
  "Strike Off": "Removed from the official register of companies and no longer legally active.",
  Amalgamated: "Merged with another company to form a combined legal entity.",
  "Under Liquidation": "In the process of winding up its affairs, selling assets, and settling debts.",
};

const CIN_TOOLTIP =
  "Corporate Identity Number — a unique 21-character identifier assigned to every registered Indian company.";
const PUC_TOOLTIP =
  "Paid-up Capital (PUC) — total amount of money received from shareholders in exchange for issued shares.";

function attachProfileTooltip(node: HTMLElement, text: string, align: "left" | "right" = "left"): void {
  node.classList.add("has-tooltip");
  if (align === "right") node.classList.add("tooltip-right");
  node.setAttribute("data-tooltip", text);
  node.removeAttribute("title");
  if (!node.hasAttribute("tabindex")) node.setAttribute("tabindex", "0");
}

function renderCompanyDetail(data: CompanyDetailResponse, backQuery: string): void {
  const { company, same_name_companies: others } = data;
  document.title = `${company.name} — Company search`;

  const header = el("header", "detail-card detail-header");
  const titleRow = el("div", "detail-title-row");
  titleRow.appendChild(el("h1", "detail-title", company.name));
  const statusBadge = createStatusIndicator(company.status);
  const statusTip = STATUS_DESCRIPTIONS[company.status];
  if (statusTip) {
    attachProfileTooltip(statusBadge, statusTip, "right");
  }
  titleRow.appendChild(statusBadge);
  header.appendChild(titleRow);

  if (company.old_name) {
    header.appendChild(el("p", "detail-old-name", `Formerly ${company.old_name}`));
  }
  appRoot.appendChild(header);

  const dl = el("dl", "detail-card detail-list");

  const addRow = (labelText: string, valueNode: HTMLElement, tooltipText?: string) => {
    const row = el("div", "detail-row");
    const dt = el("dt", "detail-term");
    if (tooltipText) {
      const tipWrap = el("span", "term-label", labelText);
      attachProfileTooltip(tipWrap, tooltipText, "left");
      dt.appendChild(tipWrap);
    } else {
      dt.textContent = labelText;
    }
    const dd = el("dd", "detail-value");
    dd.appendChild(valueNode);
    row.appendChild(dt);
    row.appendChild(dd);
    dl.appendChild(row);
  };

  const numWrap = el("span", "meta-cin");
  numWrap.appendChild(el("span", "tabular", company.company_number));
  numWrap.appendChild(createCopyButton(company.company_number, "Copy"));
  addRow("CIN", numWrap, CIN_TOOLTIP);

  addRow("Industry", el("span", undefined, company.industry));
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
  addRow("Paid-up capital", capitalWrap, PUC_TOOLTIP);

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
  if (route.view === "records") {
    document.title = "All records — Company search";
    renderRecordsView(route.search, route.sortBy, route.sortDir);
    return;
  }
  if (route.view === "insights") {
    document.title = "Insights — Company search";
    renderInsightsPage();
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
    if (health.industries) knownIndustries = health.industries;
    if (health.bounds) knownBounds = health.bounds;
    syncBasicControls();
  })
  .catch(() => {
    // Non-fatal
  });

function hasAcceptedDisclaimer(): boolean {
  try {
    return window.localStorage.getItem(DISCLAIMER_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function showFirstVisitDisclaimer(): void {
  if (hasAcceptedDisclaimer()) return;
  if (document.querySelector(".disclaimer-backdrop")) return;

  const backdrop = el("div", "disclaimer-backdrop");
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-labelledby", "disclaimer-title");

  const modal = el("div", "disclaimer-modal");
  const title = el("h2", "disclaimer-title", "Testing disclaimer");
  title.id = "disclaimer-title";
  modal.appendChild(title);
  modal.appendChild(
    el("p", "disclaimer-text", "For testing purposes only, not real world data."),
  );

  const actions = el("div", "disclaimer-actions");

  const proceedBtn = el("button", "disclaimer-btn-primary", "Proceed to site");
  proceedBtn.type = "button";
  proceedBtn.addEventListener("click", () => {
    try {
      window.localStorage.setItem(DISCLAIMER_STORAGE_KEY, "1");
    } catch {
      // Ignore storage errors
    }
    backdrop.remove();
    if (searchInput && searchInput.isConnected) {
      searchInput.focus();
    }
  });

  const redirectLink = el("a", "disclaimer-btn-secondary", "No, I want real world data");
  redirectLink.href = FILESURE_URL;

  actions.appendChild(proceedBtn);
  actions.appendChild(redirectLink);
  modal.appendChild(actions);
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  proceedBtn.focus();
}

handleRoute();
showFirstVisitDisclaimer();
