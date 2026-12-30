import type { InsightsResponse, TreemapStateGroup } from "./api";
import { el, formatCapital } from "./render";

const SVG_NS = "http://www.w3.org/2000/svg";

// Restrained, readable palette for the 10 Indian states in the dataset
export const STATE_COLORS: Record<string, string> = {
  Maharashtra: "#d96b27",
  Karnataka: "#3b6ea5",
  "Tamil Nadu": "#2e7d5b",
  Gujarat: "#c49029",
  Delhi: "#7b5e99",
  "Uttar Pradesh": "#4a8999",
  Telangana: "#a85263",
  "West Bengal": "#6b8e4e",
  Rajasthan: "#c26d54",
  Kerala: "#58708a",
};

let indiaMapSvgPromise: Promise<string> | null = null;

function loadIndiaMapSvg(): Promise<string> {
  if (!indiaMapSvgPromise) {
    indiaMapSvgPromise = fetch("/maps/india-states.svg").then((res) => {
      if (!res.ok) {
        throw new Error(`Map request failed: ${res.status}`);
      }
      return res.text();
    });
  }
  return indiaMapSvgPromise;
}

function mountIndiaMap(
  host: HTMLElement,
  data: InsightsResponse,
  mapTip: HTMLElement,
  onFilterState: (state: string) => void,
): void {
  host.textContent = "";
  host.appendChild(el("p", "map-loading", "Loading map…"));

  const stateByName = new Map(data.states.map((s) => [s.state, s]));

  loadIndiaMapSvg()
    .then((rawSvg) => {
      if (!host.isConnected) return;
      const parser = new DOMParser();
      const doc = parser.parseFromString(rawSvg, "image/svg+xml");
      const sourceSvg = doc.documentElement;
      if (sourceSvg.tagName.toLowerCase() !== "svg") {
        throw new Error("Invalid map SVG");
      }

      const svg = document.importNode(sourceSvg, true) as unknown as SVGSVGElement;
      svg.setAttribute("class", "india-map-svg");
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", "State-wise company distribution map of India");

      const activeGroups: Array<{ group: SVGGElement; count: number }> = [];

      for (const node of Array.from(svg.querySelectorAll("g.map-region"))) {
        const group = node as SVGGElement;
        const stateName = group.getAttribute("data-state") || "";
        const st = stateByName.get(stateName);

        if (!st) {
          group.classList.add("is-inactive");
          group.removeAttribute("tabindex");
          group.removeAttribute("role");
          group.removeAttribute("aria-label");
          group.setAttribute("aria-hidden", "true");
          for (const path of Array.from(group.querySelectorAll("path"))) {
            path.setAttribute("fill", "#e8ebef");
            path.setAttribute("stroke", "#ffffff");
            path.setAttribute("stroke-width", "1");
          }
          continue;
        }

        const fill = STATE_COLORS[st.state] || "#64748b";
        group.classList.add("is-active");
        group.setAttribute("role", "button");
        group.setAttribute("tabindex", "0");
        group.setAttribute(
          "aria-label",
          `${st.state}: ${st.count} companies (${st.percent}%)`,
        );

        for (const path of Array.from(group.querySelectorAll("path"))) {
          path.setAttribute("fill", fill);
          path.setAttribute("stroke", "#ffffff");
          path.setAttribute("stroke-width", "1.2");
        }

        const showStateTip = () => {
          mapTip.textContent = `${st.state} · ${st.count} companies (${st.percent}%) · ${formatCapital(st.total_capital)}`;
        };
        group.addEventListener("mouseenter", showStateTip);
        group.addEventListener("focus", showStateTip);
        group.addEventListener("click", () => onFilterState(st.state));
        group.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            onFilterState(st.state);
          }
        });

        activeGroups.push({ group, count: st.count });
      }

      host.textContent = "";
      host.appendChild(svg);

      const labelLayer = svgEl("g", {
        class: "map-labels",
        "pointer-events": "none",
      });
      for (const { group, count } of activeGroups) {
        const bbox = group.getBBox();
        if (bbox.width <= 0 || bbox.height <= 0) continue;
        const cx = bbox.x + bbox.width / 2;
        const cy = bbox.y + bbox.height / 2;
        const label = svgEl("text", {
          x: cx.toFixed(1),
          y: cy.toFixed(1),
          class: "map-count-label",
          "text-anchor": "middle",
          "dominant-baseline": "central",
        });
        label.textContent = String(count);
        labelLayer.appendChild(label);
      }
      svg.appendChild(labelLayer);
    })
    .catch(() => {
      if (!host.isConnected) return;
      host.textContent = "";
      host.appendChild(el("p", "map-loading", "Unable to load India map."));
    });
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

interface LayoutRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Simple slice-and-dice recursive treemap layout sorted by descending value.
 */
function layoutTreemap<T extends { value: number }>(
  items: T[],
  rect: LayoutRect,
  horizontalFirst?: boolean,
): Array<{ item: T; rect: LayoutRect }> {
  const valid = items.filter((it) => it.value > 0).sort((a, b) => b.value - a.value);
  if (valid.length === 0 || rect.w <= 0 || rect.h <= 0) return [];
  if (valid.length === 1) return [{ item: valid[0], rect }];

  const total = valid.reduce((sum, it) => sum + it.value, 0);
  const splitHorizontal =
    horizontalFirst !== undefined ? horizontalFirst : rect.w >= rect.h;

  let acc = 0;
  let splitIdx = 1;
  const half = total / 2;
  for (let i = 0; i < valid.length; i++) {
    acc += valid[i].value;
    if (acc >= half && i + 1 < valid.length) {
      splitIdx = i + 1;
      break;
    }
  }

  const firstItems = valid.slice(0, splitIdx);
  const secondItems = valid.slice(splitIdx);
  const ratio = acc / total;

  if (splitHorizontal) {
    const w1 = rect.w * ratio;
    const left = { x: rect.x, y: rect.y, w: w1, h: rect.h };
    const right = { x: rect.x + w1, y: rect.y, w: rect.w - w1, h: rect.h };
    return [
      ...layoutTreemap(firstItems, left, !splitHorizontal),
      ...layoutTreemap(secondItems, right, !splitHorizontal),
    ];
  }

  const h1 = rect.h * ratio;
  const top = { x: rect.x, y: rect.y, w: rect.w, h: h1 };
  const bottom = { x: rect.x, y: rect.y + h1, w: rect.w, h: rect.h - h1 };
  return [
    ...layoutTreemap(firstItems, top, !splitHorizontal),
    ...layoutTreemap(secondItems, bottom, !splitHorizontal),
  ];
}

export function renderInsightsView(
  container: HTMLElement,
  data: InsightsResponse,
  onNavigateCompany: (slug: string, cin: string) => void,
  onFilterState: (state: string) => void,
  onFilterIndustry: (industry: string) => void,
): void {
  container.textContent = "";

  // Summary strip
  const summaryStrip = el("div", "insight-summary");
  const addStat = (label: string, value: string) => {
    const box = el("div", "summary-card");
    box.appendChild(el("span", "summary-label", label));
    box.appendChild(el("span", "summary-value tabular", value));
    summaryStrip.appendChild(box);
  };
  addStat("Total companies", data.total_records.toLocaleString("en-IN"));
  addStat("Total paid-up capital", formatCapital(data.total_capital));
  addStat("States", String(data.states.length));
  addStat("Industries", String(data.industries.length));
  container.appendChild(summaryStrip);

  // 1. Treemap by paid-up capital coloured by Indian state
  const treeCard = el("section", "viz-card");
  treeCard.appendChild(el("h2", "viz-title", "Paid-up capital treemap by state"));
  treeCard.appendChild(
    el(
      "p",
      "viz-subtitle",
      "Each block represents a company sized by paid-up capital and coloured by state.",
    ),
  );

  const tooltip = el("div", "viz-tooltip", "Hover a block to see company details");
  treeCard.appendChild(tooltip);

  const treeWrap = el("div", "treemap-wrap");
  const W = 720;
  const H = 360;
  const svg = svgEl("svg", {
    viewBox: `0 0 ${W} ${H}`,
    class: "treemap-svg",
    role: "img",
    "aria-label": "Treemap of companies by paid-up capital grouped by state",
  });

  const stateNodes = layoutTreemap(
    data.treemap.map((g: TreemapStateGroup) => ({ ...g, value: g.total_capital })),
    { x: 0, y: 0, w: W, h: H },
  );

  for (const { item: stateGroup, rect: sRect } of stateNodes) {
    const fill = STATE_COLORS[stateGroup.state] || "#64748b";
    const companyNodes = layoutTreemap(
      stateGroup.companies.map((c) => ({ ...c, value: c.paid_up_capital_inr })),
      {
        x: sRect.x + 1,
        y: sRect.y + 1,
        w: Math.max(0, sRect.w - 2),
        h: Math.max(0, sRect.h - 2),
      },
    );

    for (const { item: company, rect: cRect } of companyNodes) {
      if (cRect.w < 1.5 || cRect.h < 1.5) continue;
      const cell = svgEl("rect", {
        x: cRect.x.toFixed(1),
        y: cRect.y.toFixed(1),
        width: Math.max(0.8, cRect.w - 0.6).toFixed(1),
        height: Math.max(0.8, cRect.h - 0.6).toFixed(1),
        fill,
        "fill-opacity": company.status === "Active" ? "0.9" : "0.62",
        stroke: "#ffffff",
        "stroke-width": "0.5",
        class: "treemap-cell",
        tabindex: "0",
      });

      const showTip = () => {
        tooltip.textContent = `${company.name} · ${stateGroup.state} · ${formatCapital(company.paid_up_capital_inr)} · ${company.status}`;
      };
      cell.addEventListener("mouseenter", showTip);
      cell.addEventListener("focus", showTip);
      cell.addEventListener("click", () =>
        onNavigateCompany(company.slug, company.company_number),
      );
      cell.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          onNavigateCompany(company.slug, company.company_number);
        }
      });
      svg.appendChild(cell);
    }

    // Subtle state border and label when box is large enough
    const outline = svgEl("rect", {
      x: sRect.x.toFixed(1),
      y: sRect.y.toFixed(1),
      width: sRect.w.toFixed(1),
      height: sRect.h.toFixed(1),
      fill: "none",
      stroke: "#ffffff",
      "stroke-width": "2",
      "pointer-events": "none",
    });
    svg.appendChild(outline);

    if (sRect.w >= 68 && sRect.h >= 28) {
      const label = svgEl("text", {
        x: (sRect.x + 6).toFixed(1),
        y: (sRect.y + 16).toFixed(1),
        class: "treemap-label",
        "pointer-events": "none",
      });
      label.textContent = stateGroup.state;
      svg.appendChild(label);
    }
  }

  treeWrap.appendChild(svg);
  treeCard.appendChild(treeWrap);

  const legend = el("div", "state-legend");
  for (const st of data.states) {
    const btn = el("button", "legend-item");
    btn.type = "button";
    const swatch = el("span", "legend-swatch");
    swatch.style.backgroundColor = STATE_COLORS[st.state] || "#64748b";
    btn.appendChild(swatch);
    btn.appendChild(el("span", undefined, `${st.state} (${st.count})`));
    btn.addEventListener("click", () => onFilterState(st.state));
    legend.appendChild(btn);
  }
  treeCard.appendChild(legend);
  container.appendChild(treeCard);

  // 2. State-wise geographic overview (india-map-studio boundaries + percentage table)
  const mapCard = el("section", "viz-card");
  mapCard.id = "state-map";
  mapCard.appendChild(el("h2", "viz-title", "State-wise distribution"));

  const mapTip = el("div", "viz-tooltip", "Hover a state to view its share");
  mapCard.appendChild(mapTip);

  const mapGrid = el("div", "map-grid");
  const mapHost = el("div", "india-map-wrap");
  mapGrid.appendChild(mapHost);

  // Clean percentage table beside map
  const stateTable = el("table", "mini-table");
  const thead = document.createElement("thead");
  const hrow = document.createElement("tr");
  for (const h of ["State", "Companies", "Share", "Capital"]) {
    hrow.appendChild(el("th", undefined, h));
  }
  thead.appendChild(hrow);
  stateTable.appendChild(thead);

  const tbody = document.createElement("tbody");
  for (const st of data.states) {
    const tr = document.createElement("tr");
    const tdName = document.createElement("td");
    const btn = el("button", "table-link", st.state);
    btn.type = "button";
    btn.addEventListener("click", () => onFilterState(st.state));
    tdName.appendChild(btn);
    tr.appendChild(tdName);
    tr.appendChild(el("td", "tabular", String(st.count)));
    tr.appendChild(el("td", "tabular", `${st.percent}%`));
    tr.appendChild(el("td", "tabular", formatCapital(st.total_capital)));
    tbody.appendChild(tr);
  }
  stateTable.appendChild(tbody);
  mapGrid.appendChild(stateTable);

  mapCard.appendChild(mapGrid);
  container.appendChild(mapCard);
  mountIndiaMap(mapHost, data, mapTip, onFilterState);

  // 3. Industry breakdown
  const indCard = el("section", "viz-card");
  indCard.appendChild(el("h2", "viz-title", "Companies by industry"));
  indCard.appendChild(
    el(
      "p",
      "viz-subtitle",
      "Grouped from sector keywords in each registered company name. Click any industry to filter.",
    ),
  );

  const maxInd = Math.max(...data.industries.map((i) => i.count), 1);
  const barList = el("div", "bar-list");
  for (const ind of data.industries) {
    const row = el("button", "bar-row");
    row.type = "button";
    row.addEventListener("click", () => onFilterIndustry(ind.industry));

    row.appendChild(el("span", "bar-name", ind.industry));
    const track = el("span", "bar-track");
    const fill = el("span", "bar-fill");
    fill.style.width = `${Math.max(2, (ind.count / maxInd) * 100).toFixed(1)}%`;
    track.appendChild(fill);
    row.appendChild(track);
    row.appendChild(el("span", "bar-meta tabular", `${ind.count} (${ind.percent}%)`));
    barList.appendChild(row);
  }
  indCard.appendChild(barList);
  container.appendChild(indCard);
}
