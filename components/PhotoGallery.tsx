"use client";

import { photoOrigin, type PhotoOrigin } from "@/lib/pressReveal";

import { useUndoableAction } from "@/components/tapflow/useUndoableAction";
import { useRunAfterMount } from "@/lib/useRunAfterMount";
import { friendlyError } from "@/lib/userMessage";
import { Icon } from "@/components/meridian/Icon";
import Image from "next/image";
import ActivityTimeline from "@/components/ActivityTimeline";
import { FieldInput } from "@/components/FieldInput";
import SmartPicker from "@/components/mobile/SmartPicker";
import { useEffect, useRef, useState, useCallback } from "react";
import { useToast } from "./ToastProvider";
import { faNum } from "@/lib/format";
import { SkeletonLabel, SkeletonThumbs } from "./Skeleton";
import EmptyState from "./EmptyState";
import dynamic from "next/dynamic";
import PhotoCropSheet from "@/components/mobile/PhotoCropSheet";
import { photoProblem } from "@/lib/photoCrop";
import { useDropFile } from "@/lib/useDropFile";
import { postWithProgress } from "@/lib/uploadProgress";
import UploadTile from "@/components/UploadTile";
import PhotoComments from "@/components/PhotoComments";

// Cast back to the generic component: dynamic() drops the type parameter.
import PhotoBrowser from "@/components/PhotoBrowser";
const PhotoLightbox = dynamic(() => import("@/components/PhotoLightbox"), { ssr: false }) as typeof import("@/components/PhotoLightbox").default;

interface PhotoItem {
  id: number;
  file_stem: string;
  caption: string | null;
  taken_at: string;
}

export default function PhotoGallery({
  entityType,
  entityId,
  editable = true,
  grid = false,
  visits = [],
  onPhotosChanged,
}: {
  entityType: "district" | "customer";
  entityId: number;
  editable?: boolean;
  grid?: boolean;
  visits?: { id: number; label: string }[];
  onPhotosChanged?: () => void;
}) {
  const [photos, setPhotos] = useState<PhotoItem[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [origin, setOrigin] = useState<PhotoOrigin>(null);
  const [lightbox, setLightbox] = useState<PhotoItem | null>(null);
  const [commentPhoto, setCommentPhoto] = useState<PhotoItem | null>(null);
  const photoTrigger = useRef<HTMLElement | null>(null);
  // The viewer's code loads with the first photo opened and then stays, so it can animate out.
  const [viewerUsed, setViewerUsed] = useState(false);
  if (lightbox && !viewerUsed) setViewerUsed(true);
  const inputRef = useRef<HTMLInputElement>(null);
  // The chosen file waits in the crop sheet until the person confirms the frame.
  const [framing, setFraming] = useState<File | null>(null);
  const toast = useToast();

  /* Only the newest request may write: opening another customer while this one's photos
     are still loading must not let the slower, older answer land on the new customer. */
  const latest = useRef(0);
  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setLoadError(false);
    try {
      const res = await fetch(`/api/photos?entity_type=${entityType}&entity_id=${entityId}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok || !Array.isArray(data.photos)) throw new Error("Photos unavailable");
      if (ticket === latest.current) setPhotos(data.photos);
    } catch {
      if (ticket === latest.current) setLoadError(true);
    }
  }, [entityType, entityId]);

  useRunAfterMount(load);
  const { uploading, caption, setCaption, activityId, setActivityId, sending, handleFile, dismissSending, cancelSending } = usePhotoUpload({
    entityType, entityId, inputRef, load, onPhotosChanged, toast,
  });

  /** A chosen or dropped file: refuse what cannot be a photo, otherwise let the person frame it. */
  function choose(file: File) {
    if (!editable || uploading) return;
    const problem = photoProblem(file);
    if (problem) toast(problem, "error");
    else setFraming(file);
    if (inputRef.current) inputRef.current.value = "";
  }

  const drop = useDropFile(choose);


  const undoable = useUndoableAction();
  function remove(id: number) {
    setLightbox(null);
    undoable.run({
      message: "عکس حذف شد",
      send: async () => {
        const res = await fetch(`/api/photos/${id}`, { method: "DELETE" });
        return res.ok ? { ok: true } : { ok: false };
      },
      failure: "عکس حذف نشد؛ دوباره تلاش کنید",
      onDone: () => { void load(); onPhotosChanged?.(); },
    });
  }

  return (
    <div
      className={`mt-4 border-t border-border pt-3${drop.over ? " dropzone--over" : ""}`}
      {...(editable ? drop.props : {})}
    >
      <div className="mb-2 flex items-center justify-between">
        <h3 className="sechead__title sechead__title--minor">
          گالری تصاویر{photos && photos.length > 0 ? ` (${faNum(photos.length)})` : ""}
        </h3>
        {editable && <PhotoUploadInput inputRef={inputRef} uploading={uploading} choose={choose} />}
      </div>

      {editable && <PhotoUploadFields caption={caption} setCaption={setCaption} uploading={uploading}
        visits={visits} entityId={entityId} activityId={activityId} setActivityId={setActivityId} />}

      {sending ? (
        <div className="mb-2">
          <UploadTile src={sending.src} percent={sending.percent} state={sending.state} onRetry={() => void handleFile(sending.file)} onDismiss={dismissSending} onCancel={cancelSending} />
        </div>
      ) : null}

      {loadError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert">عکس‌ها بارگذاری نشدند.</p>
          <button type="button" className="btn ghost touch" onClick={() => void load()}><Icon name="refresh" size="sm" /> تلاش دوباره</button>
        </div>
      ) : photos === null ? (
        <>
          <SkeletonThumbs count={3} />
          <SkeletonLabel>در حال بارگذاری تصاویر…</SkeletonLabel>
        </>
      ) : photos.length === 0 ? (
        <EmptyState icon="image" title="هنوز عکسی ثبت نشده" className="py-4" />
      ) : (
        <GalleryPhotos photos={photos} grid={grid} editable={editable} onRemove={remove} onView={(photo, event) => {
          photoTrigger.current = event.currentTarget;
          setOrigin(photoOrigin(event)); setLightbox(photo);
        }} />
      )}

      <PhotoCropSheet file={framing} onCancel={() => setFraming(null)} onDone={(f) => { setFraming(null); void handleFile(f); }} />

      {viewerUsed && (
        <PhotoLightbox
          origin={origin}
          photos={photos ?? []}
          index={lightbox && photos ? photos.indexOf(lightbox) : -1}
          onClose={() => setLightbox(null)}
          actions={(p) => (<>
            {entityType === "customer" && <button type="button" className="photo-lightbox__comment" onClick={() => { setLightbox(null); setCommentPhoto(p); }}>
              <Icon name="message-circle" size="sm" /> دیدگاه‌های عکس
            </button>}
            {editable && <button type="button" onClick={() => remove(p.id)} className="photo-lightbox__delete">
              <Icon name="trash" size="sm" />
              حذف عکس
            </button>}
          </>)}
        />
      )}
      {commentPhoto && <PhotoComments photo={commentPhoto} onClose={() => {
        setCommentPhoto(null);
        requestAnimationFrame(() => { if (photoTrigger.current?.isConnected) photoTrigger.current.focus(); });
      }} />}
    </div>
  );
}

function usePhotoUpload({ entityType, entityId, inputRef, load, onPhotosChanged, toast }: {
  entityType: "district" | "customer"; entityId: number; inputRef: React.RefObject<HTMLInputElement | null>;
  load: () => Promise<void>; onPhotosChanged?: () => void; toast: ReturnType<typeof useToast>;
}) {
  const [uploading, setUploading] = useState(false);
  const [caption, setCaption] = useState("");
  const [activityId, setActivityId] = useState("");
  const active = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.abort();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = null;
    };
  }, []);
  /* The photo being sent, shown as a tile with a % ring; it stays, red with «دوباره», if sending fails. */
  const [sending, setSending] = useState<{ file: File; src: string; percent: number; state: "sending" | "done" | "failed" } | null>(null);

  async function handleFile(file: File) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setUploading(true);
    const src = sending?.file === file ? sending.src : URL.createObjectURL(file);
    if (objectUrl.current && objectUrl.current !== src) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = src;
    setSending({ file, src, percent: 0, state: "sending" });
    const fd = new FormData();
    fd.append("file", file);
    fd.append("entity_type", entityType);
    fd.append("entity_id", String(entityId));
    if (caption.trim()) fd.append("caption", caption.trim());
    if (activityId) fd.append("activity_id", activityId);
    const res = await postWithProgress("/api/photos", fd, (percent) => setSending((s) => s && { ...s, percent }), controller.signal);
    if (active.current === controller) active.current = null;
    if (!mounted.current) return;
    setUploading(false);
    if (inputRef.current) inputRef.current.value = "";
    if (controller.signal.aborted) {
      URL.revokeObjectURL(src);
      if (objectUrl.current === src) objectUrl.current = null;
      setSending(null);
      toast("درخواست بارگذاری متوقف شد؛ فهرست عکس‌ها را بررسی کنید.", "info");
      await load();
      onPhotosChanged?.();
      return;
    }
    if (res.status >= 200 && res.status < 300) {
      setSending((s) => s && { ...s, percent: 100, state: "done" });
      setCaption("");
      setActivityId("");
      toast("عکس اضافه شد.", "success");
      await load();
      onPhotosChanged?.();
      window.setTimeout(() => {
        URL.revokeObjectURL(src);
        if (objectUrl.current === src) objectUrl.current = null;
        if (mounted.current) setSending((s) => (s?.src === src ? null : s));
      }, 700);
      return;
    }
    setSending((s) => s && { ...s, state: "failed" });
    const err = (res.json as { error?: string } | null)?.error;
    toast(res.status === 0 ? "عکس بارگذاری نشد؛ اینترنت را بررسی کنید و «دوباره» را بزنید" : friendlyError(err, "عکس بارگذاری نشد؛ دوباره تلاش کنید"), "error");
  }

  function dismissSending() {
    if (sending) URL.revokeObjectURL(sending.src);
    if (objectUrl.current === sending?.src) objectUrl.current = null;
    setSending(null);
  }

  const cancelSending = () => active.current?.abort();
  return { uploading, caption, setCaption, activityId, setActivityId, sending, handleFile, dismissSending, cancelSending };
}

function GalleryPhotos({ photos, grid, editable, onRemove, onView }: {
  photos: PhotoItem[]; grid: boolean; editable: boolean; onRemove: (id: number) => void;
  onView: (photo: PhotoItem, event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const [view, setView] = useState<"grid" | "timeline">("grid");
  return (
        <>
          {grid && <div role="group" aria-label="نمای تصاویر" className="mb-3 flex flex-wrap gap-2">
            <button type="button" className={`btn touch ${view === "grid" ? "solid" : "ghost"}`} aria-pressed={view === "grid"} onClick={() => setView("grid")}><Icon name="grid" size="sm" /> شبکه تصاویر</button>
            <button type="button" className={`btn touch ${view === "timeline" ? "solid" : "ghost"}`} aria-pressed={view === "timeline"} onClick={() => setView("timeline")}><Icon name="clock" size="sm" /> خط زمانی تصاویر</button>
          </div>}
          {grid && view === "timeline" ? <ActivityTimeline label="خط زمانی تصاویر" entries={photos.map((photo) => ({
            id: photo.id, title: photo.caption || "تصویر", at: photo.taken_at, icon: "image" as const,
            attachment: <button type="button" className="touch overflow-hidden rounded-lg border border-border" aria-label={`دیدن ${photo.caption || "تصویر"}`}
              onClick={(event) => onView(photo, event)}>
              <Icon name="image" size="sm" /><Image unoptimized width={160} height={120} src={`/api/photos/${photo.id}/file?size=thumb`} alt="" className="h-24 w-32 object-cover" />
            </button>,
          }))} /> : <PhotoBrowser photos={photos} grid={grid} onRemove={grid && editable ? onRemove : undefined} onView={(id, event) => {
            const photo = photos.find((p) => p.id === id);
            if (photo) onView(photo, event);
          }} />}
        </>
  );
}

function PhotoUploadFields({ caption, setCaption, uploading, visits, entityId, activityId, setActivityId }: {
  caption: string; setCaption: (value: string) => void; uploading: boolean;
  visits: { id: number; label: string }[]; entityId: number; activityId: string; setActivityId: (value: string) => void;
}) {
  return <>
      <label className="mb-3 grid gap-1 text-sm">
          توضیح عکس بعدی (اختیاری)
          <FieldInput className="touch w-full" value={caption} maxLength={500} disabled={uploading}
            onChange={(event) => setCaption(event.target.value)} />
      </label>

      {visits.length > 0 && <div className="mb-3">
        <SmartPicker scope={`photo-visit-${entityId}`} label="بازدید مرتبط با عکس" placeholder="بدون بازدید مرتبط"
          clearLabel="بدون بازدید مرتبط" items={visits.map((visit) => ({ id: String(visit.id), label: visit.label }))}
          value={activityId} onChange={setActivityId} />
      </div>}

  </>;
}

function PhotoUploadInput({ inputRef, uploading, choose }: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  uploading: boolean;
  choose: (file: File) => void;
}) {
  return (
    <>
      <button type="button" className="btn ghost touch" disabled={uploading} onClick={() => inputRef.current?.click()}>
        <Icon name="camera" size="sm" /> {uploading ? "در حال بارگذاری…" : "افزودن عکس"}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) choose(f);
        }}
      />
    </>
  );
}
