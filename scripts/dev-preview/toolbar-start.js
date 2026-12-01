async function startPreview() {
  await globalThis.__VIBINK__.toggle();
  const click = selector => previewShadow.querySelector(selector).click();
  if (previewState === 'select') click('[data-tool="select"]');
  if (['copy','copy-wait'].includes(previewState)) {
    document.querySelector('#notice').textContent='Dev fixture · sample copy alternatives, no agent connected';
    await globalThis.__VIBINK_PREVIEW__?.requestCopy(document.querySelector('#sample-card h2'));
  }
  if (previewState === 'stylus') { click('[data-tool="select"]'); click('[data-tool="select"]'); click('[data-action="stylus"]'); }
  if (['css','suggest'].includes(previewState)) {
    const rect=document.querySelector('#sample-action').getBoundingClientRect();
    globalThis.__VIBINK_PREVIEW__?.selectAt(rect.x+rect.width/2,rect.y+rect.height/2);
    if (previewState === 'css') click('[data-action="css"]');
  }
  if (previewState === 'errors') globalThis.__VIBINK_PREVIEW__?.enableErrors();
  if (previewState === 'pen') click('[data-tool="pen"]');
  if (previewState === 'colors') click('[data-action="color"]');
  if (previewState === 'shapes') { click('[data-tool="rectangle"]'); click('[data-tool="rectangle"]'); }
  if (previewState === 'feedback') click('[data-action="info"]');
  document.querySelector('#sample-action').addEventListener('click', () => {
    document.querySelector('#sample-result').textContent = 'Ready for review.';
  });
}
startPreview().catch(error => { document.querySelector('#notice').textContent = 'Preview failed: ' + error.message; });
