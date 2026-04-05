from flask import Flask, request, jsonify
from flask_cors import CORS
import requests
import time
import calendar
from urllib.parse import quote
from datetime import datetime, timedelta
import math




# ---------- Helpers ----------
def _to_f(c):  # C → F
    return c * 9/5 + 32

def _to_c(f):  # F → C
    return (f - 32) * 5/9

def heat_index_celsius(temp_c: float, rh: float) -> float:
    """
    NOAA Rothfusz regression (works in °F) + convert back to °C.
    If temp < 26.7°C (~80°F) or RH < 40%, HI ≈ temp (little effect).
    """
    if temp_c < 26.7 or rh < 40:
        return round(temp_c, 1)

    T = _to_f(temp_c)
    R = rh
    hi_f = (
        -42.379 + 2.04901523*T + 10.14333127*R
        - 0.22475541*T*R - 6.83783e-3*T*T - 5.481717e-2*R*R
        + 1.22874e-3*T*T*R + 8.5282e-4*T*R*R - 1.99e-6*T*T*R*R
    )
    return round(_to_c(hi_f), 1)

def umbrella_tomorrow(daily: dict) -> tuple[bool, str]:
    """
    Simple rule:
    - If tomorrow precip_prob_max ≥ 40% OR precip_sum ≥ 1.0 mm → umbrella = True
    """
    try:
        prob = daily["precipitation_probability_max"][1]
        amt  = daily["precipitation_sum"][1]
        date = daily["time"][1]
    except Exception:
        return (False, "No tomorrow data")

    if prob >= 40 or amt >= 1.0:
        reason = f"Rain likely on {date} (prob {prob}%, {amt} mm)."
        return (True, reason)
    else:
        reason = f"Low rain risk on {date} (prob {prob}%, {amt} mm)."
        return (False, reason)
    
def geocode_osm(q: str, limit: int = 5) -> list[dict]:
    cache_key = f"geo:{q.strip().lower()}:{limit}"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    url = "https://nominatim.openstreetmap.org/search"
    params = {"q": q, "format": "jsonv2", "limit": limit}
    headers = {"User-Agent": "weather-dashboard/1.0 (contact: example@example.com)"}
    r = requests.get(url, params=params, headers=headers, timeout=15)
    r.raise_for_status()
    raw = r.json()
    results = []
    for item in raw:
        try:
            results.append({
                "name": item.get("display_name", ""),
                "lat": float(item["lat"]),
                "lon": float(item["lon"]),
                "type": item.get("type", ""),
            })
        except Exception:
            continue

    cache_set(cache_key, results)
    return results


# ---- replace your fetch_climate_normals with this ----
def fetch_climate_normals(lat: float, lon: float) -> dict:
    """
    Open-Meteo Climate API returns DAILY data from CMIP6 models.
    We request 1991-01-01..2020-12-31 and aggregate to monthly normals.
    """
    cache_key = f"climate:{lat:.4f},{lon:.4f}"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    url = "https://climate-api.open-meteo.com/v1/climate"
    params = {
        "latitude": lat,
        "longitude": lon,
        "start_date": "1991-01-01",
        "end_date": "2020-12-31",
        # pick one or more models; using one keeps payload small
        "models": "EC_Earth3P_HR",
        "daily": "temperature_2m_mean,temperature_2m_max,temperature_2m_min,precipitation_sum",
        "timezone": "auto",
    }
    r = requests.get(url, params=params, timeout=25)
    r.raise_for_status()
    data = r.json()
    cache_set(cache_key, data)
    return data


def _haversine_km(lat1, lon1, lat2, lon2):
    R = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lon2 - lon1)
    a = math.sin(dphi/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(dlmb/2)**2
    return 2 * R * math.asin(math.sqrt(a))

def _date_range_years(years:int):
    end = datetime.utcnow().date()
    start = end - timedelta(days=years*365)  # good enough for our use
    return start.isoformat(), end.isoformat()



# ---------- App ----------
app = Flask(__name__)
# Allow React dev server to call this API
CORS(app, resources={r"/api/*": {"origins": ["http://localhost:5173", "http://127.0.0.1:5173"]}})

# ---------- Upstream fetch ----------
def fetch_open_meteo(lat: float, lon: float, past_days: int = 0, forecast_days: int = 7) -> dict:

    cache_key = f"om:{lat:.4f},{lon:.4f}:{past_days}:{forecast_days}"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached
    
    url = "https://api.open-meteo.com/v1/forecast"
    params = {
        "latitude": lat,
        "longitude": lon,
        "current": "temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,precipitation",
        "hourly": "temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation_probability,precipitation",
        "daily": "temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,uv_index_max",
        "past_days": past_days,
        "forecast_days": forecast_days,
        "timezone": "auto",
    }
    r = requests.get(url, params=params, timeout=15)
    r.raise_for_status()
    data= r.json()
    cache_set(cache_key, data)
    return data

def fetch_wikipedia_summary(title: str, lang: str = "en") -> dict:
    """
    Get a short summary for a page title using Wikipedia REST API.
    Returns {title, extract, url, type}. 'type' can be 'standard' or 'disambiguation'.
    """
    url = f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/{quote(title)}"
    headers = {"User-Agent": "weather-dashboard/1.0 (contact: example@example.com)"}
    r = requests.get(url, headers=headers, params={"redirect": "true"}, timeout=15)
    if r.status_code == 404:
        return {"title": title, "extract": None, "url": None, "type": "missing"}
    r.raise_for_status()
    j = r.json()
    return {
        "title": j.get("title"),
        "extract": j.get("extract"),
        "url": (j.get("content_urls", {}) or {}).get("desktop", {}).get("page"),
        "type": j.get("type", "standard"),
    }



# --- super simple in-memory cache ---
CACHE = {}               # key -> (timestamp, value)
TTL_SECONDS = 300        # 5 minutes

def cache_get(key: str):
    item = CACHE.get(key)
    if not item:
        return None
    ts, val = item
    if time.time() - ts < TTL_SECONDS:
        return val
    # expired
    CACHE.pop(key, None)
    return None

def cache_set(key: str, value):
    CACHE[key] = (time.time(), value)


# ---------- Routes ----------
@app.get("/api/forecast")
def forecast():
    try:
        lat = float(request.args.get("lat", 44.5646))
        lon = float(request.args.get("lon", -123.2620))
        past_days = int(request.args.get("past_days", 0))
        forecast_days = int(request.args.get("forecast_days", 7))
    except ValueError:
        return jsonify({"error": "bad_params"}), 400

    try:
        data = fetch_open_meteo(lat, lon, past_days, forecast_days)
        return jsonify(data)
    except requests.HTTPError as e:
        return jsonify({"error": "upstream_failed", "detail": str(e)}), 502
    except Exception as e:
        return jsonify({"error": "server_error", "detail": str(e)}), 500

@app.get("/api/analysis")
def analysis():
    # same params as /api/forecast
    try:
        lat = float(request.args.get("lat", 44.5646))
        lon = float(request.args.get("lon", -123.2620))
        past_days = int(request.args.get("past_days", 0))
        forecast_days = int(request.args.get("forecast_days", 7))
    except ValueError:
        return jsonify({"error": "bad_params"}), 400

    try:
        data = fetch_open_meteo(lat, lon, past_days, forecast_days)
    except requests.HTTPError as e:
        return jsonify({"error": "upstream_failed", "detail": str(e)}), 502
    except Exception as e:
        return jsonify({"error": "server_error", "detail": str(e)}), 500

    current = data.get("current", {})
    daily = data.get("daily", {})

    temp_c = current.get("temperature_2m")
    rh = current.get("relative_humidity_2m")
    wind_kmh = current.get("wind_speed_10m")
    app_temp_c = current.get("apparent_temperature")
    precip_now = current.get("precipitation")

    hi_c = None
    if temp_c is not None and rh is not None:
        hi_c = heat_index_celsius(float(temp_c), float(rh))

    umb_flag, umb_reason = umbrella_tomorrow(daily or {})

    days = min(5, len(daily.get("time", [])))
    daily_summary = [
        {
            "date": daily["time"][i],
            "tmax_c": daily["temperature_2m_max"][i],
            "tmin_c": daily["temperature_2m_min"][i],
            "precip_prob_max_pct": daily["precipitation_probability_max"][i],
            "precip_sum_mm": daily["precipitation_sum"][i],
        }
        for i in range(days)
    ]

    summary = {
        "location": {"lat": lat, "lon": lon},
        "current": {
            "temp_c": temp_c,
            "humidity_pct": rh,
            "wind_kmh": wind_kmh,
            "apparent_temp_c": app_temp_c,
            "precip_mm": precip_now,
            "time": current.get("time"),
        },
        "metrics": {
            "heat_index_c": hi_c,
            "umbrella_tomorrow": umb_flag,
            "umbrella_reason": umb_reason,
        },
        "daily": daily_summary,
    }
    return jsonify(summary)

@app.get("/api/geocode")
def geocode():
    q = request.args.get("q", "").strip()
    if not q:
        return jsonify({"error": "missing_query"}), 400
    try:
        out = geocode_osm(q)
        return jsonify({"results": out})
    except requests.HTTPError as e:
        return jsonify({"error": "upstream_failed", "detail": str(e)}), 502
    except Exception as e:
        return jsonify({"error": "server_error", "detail": str(e)}), 500
    
@app.get("/api/history")
def history():
    # params
    try:
        lat = float(request.args.get("lat", 44.5646))
        lon = float(request.args.get("lon", -123.2620))
        days = int(request.args.get("days", 14))
    except ValueError:
        return jsonify({"error": "bad_params"}), 400

    # clamp days to a sensible range
    days = max(3, min(30, days))

    try:
        # ask Open-Meteo for past N days only
        data = fetch_open_meteo(lat, lon, past_days=days, forecast_days=0)
    except requests.HTTPError as e:
        return jsonify({"error": "upstream_failed", "detail": str(e)}), 502
    except Exception as e:
        return jsonify({"error": "server_error", "detail": str(e)}), 500

    daily = data.get("daily", {})
    times = daily.get("time", [])
    tmax = daily.get("temperature_2m_max", [])
    tmin = daily.get("temperature_2m_min", [])
    precip = daily.get("precipitation_sum", [])

    n = min(len(times), len(tmax), len(tmin), len(precip))
    if n == 0:
        return jsonify({"error": "no_history"}), 404

    series = [
        {
            "date": times[i],
            "tmax_c": tmax[i],
            "tmin_c": tmin[i],
            "precip_mm": precip[i],
        }
        for i in range(n)
    ]

    return jsonify({
        "location": {"lat": lat, "lon": lon},
        "days": n,
        "series": series
    })

@app.get("/api/facts")
def facts():
    try:
        lat = float(request.args.get("lat", 44.5646))
        lon = float(request.args.get("lon", -123.2620))
    except ValueError:
        return jsonify({"error": "bad_params"}), 400

    try:
        cl = fetch_climate_normals(lat, lon)
    except requests.HTTPError as e:
        return jsonify({"error": "upstream_failed", "detail": str(e)}), 502
    except Exception as e:
        return jsonify({"error": "server_error", "detail": str(e)}), 500

    d = cl.get("daily", {})
    times = d.get("time", [])
    tmean = d.get("temperature_2m_mean", [])
    tmax  = d.get("temperature_2m_max", [])
    tmin  = d.get("temperature_2m_min", [])
    prec  = d.get("precipitation_sum", [])

    # count distinct years so we can average monthly precipitation
    years = sorted({int(str(ts)[:4]) for ts in times if str(ts)[:4].isdigit()})
    year_count = len(years) if years else 30  # fallback

    # Group by calendar month (1..12)
    import calendar
    buckets = {i: {"tmean": [], "tmax": [], "tmin": [], "prec": []} for i in range(1, 13)}
    n = min(len(times), len(tmean), len(tmax), len(tmin), len(prec))
    for i in range(n):
        ts = str(times[i])  # "YYYY-MM-DD"
        parts = ts.split("-")
        mo = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else ((i % 12) + 1)
        buckets[mo]["tmean"].append(float(tmean[i]))
        buckets[mo]["tmax"].append(float(tmax[i]))
        buckets[mo]["tmin"].append(float(tmin[i]))
        buckets[mo]["prec"].append(float(prec[i]))

    def avg(xs): return round(sum(xs) / len(xs), 1) if xs else None

    months = []
    for mo in range(1, 13):
        b = buckets[mo]
        # temps: mean of all daily values across 1991–2020
        m_tmean = avg(b["tmean"])
        m_tmax  = avg(b["tmax"])
        m_tmin  = avg(b["tmin"])
        # precip: typical MONTHLY total = (sum of all daily totals) / number of years
        m_prec  = round(sum(b["prec"]) / year_count, 1) if b["prec"] else None

        months.append({
            "month": calendar.month_abbr[mo],
            "tmean_c": m_tmean,
            "tmax_c":  m_tmax,
            "tmin_c":  m_tmin,
            "precip_mm": m_prec
        })

    # Derived facts
    hottest = max((x for x in months if x["tmax_c"] is not None), key=lambda x: x["tmax_c"], default=None)
    coldest = min((x for x in months if x["tmin_c"] is not None), key=lambda x: x["tmin_c"], default=None)
    wettest = max((x for x in months if x["precip_mm"] is not None), key=lambda x: x["precip_mm"], default=None)
    annual_precip = round(sum(x["precip_mm"] for x in months if x["precip_mm"] is not None), 1)

    facts = []
    if hottest:
        facts.append(f"Historically hottest month: {hottest['month']} (avg max {hottest['tmax_c']} °C).")
    if coldest:
        facts.append(f"Coldest month: {coldest['month']} (avg min {coldest['tmin_c']} °C).")
    if wettest:
        facts.append(f"Wettest month: {wettest['month']} (~{wettest['precip_mm']} mm total).")
    if annual_precip:
        facts.append(f"Typical annual precipitation ~{annual_precip} mm.")

    return jsonify({
        "location": {"lat": lat, "lon": lon},
        "facts": facts,
        "normals": {"months": months, "annual_precip_mm": annual_precip}
    })


@app.get("/api/wiki")
def wiki():
    q = request.args.get("q", "").strip()
    lang = request.args.get("lang", "en").strip() or "en"
    if not q:
        return jsonify({"error": "missing_query"}), 400

    # cache
    cache_key = f"wiki:{lang}:{q.lower()}"
    cached = cache_get(cache_key)
    if cached is not None:
        return jsonify(cached)

    try:
        data = fetch_wikipedia_summary(q, lang=lang)
    except requests.HTTPError as e:
        return jsonify({"error": "upstream_failed", "detail": str(e)}), 502
    except Exception as e:
        return jsonify({"error": "server_error", "detail": str(e)}), 500

    cache_set(cache_key, data)
    return jsonify(data)


@app.get("/api/events")
def events():
    """Return 3–6 human-readable facts about notable weather/natural events near a point.
       Priority: NASA EONET (no key). Fallback: targeted Wikipedia search.
       Query: lat, lon, place (optional name), years (default 20), radius_km (default 300)
    """
    try:
        lat = float(request.args.get("lat", 44.5646))
        lon = float(request.args.get("lon", -123.2620))
        place = request.args.get("place", "").strip() or "this area"
        years = int(request.args.get("years", 20))
        radius_km = float(request.args.get("radius_km", 300))
    except ValueError:
        return jsonify({"error": "bad_params"}), 400

    start, end = _date_range_years(years)

    # ---------- Try EONET ----------
    try:
        # closed + open events across the window; big limit to cover decades
        url = "https://eonet.gsfc.nasa.gov/api/v3/events"
        params = {
            "start": start,
            "end": end,
            "limit": 2000,
            "status": "all",  # include past/closed
        }
        r = requests.get(url, params=params, timeout=25)
        r.raise_for_status()
        all_evt = r.json().get("events", [])
        # Categories we care about (feel free to tweak)
        wanted_cats = {
            "Wildfires", "Severe Storms", "Floods", "Drought", "Dust and Haze",
            "Volcanoes", "Landslides", "Sea and Lake Ice", "Snow"
        }
        candidates = []
        for ev in all_evt:
            cat_names = {c.get("title") for c in ev.get("categories", [])}
            if not (cat_names & wanted_cats):
                continue
            for g in ev.get("geometry", []):
                coords = g.get("coordinates")
                if not (isinstance(coords, list) and len(coords) >= 2):
                    continue
                glon, glat = coords[0], coords[1]
                dist = _haversine_km(lat, lon, glat, glon)
                if dist <= radius_km:
                    # pick an ISO date
                    iso = g.get("date") or ev.get("closed") or ev.get("geometry", [{}])[0].get("date")
                    y = iso[:10] if iso else "Unknown date"
                    title = ev.get("title", "Event")
                    cat = list(cat_names)[0] if cat_names else "Event"
                    candidates.append({
                        "when": y,
                        "title": title,
                        "cat": cat,
                        "dist": round(dist),
                        "link": f"https://eonet.gsfc.nasa.gov/api/v3/events/{ev.get('id')}"
                    })
                    break  # one geometry hit is enough

        candidates.sort(key=lambda x: (x["when"], x["dist"]), reverse=True)
        facts = [
            f"{c['when']}: {c['cat']} — “{c['title']}” about {c['dist']} km from {place}."
            for c in candidates[:6]
        ]
        if facts:
            return jsonify({"facts": facts, "source": "eonet"})
    except Exception as e:
        # continue to fallback
        pass

    # ---------- Fallback: Wikipedia targeted search ----------
    try:
        # Look for pages that combine the place with event keywords
        q_place = place if place != "this area" else f"{lat:.2f},{lon:.2f}"
        keywords = "wildfire OR flood OR blizzard OR tornado OR snow OR heatwave OR storm"
        q = f"{q_place} ({keywords})"
        r = requests.get(
            "https://en.wikipedia.org/w/api.php",
            params={"action":"query","list":"search","format":"json","srlimit":"10","srsearch":q},
            timeout=15
        )
        r.raise_for_status()
        hits = r.json().get("query", {}).get("search", [])
        facts = []
        for h in hits:
            title = h.get("title")
            snippet = h.get("snippet","").replace("<span class=\"searchmatch\">","").replace("</span>","")
            # find a year-like token inside snippet or title
            year = None
            for tok in (title.split() + snippet.split()):
                if tok.isdigit() and len(tok) == 4 and 1800 <= int(tok) <= datetime.utcnow().year:
                    year = tok
                    break
            if title:
                url = f"https://en.wikipedia.org/wiki/{title.replace(' ', '_')}"
                line = f"{(year or 'Year unknown')}: {title} — {snippet}…"
                facts.append(line)
            if len(facts) >= 5:
                break
        if facts:
            return jsonify({"facts": facts, "source": "wikipedia"})
    except Exception:
        pass

    return jsonify({"facts": [], "source": "none"})




# ---------- Main ----------
if __name__ == "__main__":
    app.run(port=8000, debug=True)
