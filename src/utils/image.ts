import type { ChatImage } from "../ai/types";

/** 把 File 读成 base64（不带 data: 前缀）。 */
export function readImageFile(file: File): Promise<ChatImage> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result ?? "");
      const comma = s.indexOf(",");
      if (comma < 0) {
        reject(new Error("读取图片失败"));
        return;
      }
      const meta = s.slice(0, comma); // data:image/png;base64
      const semi = meta.indexOf(";");
      const mime = (semi > 5 ? meta.slice(5, semi) : "") || file.type || "image/png";
      resolve({ mime, data: s.slice(comma + 1) });
    };
    r.onerror = () => reject(new Error("读取图片失败"));
    r.readAsDataURL(file);
  });
}

export async function readImageFiles(files: File[] | FileList): Promise<ChatImage[]> {
  const list = Array.from(files).filter(f => f.type.startsWith("image/"));
  const out: ChatImage[] = [];
  for (const f of list) {
    out.push(await readImageFile(f));
  }
  return out;
}
