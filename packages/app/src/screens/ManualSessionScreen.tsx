import { OptionPicker } from "../components/OptionPicker";
import { ResortSplitEditor } from "../components/ResortSplitEditor";
import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import {
  ANALYSIS_VERSION,
  deriveSeason,
  formatHhMm,
  normalizeResortName,
  parseHhMm,
  type ActivityType,
  type ResortSplitEntry,
  type SnowCondition,
  type WeatherTag,
} from "@skinalyzer/core";
import {
  addBootsOption,
  addGearOption,
  addResortOption,
  addSession,
  getResolvedActivities,
  getResolvedBoots,
  getResolvedGears,
  getResolvedSnowOptions,
  getResolvedWeatherOptions,
  getSession,
  getSettings,
  listSessions,
  loadDb,
  onDbChanged,
  updateSession,
} from "../data/db";
import { ConditionsEditor } from "../components/ConditionsEditor";
import { generateId } from "../data/id";
import type { SkiSessionRecord } from "../data/model";

const M_TO_FT = 3.280839895;
const M_TO_MI = 1 / 1609.344;
const MS_TO_KMH = 3.6;
const MS_TO_MPH = 2.236936292;

export function ManualSessionScreen() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { state } = useLocation();
  const isEdit = Boolean(id);

  const [units, setUnits] = useState<"metric" | "imperial">("imperial");
  const [resorts, setResorts] = useState<string[]>([]);
  const [resortAliases, setResortAliases] = useState<Record<string, string>>({});
  const [activities, setActivities] = useState<string[]>([]);
  const [gears, setGears] = useState<string[]>([]);
  const [bootsOptions, setBootsOptions] = useState<string[]>([]);
  const [weatherOptions, setWeatherOptions] = useState<string[]>([]);
  const [snowOptions, setSnowOptions] = useState<string[]>([]);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [resort, setResort] = useState("");
  const [resortSplits, setResortSplits] = useState<ResortSplitEntry[] | undefined>(undefined);
  const [activity, setActivity] = useState<ActivityType>("ski");
  const [gear, setGear] = useState("");
  const [boots, setBoots] = useState("");
  const [weather, setWeather] = useState<WeatherTag[]>([]);
  const [snow, setSnow] = useState<SnowCondition[]>([]);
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
      const allSessions = listSessions();
      setUnits(cfg.units);
      setResorts(cfg.resorts);
      setResortAliases(cfg.resortAliases ?? {});
      const available = getResolvedActivities(cfg, allSessions);
      setActivities(available);
      if (!available.includes("ski")) setActivity(available[0]);
      setGears(getResolvedGears(cfg, allSessions));
      setBootsOptions(getResolvedBoots(cfg, allSessions));
      setWeatherOptions(getResolvedWeatherOptions(cfg));
      setSnowOptions(getResolvedSnowOptions(cfg));
      if (id) {
        const rec = getSession(id);
        if (!rec) return;
        setDate(new Date(rec.startTime).toISOString().slice(0, 10));
        setResort(rec.resort ? normalizeResortName(rec.resort) : "");
        setResortSplits(rec.resortSplits);
        setActivity(rec.activity);
        setGear(rec.gear ?? "");
        setBoots(rec.boots ?? "");
        setWeather(rec.weather ?? []);
        setSnow(rec.snow ?? []);
        setRuns(String(rec.runCount));
        setVert(rec.totalVerticalDrop ? String(Math.round(cfg.units === "metric" ? rec.totalVerticalDrop : rec.totalVerticalDrop * M_TO_FT)) : "");
        setDist(rec.skiDistance ? (cfg.units === "metric" ? rec.skiDistance / 1000 : rec.skiDistance * M_TO_MI).toFixed(1) : "");
        setMaxSpeed(rec.maxSpeed ? (cfg.units === "metric" ? rec.maxSpeed * MS_TO_KMH : rec.maxSpeed * MS_TO_MPH).toFixed(1) : "");
        setDuration(formatHhMm(rec.totalDuration));
        setNote(rec.note ?? "");
      }
    })();
  }, [id]);

  useEffect(() => onDbChanged(() => {
    void getSettings().then(cfg => {
      setResorts(cfg.resorts);
      setActivities(getResolvedActivities(cfg, listSessions()));
      setGears(getResolvedGears(cfg, listSessions()));
      setBootsOptions(getResolvedBoots(cfg, listSessions()));
      setWeatherOptions(getResolvedWeatherOptions(cfg));
      setSnowOptions(getResolvedSnowOptions(cfg));
    });
  }), []);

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
    const normalizedSplits =
      resortSplits && resortSplits.length >= 2
        ? resortSplits
            .map((s) => ({ resort: normalizeResortName(s.resort), fraction: s.fraction }))
            .filter((s) => s.resort && s.fraction > 0)
        : undefined;
    if (normalizedResort) await addResortOption(normalizedResort);
    for (const s of normalizedSplits ?? []) await addResortOption(s.resort);
    const trimmedGear = gear.trim();
    if (trimmedGear) await addGearOption(trimmedGear);
    const trimmedBoots = boots.trim();
    if (trimmedBoots) await addBootsOption(trimmedBoots);

    const base: SkiSessionRecord = {
      id: id ?? generateId(),
      importedAt: Date.now(),
      source: "manual",
      trackRef: "",
      analysisVersion: ANALYSIS_VERSION,
      manual: true,
      startTime,
      tzOffsetMinutes: -new Date(startTime).getTimezoneOffset(),
      resort: normalizedSplits?.[0]?.resort || normalizedResort || undefined,
      resortSplits: normalizedSplits && normalizedSplits.length >= 2 ? normalizedSplits : undefined,
      season: deriveSeason(startTime),
      activity,
      gear: trimmedGear || undefined,
      boots: trimmedBoots || undefined,
      weather: weather.length ? weather : undefined,
      snow: snow.length ? snow : undefined,
      weatherMeta: weather.length || snow.length ? { source: "manual" } : undefined,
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
      navigate(`/session/${id}`, { replace: true, state });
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
          <ResortSplitEditor
            resort={resort}
            resortSplits={resortSplits}
            options={resorts}
            onOptionsChange={setResorts}
            aliases={resortAliases}
            onSave={async (nextResort, nextSplits) => {
              setResort(nextResort);
              setResortSplits(nextSplits.length >= 2 ? nextSplits : undefined);
            }}
          />
        </div>
        <div className="form-field">
          <label>Activity</label>
          <OptionPicker field="activity"
            value={activity}
            options={activities}
            onOptionsChange={setActivities}
            onChange={setActivity}
          />
        </div>
        <div className="form-field">
          <label>Skis</label>
          <OptionPicker field="gear"
            value={gear}
            options={gears}
            onOptionsChange={setGears}
            onChange={setGear}
          />
        </div>
        <div className="form-field">
          <label>Boots</label>
          <OptionPicker field="boots"
            value={boots}
            options={bootsOptions}
            onOptionsChange={setBootsOptions}
            onChange={setBoots}
          />
        </div>
        <ConditionsEditor
          weather={weather}
          snow={snow}
          weatherOptions={weatherOptions}
          snowOptions={snowOptions}
          stacked
          onWeatherChange={setWeather}
          onSnowChange={setSnow}
          onWeatherOptionsChange={setWeatherOptions}
          onSnowOptionsChange={setSnowOptions}
        />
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
