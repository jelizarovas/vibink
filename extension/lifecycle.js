(() => {
  if (globalThis.__VIBINK_LIFECYCLE__) return;

  function sameOwner(current, expected) {
    return Boolean(
      current
      && expected
      && current.tabId === expected.tabId
      && current.pageInstanceId === expected.pageInstanceId
      && Number(current.activationEpoch) === Number(expected.activationEpoch),
    );
  }

  function sameCredential(current, expectedToken) {
    return Boolean(current?.token && expectedToken && current.token === expectedToken);
  }

  function pageOrigin(url) {
    try { const parsed = new URL(url); return /^https?:$/.test(parsed.protocol) ? parsed.origin : null; }
    catch { return null; }
  }

  function canRestorePage(current, expected, url) {
    return sameOwner(current, expected) && current.navigationPending === true
      && Boolean(current.origin) && current.origin === pageOrigin(url);
  }

  function captureContextMatches(current, expected) {
    return Boolean(
      current?.enabled
      && expected
      && Number(current.activationEpoch) === Number(expected.activationEpoch)
      && Number(current.contextRevision) === Number(expected.contextRevision)
      && current.navigationFingerprint === expected.navigationFingerprint,
    );
  }

  function createSerialQueue() {
    let tail = Promise.resolve();
    return (task) => {
      const pending = tail.then(task, task);
      tail = pending.catch(() => undefined);
      return pending;
    };
  }

  function validArea(r) {
    return Boolean(r && [r.x, r.y, r.width, r.height].every(Number.isFinite)
      && r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0
      && r.x + r.width <= 1.000001 && r.y + r.height <= 1.000001);
  }

  const presets = Object.freeze({
    mobile: Object.freeze({ width: 390, height: 844 }),
    laptop: Object.freeze({ width: 1366, height: 768 }),
  });

  globalThis.__VIBINK_LIFECYCLE__ = Object.freeze({
    validArea, presets,
    captureContextMatches,
    createSerialQueue,
    sameCredential,
    sameOwner,
    pageOrigin,
    canRestorePage,
  });
})();
