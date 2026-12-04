// onnxruntime-web, loaded once and shared by the photo classifier and the text embedder.
// It runs ONNX models on the CPU through WebAssembly. Loaded on first use, so opening the page
// downloads nothing extra.

let ortPromise = null

export function loadOrt() {
  ortPromise ??= (async () => {
    const [ort, { default: wasmUrl }] = await Promise.all([
      import('onnxruntime-web/wasm'),
      import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url'), // the engine's file, served by this site
    ])
    ort.env.wasm.wasmPaths = { wasm: wasmUrl }
    ort.env.wasm.numThreads = 1 // several threads need special page headers; one is fast enough here
    return ort
  })().catch((err) => {
    ortPromise = null // let the next attempt try again
    throw err
  })
  return ortPromise
}

/** Load a model file once; later calls get the same session. A failed load is retried next time. */
export function sessionLoader(url) {
  let promise = null
  return () => {
    promise ??= loadOrt()
      .then(async (ort) => ({ ort, session: await ort.InferenceSession.create(url, { executionProviders: ['wasm'] }) }))
      .catch((err) => {
        promise = null
        throw err
      })
    return promise
  }
}
