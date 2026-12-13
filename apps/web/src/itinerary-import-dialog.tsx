import { useEffect, useRef, useState } from "react";
import { dateAt, importRowIssue, importSlots, itineraryCsv, moveDateToYear, suggestedSlot } from "./itinerary-import.ts";
import type { ImportedActivity, ImportGroup, ImportRange, ImportYearConflict } from "./itinerary-import.ts";
import "./itinerary-import-dialog.css";

type ReviewRow = ImportedActivity & { selected: boolean };
export type ImportResult = { added: number; skipped: number };
const initialGroups = { schedule: true, ticket: false, stay: false };
const groupLabels = { schedule: "每日行程", ticket: "门票", stay: "住宿备选" };
const groups = ["schedule", "ticket", "stay"] as const;
const groupOf = (row: ImportedActivity) => row.group ?? "schedule";

export function ItineraryImportDialog({ tripName, range, onClose, onImport }: {
  tripName: string;
  range: ImportRange;
  onClose: () => void;
  onImport: (rows: ImportedActivity[]) => ImportResult;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [enabledGroups, setEnabledGroups] = useState(initialGroups);
  const [yearConflict, setYearConflict] = useState<ImportYearConflict>();
  const [confirmedYear, setConfirmedYear] = useState<number>();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResult>();
  const endDate = dateAt(range, range.length - 1);
  const issues = rows.map(row => importRowIssue(row, range));
  const counts = Object.fromEntries(groups.map(group => [group, rows.filter(row => groupOf(row) === group).length]));
  const awaitingYear = !!yearConflict && confirmedYear === undefined && enabledGroups.schedule;
  const visibleRows = rows.map((row, index) => ({ row, index })).filter(({ row }) =>
    enabledGroups[groupOf(row)] && !(awaitingYear && groupOf(row) === "schedule"));
  const selectedRows = visibleRows.filter(({ row, index }) => row.selected && !issues[index]).map(({ row }) => row);
  const groupedWorkbook = rows.some(row => row.group);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function readFile(file: File) {
    setRows([]);
    setEnabledGroups(initialGroups);
    setYearConflict(undefined);
    setConfirmedYear(undefined);
    setResult(undefined);
    setError("");
    setReading(true);
    try {
      const { readItineraryFile } = await import("./itinerary-files.ts");
      const imported = await readItineraryFile(file, range);
      setRows(imported.rows.map(item => ({ ...item, selected: item.group !== "stay" })));
      setYearConflict(imported.yearConflict);
    } catch (failure) {
      setError(failure instanceof SyntaxError ? "文件格式有误，请检查后重新选择。" :
        failure instanceof Error ? failure.message : "读取失败，请重新选择文件。");
    } finally {
      setReading(false);
    }
  }

  function update(index: number, patch: Partial<ReviewRow>) {
    setRows(current => current.map((row, position) => position === index ? { ...row, ...patch } : row));
  }

  function chooseYear(year: number) {
    if (!yearConflict) return;
    const previous = confirmedYear ?? yearConflict.from;
    if (year !== previous) {
      setRows(current => current.map(row => groupOf(row) === "schedule" && row.date.startsWith(`${previous}-`)
        ? { ...row, date: moveDateToYear(row.date, year) } : row));
    }
    setConfirmedYear(year);
  }

  function toggleGroup(group: ImportGroup, enabled: boolean) {
    setEnabledGroups(current => ({ ...current, [group]: enabled }));
  }

  function download() {
    const url = URL.createObjectURL(new Blob([itineraryCsv(visibleRows.map(({ row }) => row))], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${tripName.replace(/[\\/:*?"<>|]/g, "_")}-识别行程.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function confirm() {
    setError("");
    try {
      setResult(onImport(selectedRows));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "行程没有保存，请重试。");
    }
  }

  function reviewRows(entries: typeof visibleRows) {
    return <ol className="itinerary-import-rows">
      {entries.map(({ row, index }) => (
        <li key={index} className="itinerary-import-row">
          <label className="itinerary-import-check">
            <input type="checkbox" checked={row.selected && !issues[index]} disabled={!!issues[index]}
              aria-label={`导入第 ${index + 1} 条`}
              onChange={event => update(index, { selected: event.target.checked })} />
            导入
          </label>
          <label className="itinerary-import-title">行程名称
            <input value={row.title} onChange={event => update(index, { title: event.target.value })} />
          </label>
          <label>日期
            <input type="date" value={row.date} min={range.start} max={endDate}
              aria-invalid={!!issues[index] && (!row.date || row.date < range.start || row.date > endDate)}
              onInput={event => update(index, { date: event.currentTarget.value })} />
          </label>
          <label>时间
            <input type="time" value={row.time} onInput={event => {
              const time = event.currentTarget.value;
              update(index, { time, slot: row.slot === "交通" || row.slot === "住宿" ? row.slot : suggestedSlot(time) });
            }} />
          </label>
          <label>时段
            <select value={row.slot} onChange={event => update(index, { slot: event.target.value as ImportedActivity["slot"] })}>
              {importSlots.map(slot => <option key={slot}>{slot}</option>)}
            </select>
          </label>
          <label className="itinerary-import-notes">地点 / 备注
            <textarea rows={2} value={row.desc} onChange={event => update(index, { desc: event.target.value })} />
          </label>
          {(row.url || row.status) && <p className="itinerary-import-source">
            {row.status === "booked" ? "已预约" : row.status === "pending" ? "待预约" : row.status === "free" ? "无需预约" : ""}
            {row.url && <a href={row.url} target="_blank" rel="noopener noreferrer">原表链接</a>}
          </p>}
          {issues[index] && <p className="itinerary-import-issue">{issues[index]}</p>}
        </li>
      ))}
    </ol>;
  }

  return (
    <dialog ref={dialog} className="itinerary-import" aria-labelledby="itinerary-import-title" onClose={onClose}>
      <header className="itinerary-import-header">
        <div>
          <h2 id="itinerary-import-title">从文件导入行程</h2>
          <p>{tripName} · {range.start} 至 {endDate}</p>
        </div>
        <button type="button" className="secondary" onClick={() => dialog.current?.close()}>关闭</button>
      </header>
      <div className="itinerary-import-content">
        <label className="itinerary-import-file">
          选择行程文件
          <input type="file" accept=".pdf,.docx,.xlsx,.csv,.tsv,.txt,.md,.json"
            disabled={reading} onChange={event => {
              const file = event.currentTarget.files?.[0];
              if (file) void readFile(file);
              event.currentTarget.value = "";
            }} />
        </label>
        <p className="itinerary-import-hint">支持 PDF、Word、Excel、CSV、TSV、TXT、Markdown 和 JSON。文件在本机读取。</p>
        {reading && <p role="status">正在提取行程…</p>}
        {error && <p role="alert">{error}</p>}
        {result && <p role="status">已写入 {result.added} 条行程{result.skipped ? `，跳过 ${result.skipped} 条重复行程` : ""}。</p>}
        {rows.length > 0 && !result && <>
          <p className="itinerary-import-hint">识别到 {rows.length} 条。请核对日期和内容，再勾选要写入的行程。</p>
          {groupedWorkbook && <fieldset className="itinerary-import-groups">
            <legend>选择要导入的内容</legend>
            {groups.filter(group => counts[group]).map(group => <label key={group}>
              <input type="checkbox" checked={enabledGroups[group]}
                onChange={event => toggleGroup(group, event.target.checked)} />
              {groupLabels[group]}（{counts[group]}）
            </label>)}
          </fieldset>}
          {yearConflict && enabledGroups.schedule && <fieldset className="itinerary-import-year">
            <legend>确认每日行程年份</legend>
            <p>表头写着 {yearConflict.to} 年，日期单元格是 {yearConflict.from} 年。</p>
            <div>
              {[yearConflict.to, yearConflict.from].map(year => <label key={year}>
                <input type="radio" name="itinerary-year" checked={confirmedYear === year} onChange={() => chooseYear(year)} />
                {year === yearConflict.to ? `按 ${year} 年导入` : `保留 ${year} 年`}
              </label>)}
            </div>
          </fieldset>}
          {enabledGroups.stay && counts.stay > 0 &&
            <p className="itinerary-import-hint">住宿表含同日期的备选，请逐条勾选要加入行程的住宿。</p>}
          {groupedWorkbook ? groups.map(group => {
            const entries = visibleRows.filter(({ row }) => groupOf(row) === group);
            return entries.length > 0 && <details key={group} className="itinerary-import-group-preview">
              <summary>预览{groupLabels[group]}（{entries.length}）</summary>
              {reviewRows(entries)}
            </details>;
          }) : reviewRows(visibleRows)}
        </>}
      </div>
      {rows.length > 0 && <footer className="itinerary-import-footer">
        <button type="button" className="secondary" disabled={awaitingYear || !visibleRows.length} onClick={download}>导出识别结果 CSV</button>
        {result
          ? <button type="button" onClick={() => dialog.current?.close()}>完成</button>
          : <button type="button" onClick={confirm} disabled={awaitingYear || !selectedRows.length}>
              {awaitingYear ? "请先确认年份" : selectedRows.length ? `导入 ${selectedRows.length} 条行程` : "选择要导入的行程"}
            </button>}
      </footer>}
    </dialog>
  );
}
