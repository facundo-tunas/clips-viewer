import { shell } from "electron";

export function openFileExplorer({ path }: { path: string }): void {
  shell.showItemInFolder(path);
}
