import USMap from "./USMap";
import { useRef, useState } from "react";

/* ---------- Types ---------- */
type DailyItem = {
  date: string;
  tmax_c: number;
  tmin_c: number;
  precip_prob_max_pct: number;
  precip_sum_mm: number;
};
type Analysis = {
  location: { lat: number; lon: number };
  current: {
    temp_c: number | null;
    humidity_pct: number | null;
    wind_kmh: number | null;
    apparent_temp_c: number | null;
    precip_mm: number | null;
    time: string | null;
  };
  metrics: {
    heat_index_c: number | null;
    umbrella_tomorrow: boolean;
    umbrella_reason: string;
  };
  daily: DailyItem[];
};
type GeoHit = { name: string; lat: number; lon: number; type?: string };
type HistoryPoint = { date: string; tmax_c: number; tmin_c: number; precip_mm: number };
type Unit = "C" | "F";
type Theme = "light" | "dark";

type EventsResponse = { facts: string[]; source?: string };

type FactsResponse = {
  facts: string[];
  normals: {
    months: {
      month: string;
      tmean_c: number | null;
      tmax_c: number | null;
      tmin_c: number | null;
      precip_mm: number | null;
    }[];
    annual_precip_mm: number;
  };
};

type WikiResponse = {
  title: string | null;
  extract: string | null;
  url: string | null;
  type?: string;
};

/* ---------- Config ---------- */
const API_BASE = "http://127.0.0.1:8000";

/* ---------- Unit helpers ---------- */
const toF = (c: number | null) => (c == null ? null : (c * 9) / 5 + 32);
const round1 = (x: number) => Math.round(x * 10) / 10;
const fmtTemp = (v: number | null, unit: Unit) =>
  v == null ? "-" : unit === "C" ? `${round1(v)} °C` : `${round1(toF(v)!)} °F`;

/* ---------- Background chooser ---------- */
function chooseBg(analysis: Analysis | null): string {
  const bgClear = "/bg-clear.jpg";
  const bgRain = "/bg-rain.jpg";
  const bgHot = "/bg-hot.jpg";
  if (!analysis) return bgClear;
  const nowPrec = Number(analysis.current.precip_mm ?? 0);
  const t = Number(analysis.current.temp_c ?? 0);
  const umbrella = analysis.metrics.umbrella_tomorrow;
  if (nowPrec > 0.1 || umbrella) return bgRain;
  if (t >= 28) return bgHot;
  return bgClear;
}

/* ---------- Tiny SVG line chart (24h temps) ---------- */
function TempChart({
  tempsC, labels, unit = "C", width = 800, height = 180
}: { tempsC: number[]; labels: string[]; unit?: Unit; width?: number; height?: number; }) {
  const temps = unit === "C" ? tempsC : (tempsC.map(toF) as number[]);
  if (!temps.length) return null;

  const pad = { top: 16, right: 12, bottom: 24, left: 36 };
  const w = width - pad.left - pad.right;
  const h = height - pad.top - pad.bottom;

  const minT = Math.min(...temps);
  const maxT = Math.max(...temps);
  const span = maxT - minT || 1;
  const n = temps.length;

  const points = temps.map((t, i) => {
    const x = pad.left + (w * i) / (n - 1);
    const y = pad.top + h - ((t - minT) / span) * h;
    return `${x},${y}`;
  }).join(" ");

  const yTicks = [minT, minT + span / 2, maxT].map(v => round1(v));

  return (
    <svg width="100%" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`24 hour temperature (${unit})`}>
      <line x1={pad.left} y1={pad.top + h} x2={pad.left + w} y2={pad.top + h} stroke="#ddd" />
      <line x1={pad.left} y1={pad.top} x2={pad.left} y2={pad.top + h} stroke="#ddd" />
      {yTicks.map((v, i) => {
        const y = pad.top + h - ((v - minT) / span) * h;
        return (
          <g key={i}>
            <line x1={pad.left} y1={y} x2={pad.left + w} y2={y} stroke="#f1f1f1" />
            <text x={pad.left - 8} y={y + 4} fontSize="11" textAnchor="end" fill="#666">
              {v}°{unit}
            </text>
          </g>
        );
      })}
      <polyline fill="none" stroke="#3b82f6" strokeWidth="2.5" points={points} />
      <polyline
        fill="rgba(59,130,246,0.12)"
        stroke="none"
        points={`${points} ${pad.left + w},${pad.top + h} ${pad.left},${pad.top + h}`}
      />
      {labels.map((ts, i) => {
        if (i % 6 !== 0) return null;
        const x = pad.left + (w * i) / (n - 1);
        const hour = ts.split("T")[1]?.slice(0, 5) ?? ts;
        return (
          <text key={i} x={x} y={pad.top + h + 16} fontSize="11" textAnchor="middle" fill="#666">
            {hour}
          </text>
        );
      })}
    </svg>
  );
}

/* ---------- Interactive SVG BAR chart (history precip) ---------- */
function PrecipBars({
  series, width = 800, height = 220, onHover
}: { series: HistoryPoint[]; width?: number; height?: number; onHover?: (pt: HistoryPoint | null) => void; }) {
  if (!series.length) return null;

  const pad = { top: 16, right: 12, bottom: 36, left: 40 };
  const w = width - pad.left - pad.right;
  const h = height - pad.top - pad.bottom;

  const values = series.map(s => s.precip_mm);
  const maxV = Math.max(1, ...values);
  const barW = w / series.length - 4;

  return (
    <svg width="100%" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Historical precipitation">
      <line x1={pad.left} y1={pad.top + h} x2={pad.left + w} y2={pad.top + h} stroke="#ddd" />
      <line x1={pad.left} y1={pad.top} x2={pad.left} y2={pad.top + h} stroke="#ddd" />
      {[0, maxV / 2, maxV].map((v, i) => {
        const y = pad.top + h - (v / maxV) * h;
        return (
          <g key={i}>
            <line x1={pad.left} y1={y} x2={pad.left + w} y2={y} stroke="#f1f1f1" />
            <text x={pad.left - 8} y={y + 4} fontSize="11" textAnchor="end" fill="#666">{round1(v)} mm</text>
          </g>
        );
      })}
      {series.map((s, i) => {
        const x = pad.left + i * (w / series.length) + 2;
        const hVal = (s.precip_mm / maxV) * h;
        const y = pad.top + (h - hVal);
        return (
          <g key={s.date} onMouseEnter={() => onHover?.(s)} onMouseLeave={() => onHover?.(null)}>
            <rect x={x} y={y} width={Math.max(2, barW)} height={Math.max(1, hVal)} fill="#0ea5e9" opacity={0.9} />
          </g>
        );
      })}
      {series.map((s, i) => {
        if (i % 2 !== 0) return null;
        const x = pad.left + i * (w / series.length) + (Math.max(2, barW) / 2) + 2;
        return (
          <text key={i} x={x} y={pad.top + h + 16} fontSize="11" textAnchor="middle" fill="#666">
            {s.date.slice(5)}
          </text>
        );
      })}
    </svg>
  );
}

/* ---------- App ---------- */
export default function App() {
  const [placeName, setPlaceName] = useState<string>("");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [eventFacts, setEventFacts] = useState<string[]>([]);
  const [facts, setFacts] = useState<string[]>([]);
  const [wiki, setWiki] = useState<WikiResponse | null>(null);

  // search state
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<GeoHit[]>([]);
  const debounceRef = useRef<number | null>(null);

  // charts
  const [hourTempsC, setHourTempsC] = useState<number[]>([]);
  const [hourLabels, setHourLabels] = useState<string[]>([]);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [hoverPt, setHoverPt] = useState<HistoryPoint | null>(null);

  // unit + theme
  const [unit, setUnit] = useState<Unit>("C");
  const [theme, setTheme] = useState<Theme>("light");

  // range
  const [dayRange, setDayRange] = useState<7 | 14 | 30>(14);

  // remember last location
  const lastLL = useRef<{ lat: number; lon: number } | null>(null);

  async function fetchAnalysis(lat: number, lon: number) {
    setLoading(true);
    setErr(null);
    try {
      const r = await fetch(`${API_BASE}/api/analysis?lat=${lat}&lon=${lon}`);
      if (!r.ok) throw new Error(`API error: ${r.status}`);
      const data = (await r.json()) as Analysis;
      setAnalysis(data);
    } catch (e: any) {
      setErr(e.message || "Failed to fetch");
    } finally {
      setLoading(false);
    }
  }
  async function fetchHourly(lat: number, lon: number) {
    try {
      const r = await fetch(`${API_BASE}/api/forecast?lat=${lat}&lon=${lon}&forecast_days=2`);
      if (!r.ok) throw new Error(`Forecast error: ${r.status}`);
      const data: any = await r.json();
      const temps: number[] = (data?.hourly?.temperature_2m || []).slice(0, 24).map((x: any) => Number(x));
      const labels: string[] = (data?.hourly?.time || []).slice(0, 24);
      setHourTempsC(temps);
      setHourLabels(labels);
    } catch (e: any) {
      setErr(e.message || "Hourly fetch failed");
      setHourTempsC([]);
      setHourLabels([]);
    }
  }
  async function fetchHistory(lat: number, lon: number, days: number) {
    try {
      const r = await fetch(`${API_BASE}/api/history?lat=${lat}&lon=${lon}&days=${days}`);
      if (!r.ok) throw new Error(`History error: ${r.status}`);
      const data: any = await r.json();
      const series: HistoryPoint[] = (data?.series || []).map((d: any) => ({
        date: d.date,
        tmax_c: Number(d.tmax_c),
        tmin_c: Number(d.tmin_c),
        precip_mm: Number(d.precip_mm),
      }));
      setHistory(series);
    } catch (e: any) {
      setErr(e.message || "History fetch failed");
      setHistory([]);
    }
  }
  async function fetchFacts(lat: number, lon: number) {
    try {
      const r = await fetch(`${API_BASE}/api/facts?lat=${lat}&lon=${lon}`);
      if (!r.ok) throw new Error(`Facts error: ${r.status}`);
      const data = (await r.json()) as FactsResponse;
      setFacts(data.facts || []);
    } catch (e: any) {
      console.warn(e);
      setFacts([]);
    }
  }
  async function fetchWiki(place?: string | null) {
    if (!place || !place.trim()) { setWiki(null); return; }
    try {
      const r = await fetch(`${API_BASE}/api/wiki?q=${encodeURIComponent(place)}`);
      if (!r.ok) throw new Error(`Wiki error: ${r.status}`);
      const data = (await r.json()) as WikiResponse;
      setWiki(data.extract ? data : null);
    } catch (e) {
      console.warn(e);
      setWiki(null);
    }
  }
  async function fetchEvents(lat: number, lon: number, place?: string) {
    try {
      const qs = new URLSearchParams({
        lat: String(lat),
        lon: String(lon),
        ...(place ? { place } : {}),
        years: "20",
        radius_km: "300",
      });
      const r = await fetch(`${API_BASE}/api/events?` + qs.toString());
      if (!r.ok) throw new Error(`Events error: ${r.status}`);
      const data = (await r.json()) as EventsResponse;
      setEventFacts(data.facts || []);
    } catch (e) {
      console.warn(e);
      setEventFacts([]);
    }
  }

  async function loadFor(lat: number, lon: number, place?: string) {
    lastLL.current = { lat, lon };
    await Promise.all([
      fetchAnalysis(lat, lon),
      fetchHourly(lat, lon),
      fetchHistory(lat, lon, dayRange),
      fetchFacts(lat, lon),
      fetchWiki(place),
      fetchEvents(lat, lon, place),
    ]);
  }

  async function changeRange(days: 7 | 14 | 30) {
    setDayRange(days);
    if (lastLL.current) {
      const { lat, lon } = lastLL.current;
      await fetchHistory(lat, lon, days);
    }
  }

  function useMyLocation() {
    if (!navigator.geolocation) { setErr("Geolocation not supported."); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPlaceName("My location");
        loadFor(pos.coords.latitude, pos.coords.longitude, undefined);
      },
      (e) => setErr(e.message || "Location denied.")
    );
  }
  function loadCorvallis() {
    setPlaceName("Corvallis, Oregon");
    loadFor(44.5646, -123.2620, "Corvallis, Oregon");
  }
  function choosePlace(hit: GeoHit) {
    setQ(hit.name);
    setHits([]);
    setPlaceName(hit.name);
    loadFor(hit.lat, hit.lon, hit.name);
  }
  async function runGeocode(query: string) {
    if (!query.trim()) { setHits([]); return; }
    try {
      const r = await fetch(`${API_BASE}/api/geocode?q=${encodeURIComponent(query)}`);
      if (!r.ok) throw new Error(`Geocode error: ${r.status}`);
      const data = (await r.json()) as { results: GeoHit[] };
      setHits(data.results || []);
    } catch (e: any) {
      setErr(e.message || "Geocode failed");
    }
  }
  function onSearchChange(val: string) {
    setQ(val);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => runGeocode(val), 300);
  }

  const bgUrl = chooseBg(analysis);
  const heatIndexC = analysis?.metrics.heat_index_c ?? null;

  return (
    <div className="app-root" style={{ backgroundImage: `url(${bgUrl})` }}>
      <div className="app-overlay" data-theme={theme}>
        <div className="shell">
          <div className="layout">
            {/* ===== Header ===== */}
            <div className="header">
              <div style={{ position: "relative", marginBottom: 12 }}>
                <input
                  value={q}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Search city (e.g., Portland Oregon)"
                  style={{ width: "100%", padding: "10px 12px", border: "1px solid #ddd", borderRadius: 8 }}
                />
                {hits.length > 0 && (
                  <div
                    style={{
                      position: "absolute", zIndex: 10, background: "#fff",
                      border: "1px solid #ddd", borderRadius: 8, width: "100%", marginTop: 6,
                      boxShadow: "0 6px 24px rgba(0,0,0,0.08)"
                    }}
                  >
                    {hits.map((h) => (
                      <div
                        key={`${h.lat},${h.lon}`}
                        onClick={() => choosePlace(h)}
                        style={{ padding: 10, cursor: "pointer" }}
                        onMouseDown={(e) => e.preventDefault()}
                      >
                        {h.name}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <button onClick={useMyLocation} style={{ padding: "8px 12px" }}>Use My Location</button>
                <button onClick={loadCorvallis} style={{ padding: "8px 12px" }}>Load Corvallis</button>

                <div style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center" }}>
                  <button onClick={() => setUnit("C")}
                          style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid #ddd", background: "#fff", fontWeight: unit === "C" ? 700 : 400 }}>°C</button>
                  <button onClick={() => setUnit("F")}
                          style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid #ddd", background: "#fff", fontWeight: unit === "F" ? 700 : 400 }}>°F</button>
                  <button
                    onClick={() => setTheme(theme === "light" ? "dark" : "light")}
                    style={{ padding: "6px 10px", borderRadius: 8, border: "1px solid #ddd", background: "#fff" }}
                    title="Toggle light/dark"
                  >
                    {theme === "light" ? "🌙 Dark" : "☀️ Light"}
                  </button>
                </div>
              </div>
            </div>

            {/* ===== Hero ===== */}
            <div className="hero card">
              <div>
                <div className="hero-title">{placeName || "Weather Dashboard"}</div>
                <div className="big-temp">{fmtTemp(analysis?.current.temp_c ?? null, unit)}</div>
                <div className="hero-sub">
                  Feels like {fmtTemp(analysis?.current.apparent_temp_c ?? null, unit)} ·
                  {" "}Humidity {analysis?.current.humidity_pct ?? "-"}% ·
                  {" "}Wind {analysis?.current.wind_kmh ?? "-"} km/h
                </div>
                <div className="chips">
                  <div className="chip">Updated: {analysis?.current.time ?? "-"}</div>
                  <div className="chip">
                    {analysis?.metrics.umbrella_tomorrow ? "☂️ Umbrella likely tomorrow" : "🌤️ Low rain risk tomorrow"}
                  </div>
                  <div className="chip">Precip today: {analysis?.current.precip_mm ?? 0} mm</div>
                </div>
              </div>
            </div>

            {/* ===== Left column ===== */}
            <div className="left">
              {hourTempsC.length > 0 && (
                <div className="card">
                  <h3>Next 24 Hours (°{unit})</h3>
                  <TempChart tempsC={hourTempsC} labels={hourLabels} unit={unit} />
                </div>
              )}

              {facts.length > 0 && (
                <div className="card">
                  <h3>Local Climate Facts</h3>
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {facts.map((f, i) => <li key={i}>{f}</li>)}
                  </ul>
                </div>
              )}

              <div className="card card--compact">
                <div className="muted">
                  Heat Index: {unit === "C"
                    ? (heatIndexC ?? "-")
                    : (heatIndexC == null ? "-" : round1(toF(heatIndexC)!))} °{unit}
                </div>
              </div>
            </div>

            {/* ===== Right column (SINGLE) ===== */}
            <div className="right">
              <div className="card">
                <h3>USA — Current Temperature</h3>
                <USMap
                  unit={unit}
                  height={320}
                  onPick={(p) => loadFor(p.lat, p.lon, p.name)}
                />
              </div>

              <div className="card">
                <div style={{ display: "flex", alignItems: "center", marginBottom: 8 }}>
                  <h3 style={{ margin: 0 }}>Past {dayRange} Days — Precipitation</h3>
                  <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                    {[7, 14, 30].map((d) => (
                      <button key={d}
                              onClick={() => changeRange(d as 7 | 14 | 30)}
                              style={{
                                padding: "6px 10px",
                                borderRadius: 8,
                                border: "1px solid #ddd",
                                background: dayRange === d ? "#eef6ff" : "#fff",
                                fontWeight: dayRange === d ? 700 : 400
                              }}>
                        {d}d
                      </button>
                    ))}
                  </div>
                </div>
                <PrecipBars series={history} onHover={setHoverPt} />
                <div className="muted" style={{ marginTop: 8, minHeight: 22 }}>
                  {hoverPt
                    ? <>📅 {hoverPt.date} — 🌧 {round1(hoverPt.precip_mm)} mm, Tmin {round1(hoverPt.tmin_c)} °C, Tmax {round1(hoverPt.tmax_c)} °C</>
                    : <span>Hover bars to see details</span>}
                </div>
              </div>

              {eventFacts.length > 0 && (
                <div className="card card-scroll">
                  <h3>Notable Weather Events (nearby)</h3>
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {eventFacts.map((f, i) => <li key={i}>{f}</li>)}
                  </ul>
                  <div className="muted" style={{ marginTop: 6 }}>
                    Source: NASA EONET (with curated fallback)
                  </div>
                </div>
              )}

            </div>
          </div>

          {/* Global errors/loading */}
          {loading && <p>Loading...</p>}
          {err && <p style={{ color: "crimson" }}>{err}</p>}
        </div>
      </div>
    </div>
  );
}
