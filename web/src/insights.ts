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

// Real lat/lon projected positions inside viewBox 0 0 380 420
// Projection: lon 68.0..97.5 -> x 20..360, lat 37.2..6.5 -> y 14..404
const STATE_COORDS: Record<string, { x: number; y: number; abbr: string }> = {
  Delhi: { x: 126, y: 122, abbr: "DL" },
  Rajasthan: { x: 87, y: 147, abbr: "RJ" },
  "Uttar Pradesh": { x: 168, y: 145, abbr: "UP" },
  Gujarat: { x: 56, y: 199, abbr: "GJ" },
  "West Bengal": { x: 249, y: 202, abbr: "WB" },
  Maharashtra: { x: 109, y: 246, abbr: "MH" },
  Telangana: { x: 146, y: 268, abbr: "TG" },
  Karnataka: { x: 109, y: 299, abbr: "KA" },
  "Tamil Nadu": { x: 143, y: 345, abbr: "TN" },
  Kerala: { x: 114, y: 353, abbr: "KL" },
};

// High-fidelity outline of India in the same lat/lon projection (0..380 x 0..420)
const INDIA_OUTLINE_PATH =
  "M121 18 L134 21 L147 28 L156 38 L161 48 L156 61 L160 72 L151 82 L144 92 " +
  "L154 102 L166 112 L180 120 L199 127 L218 133 L236 138 L244 132 L252 135 " +
  "L256 146 L269 144 L283 136 L296 126 L310 116 L325 110 L338 114 L349 124 " +
  "L352 136 L342 146 L332 158 L322 172 L316 186 L312 204 L305 218 L299 208 " +
  "L295 194 L289 182 L281 184 L276 196 L268 190 L264 176 L278 168 L290 162 " +
  "L274 162 L256 168 L254 182 L258 198 L256 212 L248 220 L236 220 L224 226 " +
  "L216 238 L206 248 L194 260 L182 274 L172 288 L162 304 L158 320 L158 338 " +
  "L156 356 L148 370 L140 384 L132 396 L124 398 L117 386 L111 372 L106 354 " +
  "L101 334 L94 314 L88 292 L82 270 L76 248 L72 226 L68 208 L60 212 L50 220 " +
  "L39 224 L30 216 L29 204 L36 196 L28 190 L24 178 L32 170 L46 172 L54 162 " +
  "L48 148 L56 134 L70 120 L84 106 L94 94 L100 82 L94 70 L98 54 L106 38 L114 26 Z";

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

  // 2. State-wise geographic overview (schematic India map + percentage table)
  const mapCard = el("section", "viz-card");
  mapCard.appendChild(el("h2", "viz-title", "State-wise distribution"));

  const mapTip = el("div", "viz-tooltip", "Hover a state marker to view its share");
  mapCard.appendChild(mapTip);

  const mapGrid = el("div", "map-grid");

  const mapSvg = svgEl("svg", {
    viewBox: "0 0 380 420",
    class: "india-map-svg",
    role: "img",
    "aria-label": "State-wise distribution map of India",
  });

  // High-fidelity India geographic silhouette
  const indiaOutline = svgEl("path", {
    d: INDIA_OUTLINE_PATH,
    fill: "#eef0f3",
    stroke: "#b8c0cc",
    "stroke-width": "1.6",
    "stroke-linejoin": "round",
  });
  mapSvg.appendChild(indiaOutline);

  // Subtle graticule lines for geographic reference
  for (const latY of [100, 180, 260, 340]) {
    mapSvg.appendChild(
      svgEl("line", {
        x1: "20",
        y1: String(latY),
        x2: "360",
        y2: String(latY),
        stroke: "#e3e7ed",
        "stroke-width": "0.8",
        "stroke-dasharray": "3 4",
      }),
    );
  }

  const maxPct = Math.max(...data.states.map((s) => s.percent), 1);
  for (const st of data.states) {
    const pos = STATE_COORDS[st.state];
    if (!pos) continue;
    const radius = 11 + (st.percent / maxPct) * 13;
    const color = STATE_COLORS[st.state] || "#d96b27";

    const g = svgEl("g", {
      class: "map-bubble-group",
      tabindex: "0",
      role: "button",
      "aria-label": `${st.state}: ${st.percent}% (${st.count} companies)`,
    });

    const showStateTip = () => {
      mapTip.textContent = `${st.state} · ${st.count} companies (${st.percent}%) · ${formatCapital(st.total_capital)}`;
    };
    g.addEventListener("mouseenter", showStateTip);
    g.addEventListener("focus", showStateTip);

    g.appendChild(
      svgEl("circle", {
        cx: String(pos.x),
        cy: String(pos.y),
        r: radius.toFixed(1),
        fill: color,
        "fill-opacity": "0.88",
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
