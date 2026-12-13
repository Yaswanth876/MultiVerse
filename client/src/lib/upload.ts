import { z } from "zod";
import { ApiError, postUpload, roomUploadUrl } from "./api";

const partPlan = z.object({
  partSize: z.number().int().positive(),
  partCount: z.number().int().min(1).max(10_000),
});
const signedPart = z.object({ url: z.url({ protocol: /^https?$/ }) });
const configuredLimit = Number(import.meta.env?.VITE_MAX_UPLOAD_MB ?? 1024);
export const maxUploadMb = Number.isFinite(configuredLimit) && configuredLimit > 0 ? configuredLimit : 1024;

export interface UploadProgress {
  uploaded: number;
  total: number;
  bytesPerSecond: number;
  finalizing: boolean;
}

interface UploadOptions {
  roomId: string;
  clientId: string;
  file: File;
  signal: AbortSignal;
  onProgress: (progress: UploadProgress) => void;
}

export function fileWarning(file: File): string | null {
  if (!/^.+\.mp4$/i.test(file.name) || (file.type && !["video/mp4", "application/octet-stream"].includes(file.type))) {
    return "Choose an MP4 video with a .mp4 extension.";
  }
  if (!file.size) return "This file is empty. Choose another video.";
  if (file.size > maxUploadMb * 1024 ** 2) return `Choose a video of ${maxUploadMb} MiB or less.`;
  return null;
}

function progressMeter({ file, onProgress }: UploadOptions) {
  const started = performance.now();
  let uploaded = 0;
  return (delta: number, finalizing = false): void => {
    uploaded += delta;
    const elapsed = (performance.now() - started) / 1000;
    onProgress({ uploaded, total: file.size, bytesPerSecond: elapsed > 0 ? uploaded / elapsed : 0, finalizing });
  };
}

function transfer(
  url: string, data: Blob | FormData, signal: AbortSignal, report: (fraction: number) => void, localClientId?: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const cancel = (): void => xhr.abort();
    xhr.upload.onprogress = event => {
      if (event.lengthComputable && event.total) report(event.loaded / event.total);
    };
    xhr.onabort = () => reject(signal.reason);
    xhr.onerror = () => reject(new ApiError(0, "Upload interrupted. Check your connection and try again."));
    xhr.ontimeout = () => reject(new ApiError(408, "The upload timed out. Try again."));
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        const message = xhr.status === 413 ? "This video exceeds the server upload limit." :
          `Upload failed (HTTP ${xhr.status}). Try again.`;
        reject(new ApiError(xhr.status, message));
        return;
      }
      const etag = localClientId ? "" : xhr.getResponseHeader("ETag")?.trim();
      if (!localClientId && !etag) {
        reject(new Error("Storage did not expose the ETag. Check the bucket’s CORS settings."));
        return;
      }
      resolve(etag ?? "");
    };
    xhr.onloadend = () => signal.removeEventListener("abort", cancel);
    xhr.open(localClientId ? "POST" : "PUT", url);
    if (localClientId) xhr.setRequestHeader("clientId", localClientId);
    else xhr.timeout = 5 * 60_000;
    signal.addEventListener("abort", cancel, { once: true });
    xhr.send(data);
  });
}

function backoff(attempt: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, 500 * 2 ** attempt);
    function cancel(): void {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

function retryable(error: unknown): boolean {
  if (error instanceof ApiError) return [0, 403, 408, 429].includes(error.status) || error.status >= 500;
  return error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError");
}

async function uploadPart(
  options: UploadOptions, uploadId: string, partNumber: number, chunk: Blob, report: (delta: number) => void,
): Promise<string> {
  const { roomId, clientId, signal } = options;
  let loaded = 0;
  function update(fraction: number): void {
    const bytes = Math.round(chunk.size * fraction);
    report(bytes - loaded);
    loaded = bytes;
  }
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      const request = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
      const result = await postUpload(roomId, clientId, "part-url", { uploadId, partNumber }, request);
      const signed = signedPart.safeParse(result);
      if (!signed.success) throw new Error("The server returned an invalid upload URL. Try again.");
      const etag = await transfer(signed.data.url, chunk, signal, update);
      update(1);
      return etag;
    } catch (error) {
      if (signal.aborted || attempt >= 3 || !retryable(error)) throw error;
      // A new PUT replaces the whole part. Never count the failed attempt twice.
      update(0);
      await backoff(attempt, signal);
    }
  }
}

export async function uploadVideo(options: UploadOptions): Promise<void> {
  const { roomId, clientId, file, signal } = options;
  const warning = fileWarning(file);
  if (warning) throw new Error(warning);
  signal.throwIfAborted();
  const report = progressMeter(options);
  report(0);

  if (import.meta.env?.VITE_STORAGE_DRIVER === "local") {
    const body = new FormData();
    body.append("video", file);
    let loaded = 0;
    await transfer(roomUploadUrl(roomId), body, signal, fraction => {
      const bytes = Math.round(file.size * fraction);
      report(bytes - loaded);
      loaded = bytes;
    }, clientId);
    return;
  }

  // Even if Cancel is pressed during init, wait for the ID needed to clean up.
  const init = await postUpload(roomId, clientId, "init", {
    fileName: file.name, fileSize: file.size, contentType: "video/mp4",
  }, AbortSignal.timeout(60_000));
  const session = z.object({ uploadId: z.string().min(1) }).safeParse(init);
  if (!session.success) throw new Error("The upload could not start. Try again.");
  const { uploadId } = session.data;
  const stop = new AbortController();
  const workerSignal = AbortSignal.any([signal, stop.signal]);
  try {
    const plan = partPlan.safeParse(init);
    if (!plan.success || Math.ceil(file.size / plan.data.partSize) !== plan.data.partCount) {
      throw new Error("Invalid upload plan from the server.");
    }
    const { partSize, partCount } = plan.data;
    const parts: { partNumber: number; etag: string }[] = [];
    let next = 0;
    async function worker(): Promise<void> {
      while (next < partCount) {
        workerSignal.throwIfAborted();
        const index = next++;
        const chunk = file.slice(index * partSize, Math.min((index + 1) * partSize, file.size));
        const etag = await uploadPart({ ...options, signal: workerSignal }, uploadId, index + 1, chunk, report);
        parts[index] = { partNumber: index + 1, etag };
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, partCount) }, worker));
    signal.throwIfAborted();
    report(0, true);
    await postUpload(roomId, clientId, "complete", { uploadId, parts }, AbortSignal.timeout(120_000));
  } catch (error) {
    stop.abort();
    try {
      await postUpload(roomId, clientId, "abort", { uploadId }, AbortSignal.timeout(15_000));
    } catch (cleanup) {
      // A rejected completion may have already removed the pending upload.
      if (!(cleanup instanceof ApiError && cleanup.status === 400)) {
        throw new Error("Could not confirm upload cleanup. Check your connection before retrying.");
      }
    }
    throw error;
  }
}
