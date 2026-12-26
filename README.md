# Obsidian Folder Notes

Right-click a folder in Obsidian's file explorer and choose **Create or open
folder note**. The action opens the Markdown note named after that folder, or
creates it empty if it is missing. For example, the action for `Projects/Orion`
opens `Projects/Orion/Orion.md`.

Folder names keep their case and characters. The action is available only on
non-root folders. If another entry occupies the intended path or Obsidian
refuses to create or open the note, a notice shows the error.

After a folder rename, its existing note keeps its filename. For example,
renaming `Orion` to `Lyra` leaves `Orion.md` inside. The next explicit
invocation targets `Lyra.md` in that folder.

## Development

- `npm test` runs the folder-menu and vault behavior against an in-memory
  Obsidian API fixture, along with the release metadata tests. It requires
  Node.js 22.18 or later.
- `npm run build` type-checks the plugin and bundles it to `main.js` with the
  development dependencies available.
- `npm run dev` rebuilds the bundle when source files change.

The npm `version` script updates `manifest.json` and `versions.json` through
`version-bump.mjs`.
