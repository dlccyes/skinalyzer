import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ANALYSIS_VERSION,
  deriveSeason,
  formatHhMm,
  normalizeResortName,
  parseHhMm,
  type ActivityType,
  type SnowCondition,
  type WeatherTag,
} from "@skinalyzer/core";
import {
  addResortOption,
  addSession,
  getSession,
  getSettings,
  loadDb,
  updateSession,
} from "../data/db";
import { ConditionsEditor } from "../components/ConditionsEditor";
import { ResortSelect } from "../components/ResortSelect";
import { generateId } from "../data/id";
import type { SkiSessionRecord } from "../data/model";

const M_TO_FT = 3.280839895;
const M_TO_MI = 1 / 1609.344;
const MS_TO_KMH = 3.6;
const MS_TO_MPH = 2.236936292;

export function ManualSessionScreen() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const isEdit = Boolean(id);

  const [units, setUnits] = useState<"metric" | "imperial">("imperial");
  const [resorts, setResorts] = useState<string[]>([]);
  const [resortAliases, setResortAliases] = useState<Record<string, string>>({});
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [resort, setResort] = useState("");
  const [activity, setActivity] = useState<ActivityType>("ski");
  const [gear, setGear] = useState("");
  const [weather, setWeather] = useState<WeatherTag[]>([]);
  const [snow, setSnow] = useState<SnowCondition | undefined>(undefined);
  const [runs, setRuns] = useState("10");
  const [vert, setVert] = useState("");
  const [dist, setDist] = useState("");
  const [maxSpeed, setMaxSpeed] = useState("");
  const [duration, setDuration] = useState("4:00");
  const [note, setNote] = useState("");

  useEffect(() => {
    (async () => {
      await loadDb();
      const cfg = await getSettings();
      setUnits(cfg.units);
      setResorts(cfg.resorts);
      setResortAliases(cfg.resortAliases ?? {});
      if (id) {
        const rec = getSession(id);
        if (!rec) return;
        setDate(new Date(rec.startTime).toISOString().slice(0, 10));
        setResort(rec.resort ? normalizeResortName(rec.resort) : "");
        setActivity(rec.activity);
        setGear(rec.gear ?? "");
        setWeather(rec.weather ?? []);
        setSnow(rec.snow);
        setRuns(String(rec.runCount));
        setVert(rec.totalVerticalDrop ? String(Math.round(cfg.units === "metric" ? rec.totalVerticalDrop : rec.totalVerticalDrop * M_TO_FT)) : "");
        setDist(rec.skiDistance ? (cfg.units === "metric" ? rec.skiDistance / 1000 : rec.skiDistance * M_TO_MI).toFixed(1) : "");
        setMaxSpeed(rec.maxSpeed ? (cfg.units === "metric" ? rec.maxSpeed * MS_TO_KMH : rec.maxSpeed * MS_TO_MPH).toFixed(1) : "");
        setDuration(formatHhMm(rec.totalDuration));
        setNote(rec.note ?? "");
      }
    })();
  }, [id]);

  const handleSave = async () => {
    const startTime = new Date(`${date}T09:00:00`).getTime();
    const vertNum = parseFloat(vert) || 0;
    const distNum = parseFloat(dist) || 0;
    const spdNum = parseFloat(maxSpeed) || 0;
    const totalVerticalDrop = units === "metric" ? vertNum : vertNum / M_TO_FT;
    const skiDistance = units === "metric" ? distNum * 1000 : distNum / M_TO_MI;
    const maxSpdMs = units === "metric" ? spdNum / MS_TO_KMH : spdNum / MS_TO_MPH;
    const totalDuration = parseHhMm(duration);
    const runCount = Math.max(0, parseInt(runs, 10) || 0);

    const normalizedResort = resort.trim() ? normalizeResortName(resort.trim()) : "";
    if (normalizedResort) await addResortOption(normalizedResort);

    const base: SkiSessionRecord = {
      id: id ?? generateId(),
      importedAt: Date.now(),
      source: "manual",
      trackRef: "",
      analysisVersion: ANALYSIS_VERSION,
      manual: true,
      startTime,
      tzOffsetMinutes: -new Date(startTime).getTimezoneOffset(),
      resort: normalizedResort || undefined,
      season: deriveSeason(startTime),
      activity,
      gear: gear.trim() || undefined,
      ...(weather.length > 0 ? { weather } : {}),
      ...(snow ? { snow } : {}),
      totalDuration,
      timeSkiing: Math.round(totalDuration * 0.35),
      timeOnLift: Math.round(totalDuration * 0.4),
      timeIdle: Math.round(totalDuration * 0.25),
      runCount,
      liftCount: runCount,
      stopCount: 0,
      totalVerticalDrop,
      totalVerticalGain: totalVerticalDrop,
      skiDistance,
      liftDistance: 0,
      totalDistance: skiDistance,
      maxAlt: 0,
      minAlt: 0,
      verticalSpan: 0,
      maxSpeed: maxSpdMs,
      avgSkiSpeed: 0,
      maxPitchDeg: 0,
      longestRunVert: 0,
      longestRunDist: 0,
      note,
    };

    if (isEdit && id) {
      await updateSession(id, base);
      navigate(`/session/${id}`, { replace: true });
    } else {
      await addSession(base);
      navigate(`/session/${base.id}`, { replace: true });
    }
  };

  return (
    <div className="screen">
      <header className="app-header">
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate(-1)}>← Back</button>
        <span className="app-title">{isEdit ? "Edit ski day" : "Manual ski day"}</span>
        <button type="button" className="btn btn-sm" onClick={handleSave}>Save</button>
      </header>

      <div className="settings-body" style={{ maxWidth: 640, width: "100%", margin: "0 auto" }}>
        <div className="form-field">
          <label>Date</label>
          <input type="date" className="site-select" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="form-field">
          <label>Resort</label>
          <ResortSelect
            value={resort}
            resorts={resorts}
            resortAliases={resortAliases}
            onResortChange={(r, list) => { setResort(r); setResorts(list); }}
          />
        </div>
        <div className="form-field">
          <label>Activity</label>
          <select className="site-select" value={activity} onChange={(e) => setActivity(e.target.value as ActivityType)}>
            <option value="ski">Ski</option>
            <option value="snowboard">Snowboard</option>
            <option value="backcountry">Backcountry</option>
          </select>
        </div>
        <div className="form-field">
          <label>Gear</label>
          <input type="text" className="site-select" value={gear} onChange={(e) => setGear(e.target.value)} placeholder="Skis or snowboard" />
        </div>
        <div className="form-field">
          <ConditionsEditor
            weather={weather}
            snow={snow}
            units={units}
            onWeatherChange={setWeather}
            onSnowChange={setSnow}
          />
        </div>
        <div className="form-grid-2">
          <div className="form-field">
            <label>Runs</label>
            <input type="number" className="site-select" value={runs} onChange={(e) => setRuns(e.target.value)} />
          </div>
          <div className="form-field">
            <label>Duration (H:MM)</label>
            <input type="text" className="site-select" value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="4:00" />
          </div>
          <div className="form-field">
            <label>Vertical drop ({units === "metric" ? "m" : "ft"})</label>
            <input type="number" className="site-select" value={vert} onChange={(e) => setVert(e.target.value)} />
          </div>
          <div className="form-field">
            <label>Ski distance ({units === "metric" ? "km" : "mi"})</label>
            <input type="number" step="0.1" className="site-select" value={dist} onChange={(e) => setDist(e.target.value)} />
          </div>
          <div className="form-field">
            <label>Max speed ({units === "metric" ? "km/h" : "mph"})</label>
            <input type="number" step="0.1" className="site-select" value={maxSpeed} onChange={(e) => setMaxSpeed(e.target.value)} />
          </div>
        </div>
        <div className="form-field">
          <label>Note</label>
          <textarea className="note-textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
    </div>
  );
}
