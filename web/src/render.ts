import type { CompanyRecord } from "./api";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SVG_NS = "http://www.w3.org/2000/svg";

export function formatDate(iso: string): string {
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  const year = parts[0];
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  if (monthIdx < 0 || monthIdx > 11 || !Number.isFinite(day)) return iso;
  return `${day} ${MONTHS[monthIdx]} ${year}`;
}

export function formatCapital(inr: number): string {
  if (!Number.isFinite(inr) || inr <= 0) return "₹0";
  if (inr >= 10_000_000) {
    const cr = inr / 10_000_000;
    return `₹${trimDecimals(cr)} cr`;
  }
  if (inr >= 100_000) {
    const lakh = inr / 100_000;
    return `₹${trimDecimals(lakh)} lakh`;
  }
  return `₹${inr.toLocaleString("en-IN")}`;
}

function trimDecimals(val: number): string {
  return val >= 100 ? val.toFixed(0) : val.toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, v);
  }
  return node;
}

export function createStatusIndicator(status: string): HTMLElement {
  const statusClass =
    status === "Active"
      ? "status-active"
      : status === "Strike Off"
        ? "status-strike"
        : status === "Amalgamated"
          ? "status-amalgamated"
          : "status-liquidation";

  const badge = el("span", `status-corner ${statusClass}`);
  badge.title = status;
  badge.setAttribute("aria-label", `Status: ${status}`);

  const icon = svgEl("svg", {
    viewBox: "0 0 16 16",
    width: "16",
    height: "16",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    class: "status-icon",
  });

  if (status === "Active") {
    icon.appendChild(svgEl("circle", { cx: "8", cy: "8", r: "6" }));
    icon.appendChild(svgEl("path", { d: "M5.3 8.2l1.8 1.8 3.6-3.7" }));
  } else if (status === "Strike Off") {
    icon.appendChild(svgEl("circle", { cx: "8", cy: "8", r: "6" }));
    icon.appendChild(svgEl("path", { d: "M5.2 8h5.6" }));
  } else if (status === "Amalgamated") {
    icon.appendChild(svgEl("circle", { cx: "5.8", cy: "8", r: "3.3" }));
    icon.appendChild(svgEl("circle", { cx: "10.2", cy: "8", r: "3.3" }));
  } else {
    icon.appendChild(svgEl("circle", { cx: "8", cy: "8", r: "6" }));
    icon.appendChild(svgEl("path", { d: "M8 4.8v3.6M8 11h.01" }));
  }

  badge.appendChild(icon);
  badge.appendChild(el("span", "status-text", status));
  return badge;
}

/**
 * Append text to parent with matching terms wrapped in <strong>.
 * Strictly uses textContent and DOM nodes (never innerHTML).
 */
export function appendHighlightedText(
  parent: HTMLElement,
  text: string,
  terms: string[] | undefined,
): void {
  if (!terms || terms.length === 0 || !text) {
    parent.textContent = text;
    return;
  }

  const cleanTerms = Array.from(
    new Set(
      terms
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t.length >= 2),
    ),
  ).sort((a, b) => b.length - a.length);

  if (cleanTerms.length === 0) {
    parent.textContent = text;
    return;
  }

  const lower = text.toLowerCase();
  let cursor = 0;

  while (cursor < text.length) {
    let bestStart = -1;
    let bestLen = 0;

    for (const term of cleanTerms) {
      const idx = lower.indexOf(term, cursor);
      if (idx !== -1 && (bestStart === -1 || idx < bestStart)) {
        bestStart = idx;
        bestLen = term.length;
      }
    }

    if (bestStart === -1) {
      parent.appendChild(document.createTextNode(text.slice(cursor)));
      break;
    }

    if (bestStart > cursor) {
      parent.appendChild(document.createTextNode(text.slice(cursor, bestStart)));
    }

    let matchEnd = bestStart + bestLen;
    while (matchEnd < text.length && /[a-zA-Z0-9]/.test(text[matchEnd])) {
      matchEnd += 1;
    }

    const strong = document.createElement("strong");
    strong.textContent = text.slice(bestStart, matchEnd);
    parent.appendChild(strong);
    cursor = matchEnd;
  }
}

export function createCopyButton(value: string, label = "Copy"): HTMLButtonElement {
  const btn = el("button", "copy-btn", label);
  btn.type = "button";
  btn.setAttribute("aria-label", `Copy ${value}`);
  btn.addEventListener("click", async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      btn.textContent = "Copied";
    } catch {
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      btn.textContent = "Copied";
    }
    window.setTimeout(() => {
      btn.textContent = label;
    }, 1500);
  });
  return btn;
}

export function createCompanyRow(
  company: CompanyRecord,
  href: string,
  onNavigate: (href: string) => void,
  options?: { isRelated?: boolean },
): HTMLElement {
  const cardStatusClass =
    company.status === "Active"
      ? "card-status-active"
      : company.status === "Strike Off"
        ? "card-status-strike"
        : company.status === "Amalgamated"
          ? "card-status-amalgamated"
          : "card-status-liquidation";
  const card = el("article", `result-card ${cardStatusClass}`);

  const top = el("div", "result-top");
  const titleLink = el("a", "result-name");
  titleLink.href = href;
  titleLink.addEventListener("click", (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
    ev.preventDefault();
    onNavigate(href);
  });

  if (company.matched_field === "name" && !options?.isRelated) {
    appendHighlightedText(titleLink, company.name, company.highlight_terms);
  } else {
    titleLink.textContent = company.name;
  }

  top.appendChild(titleLink);
  top.appendChild(createStatusIndicator(company.status));
  card.appendChild(top);

  if (company.old_name) {
    const former = el("p", "result-former");
    former.appendChild(document.createTextNode("Formerly "));
    if (company.matched_field === "old_name" && !options?.isRelated) {
      appendHighlightedText(former, company.old_name, company.highlight_terms);
    } else {
      former.appendChild(document.createTextNode(company.old_name));
    }
    card.appendChild(former);
  }

  const meta = el("div", "result-meta");

  const cinGroup = el("span", "meta-cin");
  cinGroup.appendChild(el("span", "tabular", company.company_number));
  cinGroup.appendChild(createCopyButton(company.company_number, "Copy"));
  meta.appendChild(cinGroup);

  meta.appendChild(el("span", "meta-item", company.industry));
  meta.appendChild(el("span", "meta-item", company.state));
  meta.appendChild(el("span", "meta-item tabular", formatDate(company.incorporated)));
  meta.appendChild(el("span", "meta-item tabular", formatCapital(company.paid_up_capital_inr)));

  card.appendChild(meta);
  return card;
}
