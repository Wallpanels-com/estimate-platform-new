import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Upload, Search } from "lucide-react";
import { request, errorMessage } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { Button, Modal } from "./ui";
import PastePhoto from "./PastePhoto";
import PhotoReference from "./PhotoReference";
import "./photo-picker.css";

type Choices = {
  items: { id: string; name: string; category: string }[];
  total: number;
  page_size: number;
};
export default function PhotoPicker({
  basePath,
  zoneLabel,
  scopeKey,
  replacing,
  onUpload,
  onReference,
  onClose,
}: {
  basePath: string;
  zoneLabel: string;
  scopeKey: string;
  replacing: boolean;
  onUpload: (file: File) => Promise<boolean>;
  onReference: (id: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const choices = useQuery({
    queryKey: ["zone-photo-library", basePath, scopeKey, query, page],
    queryFn: ({ signal }) =>
      request<Choices>(
        `${basePath}/photo-library?q=${encodeURIComponent(query)}&page=${page}`,
        { signal },
      ),
    staleTime: 60_000,
    retry: false,
  });
  async function save(action: () => Promise<boolean>) {
    if (lock.current) return;
    lock.current = true;
    setSaving(true);
    setError("");
    try {
      if (await action()) onClose();
      else setError("Photo could not be saved. Please try again.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  function upload(file?: File) {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Choose a JPEG, PNG, or WebP image.");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError("Choose an image smaller than 20 MB.");
      return;
    }
    void save(() => onUpload(file));
  }
  return createPortal(
    <Modal
      wide
      className="photo-picker"
      title={t(
        replacing ? "Replace photo · {0}" : "Add photo · {0}",
        zoneLabel,
      )}
      onClose={() => {
        if (!lock.current) onClose();
      }}
    >
      <div className="modal-body">
        <div className="photo-picker-sources">
          <div className="photo-picker-upload">
            <Button disabled={saving} onClick={() => input.current?.click()}>
              <Upload size={17} />
              {t("Upload from computer")}
            </Button>
            <p>{t("JPEG, PNG, WebP · up to 20 MB")}</p>
          </div>
          <PastePhoto disabled={saving} onFile={upload} onError={setError} />
        </div>
        <input
          ref={input}
          type="file"
          className="file-input"
          accept="image/jpeg,image/png,image/webp"
          disabled={saving}
          aria-label={t("Upload zone photo")}
          onChange={(e) => {
            upload(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <div className="photo-picker-library">
          <h3>{t("From Google Drive")}</h3>
          <p>{t("Suggestions for this zone. Click a photo to save it.")}</p>
          <form
            className="photo-picker-search"
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(search.trim());
              setPage(1);
            }}
          >
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={160}
              disabled={saving}
              aria-label={t("Refine photo suggestions")}
              placeholder={t("Refine: wood, white, glass…")}
            />
            <Button
              type="submit"
              disabled={saving}
              aria-label={t("Find photos")}
            >
              <Search size={17} />
              <span>{t("Find photos")}</span>
            </Button>
          </form>
          {error ? (
            <p className="photo-picker-error" role="alert">
              {t(error)}
            </p>
          ) : null}
          {saving ? (
            <p role="status">
              {t("Saving photo… Keep this tab open until saving finishes.")}
            </p>
          ) : null}
          {choices.isPending ? (
            <div
              className="photo-picker-grid"
              aria-busy="true"
              aria-label={t("Loading…")}
            >
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="reference-skeleton" />
              ))}
            </div>
          ) : choices.isError ? (
            <div className="photo-picker-state" role="alert">
              <p>{t("Could not load photo suggestions.")}</p>
              <Button onClick={() => void choices.refetch()}>
                {t("Retry")}
              </Button>
            </div>
          ) : choices.data?.items.length ? (
            <>
              <div className="photo-picker-grid" aria-busy={saving}>
                {choices.data.items.map((photo, index) => (
                  <PhotoReference
                    key={photo.id}
                    path={`${basePath}/photo-library/${encodeURIComponent(photo.id)}`}
                    label={`${photo.category.split("/").filter(Boolean).slice(-2).join(" / ")} · ${(page - 1) * 8 + index + 1}`}
                    disabled={saving}
                    onSelect={() => void save(() => onReference(photo.id))}
                  />
                ))}
              </div>
              <div className="photo-picker-pagination">
                <Button
                  disabled={saving || page === 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {t("Previous")}
                </Button>
                <span>
                  {t(
                    "Page {0} of {1}",
                    page,
                    Math.ceil(choices.data.total / choices.data.page_size),
                  )}
                </span>
                <Button
                  disabled={
                    saving ||
                    page * choices.data.page_size >= choices.data.total
                  }
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t("Next")}
                </Button>
              </div>
            </>
          ) : (
            <p className="photo-picker-state" role="status">
              {t(
                "No matching references. Try another description, upload a photo, or paste one.",
              )}
            </p>
          )}
        </div>
      </div>
    </Modal>,
    document.body,
  );
}
