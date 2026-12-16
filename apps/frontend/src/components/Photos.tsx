import { useStudio } from "../components/studioContext";
import {
  ImageIcon,
  TrashIcon,
  TextTIcon,
  ArrowsClockwiseIcon,
  StarIcon,
} from "@phosphor-icons/react";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { useRef, useState } from "react";
import { ImagePlus, Expand, Trash2, Upload, Star } from "lucide-react";
import type { Zone } from "../lib/types";
import { ModalPresence, Button, Confirm, Modal, useNotice } from "./ui";
import ActionMenu from "./ActionMenu";
import ProtectedImage from "./ProtectedImage";
import PastePhoto from "./PastePhoto";
import StableLabel from "./StableLabel";
import PhotoPicker from "./PhotoPicker";
export default function Photos({
  zone,
  onUpload,
  onReference,
  onDelete,
  busy,
  finalMode = false,
  presentationSlot,
  pairMode = false,
  presentationSlots,
  onSelectPresentationPhotos,
  onSelectPresentationPhoto,
  coverImageId,
  onSelectCover,
}: {
  zone: Zone;
  onUpload: (slot: number, file: File) => Promise<boolean>;
  onReference: (slot: number, photoId: string) => Promise<boolean>;
  onDelete: (slot: number) => void;
  busy: boolean;
  finalMode?: boolean;
  presentationSlot?: number | null;
  pairMode?: boolean;
  presentationSlots?: number[];
  onSelectPresentationPhotos?: (slots: number[]) => void;
  onSelectPresentationPhoto?: (slot: number) => void;
  coverImageId?: string | null;
  onSelectCover?: (id: string) => void;
}) {
  const { t } = useI18n();
  const studio = useStudio();
  const { user } = useAuth();

  const [view, setView] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const notify = useNotice();
  const [pickerSlot, setPickerSlot] = useState<number | null>(null);
  const uploadLock = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [saved, setSaved] = useState(false);
  const disabled = busy || uploading;
  const availableSlot = [1, 2, 3, 4].find(
    (slot) => !zone.images.some((p) => p.slot === slot),
  );
  const selectedSlot = zone.images.some((p) => p.slot === presentationSlot)
    ? presentationSlot
    : [...zone.images].sort((a, b) => a.slot - b.slot)[0]?.slot;
  const validSlots = [...new Set(presentationSlots || [])]
    .filter((slot) => zone.images.some((p) => p.slot === slot))
    .slice(0, 2);
  const selectedSlots = validSlots.length
    ? validSlots
    : selectedSlot
      ? [selectedSlot]
      : [];
  function selectPair(slot: number) {
    if (selectedSlots.includes(slot)) {
      if (selectedSlots.length > 1)
        onSelectPresentationPhotos?.(selectedSlots.filter((s) => s !== slot));
    } else if (selectedSlots.length < 2)
      onSelectPresentationPhotos?.([...selectedSlots, slot]);
  }
  function choose(slot: number) {
    if (disabled) return;
    setPickerSlot(slot);
  }
  async function upload(slot: number, file?: File) {
    if (!file || disabled || uploadLock.current) return false;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
      return notify("Choose a JPEG, PNG, or WebP image.", true);
    if (file.size > 20 * 1024 * 1024)
      return notify("Choose an image smaller than 20 MB.", true);
    uploadLock.current = true;
    setUploading(true);
    setSaved(false);
    try {
      const result = await onUpload(slot, file);
      setSaved(result);
      return result;
    } catch {
      notify("Photo could not be saved. Please try again.", true);
      return false;
    } finally {
      uploadLock.current = false;
      setUploading(false);
    }
  }
  return (
    <section className="photos-panel" aria-label={t("Zone photographs")}>
      <div className="rail-heading">
        <h2>{t("Zone photos")}</h2>
        <span>{zone.images.length} / 4</span>
      </div>
      {finalMode && !zone.images.length ? (
        <p className="rail-footnote" role="status">
          <strong>
            <StableLabel text="Add at least one photo to this zone to generate a Final Estimate." />
          </strong>
        </p>
      ) : null}
      <div className="photo-slots">
        {[...zone.images]
          .sort((a, b) => a.slot - b.slot)
          .map((photo) => (
            <div className="photo-slot filled" key={photo.slot}>
              <button
                className="photo-open"
                aria-label={t("View photo {0}", photo.slot)}
                onClick={() => setView(photo.slot)}
              >
                <ProtectedImage
                  imageId={photo.id}
                  alt={photo.original_name || t("Zone photo {0}", photo.slot)}
                  width={420}
                  height={315}
                  loading="lazy"
                />
                <Expand size={17} aria-hidden="true" />
              </button>
              <div className="photo-controls">
                <span title={photo.original_name || undefined}>
                  {t("Photo")} {photo.slot}
                </span>
                <div className="photo-actions">
                  {onSelectCover ? (
                    <button
                      type="button"
                      className="photo-presentation-choice"
                      aria-pressed={coverImageId === photo.id}
                      aria-label={t(
                        "Use photo {0} on the title slide",
                        photo.slot,
                      )}
                      title={t(
                        coverImageId === photo.id
                          ? "Selected for the title slide"
                          : "Use on the title slide",
                      )}
                      disabled={disabled}
                      onClick={() => onSelectCover?.(photo.id)}
                    >
                      {studio ? (
                        <>
                          {" "}
                          <TextTIcon aria-hidden size={18} weight="bold" />
                        </>
                      ) : (
                        <>
                          {" "}
                          <strong aria-hidden="true">T</strong>
                        </>
                      )}
                    </button>
                  ) : null}
                  {onSelectPresentationPhotos || onSelectPresentationPhoto ? (
                    <button
                      type="button"
                      className="photo-presentation-choice"
                      aria-pressed={
                        pairMode
                          ? selectedSlots.includes(photo.slot)
                          : photo.slot === selectedSlot
                      }
                      aria-label={
                        pairMode
                          ? t(
                              "Slide photo {0}: {1}",
                              photo.slot,
                              selectedSlots.includes(photo.slot)
                                ? t(
                                    "Selected position {0}",
                                    selectedSlots.indexOf(photo.slot) + 1,
                                  )
                                : t("Not selected"),
                            )
                          : t(
                              "Use photo {0} in this zone’s presentation",
                              photo.slot,
                            )
                      }
                      title={
                        pairMode
                          ? t(
                              selectedSlots.includes(photo.slot)
                                ? "Click to remove from the pair. One photo must remain selected."
                                : selectedSlots.length === 2
                                  ? "Remove a selected photo before choosing another."
                                  : "Add as the second slide photo",
                            )
                          : t(
                              photo.slot === selectedSlot
                                ? "Selected for this zone’s presentation"
                                : "Use in this zone’s presentation",
                            )
                      }
                      disabled={
                        disabled ||
                        (pairMode &&
                          selectedSlots.length === 2 &&
                          !selectedSlots.includes(photo.slot))
                      }
                      onClick={() =>
                        pairMode
                          ? selectPair(photo.slot)
                          : onSelectPresentationPhoto?.(photo.slot)
                      }
                    >
                      {studio ? (
                        <>
                          {" "}
                          <StarIcon
                            size={18}
                            aria-hidden
                            weight={
                              (
                                pairMode
                                  ? selectedSlots.includes(photo.slot)
                                  : photo.slot === selectedSlot
                              )
                                ? "fill"
                                : "duotone"
                            }
                          />
                        </>
                      ) : (
                        <>
                          {" "}
                          <Star
                            size={17}
                            fill={
                              (
                                pairMode
                                  ? selectedSlots.includes(photo.slot)
                                  : photo.slot === selectedSlot
                              )
                                ? "currentColor"
                                : "none"
                            }
                            aria-hidden="true"
                          />
                        </>
                      )}
                      {pairMode && selectedSlots.includes(photo.slot) ? (
                        <small aria-hidden="true">
                          {selectedSlots.indexOf(photo.slot) + 1}
                        </small>
                      ) : null}
                    </button>
                  ) : null}
                  {studio ? (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="photo-remove studio-remove"
                        aria-label={t("Remove photo") + " " + photo.slot}
                        title={t("Remove photo")}
                        disabled={disabled}
                        onClick={() => setDeleting(photo.slot)}
                      >
                        <TrashIcon size={18} weight="duotone" aria-hidden />
                      </button>
                    </>
                  ) : (
                    <>
                      {" "}
                      <ActionMenu
                        label={t("Actions for photo {0}", photo.slot)}
                        disabled={disabled}
                        actions={[
                          {
                            label: "Replace photo",
                            icon: <Upload size={15} />,
                            onSelect: () => choose(photo.slot),
                          },
                          {
                            label: "Remove photo",
                            icon: <Trash2 size={15} />,
                            danger: true,
                            onSelect: () => setDeleting(photo.slot),
                          },
                        ]}
                      />
                    </>
                  )}
                </div>
              </div>
              <Button
                className="photo-replace full-width"
                disabled={disabled}
                onClick={() => choose(photo.slot)}
                aria-label={t("Replace photo {0}", photo.slot)}
              >
                {studio ? (
                  <>
                    {" "}
                    <ArrowsClockwiseIcon
                      size={17}
                      weight="regular"
                      aria-hidden="true"
                    />
                  </>
                ) : (
                  <>
                    {" "}
                    <Upload size={15} aria-hidden="true" />
                  </>
                )}
                {t("Replace photo")}
              </Button>
            </div>
          ))}
      </div>
      {availableSlot ? (
        <Button
          variant={studio ? "primary" : undefined}
          className={`photo-add full-width ${zone.images.length ? "" : "photo-add-empty"}`}
          disabled={disabled}
          onClick={() => choose(availableSlot)}
        >
          {studio ? (
            <>
              {" "}
              <ImageIcon size={19} weight="duotone" aria-hidden="true" />
            </>
          ) : (
            <>
              {" "}
              <ImagePlus size={19} aria-hidden="true" />
            </>
          )}
          {t("Add photo")}
        </Button>
      ) : null}
      {availableSlot ? (
        <PastePhoto
          disabled={disabled}
          onFile={(file) => void upload(availableSlot, file)}
          onError={(message) => notify(message, true)}
        />
      ) : null}
      <p className="photo-save-status" role="status">
        {uploading
          ? t("Saving photo… Keep this tab open until saving finishes.")
          : saved
            ? t("Photo saved. It will remain after you close this tab.")
            : null}
      </p>
      <ModalPresence>
        {pickerSlot !== null ? (
          <PhotoPicker
            basePath={`/estimates/${zone.estimate_id}/zones/${zone.id}`}
            zoneLabel={zone.label || t("Zone photos")}
            scopeKey={`${zone.label}|${zone.line_items.map((item) => `${item.name} ${item.description || ""}`).join(";")}`}
            replacing={zone.images.some((photo) => photo.slot === pickerSlot)}
            onUpload={(file) => onUpload(pickerSlot, file)}
            onReference={(photoId) => onReference(pickerSlot, photoId)}
            onClose={() => setPickerSlot(null)}
          />
        ) : null}
      </ModalPresence>
      {!user?.workspace_preview_enabled && (
        <p className="rail-footnote">
          {t("Up to 4 photos · JPEG, PNG, WebP")}
          <br />
          {t(
            pairMode
              ? "Choose up to two stars. 1 is left or top; 2 is right or bottom. Layout is automatic."
              : "T selects the title photo. The star selects this zone’s slide photo.",
          )}
        </p>
      )}
      <ModalPresence>
        {view !== null ? (
          <Modal
            title={t("Photo {0}", view)}
            onClose={() => setView(null)}
            wide
          >
            <div className="photo-view">
              <ProtectedImage
                imageId={zone.images.find((i) => i.slot === view)!.id}
                alt={t("Full photograph {0}", view)}
                width={1000}
                height={750}
              />
            </div>
          </Modal>
        ) : null}
      </ModalPresence>
      <ModalPresence>
        {deleting !== null ? (
          <Confirm
            title={t("Remove this photo?")}
            action={t("Remove photo")}
            onClose={() => setDeleting(null)}
            onConfirm={() => {
              onDelete(deleting);
              setDeleting(null);
            }}
          >
            {t(
              "The image will be removed from this zone. You can upload it again later.",
            )}
          </Confirm>
        ) : null}
      </ModalPresence>
    </section>
  );
}
