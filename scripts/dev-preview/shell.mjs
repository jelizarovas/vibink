const popup = [["ready", "Disconnected"], ["paired", "Connected"], ["active", "Toolbar open"], ["settings", "Settings"], ["offline", "Bridge offline"], ["expired", "PIN expired"], ["denied", "Permission denied"], ["restricted", "Restricted page"]];
const toolbar = [["copy", "Copy suggestions"], ["copy-wait", "Copy waiting"], ["ready", "Ready"], ["pen", "Pen"], ["select", "Select"], ["stylus", "Stylus"], ["suggest", "Suggest ready"], ["css", "CSS preview"], ["errors", "Errors on"], ["shapes", "Shape options"], ["colors", "Colors"], ["feedback", "Agent feedback"], ["offline", "Bridge offline"]];
const website = [["fluid", "Available space"], ["desktop", "Desktop · 1440 × 900"], ["tablet", "Tablet · 768 × 1024"], ["mobile", "Mobile · 390 × 844"]];
const surfaces = { popup, toolbar, website };
const names = { popup: "Popup", toolbar: "Toolbar", website: "Launch website" };

export function previewShell(surface) {
  const states = surfaces[surface];
  const source = key => surface === "popup" ? `/popup.html?preview_state=${key}` : surface === "toolbar" ? `/toolbar-frame?preview_state=${key}` : "/site/index.html";
  const sizes = { desktop: [1440, 900], tablet: [768, 1024], mobile: [390, 844] };
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${names[surface]} · Vibink dev</title><link rel="stylesheet" href="/dev/shell.css">
<body data-surface="${surface}"><header><div class="header-row"><a class="brand" href="/popup" aria-label="Vibink dev home"><img src="/vibink-mark.svg" width="28" height="28" alt=""><h1>Vibink <span>dev</span></h1></a>
<nav aria-label="Preview surfaces">${Object.keys(surfaces).map(key => `<a href="/${key}" ${key === surface ? 'aria-current="page"' : ""}>${names[key]}</a>`).join("")}</nav></div>
<div role="tablist" aria-label="${names[surface]} views">${[["all", surface === "website" ? "All sizes" : "All states"], ...states].map(([key,label]) => `<button role="tab" id="tab-${key}" data-view="${key}" aria-controls="previews" aria-selected="${key === "all"}" tabindex="${key === "all" ? 0 : -1}">${label}</button>`).join("")}</div></header>
<main id="previews" role="tabpanel" aria-labelledby="tab-all">${states.map(([key,label]) => `<article data-state="${key}" aria-labelledby="heading-${key}" ${sizes[key] ? `data-width="${sizes[key][0]}" data-height="${sizes[key][1]}"` : ""}><div class="state-heading"><h2 id="heading-${key}">${label}</h2><div>${surface === "website" ? '<a href="/site/index.html" target="_blank" rel="noopener">Open full page ↗</a>' : ""}<button class="reset" aria-label="Reset ${label.toLowerCase()} preview">Reset</button></div></div><button class="reopen" hidden>Reopen popup</button><div class="frame-stage"><iframe title="${label} ${surface}" src="${source(key)}" data-source="${source(key)}"></iframe></div></article>`).join("")}</main><script src="/dev/shell.js"></script></body></html>`;
}
