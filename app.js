(async function () {
  "use strict";

  /* ================================================================
     CONSTANTS
     ================================================================ */
  const CKAN_SQL =
    "https://data.boston.gov/api/3/action/datastore_search_sql";
  const RESOURCE_2026 = "1a0b420d-99f1-4887-9851-990b2a5a6e17";
  const RESOURCE_2025 = "9d7c2214-4709-478a-a2e8-fb2020a5bb94";
  const GEOJSON_URL =
    "https://data.boston.gov/dataset/bf1a7b50-4c72-4637-b0fa-11d632e3aff1/resource/e5849875-a6f6-4c9c-9d8a-5048b0fbd03e/download/boston_neighborhood_boundaries.geojson";

  const SEASON_START = "2025-11-01";
  const SEASON_END = "2026-03-31";

  const FIELDS =
    "case_enquiry_id, open_dt, closed_dt, case_status, neighborhood, type, latitude, longitude";

  const SQL_2026 = `SELECT ${FIELDS} FROM "${RESOURCE_2026}" WHERE type ILIKE '%snow%' OR type ILIKE '%plow%'`;
  const SQL_2025 = `SELECT ${FIELDS} FROM "${RESOURCE_2025}" WHERE (type ILIKE '%snow%' OR type ILIKE '%plow%') AND open_dt >= '${SEASON_START}'`;

  /* ----------------------------------------------------------------
     Neighborhood name normalization
     311 API name  →  canonical display name
     ---------------------------------------------------------------- */
  const HOOD_311_TO_CANONICAL = {
    Allston: "Allston/Brighton",
    "Allston / Brighton": "Allston/Brighton",
    "Allston/Brighton": "Allston/Brighton",
    Brighton: "Allston/Brighton",
    "Back Bay": "Back Bay",
    "Back Bay / Beacon Hill": "Back Bay",
    "Beacon Hill": "Beacon Hill",
    Boston: null,
    Charlestown: "Charlestown",
    Dorchester: "Dorchester",
    Downtown: "Downtown",
    "Downtown / Financial District": "Downtown",
    "East Boston": "East Boston",
    Fenway: "Fenway/Longwood",
    "Fenway / Kenmore / Audubon Circle / Longwood": "Fenway/Longwood",
    "Greater Mattapan": "Mattapan",
    Mattapan: "Mattapan",
    "Hyde Park": "Hyde Park",
    "Jamaica Plain": "Jamaica Plain",
    "Mission Hill": "Mission Hill",
    "North End": "Downtown",
    Roslindale: "Roslindale",
    Roxbury: "Roxbury",
    "South Boston": "South Boston",
    "South Boston / South Boston Waterfront": "South Boston",
    "South End": "South End",
    "West End": "Beacon Hill",
    "West Roxbury": "West Roxbury",
  };

  /* canonical display name  →  GeoJSON polygon name(s) */
  const CANONICAL_TO_GEO = {
    "Allston/Brighton": ["Allston", "Brighton"],
    "Back Bay": ["Back Bay", "Bay Village"],
    "Beacon Hill": ["Beacon Hill", "West End"],
    Charlestown: ["Charlestown"],
    Dorchester: ["Dorchester"],
    Downtown: ["Downtown", "Chinatown", "Leather District", "North End"],
    "East Boston": ["East Boston"],
    "Fenway/Longwood": ["Fenway", "Longwood Medical Area"],
    "Hyde Park": ["Hyde Park"],
    "Jamaica Plain": ["Jamaica Plain"],
    Mattapan: ["Mattapan"],
    "Mission Hill": ["Mission Hill"],
    Roslindale: ["Roslindale"],
    Roxbury: ["Roxbury"],
    "South Boston": ["South Boston", "South Boston Waterfront"],
    "South End": ["South End"],
    "West Roxbury": ["West Roxbury"],
  };

  /* static population (2020 Census) & road-mile estimates */
  const HOOD_STATS = {
    "Allston/Brighton": { population: 72029, roadMiles: 92.7 },
    "Back Bay": { population: 28839, roadMiles: 25.1 },
    "Beacon Hill": { population: 12854, roadMiles: 18.3 },
    Charlestown: { population: 19663, roadMiles: 27.8 },
    Dorchester: { population: 128872, roadMiles: 170.2 },
    Downtown: { population: 22157, roadMiles: 38.6 },
    "East Boston": { population: 47081, roadMiles: 52.4 },
    "Fenway/Longwood": { population: 42050, roadMiles: 24.6 },
    "Hyde Park": { population: 39484, roadMiles: 69.3 },
    "Jamaica Plain": { population: 44700, roadMiles: 56.2 },
    Mattapan: { population: 26781, roadMiles: 39.5 },
    "Mission Hill": { population: 18292, roadMiles: 12.8 },
    Roslindale: { population: 33628, roadMiles: 52.1 },
    Roxbury: { population: 56288, roadMiles: 55.9 },
    "South Boston": { population: 38892, roadMiles: 44.7 },
    "South End": { population: 34399, roadMiles: 22.5 },
    "West Roxbury": { population: 33390, roadMiles: 62.8 },
  };

  /* choropleth colour bins */
  const CLOSURE_BINS = [
    { min: 0, max: 40, color: "#d73027", label: "0\u201340 %" },
    { min: 40, max: 55, color: "#fc8d59", label: "40\u201355 %" },
    { min: 55, max: 70, color: "#fee08b", label: "55\u201370 %" },
    { min: 70, max: 82, color: "#d9ef8b", label: "70\u201382 %" },
    { min: 82, max: 92, color: "#91cf60", label: "82\u201392 %" },
    { min: 92, max: 101, color: "#1a9850", label: "92\u2013100 %" },
  ];
  const NO_DATA_COLOR = "#e0e0e0";

  /* ================================================================
     DATA FETCHING
     ================================================================ */
  function buildUrl(sql) {
    return `${CKAN_SQL}?sql=${encodeURIComponent(sql)}`;
  }

  async function fetchSnowData() {
    const [r26, r25] = await Promise.all([
      fetch(buildUrl(SQL_2026)).then((r) => r.json()),
      fetch(buildUrl(SQL_2025)).then((r) => r.json()),
    ]);
    if (!r26.success) throw new Error("2026 CKAN query failed");
    if (!r25.success) throw new Error("2025 CKAN query failed");
    return [...r26.result.records, ...r25.result.records];
  }

  async function fetchGeoJSON() {
    return fetch(GEOJSON_URL).then((r) => r.json());
  }

  /* ================================================================
     DATA PROCESSING
     ================================================================ */
  function normalizeRecords(raw) {
    const out = [];
    for (const r of raw) {
      const hood = r.neighborhood ? r.neighborhood.trim() : "";
      const canonical = HOOD_311_TO_CANONICAL[hood];
      if (canonical === null || canonical === undefined) continue;
      const openDt = r.open_dt ? new Date(r.open_dt) : null;
      if (!openDt || isNaN(openDt)) continue;
      out.push({
        openDt,
        closedDt: r.closed_dt ? new Date(r.closed_dt) : null,
        openDate: openDt.toISOString().slice(0, 10),
        status: r.case_status,
        neighborhood: canonical,
      });
    }
    return out;
  }

  function computeSummary(records) {
    const total = records.length;
    const closed = records.filter((r) => r.status === "Closed").length;
    const rate = total > 0 ? (closed / total) * 100 : 0;
    const latestDate = records.reduce(
      (max, r) => (r.openDt > max ? r.openDt : max),
      new Date(0)
    );
    return { total, closed, rate, latestDate };
  }

  function computeDailyData(records) {
    const byDate = {};
    for (const r of records) {
      const d = r.openDate;
      if (!byDate[d]) byDate[d] = { date: d, filed: 0, closed: 0 };
      byDate[d].filed++;
      if (r.status === "Closed") byDate[d].closed++;
    }
    return Object.values(byDate)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-7);
  }

  function computeNeighborhoodData(records) {
    const byHood = {};
    for (const r of records) {
      const n = r.neighborhood;
      if (!byHood[n]) byHood[n] = { neighborhood: n, filed: 0, closed: 0 };
      byHood[n].filed++;
      if (r.status === "Closed") byHood[n].closed++;
    }
    return Object.values(byHood).map((h) => {
      const s = HOOD_STATS[h.neighborhood] || {
        population: 0,
        roadMiles: 0,
      };
      const rate = h.filed > 0 ? (h.closed / h.filed) * 100 : 0;
      return {
        ...h,
        rate,
        miles: s.roadMiles,
        population: s.population,
        requestsPerRoadMile: s.roadMiles > 0 ? h.filed / s.roadMiles : 0,
        requestsPerThousand:
          s.population > 0 ? (h.filed / s.population) * 1000 : 0,
      };
    });
  }

  function buildMapGeoJSON(geo, hoodData) {
    const lookup = {};
    for (const d of hoodData) lookup[d.neighborhood] = d;

    const features = [];
    for (const [canonical, polyNames] of Object.entries(CANONICAL_TO_GEO)) {
      const polys = geo.features.filter((f) =>
        polyNames.includes(f.properties.Name || f.properties.name)
      );
      if (!polys.length) continue;

      let merged = polys[0];
      for (let i = 1; i < polys.length; i++) {
        try {
          merged = turf.union(merged, polys[i]);
        } catch (_) {
          /* keep previous merged if union fails */
        }
      }

      const stats = lookup[canonical] || { filed: 0, closed: 0, rate: 0 };
      merged.properties = {
        name: canonical,
        filed: stats.filed,
        closed: stats.closed,
        rate: stats.rate,
      };
      features.push(merged);
    }
    return { type: "FeatureCollection", features };
  }

  /* ================================================================
     UI — Summary cards
     ================================================================ */
  function renderSummary(summary) {
    document.getElementById("rangeText").textContent =
      "Nov 1, 2025 \u2013 Mar 31, 2026";
    document.getElementById("totalFiledCount").textContent =
      summary.total.toLocaleString();
    document.getElementById("totalClosedCount").textContent =
      summary.closed.toLocaleString();
    document.getElementById("overallClosureRate").textContent =
      summary.rate.toFixed(1) + "%";
    document.getElementById("dataThroughDate").textContent =
      summary.latestDate.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
  }

  /* ================================================================
     UI — Daily bar charts
     ================================================================ */
  const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  function renderDailyBars(dailyData) {
    const reqEl = document.getElementById("dailyRequestsBars");
    const closEl = document.getElementById("dailyClosedBars");
    const reqEmpty = document.getElementById("dailyRequestsEmpty");
    const closEmpty = document.getElementById("dailyClosedEmpty");

    if (!dailyData.length) {
      reqEl.hidden = true;
      closEl.hidden = true;
      reqEmpty.hidden = false;
      closEmpty.hidden = false;
      reqEmpty.textContent = "No daily data available.";
      closEmpty.textContent = "No daily data available.";
      return;
    }

    reqEl.style.setProperty("--bar-count", dailyData.length);
    closEl.style.setProperty("--bar-count", dailyData.length);

    const maxFiled = Math.max(...dailyData.map((d) => d.filed));
    const maxClosed = Math.max(...dailyData.map((d) => d.closed), 1);

    function build(container, getValue, maxVal) {
      container.innerHTML = "";
      for (const day of dailyData) {
        const dt = new Date(day.date + "T12:00:00");
        const val = getValue(day);
        const pct = maxVal > 0 ? (val / maxVal) * 100 : 0;

        const g = document.createElement("div");
        g.className = "bar-group";
        g.innerHTML = `
          <div class="bar-stack single">
            <div class="bar primary" style="height:${Math.max(pct, 1)}%"></div>
          </div>
          <span class="bar-value">${val.toLocaleString()}</span>
          <span class="bar-label">
            <span class="bar-day">${DAY_NAMES[dt.getDay()]}</span>
            <span class="bar-date">${dt.getMonth() + 1}/${dt.getDate()}</span>
          </span>`;
        container.appendChild(g);
      }
    }

    build(reqEl, (d) => d.filed, maxFiled);
    build(closEl, (d) => d.closed, maxClosed);
  }

  /* ================================================================
     UI — Leaflet choropleth map
     ================================================================ */
  function getColor(rate) {
    for (const bin of CLOSURE_BINS) {
      if (rate >= bin.min && rate < bin.max) return bin.color;
    }
    return CLOSURE_BINS[CLOSURE_BINS.length - 1].color;
  }

  function renderMap(mapGeo) {
    const map = L.map("clearanceMap", {
      zoomSnap: 0.25,
      scrollWheelZoom: false,
    });

    L.tileLayer(
      "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
      {
        attribution:
          '\u00a9 <a href="https://carto.com/">CARTO</a>',
        maxZoom: 18,
      }
    ).addTo(map);

    function style(f) {
      return {
        fillColor:
          f.properties.filed > 0
            ? getColor(f.properties.rate)
            : NO_DATA_COLOR,
        weight: 1.5,
        opacity: 1,
        color: "#ffffff",
        fillOpacity: 0.75,
      };
    }

    let geoLayer;

    function onEachFeature(feature, layer) {
      const p = feature.properties;
      layer.bindTooltip(
        `<div class="name">${p.name}</div>
         <div>${p.rate.toFixed(1)}% closed</div>
         <div>${p.filed.toLocaleString()} filed / ${p.closed.toLocaleString()} closed</div>`,
        { className: "map-tooltip", sticky: true }
      );
      layer.on({
        mouseover: (e) => {
          e.target.setStyle({ weight: 3, color: "#333" });
          e.target.bringToFront();
        },
        mouseout: (e) => geoLayer.resetStyle(e.target),
      });
    }

    geoLayer = L.geoJSON(mapGeo, { style, onEachFeature }).addTo(map);
    map.fitBounds(geoLayer.getBounds(), { padding: [20, 20] });

    renderLegend();
  }

  function renderLegend() {
    const el = document.getElementById("mapLegend");
    let h = "<h3>Closure rate</h3>";
    for (const bin of CLOSURE_BINS) {
      h += `<div class="legend-row">
        <span class="legend-chip" style="background:${bin.color}"></span>
        <span>${bin.label}</span></div>`;
    }
    h += `<div class="legend-row">
      <span class="legend-chip" style="background:${NO_DATA_COLOR}"></span>
      <span>No data</span></div>
      <p class="legend-note">Closure rate = closed requests \u00f7 total requests filed this winter season.</p>`;
    el.innerHTML = h;
  }

  /* ================================================================
     UI — Sortable neighbourhood table
     ================================================================ */
  let tableData = [];
  let currentSort = { key: "rate", direction: "desc" };

  function renderTable(hoodData) {
    tableData = hoodData;
    setupSorting();
    sortAndRender();
  }

  function sortAndRender() {
    const { key, direction } = currentSort;
    const sorted = [...tableData].sort((a, b) => {
      let va = a[key],
        vb = b[key];
      if (typeof va === "string") {
        va = va.toLowerCase();
        vb = vb.toLowerCase();
      }
      if (va < vb) return direction === "asc" ? -1 : 1;
      if (va > vb) return direction === "asc" ? 1 : -1;
      return 0;
    });

    document.getElementById("neighborhoodTableBody").innerHTML = sorted
      .map(
        (r) => `<tr>
        <td>${r.neighborhood}</td>
        <td>${r.rate.toFixed(1)}%</td>
        <td>${r.filed.toLocaleString()}</td>
        <td>${r.closed.toLocaleString()}</td>
        <td>${r.miles.toFixed(1)}</td>
        <td>${r.requestsPerRoadMile.toFixed(2)}</td>
        <td>${r.population.toLocaleString()}</td>
        <td>${r.requestsPerThousand.toFixed(2)}</td>
      </tr>`
      )
      .join("");
  }

  function setupSorting() {
    document.querySelectorAll(".sort-button[data-sort-key]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.sortKey;
        if (currentSort.key === key) {
          currentSort.direction =
            currentSort.direction === "asc" ? "desc" : "asc";
        } else {
          currentSort.key = key;
          currentSort.direction = key === "neighborhood" ? "asc" : "desc";
        }
        updateSortIndicators();
        sortAndRender();
      });
    });
    updateSortIndicators();
  }

  function updateSortIndicators() {
    document.querySelectorAll(".sort-button[data-sort-key]").forEach((btn) => {
      if (btn.dataset.sortKey === currentSort.key) {
        btn.classList.add("active");
        btn.dataset.sortIndicator = "\u25BC";
        btn.dataset.sortDirection = currentSort.direction;
      } else {
        btn.classList.remove("active");
        btn.dataset.sortIndicator = "";
        delete btn.dataset.sortDirection;
      }
    });
  }

  /* ================================================================
     INIT
     ================================================================ */
  async function init() {
    try {
      const [raw, geo] = await Promise.all([
        fetchSnowData(),
        fetchGeoJSON(),
      ]);

      const records = normalizeRecords(raw);
      const summary = computeSummary(records);
      const daily = computeDailyData(records);
      const hoodData = computeNeighborhoodData(records);
      const mapGeo = buildMapGeoJSON(geo, hoodData);

      renderSummary(summary);
      renderDailyBars(daily);
      renderMap(mapGeo);
      renderTable(hoodData);
    } catch (err) {
      console.error("Dashboard init failed:", err);
      document.getElementById("rangeText").textContent =
        "Failed to load data. Please refresh.";
    }
  }

  await init();
})();
