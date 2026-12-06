import { useEffect, useRef, useState } from "react";
import { dateAt, importRowIssue, importSlots, itineraryCsv, suggestedSlot } from "./itinerary-import.ts";
import type { ImportedActivity, ImportRange } from "./itinerary-import.ts";
import "./itinerary-import-dialog.css";

type ReviewRow = ImportedActivity & { selected: boolean };
export type ImportResult = { added: number; skipped: number };

export function ItineraryImportDialog({ tripName, range, onClose, onImport }: {
  tripName: string;
  range: ImportRange;
  onClose: () => void;
  onImport: (rows: ImportedActivity[]) => ImportResult;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResult>();
  const endDate = dateAt(range, range.length - 1);
  const issues = rows.map(row => importRowIssue(row, range));
  const selectedRows = rows.filter((row, index) => row.selected && !issues[index]);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function readFile(file: File) {
    setRows([]);
    setResult(undefined);
    setError("");
    setReading(true);
    try {
      const { readItineraryFile } = await import("./itinerary-files.ts");
      const imported = await readItineraryFile(file, range);
      setRows(imported.map(item => ({ ...item, selected: true })));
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

  function download() {
    const url = URL.createObjectURL(new Blob([itineraryCsv(rows)], { type: "text/csv;charset=utf-8" }));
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
          <ol className="itinerary-import-rows">
            {rows.map((row, index) => (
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
                {issues[index] && <p className="itinerary-import-issue">{issues[index]}</p>}
              </li>
            ))}
          </ol>
        </>}
      </div>
      {rows.length > 0 && <footer className="itinerary-import-footer">
        <button type="button" className="secondary" onClick={download}>导出识别结果 CSV</button>
        {result
          ? <button type="button" onClick={() => dialog.current?.close()}>完成</button>
          : <button type="button" onClick={confirm} disabled={!selectedRows.length}>
              {selectedRows.length ? `导入 ${selectedRows.length} 条行程` : "选择要导入的行程"}
            </button>}
      </footer>}
    </dialog>
  );
}
