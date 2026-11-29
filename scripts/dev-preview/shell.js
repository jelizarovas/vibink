const tabs = [...document.querySelectorAll('[role=tab]')];
const cards = [...document.querySelectorAll('[data-state]')];
const panel = document.querySelector('#previews');
let revision = '';
let currentView;
function select(view, focus = false) {
  const selected = tabs.find(tab => tab.dataset.view === view) || tabs[0];
  for (const tab of tabs) { const active = tab === selected; tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1; }
  for (const card of cards) card.hidden = selected.dataset.view !== 'all' && card.dataset.state !== selected.dataset.view;
  panel.setAttribute('aria-labelledby', selected.id);
  history.replaceState(null, '', '#' + selected.dataset.view);
  // The real toolbar shuts itself down when its page becomes hidden. Restore
  // visible fixtures when switching tabs, also positioning panels for the new width.
  if (document.body.dataset.surface === 'toolbar' && currentView !== undefined && currentView !== selected.dataset.view) {
    for (const card of cards) if (!card.hidden) reset(card);
  }
  currentView = selected.dataset.view;
  if (focus) selected.focus();
  fitSizes();
}
function reset(card) {
  const frame = card.querySelector('iframe'); frame.hidden = false;
  card.querySelector('.reopen').hidden = true; frame.src = frame.dataset.source;
}
// Fixed website viewports retain their actual CSS dimensions. Scale only the
// presentation when a card is narrower; the full-page link remains unscaled.
function fitSizes() {
  for (const card of cards) {
    if (!card.dataset.width || card.hidden) continue;
    const stage = card.querySelector('.frame-stage'), frame = card.querySelector('iframe');
    const width = Number(card.dataset.width), height = Number(card.dataset.height);
    const scale = Math.min(1, stage.clientWidth / width);
    frame.style.width = width + 'px'; frame.style.height = height + 'px';
    frame.style.transform = `scale(${scale})`; stage.style.height = (height * scale) + 'px';
  }
}
for (const tab of tabs) {
  tab.addEventListener('click', () => select(tab.dataset.view));
  tab.addEventListener('keydown', event => {
    const index = tabs.indexOf(tab); let next;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault(); select(tabs[next].dataset.view, true);
  });
}
for (const card of cards) for (const button of card.querySelectorAll('button')) button.addEventListener('click', () => reset(card));
addEventListener('message', event => {
  if (event.origin !== location.origin) return;
  const card = cards.find(card => card.querySelector('iframe').contentWindow === event.source);
  if (!card) return;
  if (event.data?.kind === 'popup-close') {
    const frame = card.querySelector('iframe'); frame.hidden = true; frame.src = 'about:blank'; card.querySelector('.reopen').hidden = false;
  }
});
addEventListener('hashchange', () => select(location.hash.slice(1)));
new ResizeObserver(fitSizes).observe(panel);
select(location.hash.slice(1) || (document.body.dataset.surface === 'website' ? 'fluid' : 'all'));
setInterval(async () => {
  try {
    const next = await (await fetch('/revision', { cache: 'no-store' })).text();
    if (revision && next !== revision) location.reload();
    revision = next;
  } catch { /* Keep the current previews available while restarting the server. */ }
}, 1000);
