import { protocol } from "electron";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";

/** Serves the built renderer. */
export const APP_SCHEME = "app";
/** Serves local media (clips, thumbnails, covers) to the renderer, with Range support. */
export const ASSET_SCHEME = "asset";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".mov": "video/quicktime",
  ".avi": "video/x-msvideo",
  ".flv": "video/x-flv",
  ".wasm": "application/wasm",
};

/** Must run before the app is ready. */
export function registerSchemes() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
    },
    {
      scheme: ASSET_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        bypassCSP: true,
        corsEnabled: true,
      },
    },
  ]);
}

const notFound = () =>
  new Response("Not found", { status: 404, headers: { "Access-Control-Allow-Origin": "*" } });

async function serveFile(request: Request, filePath: string): Promise<Response> {
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    return notFound();
  }
  if (!stat.isFile()) return notFound();

  const headers: Record<string, string> = {
    "Content-Type": MIME[path.extname(filePath).toLowerCase()] ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Access-Control-Allow-Origin": "*",
  };

  const size = stat.size;
  let start = 0;
  let end = size - 1;
  let status = 200;

  const range = request.headers.get("range");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!match || (!match[1] && !match[2])) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }

    if (!match[1]) {
      // suffix range: the last N bytes
      start = Math.max(0, size - Number(match[2]));
    } else {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    }

    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }

    status = 206;
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }

  headers["Content-Length"] = String(size === 0 ? 0 : end - start + 1);

  if (request.method === "HEAD" || size === 0) {
    return new Response(null, { status, headers });
  }

  const body = Readable.toWeb(fs.createReadStream(filePath, { start, end })) as ReadableStream;
  return new Response(body, { status, headers });
}

/** `asset://localhost/<encodeURIComponent(absolutePath)>` */
export function registerAssetProtocol() {
  protocol.handle(ASSET_SCHEME, (request) => {
    const { pathname } = new URL(request.url);
    return serveFile(request, decodeURIComponent(pathname.slice(1)));
  });
}

/** `app://bundle/<file>` served out of the built `dist` directory. */
export function registerAppProtocol(distDir: string) {
  const root = path.resolve(distDir);

  protocol.handle(APP_SCHEME, (request) => {
    const { pathname } = new URL(request.url);
    const relative = decodeURIComponent(pathname === "/" ? "/index.html" : pathname);
    const target = path.join(root, relative);

    if (target !== root && !target.startsWith(root + path.sep)) {
      return new Response("Forbidden", { status: 403 });
    }
    return serveFile(request, target);
  });
}

