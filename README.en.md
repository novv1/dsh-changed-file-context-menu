# Changed-file context menu

Adds the native file context menu to the changed-files capsule at the end of a DeepSeek Harness reply — the card showing “Edited …” with added and deleted line counts.

- Single-file card: right-click anywhere on the capsule.
- Multi-file card: right-click any file row.

The menu is DSH's existing file menu, so it includes **Copy file path** and existing actions such as opening in the sidebar or float window and revealing in the file manager. With focus on the card, `Shift+F10` and the Menu key open the same menu.

## Install and toggle

Install this directory by its absolute path from **Plugins** > **Add plugin**. It is enabled after installation. Turning it off or removing it withdraws its listeners without changing DSH itself or any conversation record.

## Scope and limitations

- Only changed-file trigger buttons with a full path are handled; the multi-file summary header and the expand/collapse control keep their native behavior.
- Copy path and the other menu entries are supplied by the file-action plugins already installed in DSH, and follow DSH's active interface language.
- The plugin renders no menu of its own, collects or uploads no paths or session data, and has no settings.
