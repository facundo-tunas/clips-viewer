import { convertFileSrc } from "@tauri-apps/api/core";

export async function getVideoUrl(filePath: string): Promise<string> {
  return convertFileSrc(filePath);
}
