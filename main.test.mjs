import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const entry = new URL("./main.ts", import.meta.url).href;
const obsidian =
	"data:text/javascript," +
	encodeURIComponent(`
	export class Plugin {
		constructor(app) { this.app = app; this.events = []; }
		registerEvent(event) { this.events.push(event); }
	}
	export class TFolder {
		constructor(path) { this.path = path; }
		get name() { return this.path.split("/").at(-1); }
		isRoot() { return this.path === "/"; }
	}
	export class TFile {
		constructor(path, contents = "") { this.path = path; this.contents = contents; }
	}
	export class Notice {
		static messages = [];
		constructor(message) { Notice.messages.push(message); }
	}
`);
const hooks = registerHooks({
	resolve(specifier, context, next) {
		if (specifier === entry && context.parentURL === import.meta.url) {
			return {
				url: entry,
				format: "module-typescript",
				shortCircuit: true,
			};
		}
		if (specifier === "obsidian" && context.parentURL === entry) {
			return { url: obsidian, shortCircuit: true };
		}
		return next(specifier, context);
	},
});
const { default: FolderNotesPlugin } = await import(entry);
hooks.deregister();
const { Notice, TFile, TFolder } = await import(obsidian);

const title = "Create or open folder note";

function fixture({ caseSensitive = true } = {}) {
	const files = new Map();
	const created = [];
	const opened = [];
	const lookups = [];
	const event = {};
	let fileMenu;
	Notice.messages = [];
	const state = {
		files,
		created,
		opened,
		lookups,
		beforeCreate: undefined,
		get notices() {
			return Notice.messages;
		},
		add(file) {
			files.set(file.path, file);
			return file;
		},
		menu(file) {
			const items = [];
			fileMenu(
				{
					addItem(build) {
						const item = {
							setTitle(text) {
								this.title = text;
								return this;
							},
							onClick(callback) {
								this.click = callback;
								return this;
							},
						};
						build(item);
						items.push(item);
					},
				},
				file,
			);
			return items;
		},
	};
	const findFile = (path) => {
		if (caseSensitive) return files.get(path) ?? null;
		return (
			[...files.values()].find(
				(file) => file.path.toLowerCase() === path.toLowerCase(),
			) ?? null
		);
	};
	const plugin = new FolderNotesPlugin({
		vault: {
			getAbstractFileByPath(path) {
				lookups.push(path);
				return findFile(path);
			},
			async create(path, contents) {
				created.push([path, contents]);
				await state.beforeCreate?.(path);
				if (findFile(path)) throw new Error("A file already exists.");
				return state.add(new TFile(path, contents));
			},
		},
		workspace: {
			on(name, callback) {
				assert.equal(name, "file-menu");
				assert.equal(fileMenu, undefined);
				fileMenu = callback;
				return event;
			},
			getLeaf(newLeaf) {
				assert.equal(newLeaf, false);
				return {
					async openFile(file, options) {
						assert.deepEqual(options, { active: true });
						opened.push(file);
					},
				};
			},
		},
	});
	plugin.onload();
	assert.deepEqual(plugin.events, [event]);
	return state;
}

test("only a non-root folder gets the menu action, and building menus does no vault work", () => {
	const state = fixture();
	const folder = state.add(new TFolder("Projects/Orion"));

	assert.deepEqual(state.menu(new TFolder("/")), []);
	assert.deepEqual(state.menu(new TFile("note.md")), []);
	const items = state.menu(folder);
	assert.deepEqual(
		items.map((item) => item.title),
		[title],
	);
	assert.deepEqual(state.lookups, []);
	assert.deepEqual(state.created, []);
	assert.deepEqual(state.opened, []);
	assert.deepEqual(state.notices, []);
});

test("creates an empty note at the exact nested Unicode path and opens it", async () => {
	const state = fixture();
	const name = "Cafe\u0301 年度";
	const folder = state.add(new TFolder(`Projects/${name}`));
	const path = `${folder.path}/${name}.md`;

	await state.menu(folder)[0].click();

	assert.deepEqual(state.created, [[path, ""]]);
	assert.deepEqual(state.opened, [state.files.get(path)]);
	assert.deepEqual([...state.files.keys()], [folder.path, path]);
	assert.equal(state.files.get(path).contents, "");
	assert.deepEqual(state.notices, []);
});

test("opens an existing note with its contents intact", async () => {
	const state = fixture();
	const folder = state.add(new TFolder("Projects/Orion"));
	const note = state.add(
		new TFile("Projects/Orion/Orion.md", "# Existing\nHello"),
	);

	await state.menu(folder)[0].click();

	assert.deepEqual(state.opened, [note]);
	assert.equal(note.contents, "# Existing\nHello");
	assert.deepEqual(state.created, []);
	assert.deepEqual(state.notices, []);
});

test("reports a destination occupied by a folder without opening or changing it", async () => {
	const state = fixture();
	const folder = state.add(new TFolder("Projects/Orion"));
	const occupied = state.add(new TFolder("Projects/Orion/Orion.md"));

	await state.menu(folder)[0].click();

	assert.equal(state.files.get(occupied.path), occupied);
	assert.deepEqual(state.created, []);
	assert.deepEqual(state.opened, []);
	assert.match(
		state.notices[0],
		/Projects\/Orion\/Orion\.md: The destination is already occupied/,
	);
});

test("leaves a differently cased note alone on a case-insensitive vault", async () => {
	const state = fixture({ caseSensitive: false });
	const folder = state.add(new TFolder("Projects/Orion"));
	const occupied = state.add(
		new TFile("Projects/Orion/orion.md", "Keep this"),
	);

	await state.menu(folder)[0].click();

	assert.equal(occupied.contents, "Keep this");
	assert.deepEqual(state.created, []);
	assert.deepEqual(state.opened, []);
	assert.match(state.notices[0], /already occupied/);
});

test("uses the exact folder-name case when the vault distinguishes case", async () => {
	const state = fixture();
	const folder = state.add(new TFolder("Projects/Orion"));
	const other = state.add(new TFile("Projects/Orion/orion.md", "Keep this"));
	const path = "Projects/Orion/Orion.md";

	await state.menu(folder)[0].click();

	assert.equal(other.contents, "Keep this");
	assert.deepEqual(state.created, [[path, ""]]);
	assert.deepEqual(state.opened, [state.files.get(path)]);
	assert.deepEqual(state.notices, []);
});

test("reports a create race and preserves the other creator's content", async () => {
	const state = fixture();
	const folder = state.add(new TFolder("Projects/Orion"));
	const note = new TFile("Projects/Orion/Orion.md", "Another creator");
	state.beforeCreate = (path) => {
		assert.equal(path, note.path);
		state.add(note);
	};

	await state.menu(folder)[0].click();

	assert.equal(state.files.get(note.path), note);
	assert.equal(note.contents, "Another creator");
	assert.deepEqual(state.created, [[note.path, ""]]);
	assert.deepEqual(state.opened, []);
	assert.match(state.notices[0], /A file already exists/);
});

test("reports a failed create and lets the user retry", async () => {
	const state = fixture();
	const folder = state.add(new TFolder("Projects/Orion"));
	const path = "Projects/Orion/Orion.md";
	state.beforeCreate = () => {
		throw new Error("Vault storage is read-only.");
	};

	await state.menu(folder)[0].click();

	assert.ok(!state.files.has(path));
	assert.deepEqual(state.opened, []);
	assert.match(state.notices[0], /Vault storage is read-only/);
	state.beforeCreate = undefined;
	await state.menu(folder)[0].click();
	assert.deepEqual(state.opened, [state.files.get(path)]);
});

test("two clicks while creation is pending issue only one vault write", async () => {
	const state = fixture();
	const folder = state.add(new TFolder("Projects/Orion"));
	const click = state.menu(folder)[0].click;
	const deferred = Promise.withResolvers();
	state.beforeCreate = () => deferred.promise;

	const first = click();
	await click();
	deferred.resolve();
	await first;

	assert.deepEqual(state.created, [["Projects/Orion/Orion.md", ""]]);
	assert.equal(state.opened.length, 1);
	assert.match(state.notices[0], /already in progress/);
});

test("a stale menu cannot create a note in a replacement folder", async () => {
	const state = fixture();
	const folder = state.add(new TFolder("Projects/Orion"));
	const click = state.menu(folder)[0].click;
	const replacement = state.add(new TFolder(folder.path));

	await click();

	assert.deepEqual([...state.files.values()], [replacement]);
	assert.deepEqual(state.created, []);
	assert.deepEqual(state.opened, []);
	assert.match(state.notices[0], /selected folder is no longer available/);
});

test("a folder rename triggers no action until the menu is used again", async () => {
	const state = fixture();
	const folder = state.add(new TFolder("Projects/Orion"));
	const previous = state.add(
		new TFile("Projects/Orion/Orion.md", "Original"),
	);

	// The host moves the folder with its contents.
	state.files.delete(folder.path);
	state.files.delete(previous.path);
	folder.path = "Projects/Lyra";
	previous.path = "Projects/Lyra/Orion.md";
	state.add(folder);
	state.add(previous);
	assert.deepEqual(state.created, []);
	assert.deepEqual(state.opened, []);

	await state.menu(folder)[0].click();

	assert.equal(state.files.get(previous.path), previous);
	assert.equal(previous.contents, "Original");
	assert.deepEqual(state.created, [["Projects/Lyra/Lyra.md", ""]]);
	assert.deepEqual(state.opened, [state.files.get("Projects/Lyra/Lyra.md")]);
});
