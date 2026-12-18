
export function refreshThinkingGroups(container, now = Date.now()) {
  if (!container) return;
  let group = [];

  function flush() {
    if (!group.length) return;
    let duration = 0;
    let timed = false;
    let running = false;
    // Hidden members still count for :last-child, so the head ends the line itself (style.css) when
    // nothing follows them, in their turn or a next turn (the group may run into it).
    const last = group[group.length - 1];
    const turn = last.parentElement?.classList.contains('assistant-turn') ? last.parentElement : null;
    const next = turn?.nextElementSibling;
    const end = group.length > 1 && !last.nextElementSibling
      && !(next && (next.classList.contains('assistant-turn') || next.classList.contains('agent-wake')));
    for (const [index, row] of group.entries()) {
      row.classList.toggle('thinking-group-hidden', index > 0);
      row.classList.toggle('thinking-group-end', index === 0 && end);
      const block = row.querySelector('.thinking-block');
      if (block.hasAttribute('data-thinking-duration-ms')) {
        timed = true;
        duration += Number(block.dataset.thinkingDurationMs) || 0;
      }
      if (block.hasAttribute('data-thinking-started-at')) {
        running = true;
        duration += Math.max(0, now - Number(block.dataset.thinkingStartedAt));
      }
    }
    const label = group[0].querySelector('.thinking-label');
    const seconds = Math.round(duration / 1000);
    // A block name like the tool names beside it (Bash, Read): English in every language.
    const text = running ? `Thinking ${seconds}s` : timed ? `Thought for ${seconds}s` : 'Thinking';
    if (label && label.textContent !== text) label.textContent = text;
    group = [];
  }

  function visit(row) {
    if (!row.classList.contains('thinking-tl')
      || !row.querySelector('.thinking-block')) {
      flush();
      return;
    }
    const empty = !row.querySelector('.thinking-body')?.textContent.trim() && !row.querySelector('[data-thinking-ref]');
    row.classList.toggle('thinking-empty', empty);
    if (!empty) flush();
    group.push(row);
    if (!empty) flush();
  }

  for (const element of container.children) {
    if (element.classList.contains('assistant-turn')) {
      for (const row of element.children) visit(row);
    } else {
      visit(element);
    }
  }
  flush();
}
