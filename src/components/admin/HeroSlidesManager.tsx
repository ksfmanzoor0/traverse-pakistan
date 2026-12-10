"use client";

import { useRef, useState, useTransition } from "react";
import Image from "next/image";
import {
  uploadHeroSlide,
  createHeroVideoUpload,
  finalizeHeroVideoSlide,
  deleteHeroSlide,
  setHeroSlidePublished,
  updateHeroSlideAlt,
  reorderHeroSlides,
  setHeroSlideFocal,
  type HeroSlideRow,
  type FocalPoint,
} from "@/app/admin/hero-slides/actions";

const ACCEPTED = "image/jpeg,image/png,image/webp,image/avif,image/gif,video/mp4,video/webm";
const MAX_INPUT_BYTES = 30 * 1024 * 1024;
// Videos go browser -> R2 directly (presigned URL), so only our own cap applies.
const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const VIDEO_SOFT_LIMIT = 8 * 1024 * 1024;
// GIFs go through the server action untouched (resizing would kill animation).
const MAX_GIF_BYTES = 4 * 1024 * 1024;

type UploadKind = "image" | "gif" | "video";

function kindOf(file: File): UploadKind {
  if (file.type.startsWith("video/")) return "video";
  if (file.type === "image/gif") return "gif";
  return "image";
}

const mb = (n: number) => (n / 1024 / 1024).toFixed(1);

// Grab a frame near the start of the video as a JPEG poster. The homepage
// paints this instantly (LCP) and the video fades in over it once loaded.
async function extractPoster(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("decode"));
    });
    video.currentTime = Math.min(0.1, (video.duration || 1) / 2);
    await new Promise<void>((resolve) => {
      video.onseeked = () => resolve();
    });
    const scale = Math.min(1, MAX_DIMENSION / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx || canvas.width === 0) throw new Error("decode");
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("decode"))), "image/jpeg", JPEG_QUALITY),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

// XHR rather than fetch so we can show upload progress for large videos.
function putWithProgress(url: string, file: File, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error(`Storage rejected the upload (HTTP ${xhr.status}).`));
    // A CORS block surfaces as a bare network error with status 0.
    xhr.onerror = () =>
      reject(new Error("Upload blocked before reaching storage. The R2 bucket CORS rule may be missing for this site."));
    xhr.send(file);
  });
}
const MAX_DIMENSION = 2560;
const JPEG_QUALITY = 0.85;
// Vercel rejects request bodies over 4.5 MB before they reach the action.
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

// Always re-encode through canvas: keeps uploads well under Vercel's body
// limit and strips EXIF (phone photos carry GPS coordinates).
async function prepareImage(
  file: File,
): Promise<{ blob: Blob; type: string; resized: boolean }> {
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
    const w = Math.round(width * scale);
    const h = Math.round(height * scale);

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();

    const blob: Blob = await new Promise((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("toBlob failed"))),
        "image/jpeg",
        JPEG_QUALITY,
      ),
    );
    return { blob, type: "image/jpeg", resized: true };
  } catch {
    // Browser couldn't decode (e.g. some AVIF); send the original if it fits.
    return { blob: file, type: file.type, resized: false };
  }
}

type Status = { kind: "ok" | "error" | "warn"; text: string } | null;

export function HeroSlidesManager({ initialRows }: { initialRows: HeroSlideRow[] }) {
  const [rows, setRows] = useState<HeroSlideRow[]>(initialRows);
  const [status, setStatus] = useState<Status>(null);
  const [pending, startTransition] = useTransition();

  const [newFile, setNewFile] = useState<File | null>(null);
  const [newPreview, setNewPreview] = useState<string | null>(null);
  const [newAlt, setNewAlt] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const newKind: UploadKind | null = newFile ? kindOf(newFile) : null;
  const inputRef = useRef<HTMLInputElement>(null);

  function pickFile(e: React.ChangeEvent<HTMLInputElement>) {
    setStatus(null);
    const f = e.target.files?.[0] ?? null;
    if (!f) {
      setNewFile(null);
      setNewPreview(null);
      return;
    }
    const kind = kindOf(f);
    const limit = kind === "video" ? MAX_VIDEO_BYTES : kind === "gif" ? MAX_GIF_BYTES : MAX_INPUT_BYTES;
    if (f.size > limit) {
      setStatus({
        kind: "error",
        text:
          kind === "video"
            ? `"${f.name}" is ${mb(f.size)} MB. Videos must be under 20 MB, aim for 3-8 MB: 8-15 seconds, 1920px wide, no audio.`
            : kind === "gif"
              ? `"${f.name}" is ${mb(f.size)} MB. GIFs must be under 4 MB. Convert it to an MP4, it will be far smaller.`
              : `"${f.name}" is ${mb(f.size)} MB. Pick something under 30 MB.`,
      });
      setNewFile(null);
      setNewPreview(null);
      e.target.value = "";
      return;
    }
    setNewFile(f);
    setNewPreview(URL.createObjectURL(f));
    if (kind === "video" && f.size > VIDEO_SOFT_LIMIT) {
      setStatus({
        kind: "warn",
        text: `This video is ${mb(f.size)} MB. It will work, but under 8 MB loads noticeably faster on the homepage.`,
      });
    }
  }

  function resetPicker() {
    setNewFile(null);
    setNewPreview(null);
    setNewAlt("");
    setProgress(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function uploadVideo(file: File, alt: string) {
    let poster: Blob;
    try {
      poster = await extractPoster(file);
    } catch {
      setStatus({
        kind: "error",
        text: "This browser can't read the video. Export it as an H.264 MP4 and try again.",
      });
      return;
    }
    const prep = await createHeroVideoUpload(file.type, file.size);
    if (!prep.ok || !prep.uploadUrl || !prep.key) {
      setStatus({ kind: "error", text: prep.error ?? "Could not prepare upload" });
      return;
    }
    setProgress(0);
    await putWithProgress(prep.uploadUrl, file, setProgress);
    const fd = new FormData();
    fd.append("key", prep.key);
    fd.append("poster", new File([poster], "poster.jpg", { type: "image/jpeg" }));
    fd.append("alt", alt);
    const res = await finalizeHeroVideoSlide(fd);
    if (!res.ok || !res.row) {
      setStatus({ kind: "error", text: res.error ?? "Saving the slide failed" });
      return;
    }
    setRows((prev) => [...prev, res.row!]);
    resetPicker();
    setStatus({ kind: "ok", text: "Video slide added. Homepage refreshes shortly." });
  }

  function handleUpload() {
    if (!newFile) {
      setStatus({ kind: "error", text: "Pick a file first." });
      return;
    }
    const chosen = newFile;
    const alt = newAlt.trim();
    startTransition(async () => {
      try {
        if (kindOf(chosen) === "video") {
          await uploadVideo(chosen, alt);
          return;
        }
        // GIFs skip the canvas pass, which would flatten them to one frame.
        const { blob, type, resized } =
          kindOf(chosen) === "gif"
            ? { blob: chosen as Blob, type: chosen.type, resized: false }
            : await prepareImage(chosen);
        if (blob.size > MAX_UPLOAD_BYTES) {
          setStatus({
            kind: "error",
            text: `This image couldn't be shrunk in the browser and is ${(blob.size / 1024 / 1024).toFixed(1)} MB. Export it as a JPEG under 4 MB and try again.`,
          });
          return;
        }
        const fd = new FormData();
        fd.append("file", new File([blob], `slide.${type === "image/jpeg" ? "jpg" : type.split("/")[1]}`, { type }));
        fd.append("alt", alt);
        const res = await uploadHeroSlide(fd);
        if (!res.ok || !res.row) {
          setStatus({ kind: "error", text: res.error ?? "Upload failed" });
          return;
        }
        setRows((prev) => [...prev, res.row!]);
        resetPicker();
        setStatus({
          kind: "ok",
          text: resized
            ? "Slide added (resized and location data removed). Homepage refreshes shortly."
            : "Slide added. Homepage refreshes shortly.",
        });
      } catch (err) {
        setProgress(null);
        setStatus({ kind: "error", text: (err as Error).message || "Upload failed" });
      }
    });
  }

  function handleDelete(row: HeroSlideRow) {
    if (!confirm("Delete this slide? This removes it from the site AND the R2 bucket.")) return;
    startTransition(async () => {
      const res = await deleteHeroSlide(row.id);
      if (!res.ok) {
        setStatus({ kind: "error", text: res.error ?? "Delete failed" });
        return;
      }
      setRows((prev) => prev.filter((r) => r.id !== row.id));
      setStatus(
        res.error ? { kind: "warn", text: res.error } : { kind: "ok", text: "Slide deleted." },
      );
    });
  }

  function handleTogglePublished(row: HeroSlideRow) {
    const next = !row.published;
    setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, published: next } : r)));
    startTransition(async () => {
      const res = await setHeroSlidePublished(row.id, next);
      if (!res.ok) {
        setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, published: !next } : r)));
        setStatus({ kind: "error", text: res.error ?? "Publish toggle failed" });
      } else {
        setStatus({ kind: "ok", text: next ? "Slide published." : "Slide hidden." });
      }
    });
  }

  function handleFocal(row: HeroSlideRow, focal: FocalPoint) {
    if (row.focalPoint === focal) return;
    setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, focalPoint: focal } : r)));
    startTransition(async () => {
      const res = await setHeroSlideFocal(row.id, focal);
      if (!res.ok) {
        setRows((prev) =>
          prev.map((r) => (r.id === row.id ? { ...r, focalPoint: row.focalPoint } : r)),
        );
        setStatus({ kind: "error", text: res.error ?? "Focal update failed" });
      } else {
        setStatus({ kind: "ok", text: `Focal set to ${focal}.` });
      }
    });
  }

  function handleAltBlur(row: HeroSlideRow, nextAlt: string) {
    if (nextAlt.trim() === row.alt) return;
    startTransition(async () => {
      const res = await updateHeroSlideAlt(row.id, nextAlt);
      if (!res.ok) {
        setStatus({ kind: "error", text: res.error ?? "Alt update failed" });
      } else {
        setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, alt: nextAlt.trim() } : r)));
        setStatus({ kind: "ok", text: "Alt text saved." });
      }
    });
  }

  function move(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= rows.length) return;
    const next = [...rows];
    const tmp = next[index];
    next[index] = next[target];
    next[target] = tmp;
    const prevRows = rows;
    setRows(next);
    const orderedIds = next.map((r) => r.id);
    startTransition(async () => {
      const res = await reorderHeroSlides(orderedIds);
      if (!res.ok) {
        setRows(prevRows);
        setStatus({ kind: "error", text: res.error ?? "Reorder failed" });
      } else {
        setStatus({ kind: "ok", text: "Order updated." });
      }
    });
  }

  return (
    <div className="space-y-6">
      {status && (
        <div
          className="rounded-[var(--radius-md)] border p-3 text-sm text-center"
          style={{
            borderColor:
              status.kind === "ok"
                ? "var(--success)"
                : status.kind === "warn"
                  ? "var(--warning)"
                  : "var(--error)",
            background:
              status.kind === "ok"
                ? "color-mix(in srgb, var(--success) 10%, transparent)"
                : status.kind === "warn"
                  ? "color-mix(in srgb, var(--warning) 12%, transparent)"
                  : "color-mix(in srgb, var(--error) 10%, transparent)",
            color:
              status.kind === "ok"
                ? "var(--success)"
                : status.kind === "warn"
                  ? "var(--warning)"
                  : "var(--error)",
          }}
        >
          {status.text}
        </div>
      )}

      <section
        className="rounded-[var(--radius-md)] border p-6 space-y-4"
        style={{ borderColor: "var(--border-default)" }}
      >
        <div className="text-center">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Add a new slide</h2>
          <p className="text-xs text-[var(--text-tertiary)] mt-1">
            Photos (JPG, PNG, WEBP, AVIF) are auto-downscaled to 2560px. Videos: MP4 or WEBM under
            20 MB, best at 8-15 seconds, 1920px wide, no audio. GIFs under 4 MB.
          </p>
        </div>

        <div className="flex flex-col items-center gap-4">
          <div
            className="relative w-full max-w-md aspect-[16/9] rounded-[var(--radius-sm)] overflow-hidden border border-dashed bg-[var(--bg-subtle)]"
            style={{ borderColor: "var(--border-default)" }}
          >
            {newPreview && newKind === "video" ? (
              <video
                src={newPreview}
                muted
                loop
                autoPlay
                playsInline
                className="absolute inset-0 h-full w-full object-cover"
              />
            ) : newPreview ? (
              <Image
                src={newPreview}
                alt="New slide preview"
                fill
                sizes="(min-width: 768px) 448px, 100vw"
                className="object-cover"
                unoptimized
              />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-[12px] text-[var(--text-tertiary)]">
                Preview
              </div>
            )}
          </div>

          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED}
            onChange={pickFile}
            disabled={pending}
            className="sr-only"
            id="hero-new-file"
          />
          <div className="flex flex-col items-center gap-2">
            <label
              htmlFor="hero-new-file"
              className="h-12 px-6 inline-flex items-center justify-center rounded-[var(--radius-sm)] text-sm font-semibold cursor-pointer"
              style={{
                background: "color-mix(in srgb, var(--primary) 12%, transparent)",
                color: "var(--primary)",
                border: "2px dashed var(--primary)",
                opacity: pending ? 0.5 : 1,
              }}
            >
              {newFile ? "Choose a different file" : "Choose photo, video, or GIF"}
            </label>
            <span className="text-xs text-[var(--text-secondary)] max-w-[280px] truncate text-center">
              {newFile ? `${newFile.name} (${mb(newFile.size)} MB)` : "No file selected"}
            </span>
          </div>

          {progress !== null && (
            <div className="w-full max-w-md" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-2 rounded-full overflow-hidden bg-[var(--bg-subtle)]">
                <div
                  className="h-full bg-[var(--primary)] transition-[width] duration-[var(--duration-fast)]"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <p className="mt-1 text-xs text-center text-[var(--text-tertiary)]">
                {progress < 100 ? `Uploading video ${progress}%` : "Saving slide"}
              </p>
            </div>
          )}

          <div className="w-full max-w-md">
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1 uppercase tracking-wider text-center">
              Alt text (SEO + screen readers)
            </label>
            <input
              type="text"
              value={newAlt}
              onChange={(e) => setNewAlt(e.target.value)}
              placeholder="e.g. Autumn Khaplu suspension bridge"
              disabled={pending}
              className="w-full h-10 px-3 rounded-[var(--radius-sm)] border text-sm bg-[var(--bg-primary)] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] text-center"
              style={{ borderColor: "var(--border-default)" }}
            />
          </div>

          <button
            type="button"
            onClick={handleUpload}
            disabled={!newFile || pending}
            className="h-12 px-8 rounded-[var(--radius-sm)] text-sm font-semibold disabled:opacity-40"
            style={{
              background: "var(--primary)",
              color: "var(--on-primary, white)",
              border: "1px solid var(--primary)",
            }}
          >
            {pending ? "Uploading…" : "Add slide"}
          </button>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Current slides ({rows.length})
          </h2>
          <span className="text-xs text-[var(--text-tertiary)]">
            Top of the list = first slide shown.
          </span>
        </div>

        {rows.length === 0 && (
          <p className="text-sm text-[var(--text-tertiary)]">No slides yet. Add one above.</p>
        )}

        <ul className="space-y-3">
          {rows.map((row, idx) => (
            <li
              key={row.id}
              className="grid grid-cols-[220px_1fr_auto] gap-4 items-center p-4 rounded-[var(--radius-md)] border"
              style={{
                borderColor: "var(--border-default)",
                background: row.published ? "var(--bg-primary)" : "var(--bg-subtle)",
                opacity: row.published ? 1 : 0.72,
              }}
            >
              <div className="relative aspect-[16/9] rounded-[var(--radius-sm)] overflow-hidden bg-[var(--bg-subtle)]">
                <Image
                  src={row.mediaType === "video" && row.posterUrl ? row.posterUrl : row.url}
                  alt={row.alt || "Hero slide"}
                  fill
                  sizes="220px"
                  className="object-cover"
                  style={{ objectPosition: `center ${row.focalPoint}` }}
                  unoptimized
                />
                <div
                  className="absolute top-2 left-2 h-6 min-w-6 px-2 rounded-full text-[11px] font-bold flex items-center justify-center"
                  style={{
                    background: "rgba(0,0,0,0.6)",
                    color: "white",
                  }}
                >
                  {idx + 1}
                </div>
                {row.mediaType !== "image" && (
                  <div
                    className="absolute top-2 right-2 h-6 px-2 rounded-full text-[11px] font-bold flex items-center justify-center uppercase tracking-wider"
                    style={{ background: "rgba(0,0,0,0.6)", color: "white" }}
                  >
                    {row.mediaType === "video" ? "Video" : "GIF"}
                  </div>
                )}
              </div>

              <div className="space-y-2 min-w-0">
                <div className="flex items-center gap-3 flex-wrap">
                  <span
                    className="text-xs font-semibold px-2 py-0.5 rounded-full"
                    style={{
                      background: row.published
                        ? "color-mix(in srgb, var(--success) 15%, transparent)"
                        : "color-mix(in srgb, var(--text-tertiary) 18%, transparent)",
                      color: row.published ? "var(--success)" : "var(--text-tertiary)",
                    }}
                  >
                    {row.published ? "Published" : "Hidden"}
                  </span>
                  <a
                    href={row.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-[var(--text-tertiary)] truncate hover:underline"
                    title={row.url}
                  >
                    {row.url.split("/").pop()}
                  </a>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[var(--text-tertiary)] mb-1 uppercase tracking-wider">
                    Alt text
                  </label>
                  <input
                    type="text"
                    defaultValue={row.alt}
                    onBlur={(e) => handleAltBlur(row, e.currentTarget.value)}
                    disabled={pending}
                    className="w-full h-9 px-2 rounded-[var(--radius-sm)] border text-sm bg-[var(--bg-primary)] text-[var(--text-primary)]"
                    style={{ borderColor: "var(--border-default)" }}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-[var(--text-tertiary)] mb-1 uppercase tracking-wider">
                    Focal point (which part shows when the image is cropped)
                  </label>
                  <div
                    className="inline-flex rounded-[var(--radius-sm)] border overflow-hidden"
                    style={{ borderColor: "var(--border-default)" }}
                    role="group"
                    aria-label="Focal point"
                  >
                    {(["top", "center", "bottom"] as const).map((f) => {
                      const active = row.focalPoint === f;
                      return (
                        <button
                          key={f}
                          type="button"
                          onClick={() => handleFocal(row, f)}
                          disabled={pending}
                          className="px-3 h-8 text-xs font-semibold capitalize"
                          style={{
                            background: active ? "var(--primary)" : "transparent",
                            color: active ? "var(--on-primary, white)" : "var(--text-secondary)",
                            borderLeft:
                              f === "center"
                                ? "1px solid var(--border-default)"
                                : f === "bottom"
                                  ? "1px solid var(--border-default)"
                                  : "none",
                          }}
                        >
                          {f}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-2 items-stretch">
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => move(idx, -1)}
                    disabled={pending || idx === 0}
                    className="h-8 w-8 rounded-[var(--radius-sm)] border text-sm font-bold disabled:opacity-30"
                    style={{ borderColor: "var(--border-default)", color: "var(--text-secondary)" }}
                    title="Move up"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => move(idx, 1)}
                    disabled={pending || idx === rows.length - 1}
                    className="h-8 w-8 rounded-[var(--radius-sm)] border text-sm font-bold disabled:opacity-30"
                    style={{ borderColor: "var(--border-default)", color: "var(--text-secondary)" }}
                    title="Move down"
                  >
                    ↓
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => handleTogglePublished(row)}
                  disabled={pending}
                  className="h-8 px-3 rounded-[var(--radius-sm)] border text-xs font-semibold"
                  style={{
                    borderColor: "var(--border-default)",
                    color: "var(--text-secondary)",
                  }}
                >
                  {row.published ? "Hide" : "Publish"}
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(row)}
                  disabled={pending}
                  className="h-8 px-3 rounded-[var(--radius-sm)] text-xs font-semibold"
                  style={{
                    background: "color-mix(in srgb, var(--error) 10%, transparent)",
                    color: "var(--error)",
                    border: "1px solid color-mix(in srgb, var(--error) 25%, transparent)",
                  }}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
