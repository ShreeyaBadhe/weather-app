import { useEffect, useMemo, useRef, useState } from "react";
import { geoAlbersUsa, geoPath } from "d3-geo";
import { feature } from "topojson-client";

/** Same API base as your app */
const API_BASE = "http://127.0.0.1:8000";

type Unit = "C" | "F";
type StatePoint = { name: string; lat: number; lon: number };
type StateWeather = { temp_c: number | null; humidity_pct: number | null };

const STATES: StatePoint[] = [
  { name: "Alabama", lat: 32.377716, lon: -86.300568 },
  { name: "Alaska", lat: 58.301598, lon: -134.420212 },
  { name: "Arizona", lat: 33.448143, lon: -112.096962 },
  { name: "Arkansas", lat: 34.746613, lon: -92.288986 },
  { name: "California", lat: 38.576668, lon: -121.493629 },
  { name: "Colorado", lat: 39.739227, lon: -104.984856 },
  { name: "Connecticut", lat: 41.764046, lon: -72.682198 },
  { name: "Delaware", lat: 39.157307, lon: -75.519722 },
  { name: "Florida", lat: 30.438118, lon: -84.281296 },
  { name: "Georgia", lat: 33.749027, lon: -84.388229 },
  { name: "Hawaii", lat: 21.307442, lon: -157.857376 },
  { name: "Idaho", lat: 43.617775, lon: -116.199722 },
  { name: "Illinois", lat: 39.798363, lon: -89.654961 },
  { name: "Indiana", lat: 39.768623, lon: -86.162643 },
  { name: "Iowa", lat: 41.591087, lon: -93.603729 },
  { name: "Kansas", lat: 39.048191, lon: -95.677956 },
  { name: "Kentucky", lat: 38.186722, lon: -84.875374 },
  { name: "Louisiana", lat: 30.457069, lon: -91.187393 },
  { name: "Maine", lat: 44.307167, lon: -69.781693 },
  { name: "Maryland", lat: 38.978764, lon: -76.490936 },
  { name: "Massachusetts", lat: 42.358162, lon: -71.063698 },
  { name: "Michigan", lat: 42.733635, lon: -84.555328 },
  { name: "Minnesota", lat: 44.955097, lon: -93.102211 },
  { name: "Mississippi", lat: 32.303848, lon: -90.182106 },
  { name: "Missouri", lat: 38.579201, lon: -92.172935 },
  { name: "Montana", lat: 46.585709, lon: -112.018417 },
  { name: "Nebraska", lat: 40.808075, lon: -96.699654 },
  { name: "Nevada", lat: 39.163914, lon: -119.766121 },
  { name: "New Hampshire", lat: 43.206898, lon: -71.537994 },
  { name: "New Jersey", lat: 40.220596, lon: -74.769913 },
  { name: "New Mexico", lat: 35.687, lon: -105.938 },
  { name: "New York", lat: 42.652843, lon: -73.757874 },
  { name: "North Carolina", lat: 35.78043, lon: -78.639099 },
  { name: "North Dakota", lat: 46.82085, lon: -100.783318 },
  { name: "Ohio", lat: 39.961346, lon: -82.999069 },
  { name: "Oklahoma", lat: 35.492207, lon: -97.503342 },
  { name: "Oregon", lat: 44.938461, lon: -123.030403 },
  { name: "Pennsylvania", lat: 40.264378, lon: -76.883598 },
  { name: "Rhode Island", lat: 41.830914, lon: -71.414963 },
  { name: "South Carolina", lat: 34.000343, lon: -81.033211 },
  { name: "South Dakota", lat: 44.367031, lon: -100.346405 },
  { name: "Tennessee", lat: 36.16581, lon: -86.784241 },
  { name: "Texas", lat: 30.27467, lon: -97.740349 },
  { name: "Utah", lat: 40.777477, lon: -111.888237 },
  { name: "Vermont", lat: 44.262436, lon: -72.580536 },
  { name: "Virginia", lat: 37.538857, lon: -77.43364 },
  { name: "Washington", lat: 47.037872, lon: -122.900696 },
  { name: "West Virginia", lat: 38.336246, lon: -81.612328 },
  { name: "Wisconsin", lat: 43.074684, lon: -89.384445 },
  { name: "Wyoming", lat: 41.140259, lon: -104.820236 },
  { name: "District of Columbia", lat: 38.89511, lon: -77.03637 },
];

function toF(c: number | null) { return c == null ? null : (c * 9) / 5 + 32; }
function colorForTempC(t: number | null): string {
  if (t == null) return "#9ca3af";
  const clamped = Math.max(0, Math.min(35, t));
  const r = Math.round((clamped / 35) * 255);
  const b = Math.round((1 - clamped / 35) * 255);
  return `rgb(${r},80,${b})`;
}
async function getStateWeather(p: StatePoint): Promise<StateWeather> {
  const r = await fetch(`${API_BASE}/api/analysis?lat=${p.lat}&lon=${p.lon}`);
  if (!r.ok) throw new Error(String(r.status));
  const j = await r.json();
  return { temp_c: j?.current?.temp_c ?? null, humidity_pct: j?.current?.humidity_pct ?? null };
}
function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export default function USMap({
  unit = "C",
  onPick,
  height, // optional fixed height
}: {
  unit?: Unit;
  onPick?: (p: StatePoint) => void;
  height?: number;
}) {
  const [topology, setTopology] = useState<any>(null);
  const [data, setData] = useState<Record<string, StateWeather>>({});

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [dims, setDims] = useState({ w: 600, h: 360 });

  // --- zoom/pan state ---
  const [zoom, setZoom] = useState({ k: 1, tx: 0, ty: 0 });
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = Math.max(320, Math.round(entries[0].contentRect.width));
      const h = height ?? Math.round(w * 0.6); // 3:2 default
      setDims({ w, h });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [height]);

  useEffect(() => {
    fetch("https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json")
      .then((r) => r.json())
      .then(setTopology)
      .catch(console.error);
  }, []);

  useEffect(() => {
    let cancel = false;
    (async () => {
      for (const group of chunk(STATES, 8)) {
        const results = await Promise.allSettled(group.map(getStateWeather));
        if (cancel) return;
        setData((prev) => {
          const acc: Record<string, StateWeather> = {};
          results.forEach((res, i) => {
            const key = group[i].name;
            acc[key] = res.status === "fulfilled" ? res.value : { temp_c: null, humidity_pct: null };
          });
          return { ...prev, ...acc };
        });
      }
    })();
    return () => { cancel = true; };
  }, []);

  const geojson = useMemo(() => {
    if (!topology) return null;
    return feature(topology, topology.objects.states) as any;
  }, [topology]);

  const projection = useMemo(() => {
    const margin = 8;
    const p = geoAlbersUsa();
    if (geojson) {
      p.fitExtent(
        [[margin, margin], [dims.w - margin, dims.h - margin]],
        geojson
      );
    }
    return p;
  }, [geojson, dims]);

  const path = useMemo(() => geoPath(projection), [projection]);

  const radius = Math.max(3, Math.min(6, Math.round(dims.w / 140)));
  const labelSize = Math.max(8, Math.min(12, Math.round(dims.w / 40)));

  const markers = useMemo(
    () =>
      STATES.map((s) => {
        const w = data[s.name];
        const tC = w?.temp_c ?? null;
        const t = unit === "C" ? tC : toF(tC);
        const xy = projection([s.lon, s.lat]) as [number, number] | null;
        return { ...s, tC, tDisplay: t == null ? "—" : Math.round(t), color: colorForTempC(tC), xy };
      }).filter((m) => !!m.xy),
    [data, unit, projection]
  );

  // --- helpers for zoom/pan ---
  const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));
  const clientToSvg = (e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current!;
    const r = svg.getBoundingClientRect();
    const sx = ((e.clientX - r.left) / r.width) * dims.w;
    const sy = ((e.clientY - r.top) / r.height) * dims.h;
    return { sx, sy };
  };

  // Wheel zoom (zoom towards cursor)
  const onWheel: React.WheelEventHandler<SVGSVGElement> = (e) => {
    e.preventDefault();
    const { sx, sy } = clientToSvg(e);
    setZoom((z) => {
      const step = 1.2;
      const dir = e.deltaY < 0 ? step : 1 / step;
      const k2 = clamp(z.k * dir, 1, 8);
      const t2x = sx - (k2 / z.k) * (sx - z.tx);
      const t2y = sy - (k2 / z.k) * (sy - z.ty);
      return { k: k2, tx: t2x, ty: t2y };
    });
  };

  // Drag pan
  const onPointerDown: React.PointerEventHandler<SVGSVGElement> = (e) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    const { sx, sy } = clientToSvg(e);
    dragRef.current = { x: sx, y: sy };
  };
  const onPointerMove: React.PointerEventHandler<SVGSVGElement> = (e) => {
    if (!dragRef.current) return;
    const { sx, sy } = clientToSvg(e);
    const dx = sx - dragRef.current.x;
    const dy = sy - dragRef.current.y;
    setZoom((z) => ({ ...z, tx: z.tx + dx / z.k, ty: z.ty + dy / z.k }));
    dragRef.current = { x: sx, y: sy };
  };
  const onPointerUp: React.PointerEventHandler<SVGSVGElement> = () => {
    dragRef.current = null;
  };

  // Double-click zoom in
  const onDoubleClick: React.MouseEventHandler<SVGSVGElement> = (e) => {
    const { sx, sy } = clientToSvg(e);
    setZoom((z) => {
      const k2 = clamp(z.k * 1.6, 1, 8);
      return { k: k2, tx: sx - (k2 / z.k) * (sx - z.tx), ty: sy - (k2 / z.k) * (sy - z.ty) };
    });
  };

  // Buttons
  const zoomIn = () => setZoom((z) => ({ ...z, k: clamp(z.k * 1.2, 1, 8) }));
  const zoomOut = () => setZoom((z) => ({ ...z, k: clamp(z.k / 1.2, 1, 8) }));
  const zoomReset = () => setZoom({ k: 1, tx: 0, ty: 0 });

  return (
    <div ref={wrapRef} style={{ width: "100%", position: "relative" }}>
      {/* Controls */}
      <div style={{
        position: "absolute", right: 8, top: 8, display: "flex", gap: 6, zIndex: 1
      }}>
        <button onClick={zoomIn}  title="Zoom in"  style={{ padding: "4px 8px" }}>+</button>
        <button onClick={zoomOut} title="Zoom out" style={{ padding: "4px 8px" }}>−</button>
        <button onClick={zoomReset} title="Reset"   style={{ padding: "4px 8px" }}>⟲</button>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${dims.w} ${dims.h}`}
        width="100%"
        height={dims.h}
        role="img"
        aria-label="USA map with current temperatures"
        style={{ display: "block", touchAction: "none", background: "transparent" }}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        onDoubleClick={onDoubleClick}
      >
        {/* Zoomable layer */}
        <g transform={`translate(${zoom.tx},${zoom.ty}) scale(${zoom.k})`}>
          {/* States */}
          {geojson &&
            (geojson.features as any[]).map((feat, i) => (
              <path
                key={i}
                d={path(feat)!}
                fill="rgba(255,255,255,0.65)"
                stroke="#cbd5e1"
                strokeWidth={0.6}
              />
            ))}

          {/* Markers */}
          {markers.map((m) => {
            const [x, y] = m.xy as [number, number];
            return (
              <g
                key={m.name}
                transform={`translate(${x},${y})`}
                onClick={() => onPick?.({ name: m.name, lat: m.lat, lon: m.lon })}
                style={{ cursor: "pointer" }}
              >
                <title>{`${m.name}\nTemp: ${m.tDisplay} °${unit}`}</title>
                <circle r={radius} fill={m.color} stroke="white" strokeWidth={1} />
                <text
                  textAnchor="middle"
                  y={-(radius + 5)}
                  fontSize={labelSize}
                  fill="#0f172a"
                  style={{ pointerEvents: "none" }}
                >
                  {m.tDisplay}°{unit}
                </text>
              </g>
            );
          })}
        </g>
      </svg>

      {/* Legend */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, fontSize: 12 }}>
        <span>Colder</span>
        <div
          style={{
            height: 10, flex: 1,
            background: "linear-gradient(90deg, rgb(0,80,255), rgb(255,80,0))",
            borderRadius: 6, opacity: 0.9
          }}
        />
        <span>Hotter</span>
      </div>
    </div>
  );
}
