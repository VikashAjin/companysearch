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

// Schematic geographic positions (0..360 x 0..420) for the 10 states
const STATE_COORDS: Record<string, { x: number; y: number; abbr: string }> = {
  Delhi: { x: 150, y: 112, abbr: "DL" },
  Rajasthan: { x: 102, y: 150, abbr: "RJ" },
  "Uttar Pradesh": { x: 202, y: 142, abbr: "UP" },
  Gujarat: { x: 78, y: 202, abbr: "GJ" },
  "West Bengal": { x: 266, y: 196, abbr: "WB" },
  Maharashtra: { x: 128, y: 244, abbr: "MH" },
  Telangana: { x: 178, y: 274, abbr: "TG" },
  Karnataka: { x: 132, y: 318, abbr: "KA" },
  "Tamil Nadu": { x: 170, y: 364, abbr: "TN" },
  Kerala: { x: 126, y: 368, abbr: "KL" },
};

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
      "Each block represents a company sized by paid-up capital and coloured by state. Hover to inspect or click to open.",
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

  // 2. State-wise geographic overview (schematic India map + percentage table)
  const mapCard = el("section", "viz-card");
  mapCard.appendChild(el("h2", "viz-title", "State-wise distribution"));
  mapCard.appendChild(
    el(
      "p",
      "viz-subtitle",
      "Share of total records across the 10 states. Click any state to view its companies.",
    ),
  );

  const mapGrid = el("div", "map-grid");

  const mapSvg = svgEl("svg", {
    viewBox: "0 0 360 420",
    class: "india-map-svg",
    role: "img",
    "aria-label": "State-wise distribution map of India",
  });

  // Simplified, clean India outline silhouette
  const indiaOutline = svgEl("path", {
    d: "M154 22 L176 34 L190 58 L178 76 L202 98 L224 114 L256 130 L282 138 L302 128 L314 146 L296 172 L288 206 L252 214 L232 232 L222 256 L206 286 L192 318 L184 356 L168 394 L148 396 L128 368 L112 332 L98 292 L88 250 L62 222 L48 196 L64 176 L88 164 L96 132 L120 100 L132 66 L142 36 Z",
    fill: "#f1f3f5",
    stroke: "#cfd5dd",
    "stroke-width": "1.5",
  });
  mapSvg.appendChild(indiaOutline);

  const maxPct = Math.max(...data.states.map((s) => s.percent), 1);
  for (const st of data.states) {
    const pos = STATE_COORDS[st.state];
    if (!pos) continue;
    const radius = 12 + (st.percent / maxPct) * 14;
    const color = STATE_COLORS[st.state] || "#d96b27";

    const g = svgEl("g", {
      class: "map-bubble-group",
      tabindex: "0",
      role: "button",
      "aria-label": `${st.state}: ${st.percent}% (${st.count} companies)`,
    });

    g.appendChild(
      svgEl("circle", {
        cx: String(pos.x),
        cy: String(pos.y),
        r: radius.toFixed(1),
        fill: color,
        "fill-opacity": "0.86",
        stroke: "#ffffff",
        "stroke-width": "2",
      }),
    );

    const abbr = svgEl("text", {
      x: String(pos.x),
      y: (pos.y - 1).toFixed(1),
      class: "map-abbr",
      "text-anchor": "middle",
    });
    abbr.textContent = pos.abbr;
    g.appendChild(abbr);

    const pctTxt = svgEl("text", {
      x: String(pos.x),
      y: (pos.y + 10).toFixed(1),
      class: "map-pct",
      "text-anchor": "middle",
    });
    pctTxt.textContent = `${st.percent}%`;
    g.appendChild(pctTxt);

    g.addEventListener("click", () => onFilterState(st.state));
    g.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        onFilterState(st.state);
      }
    });
    mapSvg.appendChild(g);
  }
  mapGrid.appendChild(mapSvg);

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
