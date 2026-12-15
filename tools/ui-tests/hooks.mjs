// Lets the browser-style absolute imports in public/app.js ("/src/...") resolve to the project's src folder.
const ROOT = new URL('../../', import.meta.url).href;
export async function resolve(spec, ctx, next) {
  if (spec.startsWith('/src/')) return next(ROOT + spec.slice(1), ctx);
  return next(spec, ctx);
}
