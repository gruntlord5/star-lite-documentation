#!/usr/bin/env bun
/**
 * Format the source tree with oxfmt: `bun run scripts/format.ts`
 *
 * This script and `.oxfmtrc.json` are shared byte-for-byte by buylist-mockups (the
 * upstream) and every repo that mirrors code from it (Card-Shark, the enrichment
 * center, palworld-database, …). Both sides running the same formatter with the same
 * config is what keeps mirrored files byte-identical — a formatting-only divergence
 * turns every sync into a whole-file diff of quote characters. Land changes upstream.
 *
 * oxfmt is an exact-pinned devDependency (`oxfmt@0.58.0`, no range) run from
 * `node_modules/.bin`, so a new oxfmt release can't silently reformat the tree and
 * runs skip bunx's per-invocation temp-install validation (~0.45s). Style lives in
 * `.oxfmtrc.json` (single quotes, spaces), which oxfmt picks up on its own.
 *
 * What's ignored, and why: `**\/*.css` is vendored/minified (oxfmt would expand the
 * Polaris stylesheet we serve as-is), `public/**` is the vendored Polaris runtime we
 * never hand-edit, `vendor/**` / `workers/vendor/**` are the node-datachannel WebRTC
 * runtime (one repo keeps it at each path), `app/generated/**` is build output,
 * `reference/admin-capture/**` is the unpacked admin HAR (~550 minified chunks, the
 * admin-react island's build input — bundled, never edited), `tests/fixtures/gem/**` is
 * captured GEM pages the readers are tested against byte for byte (some are not valid
 * HTML, which oxfmt refuses).
 * Everything else — vendored source under `workers/` and `reference/` included — IS
 * formatted: formatting is semantically inert, so there is no code-level reason to
 * exempt source.
 */
export {};

const proc = Bun.spawn(['./node_modules/.bin/oxfmt', '.'], {
  stdout: 'inherit',
  stderr: 'inherit',
});
process.exit(await proc.exited);
