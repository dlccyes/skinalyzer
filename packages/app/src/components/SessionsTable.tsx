import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  createColumnHelper,
  type SortingState,
  type VisibilityState,
  type ColumnOrderState,
} from "@tanstack/react-table";
import { RecordLabels } from "./RecordLabels";
import type { SessionRow } from "../data/filter";
import { useNavigate } from "react-router-dom";
import { useMemo, useState } from "react";
import {
  FIELD_LABELS,
  type ColumnConfig,
  type FieldId,
  type SortRule,
} from "../data/model";
import {
  computeAvgPitchDeg,
  formatClockHM,
  formatDate,
  formatDuration,
  formatDurationHM,
  formatResortSplit,
  formatSnowCondition,
  formatWeatherList,
  makeFormatter,
  resolveSessionResortShares,
  type UnitSystem,
} from "@skinalyzer/core";

const helper = createColumnHelper<SessionRow>();

function buildColumns(
  units: UnitSystem,
  dateFormat: "dmy" | "ymd",
  resortAliases?: Record<string, string>,
) {
  const fmt = makeFormatter(units);

  const col = (
    id: FieldId,
    cell: (r: SessionRow) => React.ReactNode,
    foot?: (rows: SessionRow[]) => React.ReactNode,
  ) =>
    helper.accessor(id, {
      id,
      header: FIELD_LABELS[id],
      cell: (info) => cell(info.row.original),
      footer: foot
        ? (info) => foot(info.table.getRowModel().rows.map((r) => r.original))
        : undefined,
      enableSorting: true,
    });

  const sumOf = (rows: SessionRow[], key: keyof SessionRow) =>
    rows.reduce((acc, r) => acc + ((r[key] as number) ?? 0), 0);

  return [
    col(
      "startTime",
      (r) =>
        `${formatDate(r.startTime, r.tzOffsetMinutes ?? 0, dateFormat)} ${formatClockHM(r.startTime, r.tzOffsetMinutes ?? 0)}`,
      (rows) => `Total · ${rows.length} track${rows.length === 1 ? "" : "s"}`,
    ),
    col("resort", (r) => formatResortSplit(r.resort, resolveSessionResortShares(r), resortAliases) || "—"),
    col("season", (r) => r.season || "—"),
    col("activity", (r) => <span style={{ textTransform: "capitalize" }}>{r.activity}</span>),
    col("gear", (r) => r.gear || "—"),
    col("boots", (r) => r.boots || "—"),
    col("weather", (r) => formatWeatherList(r.weather) || "—"),
    col("snow", (r) => formatSnowCondition(r.snow) || "—"),
    col("creator", (r) => r.creator || (r.manual ? "Manual" : "—")),
    col("runCount", (r) => String(r.runCount), (rows) => String(sumOf(rows, "runCount"))),
    col("liftCount", (r) => String(r.liftCount), (rows) => String(sumOf(rows, "liftCount"))),
    col("hikeCount", (r) => String(r.hikeCount ?? 0), (rows) => String(sumOf(rows, "hikeCount"))),
    col("stopCount", (r) => String(r.stopCount), (rows) => String(sumOf(rows, "stopCount"))),
    col(
      "totalVerticalDrop",
      (r) => fmt.vertical(r.totalVerticalDrop),
      (rows) => fmt.vertical(sumOf(rows, "totalVerticalDrop")),
    ),
    col(
      "totalVerticalGain",
      (r) => fmt.vertical(r.totalVerticalGain),
      (rows) => fmt.vertical(sumOf(rows, "totalVerticalGain")),
    ),
    col(
      "hikeVerticalGain",
      (r) => ((r.hikeVerticalGain ?? 0) > 0 ? fmt.vertical(r.hikeVerticalGain ?? 0) : "—"),
      (rows) => fmt.vertical(sumOf(rows, "hikeVerticalGain")),
    ),
    col(
      "skiDistance",
      (r) => fmt.distance(r.skiDistance),
      (rows) => fmt.distance(sumOf(rows, "skiDistance")),
    ),
    col(
      "liftDistance",
      (r) => fmt.distance(r.liftDistance),
      (rows) => fmt.distance(sumOf(rows, "liftDistance")),
    ),
    col(
      "hikeDistance",
      (r) => ((r.hikeDistance ?? 0) > 0 ? fmt.distance(r.hikeDistance ?? 0) : "—"),
      (rows) => fmt.distance(sumOf(rows, "hikeDistance")),
    ),
    col(
      "totalDistance",
      (r) => fmt.distance(r.totalDistance),
      (rows) => fmt.distance(sumOf(rows, "totalDistance")),
    ),
    col(
      "totalDuration",
      (r) => formatDuration(r.totalDuration, true),
      (rows) => formatDurationHM(sumOf(rows, "totalDuration")),
    ),
    col(
      "timeSkiing",
      (r) => formatDurationHM(r.timeSkiing),
      (rows) => formatDurationHM(sumOf(rows, "timeSkiing")),
    ),
    col(
      "blackDbTime",
      (r) => (r.blackDbTime > 0 ? formatDuration(r.blackDbTime, true) : "—"),
      (rows) => formatDurationHM(sumOf(rows, "blackDbTime")),
    ),
    col(
      "doubleBlackTime",
      (r) => (r.doubleBlackTime > 0 ? formatDuration(r.doubleBlackTime, true) : "—"),
      (rows) => formatDurationHM(sumOf(rows, "doubleBlackTime")),
    ),
    col(
      "timeOnLift",
      (r) => formatDurationHM(r.timeOnLift),
      (rows) => formatDurationHM(sumOf(rows, "timeOnLift")),
    ),
    col(
      "timeHiking",
      (r) => ((r.timeHiking ?? 0) > 0 ? formatDurationHM(r.timeHiking ?? 0) : "—"),
      (rows) => formatDurationHM(sumOf(rows, "timeHiking")),
    ),
    col(
      "timeIdle",
      (r) => formatDurationHM(r.timeIdle),
      (rows) => formatDurationHM(sumOf(rows, "timeIdle")),
    ),
    col("maxSpeed", (r) => (r.maxSpeed > 0 ? fmt.speed(r.maxSpeed) : "—")),
    col("avgSkiSpeed", (r) => (r.avgSkiSpeed > 0 ? fmt.speed(r.avgSkiSpeed) : "—")),
    col("maxPitchDeg", (r) => (r.maxPitchDeg > 0 ? fmt.pitch(r.maxPitchDeg) : "—")),
    col(
      "avgPitchDeg",
      (r) => (r.avgPitchDeg > 0 ? fmt.pitch(r.avgPitchDeg) : "—"),
      (rows) => {
        const avg = computeAvgPitchDeg(sumOf(rows, "totalVerticalDrop"), sumOf(rows, "skiDistance"));
        return avg > 0 ? fmt.pitch(avg) : "";
      },
    ),
    col("maxAlt", (r) => (r.maxAlt > 0 ? fmt.altitude(r.maxAlt) : "—")),
    col("minAlt", (r) => (r.minAlt > 0 ? fmt.altitude(r.minAlt) : "—")),
    col("verticalSpan", (r) => (r.verticalSpan > 0 ? fmt.vertical(r.verticalSpan) : "—")),
    col("longestRunVert", (r) => (r.longestRunVert > 0 ? fmt.vertical(r.longestRunVert) : "—")),
    col("longestRunDist", (r) => (r.longestRunDist > 0 ? fmt.distance(r.longestRunDist) : "—")),
    col("record", (r) => <RecordLabels record={r.record} />),
    col("note", (r) => (r.note ? <div className="note-cell" title={r.note}>{r.note}</div> : "")),
  ];
}

interface Props {
  sessions: SessionRow[];
  sortRule: SortRule;
  columns: ColumnConfig[];
  units: UnitSystem;
  dateFormat: "dmy" | "ymd";
  resortAliases?: Record<string, string>;
  onSortChange: (s: SortRule) => void;
  onDeleteSession: (id: string) => void;
  onTrySample?: () => void;
  sampleLoading?: boolean;
}

export function SessionsTable({
  sessions,
  sortRule,
  columns,
  units,
  dateFormat,
  resortAliases,
  onSortChange,
  onDeleteSession,
  onTrySample,
  sampleLoading,
}: Props) {
  const navigate = useNavigate();
  const [contextMenu, setContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [sorting, setSorting] = useState<SortingState>([
    { id: sortRule.field, desc: sortRule.dir === "desc" },
  ]);

  const tableColumns = useMemo(
    () => buildColumns(units, dateFormat, resortAliases),
    [units, dateFormat, resortAliases],
  );
  const columnOrder = useMemo<ColumnOrderState>(() => columns.map((c) => c.id), [columns]);
  const columnVisibility = useMemo<VisibilityState>(
    () => Object.fromEntries(columns.map((c) => [c.id, c.visible])),
    [columns],
  );

  const table = useReactTable({
    data: sessions,
    columns: tableColumns,
    state: { sorting, columnVisibility, columnOrder },
    onSortingChange: (updater) => {
      const next = typeof updater === "function" ? updater(sorting) : updater;
      setSorting(next);
      if (next[0]) {
        onSortChange({ field: next[0].id as FieldId, dir: next[0].desc ? "desc" : "asc" });
      }
    },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <>
      {contextMenu && (
        <>
          <div className="context-backdrop" onClick={() => setContextMenu(null)} />
          <div
            className="context-menu"
            style={{ top: contextMenu.y, left: contextMenu.x }}
            onClick={() => setContextMenu(null)}
          >
            <button
              type="button"
              className="context-item danger"
              onClick={() => {
                if (confirm("Delete this track permanently?")) {
                  onDeleteSession(contextMenu.id);
                }
                setContextMenu(null);
              }}
            >
              Delete track
            </button>
          </div>
        </>
      )}

      <div className="flights-table-wrap">
        <table className="flights-table">
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((header) => (
                  <th
                    key={header.id}
                    className={header.column.getCanSort() ? "sortable" : ""}
                    onClick={header.column.getToggleSortingHandler()}
                  >
                    {flexRender(header.column.columnDef.header, header.getContext())}
                    {header.column.getIsSorted() === "asc"
                      ? " ▲"
                      : header.column.getIsSorted() === "desc"
                        ? " ▼"
                        : ""}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.length === 0 ? (
              <tr>
                <td colSpan={Math.max(1, columns.filter((c) => c.visible).length)} className="empty-row">
                  <div className="empty-state">
                    <p>No ski days yet — drop Slopes or Ski Tracks <code>.gpx</code> files anywhere, or tap <b>⋯ → + Import GPX</b>.</p>
                    {onTrySample && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        disabled={sampleLoading}
                        onClick={onTrySample}
                      >
                        {sampleLoading ? "Loading sample…" : "⛷️ Try sample ski day"}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  onClick={() => navigate(`/session/${row.original.id}`)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ id: row.original.id, x: e.clientX, y: e.clientY });
                  }}
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
          {table.getRowModel().rows.length > 0 && (
            <tfoot>
              {table.getFooterGroups().map((fg) => (
                <tr key={fg.id}>
                  {fg.headers.map((header) => (
                    <td key={header.id}>
                      {header.column.columnDef.footer
                        ? flexRender(header.column.columnDef.footer, header.getContext())
                        : null}
                    </td>
                  ))}
                </tr>
              ))}
            </tfoot>
          )}
        </table>
      </div>
    </>
  );
}
