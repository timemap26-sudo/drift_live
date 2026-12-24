// Finds the body in camera pictures away from the main thread, so the race stays smooth.
// A classic worker on purpose: the MediaPipe loader needs importScripts.
let finder;
onmessage = async ({ data }) => {
  if (data.base) {
    try {
      const { createFinder } = await import('./pose-finder.js');
      finder = await createFinder(data.base, () => new OffscreenCanvas(1, 1));
      postMessage({ ready: true });
    } catch (e) { postMessage({ error: String(e?.message || e) }); }
    return;
  }
  let points = null, error;
  try { points = finder(data.image, data.t); } catch (e) { error = String(e?.message || e); }
  data.image.close();
  postMessage(error ? { error } : { points });
};
