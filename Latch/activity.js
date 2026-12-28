// Injected in the isolated world of unlocked tabs only. Never read key
// values, text, coordinates or page content. Coalesce bursts, including
// the final event, so typing doesn't cause a storage write per keystroke.
(() => {
  if (globalThis.latchListening) return;
  globalThis.latchListening = true;
  let lastSent = 0;
  let lastInput = 0;
  let pending;

  function report() {
    pending = undefined;
    if (!chrome.runtime?.id) return;
    lastSent = Date.now();
    chrome.runtime.sendMessage({ action: 'activity', at: lastInput }).catch(() => {});
  }

  function onInput(event) {
    if (!event.isTrusted || document.visibilityState !== 'visible') return;
    lastInput = Date.now();
    if (pending !== undefined) return;
    const delay = lastSent + 1000 - lastInput;
    if (delay <= 0) report();
    else pending = setTimeout(report, delay);
  }

  // Use input events rather than "scroll": a page can scroll itself.
  for (const type of ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchmove']) {
    window.addEventListener(type, onInput, { capture: true, passive: true });
  }
})();
