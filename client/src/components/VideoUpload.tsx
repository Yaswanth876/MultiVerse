import { useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import { fileWarning, maxUploadMb, uploadVideo, type UploadProgress } from "../lib/upload";

interface VideoUploadProps {
  roomId: string;
  clientId: string;
  hasVideo: boolean;
  onUploaded: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
}

export function VideoUpload({ roomId, clientId, hasVideo, onUploaded }: VideoUploadProps): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [canceling, setCanceling] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const warning = file && fileWarning(file);
  const percent = progress ? Math.floor(100 * progress.uploaded / progress.total) : 0;

  useEffect(() => {
    const cancel = (): void => active.current?.abort();
    window.addEventListener("pagehide", cancel);
    return () => {
      window.removeEventListener("pagehide", cancel);
      cancel();
      active.current = null;
    };
  }, []);

  async function start(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (active.current || !file || warning) return;
    const controller = new AbortController();
    active.current = controller;
    setError("");
    setMessage("");
    try {
      await uploadVideo({
        file, roomId, clientId, signal: controller.signal,
        onProgress: value => { if (active.current === controller) setProgress(value); },
      });
      if (active.current !== controller) return;
      onUploaded();
      setMessage(`Uploaded ${file.name} · ${formatBytes(file.size)}`);
      setFile(null);
      if (input.current) input.current.value = "";
    } catch (reason) {
      if (active.current !== controller) return;
      if (reason instanceof DOMException && reason.name === "AbortError") setMessage("Upload canceled.");
      else setError(reason instanceof Error ? reason.message : "Upload failed. Try again.");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setProgress(null);
        setCanceling(false);
      }
    }
  }

  return (
    <section className="rounded-2xl border border-stone-800 bg-stone-900/60 p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">{hasVideo ? "Replace video" : "Upload video"}</h2>
        <p id="video-limit" className="text-sm text-stone-400">MP4 · Up to {maxUploadMb} MiB</p>
      </div>
      <form onSubmit={start} className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
        <input
          ref={input}
          aria-label="Choose MP4 video"
          aria-describedby="video-limit"
          aria-invalid={Boolean(warning)}
          type="file"
          accept="video/mp4,.mp4"
          disabled={Boolean(progress)}
          onChange={event => {
            setFile(event.target.files?.[0] ?? null);
            setError("");
            setMessage("");
          }}
          className="w-full min-w-0 truncate rounded-lg text-sm text-stone-300 file:mr-3 file:cursor-pointer file:rounded-lg file:bg-stone-800 file:px-4 file:py-3 file:font-medium file:text-stone-100 hover:file:bg-stone-700 disabled:file:cursor-not-allowed disabled:file:opacity-50"
        />
        <button
          type="submit"
          disabled={!file || Boolean(warning || progress)}
          className="shrink-0 cursor-pointer rounded-lg bg-amber-300 px-5 py-3 text-sm font-semibold text-stone-950 hover:bg-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {progress ? (progress.finalizing ? "Finishing…" : "Uploading…") : "Upload MP4"}
        </button>
      </form>
      {progress && (
        <div className="mt-4">
          <div role="progressbar" aria-label="Video upload" aria-valuenow={percent}
            className="h-2 overflow-hidden rounded-full bg-stone-700">
            <div className="h-full rounded-full bg-amber-300" style={{ width: `${100 * progress.uploaded / progress.total}%` }} />
          </div>
          <div className="mt-1 flex items-center justify-between gap-3 text-sm tabular-nums">
            <div className="flex flex-wrap gap-x-3 text-stone-300">
              <strong className="text-amber-300">{percent}%</strong>
              <span>{formatBytes(progress.uploaded)} of {formatBytes(progress.total)}</span>
              <span>{formatBytes(progress.bytesPerSecond)}/s</span>
            </div>
            <button type="button" disabled={canceling || progress.finalizing}
              onClick={() => { setCanceling(true); active.current?.abort(); }}
              className="cursor-pointer rounded-lg px-3 py-3 font-medium text-stone-100 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50">
              {canceling ? "Canceling…" : "Cancel"}
            </button>
          </div>
        </div>
      )}
      {(warning || error) && <p role="alert" className="mt-3 text-sm text-red-300">{warning || error}</p>}
      <p role="status" className="mt-3 break-words text-sm text-stone-200 empty:hidden">{message}</p>
    </section>
  );
}
