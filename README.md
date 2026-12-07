# Archive Outside Vault

Archive notes and folders you no longer need outside your vault, in an external folder, without deleting them.

![Screenshot](assets/screenshot.png)

Archived files go to a per-vault mirror outside the vault, `<archive root>/<vault name>_Archive/<vault-relative path>`. Each file is verified byte-for-byte in the archive before the original is touched. Notes that other notes still link to are replaced by small pointer notes, so those links keep working. Desktop only.

## Features

- **Mirror layout**: the archive path mirrors the original path, so you can always tell where a file came from. The archive folder can be opened as its own vault for search.
- **Verified moves**: a file is removed from the vault only after its archived copy is read back and matches byte-for-byte. A failed copy never removes the original.
- **Trash, not delete**: originals go to the trash according to your **Settings → Files and links → Deleted files** preference.
- **Pointer notes**: a Markdown note that is still linked from notes outside the archived set is renamed into a pointer folder and its content replaced with a short note pointing at the archived copy. Obsidian rewrites the links, so nothing breaks.
- **Name conflicts handled**: an identical file already in the archive is deduplicated; a different one is kept under `_versions/` with a timestamp before the new copy is written.
- **Folder and multi-selection archiving**: archive a whole folder (all file types) or any mix of files and folders selected in the file explorer, with a preview before anything runs.
- **Safe cleanup**: empty folders left behind are removed only inside the archived scope, never above it. The vault root can never be archived by accident.

## Usage

Set **Archive root path** in the plugin settings first. Every command refuses to run while it is empty.

### Commands

| Command | What it does |
| --- | --- |
| Archive current note | Archives the active Markdown note after a confirmation dialog. Removes its direct parent folder if it became empty. |
| Archive selected folder | Archives every file in the folder selected in the file explorer (or the active note's folder), after a preview. |
| Archive folder by path | Prompts for a vault-relative folder path, then works like *Archive selected folder*. |
| Open archive root | Opens the archive root folder in your system file manager. |

No hotkeys are assigned by default. To add one, go to **Settings → Hotkeys** and search for "Archive Outside Vault".

### File explorer menu

- Right-click a folder → **Archive folder (external)**.
- Right-click a file → **Archive file (external)**.
- Select several files and folders, right-click → **Archive N items (external)**.

### Pointer notes

When a Markdown note being archived is still linked from notes that stay in the vault:

1. The note is archived and verified as usual.
2. Instead of going to the trash, it is renamed to `<pointer folder>/<original folder>/<prefix><name>.md`, so Obsidian rewrites every link to it.
3. Its content is replaced by frontmatter (`archived_pointer`, `archived_from`, `archived_to`, `archived_vault`, `archived_at`) and a link that opens the archived file.

Links between files archived in the same run do not count. Non-Markdown files embedded from elsewhere get no pointer; the preview shows how many there are. To keep pointer notes out of search and graph, add the pointer folder to **Settings → Files and links → Excluded files**. The "Open in archive" link works only if the archive folder is registered as a vault.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| Archive root path | _(empty, required)_ | Absolute path to a folder outside your vault. Created if missing. |
| Archive folder suffix | `_Archive` | Appended to the vault name for the archive folder, so the archive can be opened as a separate vault without a duplicate name. |
| Keep folder structure | On | On: files keep their vault-relative paths. Off: only file names are kept. |
| Create pointer notes for linked notes | On | See *Pointer notes*. |
| Pointer folder | `_migrated` | Vault-relative folder for pointer notes. |
| Pointer filename prefix | `📦` | Added to the pointer note's file name. Cannot contain `# ^ [ ] \| \ / : * ? " < >`. |
| Archive folder recursively | On | Include subfolders when archiving a folder. |

## Data and privacy

Settings are saved in the plugin's own `data.json` inside your vault's `.obsidian/plugins/note-external-archive/`. Archived files are written only to the archive root you configure. Pointer notes are written inside your vault. Pointer timestamps use your local time zone.

The plugin makes no network requests. Nothing leaves your device.

## Installation

From Obsidian: **Settings → Community plugins → Browse**, search for "Archive Outside Vault".

Manual: download `main.js` and `manifest.json` from the latest release into `<vault>/.obsidian/plugins/note-external-archive/`, then enable the plugin in **Settings → Community plugins**.

## Development

```bash
npm install
npm run build   # type-check and bundle main.js
npm test        # archive, pointer and selection checks in a temporary folder
```

## License

MIT
