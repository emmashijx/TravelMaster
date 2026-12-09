export const notebookImportBridge = String.raw`
if (config.trip.role === 'owner' || config.trip.role === 'editor') {
  const importButton = document.createElement('button');
  importButton.type = 'button';
  importButton.className = 'secondary';
  importButton.dataset.editorAction = 'true';
  importButton.textContent = '从文件导入';
  document.querySelector('#schedule .sectionhead').append(importButton);
  importButton.onclick = () => parent.postMessage({
    type: 'travelmaster-import',
    id: config.trip.id,
    range: { start: data.start, length: data.length }
  }, config.parentOrigin);

  window.travelmasterImport = rows => {
    const saved = config.hasWorkspace ? data : JSON.parse(localStorage.getItem(key) || 'null') || data;
    const identity = item => JSON.stringify([item.day, item.time || '', item.slot, item.title.trim(), (item.desc || '').trim()]);
    const seen = new Set(saved.events.map(identity));
    const additions = [];
    for (const row of rows) {
      const dayIndex = (Date.parse(row.date) - Date.parse(saved.start)) / 86400000;
      if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex >= saved.length) {
        throw new Error('旅行日期已变更，请重新打开导入窗口。');
      }
      const item = {
        day: dayIndex, time: row.time, slot: row.slot, title: row.title.trim(), desc: row.desc.trim(),
        status: row.status || 'free', deadline: '', url: validurl(row.url) ? row.url : ''
      };
      const signature = identity(item);
      if (seen.has(signature)) continue;
      seen.add(signature);
      additions.push({ ...item, id: crypto.randomUUID() });
    }
    if (additions.length) {
      const next = { ...saved, events: [...saved.events, ...additions] };
      try {
        if (!config.hasWorkspace) localStorage.setItem(key, JSON.stringify(next));
      } catch {
        throw new Error('浏览器存储不可用，行程没有写入。请先导出识别结果。');
      }
      data = next;
      if (config.hasWorkspace) save();
      day = Math.min(...additions.map(item => item.day));
      render();
    }
    return { added: additions.length, skipped: rows.length - additions.length };
  };
}
`;
