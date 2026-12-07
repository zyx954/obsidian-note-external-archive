// Minimal type declaration for the part of Electron this plugin uses.
// Obsidian provides Electron at runtime on desktop; it is marked external in the build.
declare module "electron" {
	export const shell: {
		openPath(path: string): Promise<string>;
	};
}
