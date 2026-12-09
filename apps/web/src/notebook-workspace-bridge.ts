export const notebookWorkspaceBridge = String.raw`
if (config.hasWorkspace) {
  document.documentElement.dataset.sharedNotebook = 'loading';
  const notify = (type, data = {}) => parent.postMessage({ type, id: config.trip.id, ...data }, config.parentOrigin);
  const nav = document.querySelector('.nav');
  for (const [label, panel] of [['旅行清单','checklist'],['行程地图','map']]) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = label; button.dataset.workspacePanel = panel;
    nav.append(button);
  }
  for (const [section, label] of [['#bookings', '导入票据'], ['#journal', '拍照记账']]) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = label; button.dataset.workspacePanel = 'receipts';
    button.dataset.editorAction = 'true';
    if (section === '#journal') button.dataset.workspaceId = 'daily';
    (document.querySelector(section + ' .sectionhead') || document.querySelector(section)).append(button);
  }
  const agendaBlock = document.createElement('div');
  agendaBlock.className = 'workspace-agenda';
  document.querySelector('#schedule .sectionhead').after(agendaBlock);
  const renderAgenda = agenda => {
    agendaBlock.replaceChildren();
    if (!agenda) return;
    for (const [title, date, values] of [['今天剩余', agenda.date, agenda.today], ['明天', agenda.tomorrow, agenda.next]]) {
      const section = document.createElement('section');
      const heading = document.createElement('h3');
      heading.textContent = title;
      const stamp = document.createElement('time'); stamp.dateTime = date; stamp.textContent = date.slice(5);
      heading.append(' ', stamp);
      section.append(heading);
      if (!values.length) {
        const empty = document.createElement('p'); empty.textContent = '暂无安排'; section.append(empty);
      } else {
        const list = document.createElement('ul');
        for (const value of values) {
          const row = document.createElement('li'); const button = document.createElement('button');
          button.type = 'button'; button.dataset.workspacePanel = value.type === 'task' ? 'checklist' : 'activity';
          button.dataset.workspaceId = value.id;
          button.textContent = (value.time || '时间待定') + ' · ' + value.title;
          row.append(button); list.append(row);
        }
        section.append(list);
      }
      agendaBlock.append(section);
    }
  };
  let first = true;
  let sent;
  let known = '';
  window.travelmasterSaveShared = value => {
    if (document.documentElement.dataset.sharedNotebook !== 'editor' || !sent) return;
    const changed = structuredClone(value);
    notify('travelmaster-notebook-edit', { previous: sent, notebook: changed });
    sent = changed;
  };
  document.addEventListener('click', event => {
    const button = event.target.closest('button[data-workspace-panel]');
    if (button) notify('travelmaster-workspace-open', { panel: button.dataset.workspacePanel, recordId: button.dataset.workspaceId });
  });
  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== config.parentOrigin || event.data?.id !== config.trip.id ||
        event.data?.type !== 'travelmaster-workspace-data') return;
    const { notebook, role, agenda, attachedIds } = event.data;
    const mode = role === 'viewer' ? 'viewer' : 'editor';
    document.documentElement.dataset.sharedNotebook = mode;
    document.documentElement.dataset.sharedReady = 'true';
    workspaceReceiptIds = new Set(attachedIds);
    if (first) {
      const index = Math.round((Date.parse(agenda.date) - Date.parse(notebook.start)) / 86400000);
      if (index >= 0 && index < notebook.length) day = index;
      first = false;
    }
    const snapshot = JSON.stringify(notebook) + '|' + mode + '|' + attachedIds.join(',');
    if (known !== snapshot || JSON.stringify(sent) !== JSON.stringify(notebook)) {
      data = structuredClone(notebook);
      sent = structuredClone(notebook);
      known = snapshot;
      render();
    }
    renderAgenda(agenda);
  });
}
`;
