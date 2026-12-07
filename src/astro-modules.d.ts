// `.astro` imports for plain `tsc` (`bun run typecheck`). Astro's client types
// no longer declare them; `astro check` resolves them through its language
// server, which has no TypeScript 7 build yet.
declare module '*.astro' {
  import type { AstroComponentFactory } from 'astro/runtime/server/index.js';
  const Component: AstroComponentFactory;
  export default Component;
}
