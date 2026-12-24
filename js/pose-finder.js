/** Loads the pose model from vendor/pose. Resolves to (image, ms) => landmarks or null. */
export async function createFinder(base, makeCanvas) {
  const { PoseLandmarker } = await import(base + 'vision_bundle.mjs');
  const files = { wasmLoaderPath: base + 'vision_wasm_internal.js', wasmBinaryPath: base + 'vision_wasm_internal.wasm' };
  const make = delegate => PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: base + 'pose_landmarker_lite.task', delegate }, canvas: makeCanvas(), runningMode: 'VIDEO', numPoses: 1,
  });
  let p; try { p = await make('GPU'); } catch { p = await make('CPU'); }
  return (image, t) => { let out = null; p.detectForVideo(image, t, r => { const lm = r.landmarks[0]; out = lm ? lm.map(q => ({ x: q.x, y: q.y, visibility: q.visibility })) : null; }); return out; };
}
