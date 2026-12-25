import React, { forwardRef, useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";

import styles from "./Settings.module.css";
import { Aperture, Folder, LucideSettings2 } from "lucide-react";
import SettingButton from "./SettingButton";

import ObsConnectionForm from "./ObsConnectionForm";
import GsrSettingsForm from "./GsrSettingsForm";
import GameConfigForm from "./GameConfigForm";

import { invoke, selectDirectory } from "../lib/native";
import { usePopup } from "../contexts/PopupContext";
import { useRecording } from "../contexts/RecordingContext";
import { useSettings } from "../contexts/SettingsContext";
import { ThemeFamilyControl } from "./ThemeFamily";
import { AppearanceModeControl } from "./ThemeAppearance";
import AccentColor from "./AccentColor";
import { SemanticColor } from "../types/settings";

type SettingsProps = {
  onClose: () => void;
};

const MIN_COLUMN_WIDTH = 500;

const Settings = forwardRef<HTMLDivElement, SettingsProps>(
  ({ onClose }, ref) => {
    const { settings, setSettings } = useSettings();
    const { gsrSupported } = useRecording();
    const containerRef = useRef<HTMLDivElement>(null);
    const [columnCount, setColumnCount] = useState(2);

    const [removingIndex, setRemovingIndex] = useState<number | null>(null);
    const [tempThreshold, setTempThreshold] = useState(
      settings.clipsDeleteThreshold || 9999999,
    );

    const [isBackingUp, setIsBackingUp] = useState(false);
    const {
      showPopup,
      showPersistentNotification,
      removePersistentNotification,
    } = usePopup();

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const updateColumnCount = () => {
        const width = container.clientWidth;
        const gap = parseFloat(getComputedStyle(container).getPropertyValue("--gap-big") || "16px");
        const availableWidth = width + gap;
        const count = Math.max(1, Math.floor(availableWidth / (MIN_COLUMN_WIDTH + gap)));
        setColumnCount(count);
      };

      updateColumnCount();

      const resizeObserver = new ResizeObserver(updateColumnCount);
      resizeObserver.observe(container);

      return () => resizeObserver.disconnect();
    }, []);

    function debounce<T extends (...args: any[]) => void>(
      func: T,
      wait: number,
    ): (...args: Parameters<T>) => void {
      let timeout: ReturnType<typeof setTimeout>;
      return function(this: ThisParameterType<T>, ...args: Parameters<T>) {
        clearTimeout(timeout);
        timeout = setTimeout(() => func.apply(this, args), wait);
      };
    }

    const debouncedHandleChangeDeletionThreshold = useCallback(
      debounce((value) => {
        setSettings((prevSettings) => ({
          ...prevSettings,
          clipsDeleteThreshold: parseInt(value, 10),
        }));
      }, 300),
      [],
    );

    const handleRangeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const value = e.target.value;
      setTempThreshold(Number(value));
      debouncedHandleChangeDeletionThreshold(value);
    };

    useEffect(() => {
      setTempThreshold(settings.clipsDeleteThreshold || 99999999);
    }, [settings.clipsDeleteThreshold]);

    const handleSelectDirectory = async () => {
      const selectedDir = await selectDirectory();

      if (selectedDir) {
        setSettings((prevSettings) => ({
          ...prevSettings,
          gamesDir: selectedDir,
        }));
        showPopup(`Directory changed to ${selectedDir}`, true);
      }
    };

    const handleToggleBorders = () => {
      setSettings((prevSettings) => ({
        ...prevSettings,
        scrollbarOff: !prevSettings.scrollbarOff,
      }));
      showPopup(
        `Scrollbars turned ${settings.scrollbarOff ? "on" : "off"}.`,
        true,
      );
    };

    const handleToggleClipDeletion = () => {
      setSettings((prevSettings) => ({
        ...prevSettings,
        clipDeletion: !prevSettings.clipDeletion,
      }));
      showPopup(
        `Automatic clip deletion turned ${!settings.clipDeletion ? "on" : "off"
        }`,
        true,
      );
    };

    const handleToggleRecordingSound = () => {
      setSettings((prevSettings) => ({
        ...prevSettings,
        recordingSoundEnabled: !prevSettings.recordingSoundEnabled,
      }));
      showPopup(
        `Recording sound notifications turned ${!settings.recordingSoundEnabled ? "on" : "off"
        }.`,
        true,
      );
    };

    const handleToggleMixAudio = () => {
      setSettings((prevSettings) => ({
        ...prevSettings,
        mixAudioTracks: !prevSettings.mixAudioTracks,
      }));
      showPopup(
        `Audio tracks in new clips will now be ${!settings.mixAudioTracks ? "mixed into one" : "kept separate"
        }.`,
        true,
      );
    };

    const handleToggleHardwareAcceleration = () => {
      setSettings((prevSettings) => ({
        ...prevSettings,
        hardwareAcceleration: !prevSettings.hardwareAcceleration,
      }));
      showPopup(
        `Hardware acceleration turned ${!settings.hardwareAcceleration ? "on" : "off"}. Restart the app to apply.`,
        true,
      );
    };

    const handleToggleRadius = () => {
      setSettings((prevSettings) => ({
        ...prevSettings,
        borderRadiusOff: !prevSettings.borderRadiusOff,
      }));
      showPopup(
        `Border radiuses turned ${!settings.borderRadiusOff ? "off" : "on"}.`,
        true,
      );
    };

    const handleToggleRecordingMethod = () => {
      const nextMethod =
        settings.recordingMethod === "obs"
          ? "gpu-screen-recorder"
          : "obs";

      setSettings((prevSettings) => ({
        ...prevSettings,
        recordingMethod: nextMethod,
      }));

      showPopup(
        `Recording method set to ${
          nextMethod === "obs" ? "OBS" : "GPU Screen Recorder"
        }.`,
        true,
      );
    };

    const handleBackup = async () => {
      try {
        const backupId = "backup-process";

        removePersistentNotification(backupId);

        setIsBackingUp(true);

        const selectedPath = await selectDirectory(
          "Select Backup Destination Folder",
        );

        if (!selectedPath) {
          setIsBackingUp(false);
          return;
        }

        showPersistentNotification(backupId, {
          mainText: "Starting backup process...",
          progress: 0,
        });

        invoke("backup_favourite_clips", {
          backupDir: selectedPath,
        }).catch((err) => {
          console.error("Backup failed:", err);
          showPersistentNotification(backupId, {
            mainText: `Backup failed: ${err}`,
            progress: 100,
            isComplete: true,
          });
          setIsBackingUp(false);
        });
      } catch (err) {
        console.error("Backup process error:", err);
        showPopup(`Backup process error: ${err}`, false);
        setIsBackingUp(false);
      } finally {
        setIsBackingUp(false);
      }
    };

    const handleThemeClick = (newTheme: string) => {
      setSettings((prevSettings) => ({
        ...prevSettings,
        theme: newTheme,
      }));
      showPopup(`Theme changed to ${newTheme}.`, true);
    };

    const handleAccentChange = (semanticColor: SemanticColor) => {
      document.documentElement.style.setProperty(
        "--accent-var",
        `var(${semanticColor.variable})`,
      );

      setSettings((prevSettings) => ({
        ...prevSettings,
        accentVariable: semanticColor.variable,
      }));

      showPopup(`Accent color changed to ${semanticColor.name}.`, true);
    };

    const settingCategories = [
      {
        id: "storage",
        content: (
          <div className={styles.settingCategory}>
            <div className={styles.title}>
              <Folder />
              <h3>Storage</h3>
              <SettingButton
                text={isBackingUp ? "Backing Up..." : "Backup Favourites"}
                func={handleBackup}
                disabled={isBackingUp}
              />
            </div>
            <div className={styles.settingIndividual}>
              <div className={styles.subSectionTitle}>
                <strong>Clips Directory</strong>
                <SettingButton
                  func={handleSelectDirectory}
                  text={"Change Directory"}
                />
              </div>
              <div className={`${styles.currentSetting} ${styles.currentDirectory}`}>
                <p>{settings.gamesDir}</p>
              </div>
            </div>
            <div className={styles.settingIndividual}>
              <div className={styles.subSectionTitle}>
                <strong>Automatic Clips Deletion</strong>
                <SettingButton
                  text={!settings.clipDeletion ? "Off" : "On"}
                  func={handleToggleClipDeletion}
                />
              </div>
              <div className={`${styles.currentSetting} ${!settings.clipDeletion ? styles.inactive : ""}`}>
                <input
                  type="range"
                  min={1}
                  max={5000}
                  value={tempThreshold}
                  onChange={handleRangeChange}
                />
                <span className={styles.rangeValue}>{tempThreshold} GB</span>
              </div>
            </div>
          </div>
        ),
      },
      {
        id: "recording",
        content: (
          <div className={styles.settingCategory}>
            <div className={styles.title}>
              <Aperture />
              <h3>Recording</h3>
              {gsrSupported && (
                <SettingButton
                  text={
                    settings.recordingMethod === "obs"
                      ? "OBS"
                      : "GPU Screen Recorder"
                  }
                  func={handleToggleRecordingMethod}
                />
              )}
            </div>

            {settings.recordingMethod === "obs" && <ObsConnectionForm />}
            {gsrSupported &&
              settings.recordingMethod === "gpu-screen-recorder" && (
                <GsrSettingsForm />
              )}
            <GameConfigForm
              settings={settings}
              setSettings={setSettings}
              removingIndex={removingIndex}
              setRemovingIndex={setRemovingIndex}
            />

            <div className={styles.settingIndividual}>
              <div className={styles.subSectionTitle}>
                <strong>Recording Sound Notifications</strong>
                <SettingButton
                  text={settings.recordingSoundEnabled ? "On" : "Off"}
                  func={handleToggleRecordingSound}
                />
              </div>
            </div>

            <div className={styles.settingIndividual}>
              <div className={styles.subSectionTitle}>
                <strong>Mix Audio Tracks in Clips</strong>
                <SettingButton
                  text={settings.mixAudioTracks ? "On" : "Off"}
                  func={handleToggleMixAudio}
                />
              </div>
            </div>
          </div>
        ),
      },
      {
        id: "ui-tweaks",
        content: (
          <div className={styles.settingCategory}>
            <div className={styles.title}>
              <LucideSettings2 />
              <h3>UI Tweaks</h3>
            </div>

            <div className={styles.settingIndividual}>
              <div className={styles.subSectionTitle}>
                <strong>Visible Scrollbars</strong>
                <SettingButton
                  text={settings.scrollbarOff ? "Off" : "On"}
                  func={handleToggleBorders}
                />
              </div>
            </div>

            <div className={styles.settingIndividual}>
              <div className={styles.subSectionTitle}>
                <strong>Border Radius</strong>
                <SettingButton
                  text={settings.borderRadiusOff ? "Off" : "On"}
                  func={handleToggleRadius}
                />
              </div>
            </div>

            <div className={styles.settingIndividual}>
              <div className={styles.subSectionTitle}>
                <strong>Hardware Acceleration</strong>
                <SettingButton
                  text={settings.hardwareAcceleration ? "On" : "Off"}
                  func={handleToggleHardwareAcceleration}
                />
              </div>
            </div>

            <AppearanceModeControl
              currentTheme={settings.theme}
              switchTheme={handleThemeClick}
            />

            <ThemeFamilyControl
              currentTheme={settings.theme}
              switchTheme={handleThemeClick}
            />

            <AccentColor
              currentAccent={settings.accentVariable || "--red"}
              onAccentChange={handleAccentChange}
            />
          </div>
        ),
      },
    ];

    const columns = Array.from({ length: columnCount }, (_, i) => (
      <div key={i} className={styles.column}>
        {settingCategories
          .filter((_, idx) => idx % columnCount === i)
          .map((cat) => (
            <React.Fragment key={cat.id}>{cat.content}</React.Fragment>
          ))}
      </div>
    ));

    return (
      <div
        className={styles.settingsContainer}
        ref={ref}
        onClick={(e) => {
          e.stopPropagation();
          setRemovingIndex(null);
        }}
      >
        <div className={styles.columns} ref={containerRef}>
          {columns}
        </div>
      </div>
    );
  },
);

export default Settings;
