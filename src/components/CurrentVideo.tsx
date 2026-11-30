import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  Calendar,
  Folder,
  Tv,
  Edit3Icon,
  Trash2,
  LucideProps,
} from "lucide-react";
import RenameInput from "./RenameInput";
import VideoComponent from "./Video";
import styles from "./CurrentVideo.module.css";
import { invoke } from "@tauri-apps/api/core";
import StarButton from "./icons/StarButton";
import ConfirmDialog from "./ConfirmDialog";
import { usePopup } from "../contexts/PopupContext";
import { useClips } from "../contexts/ClipsContext";
import { useMedia } from "../contexts/MediaContext";
import { Clip } from "../types/clip";

const MemoizedCalendar = React.memo(() => <Calendar size={15} />);
const MemoizedFolder = React.memo(() => <Folder size={15} />);
const MemoizedTv = React.memo((props: LucideProps) => (
  <Tv size={15} {...props} />
));
const MemoizedEdit3Icon = React.memo((props: LucideProps) => (
  <Edit3Icon {...props} />
));
const MemoizedTrash2 = React.memo((props: LucideProps) => (
  <Trash2 {...props} />
));

const CurrentVideo: React.FC = React.memo(() => {
  const { currentClip: currentClipMaybe, deleteClip, editClip, isFavorite, toggleFavourite, goToNextClip, goToPrevClip } =
    useClips();
  const currentClip = currentClipMaybe!;
  const { coverCache } = useMedia();
  const { showPopup } = usePopup();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [renaming, setRenaming] = useState<boolean>(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<boolean>(false);

  const handleFavouriteClick = (path: string) => toggleFavourite(path);

  const handlePathClick = (path: string) =>
    invoke("open_file_explorer", { path });

  const handleEditClick = useCallback(() => {
    setRenaming((prev) => !prev);
  }, []);

  const handleDeleteClick = useCallback(() => {
    setShowDeleteConfirm(true);
  }, []);

  const handleDeleteConfirmed = useCallback(async () => {
    setShowDeleteConfirm(false);
    let response = await deleteClip(
      currentClip.filePath,
      currentClip.isFavourite,
    );
    if (response) {
      showPopup("Clip deleted!", true);
    } else {
      showPopup("Failed to delete clip.", false);
    }
  }, [currentClip, deleteClip, showPopup]);

  const renameClipFile = useCallback(
    async (clip: Clip, title: string) => {
      if (title !== clip.name) {
        let response = await editClip(clip, title);

        if (response) showPopup("Clip renamed!", true);
        else {
          console.log(response);
          showPopup("Failed to rename.", false);
        }
      }
      setRenaming(false);
    },
    [editClip],
  );

  const handleImageError = (e: any) => {
    const target = e.currentTarget as HTMLImageElement;
    target.onerror = null; // prevent infinite loop
    target.src = coverCache.get("default") || "";
  };

  return (
    <main className={styles.container}>
      <div className={styles.stage}>
        <div className={styles.column}>
          <div className={styles.player}>
            <VideoComponent currentClip={currentClip} ref={videoRef} />
          </div>
          <section className={styles.info}>
            <img
              className={styles.cover}
              src={coverCache.get(currentClip.game)}
              alt={`${currentClip.game} Cover`}
              onError={handleImageError}
            />
            <div className={styles.details}>
              {renaming ? (
                <RenameInput clip={currentClip} onRename={renameClipFile} />
              ) : (
                <h2 className={styles.title} title={currentClip.name}>
                  {currentClip.name}
                </h2>
              )}
              <div className={styles.meta}>
                <span className={`${styles.chip} ${styles.gameChip}`}>
                  <MemoizedTv />
                  <span>{currentClip.game}</span>
                </span>
                <span className={styles.chip}>
                  <MemoizedCalendar />
                  <span>{currentClip.formattedDate}</span>
                </span>
              </div>
              <button
                type="button"
                className={styles.path}
                title="Show in file explorer"
                onClick={() => handlePathClick(currentClip.filePath)}
              >
                <MemoizedFolder />
                <span>{currentClip.filePath}</span>
              </button>
            </div>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.action}
                title="Rename"
                aria-label="Rename clip"
                aria-pressed={renaming}
                onClick={(e) => {
                  e.stopPropagation();
                  handleEditClick();
                }}
              >
                <MemoizedEdit3Icon size={18} />
              </button>
              <button
                type="button"
                className={styles.action}
                title="Favourite"
                aria-label="Favourite clip"
                aria-pressed={isFavorite(currentClip.filePath)}
                onClick={(e) => {
                  e.stopPropagation();
                  handleFavouriteClick(currentClip.filePath);
                }}
              >
                <StarButton
                  size={18}
                  active={isFavorite(currentClip.filePath)}
                />
              </button>
              <button
                type="button"
                className={`${styles.action} ${styles.danger}`}
                title="Delete"
                aria-label="Delete clip"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteClick();
                }}
              >
                <MemoizedTrash2 size={18} />
              </button>
            </div>
          </section>
        </div>
      </div>
      <ConfirmDialog
        isOpen={showDeleteConfirm}
        title="Delete clip?"
        message={`Are you sure you want to delete "${currentClip.name}"?`}
        confirmText="Delete"
        cancelText="Cancel"
        onConfirm={handleDeleteConfirmed}
        onCancel={() => setShowDeleteConfirm(false)}
      />
    </main>
  );
});

export default CurrentVideo;
