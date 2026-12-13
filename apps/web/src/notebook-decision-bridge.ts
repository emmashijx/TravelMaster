export const notebookDecisionBridge = String.raw`
if (config.hasDecisions) {
  let sharedDecisions = [];
  document.querySelector('main > .footnote').textContent = '候选、讨论和定案由同行成员共享 · 其他手记保存在当前浏览器';
  function decisionButton(label, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.dataset.sharedDecision = 'true';
    button.textContent = label;
    button.onclick = action;
    return button;
  }
  function openDecision(entry) {
    parent.postMessage({type: 'travelmaster-decision', id: config.trip.id, entry}, config.parentOrigin);
  }
  function draftDecision(item) {
    openDecision({draft: {
      title: item?.title || '', date: isoDay(item?.day ?? day), slot: item?.slot || '上午',
      sourceId: item?.id || null,
      candidate: {
        title: item?.title || '', time: item?.time || '', place: '',
        notes: (item?.desc || '').slice(0, 2000), url: validurl(item?.url) ? item.url : ''
      }
    }});
  }
  document.querySelector('#schedule .sectionhead').append(
    decisionButton('新增待决定', () => draftDecision())
  );
  if (config.canManageMembers) {
    document.querySelector('main header .utility').prepend(decisionButton('同行成员', () =>
      parent.postMessage({type: 'travelmaster-members', id: config.trip.id}, config.parentOrigin)
    ));
  }

  function decisionCard(decision) {
    const article = document.createElement('article');
    article.className = 'card';
    const top = document.createElement('div');
    top.className = 'cardtop';
    const heading = document.createElement('div');
    if (decision.selected?.time) {
      const time = document.createElement('div');
      time.className = 'time';
      time.textContent = decision.selected.time;
      heading.append(time);
    }
    const title = document.createElement('h3');
    title.textContent = decision.selected?.title || decision.title;
    heading.append(title);
    const badge = document.createElement('span');
    badge.className = decision.selected ? 'status booked' : 'status pending';
    badge.textContent = decision.selected ? '已选定' : '待决定';
    top.append(heading, badge);
    article.append(top);
    const desc = document.createElement('p');
    desc.className = 'desc';
    desc.textContent = decision.selected
      ? [decision.selected.place, decision.selected.notes].filter(Boolean).join(' · ')
      : decision.candidateCount + ' 个候选';
    if (desc.textContent) article.append(desc);
    const actions = document.createElement('div');
    actions.className = 'cardfooter';
    if (decision.selected?.url && validurl(decision.selected.url)) {
      const link = document.createElement('a');
      link.href = decision.selected.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = '打开方案链接';
      actions.append(link);
    }
    actions.append(decisionButton('候选与讨论', () => openDecision({id: decision.id})));
    article.append(actions);
    return article;
  }

  function renderSharedDecisions() {
    const linked = new Set(sharedDecisions.map(decision => decision.sourceId).filter(Boolean));
    const items = sharedDecisions.filter(decision => decision.date === isoDay(day));
    let local = 0;
    for (const edit of document.querySelectorAll('#slots button[data-edit]')) {
      const card = edit.closest('.card');
      if (linked.has(edit.dataset.edit)) {
        card.remove();
      } else {
        const item = data.events.find(event => event.id === edit.dataset.edit);
        if (!item) continue;
        local++;
        edit.parentElement.append(decisionButton('候选与讨论', () => draftDecision(item)));
      }
    }
    for (const slot of document.querySelectorAll('#slots .slot')) {
      const label = slot.querySelector('.slotlabel').textContent;
      const addButton = slot.querySelector('[data-add]');
      for (const item of items.filter(decision => decision.slot === label)) {
        addButton.before(decisionCard(item));
      }
    }
    const finalCount = local + items.filter(item => item.selected).length;
    const pendingCount = items.filter(item => !item.selected).length;
    document.querySelector('#daycount').textContent = finalCount + ' 项安排' + (pendingCount ? ' · ' + pendingCount + ' 项待决定' : '');
  }
  const renderLocalNotebook = render;
  render = () => { renderLocalNotebook(); renderSharedDecisions(); };
  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== config.parentOrigin ||
        event.data?.type !== 'travelmaster-decisions' || event.data.id !== config.trip.id) return;
    const next = event.data.decisions;
    if (!Array.isArray(next)) return;
    const changed = next.length !== sharedDecisions.length || next.some((item, index) =>
      item.id !== sharedDecisions[index]?.id || item.candidateCount !== sharedDecisions[index]?.candidateCount ||
      item.outcome?.createdAt !== sharedDecisions[index]?.outcome?.createdAt);
    if (!changed) return;
    const focused = document.activeElement;
    const label = focused?.closest('#slots .card')?.querySelector('h3')?.textContent;
    const restore = focused?.dataset?.sharedDecision && label;
    sharedDecisions = next;
    render();
    if (restore) {
      const cards = document.querySelectorAll('#slots .card');
      [...cards].find(card => card.querySelector('h3')?.textContent === label)
        ?.querySelector('[data-shared-decision]')?.focus();
    }
  });
  renderSharedDecisions();
}
`;
