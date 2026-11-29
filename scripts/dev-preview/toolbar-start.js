async function startPreview() {
  await globalThis.__VIBINK__.toggle();
  const click = selector => previewShadow.querySelector(selector).click();
  if (previewState === 'pen') click('[data-tool="pen"]');
  if (previewState === 'colors') click('[data-action="color"]');
  if (previewState === 'shapes') { click('[data-tool="rectangle"]'); click('[data-tool="rectangle"]'); }
  if (previewState === 'feedback') click('[data-action="info"]');
  document.querySelector('#sample-action').addEventListener('click', () => {
    document.querySelector('#sample-result').textContent = 'Ready for review.';
  });
}
startPreview().catch(error => { document.querySelector('#notice').textContent = 'Preview failed: ' + error.message; });
