/**
 * What `tools/checks/check-prune.mjs` needs, bundled on its own.
 *
 * The engine's modules use TypeScript's `.js`-for-`.ts` import convention, which
 * Node's type stripping does not rewrite, so a check cannot import the source
 * directly. Bundling this one file with esbuild (already present for Vite) gives
 * the check the real `pruneAnalysisToWindow` and the real database handle without
 * duplicating either.
 */
export { db } from "../db/index.js";
export { pruneAnalysisToWindow } from "../ai/engine.js";
