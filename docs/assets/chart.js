// South Indian birth chart (jatagam) renderer. Pure functions so they can be
// tested in Node; the browser wires them to the Jatagam button in app.js.
//
// South Indian convention: the twelve rasis are FIXED to boxes (Mesha is
// always the second box of the top row, running clockwise), grahas are placed
// into their rasis, and the lagna's box carries the ascendant mark.

export const RASI_BOXES = [
  { sign: "Meena", row: 0, col: 0 },
  { sign: "Mesha", row: 0, col: 1 },
  { sign: "Vrishabha", row: 0, col: 2 },
  { sign: "Mithuna", row: 0, col: 3 },
  { sign: "Kumbha", row: 1, col: 0 },
  { sign: "Kataka", row: 1, col: 3 },
  { sign: "Makara", row: 2, col: 0 },
  { sign: "Simha", row: 2, col: 3 },
  { sign: "Dhanus", row: 3, col: 0 },
  { sign: "Vrischika", row: 3, col: 1 },
  { sign: "Tula", row: 3, col: 2 },
  { sign: "Kanya", row: 3, col: 3 },
];

export const GRAHA_ORDER = ["Su", "Mo", "Ma", "Me", "Ju", "Ve", "Sa", "Ra", "Ke"];

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export function degText(deg) {
  const d = Math.floor(deg);
  const m = Math.round((deg - d) * 60) % 60;
  return `${d}°${String(m).padStart(2, "0")}′`;
}

function grahaTitle(code, planet) {
  if (!planet) return code === "La" ? "Lagna (ascendant)" : code;
  const retro = planet.retro && code !== "Ke" ? " (retrograde)" : "";
  return `${planet.name} — ${degText(planet.deg)} ${planet.rasi}, ${planet.nakshatra} pada ${planet.pada}${retro}`;
}

/** Render the 4×4 South Indian square chart as an HTML string. */
export function renderSouthIndianChart(chart, opts = {}) {
  if (!chart || !chart.rasis) return "";
  const boxes = RASI_BOXES.map(({ sign, row, col }) => {
    const occupants = chart.rasis[sign] || [];
    const isLagna = chart.lagna === sign;
    const chips = occupants.map((code) => {
      const planet = chart.planets?.[code];
      const title = code === "La" ? "Lagna (ascendant)" : grahaTitle(code, planet);
      const retro = planet?.retro && code !== "Ke" && code !== "Ra"
        ? `<span class="retro" aria-label="retrograde">*</span>`
        : "";
      return `<span class="graha graha-${esc(code)}" title="${esc(title)}">${esc(code)}${retro}</span>`;
    }).join("");
    return `<div class="rasi-box${isLagna ? " lagna" : ""}" style="grid-row:${row + 1};grid-column:${col + 1}" data-sign="${esc(sign)}">
      <span class="rasi-name">${esc(sign)}</span>
      <span class="grahas">${chips}</span>
    </div>`;
  }).join("");

  const center = `
    <div class="chart-center" style="grid-row:2 / span 2;grid-column:2 / span 2">
      <strong>${esc(opts.name || "Jatagam")}</strong>
      ${opts.birthText ? `<span>${esc(opts.birthText)}</span>` : ""}
      <span>Lagna: ${esc(chart.lagna)}</span>
    </div>`;

  return `<div class="si-chart" role="img" aria-label="South Indian birth chart, lagna ${esc(chart.lagna)}">${boxes}${center}</div>`;
}

/** Planet glyphs for the positions table (decorative; names stay in the text). */
const GRAHA_GLYPH = { Su: "☉", Mo: "☽", Ma: "♂", Me: "☿", Ju: "♃", Ve: "♀", Sa: "♄", Ra: "☊", Ke: "☋" };

/**
 * Turn a plain-text reading into safe HTML: paragraphs on blank lines, single
 * newlines as line breaks, `**bold**` and `- ` / `* ` bullet lines.
 *
 * @param {string} text Commentary text (untrusted: it is escaped first).
 * @returns {string} HTML made only of p, ul, li, br and strong.
 */
export function narrativeHTML(text) {
  const inline = (line) => esc(line).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  return String(text || "")
    .trim()
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
      if (!lines.length) return "";
      if (lines.every((l) => /^[-*•]\s+/.test(l))) {
        return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^[-*•]\s+/, ""))}</li>`).join("")}</ul>`;
      }
      return `<p>${lines.map(inline).join("<br>")}</p>`;
    })
    .join("");
}

/**
 * The "Jothishi's reading" section, or "" when no narrative exists.
 *
 * @param {{commentary?: string, traits?: string[], commentary_meta?: {source?: string, model?: string, generated?: string}}} chart Chart payload.
 * @returns {string} HTML for the traits and narrative.
 */
export function renderReading(chart) {
  const traits = (chart.traits || []).map((t) => `<li class="jyotish-trait">${esc(String(t))}</li>`).join("");
  const text = narrativeHTML(chart.commentary);
  if (!traits && !text) return "";
  const meta = chart.commentary_meta || {};
  const ai = meta.source === "ai";
  const note = ai
    ? `AI-assisted interpretation${meta.generated ? ` · ${esc(meta.generated)}` : ""}. Offered for reflection in the South Indian (Parashari) tradition, not as a prediction.`
    : "Offered for reflection in the South Indian (Parashari) tradition, not as a prediction.";
  return `<section class="jg-reading" aria-labelledby="jg-reading-h">
    <h3 id="jg-reading-h">Jothishi’s reading</h3>
    ${traits ? `<ul class="jyotish-traits">${traits}</ul>` : ""}
    ${text ? `<div class="chart-commentary">${text}</div>` : ""}
    <p class="jg-note">${note}</p>
  </section>`;
}

/** Render the summary cards, reading and positions table (goes beside the chart, and prints). */
export function renderChartReport(chart, opts = {}) {
  if (!chart || !chart.planets) return "";
  const rows = [];
  rows.push(`<tr class="row-lagna"><td class="sym" aria-hidden="true">↗</td><th scope="row">Lagna</th><td>${esc(chart.lagna)}</td><td>${esc(degText(chart.lagna_deg || 0))}</td><td>—</td><td>—</td><td></td></tr>`);
  for (const code of GRAHA_ORDER) {
    const p = chart.planets[code];
    if (!p) continue;
    rows.push(`<tr>
      <td class="sym" aria-hidden="true">${GRAHA_GLYPH[code] || ""}</td>
      <th scope="row">${esc(p.name)}</th>
      <td>${esc(p.rasi)}</td>
      <td>${esc(degText(p.deg))}</td>
      <td>${esc(p.nakshatra)}</td>
      <td>${esc(p.pada)}</td>
      <td>${p.retro && code !== "Ra" && code !== "Ke" ? `<span class="retro-badge">Retrograde</span>` : ""}</td>
    </tr>`);
  }
  const moon = chart.moon || {};
  return `<div class="chart-report">
    <ul class="chart-summary">
      <li><span class="k">Lagna</span><strong>${esc(chart.lagna)}</strong><small>${esc(degText(chart.lagna_deg || 0))}</small></li>
      <li><span class="k">Moon rashi</span><strong>${esc(moon.rashi || "—")}</strong></li>
      <li><span class="k">Janma nakshatra</span><strong>${esc(moon.nakshatra || "—")}</strong>${moon.pada ? `<small>pada ${esc(moon.pada)}</small>` : ""}</li>
    </ul>
    ${renderReading(chart)}
    <section class="jg-positions">
      <h3>Graha positions</h3>
      <div class="chart-table-wrap">
        <table class="chart-table">
          <thead><tr><th aria-hidden="true"></th><th>Graha</th><th>Rasi</th><th>Degree</th><th>Nakshatra</th><th>Pada</th><th></th></tr></thead>
          <tbody>${rows.join("")}</tbody>
        </table>
      </div>
    </section>
    ${opts.disclaimer ? `<p class="chart-disclaimer">${esc(opts.disclaimer)}</p>` : ""}
    <p class="chart-engine">Cast by Surya Vadyaar: Drik ganita, Lahiri ayanamsa (sidereal). Birth time in the birthplace's local time zone.</p>
  </div>`;
}

/** Full modal body: chart + report together. */
export function renderJatagam(chart, opts = {}) {
  const grid = renderSouthIndianChart(chart, opts);
  const report = renderChartReport(chart, opts);
  if (!grid && !report) return "";
  return `<div class="jatagam">${grid}${report}</div>`;
}
