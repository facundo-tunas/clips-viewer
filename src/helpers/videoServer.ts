import { convertFileSrc } from "../lib/native";

export async function getVideoUrl(filePath: string): Promise<string> {
  return convertFileSrc(filePath);
}
