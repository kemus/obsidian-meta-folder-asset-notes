import { Notice, Plugin, TFile, TFolder } from "obsidian";

export default class FolderNotesPlugin extends Plugin {
	private readonly pendingNotes = new Set<string>();

	onload(): void {
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (!(file instanceof TFolder) || file.isRoot()) return;
				menu.addItem((item) =>
					item
						.setTitle("Create or open folder note")
						.onClick(() => this.openFolderNote(file)),
				);
			}),
		);
	}

	private async openFolderNote(folder: TFolder): Promise<void> {
		const { vault, workspace } = this.app;
		const folderPath = folder.path;
		const notePath = `${folderPath}/${folder.name}.md`;
		if (this.pendingNotes.has(notePath)) {
			new Notice(
				`A folder note action is already in progress for ${notePath}.`,
			);
			return;
		}

		this.pendingNotes.add(notePath);
		try {
			if (vault.getAbstractFileByPath(folderPath) !== folder) {
				throw new Error("The selected folder is no longer available.");
			}

			const existing = vault.getAbstractFileByPath(notePath);
			let note: TFile;
			if (existing === null) {
				note = await vault.create(notePath, "");
			} else if (
				existing instanceof TFile &&
				existing.path === notePath
			) {
				note = existing;
			} else {
				throw new Error("The destination is already occupied.");
			}

			await workspace.getLeaf(false).openFile(note, { active: true });
		} catch (error) {
			const message =
				error instanceof Error ? error.message : String(error);
			new Notice(`Could not create or open ${notePath}: ${message}`);
		} finally {
			this.pendingNotes.delete(notePath);
		}
	}
}
