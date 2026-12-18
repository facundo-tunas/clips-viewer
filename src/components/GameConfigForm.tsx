import React, { useState, useCallback, Dispatch, SetStateAction, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import SettingButton from "./SettingButton";
import styles from "./Settings.module.css";
import { Settings } from "../types/settings";
import { invoke } from "@tauri-apps/api/core";
import Dropdown from "./Dropdown";

type GameConfigFormProps = {
  removingIndex: number | null;
  setRemovingIndex: (index: number | null) => void;
  setSettings: Dispatch<SetStateAction<Settings>>;
  settings: Settings;
};

const GameConfigForm = React.memo<GameConfigFormProps>(
  ({ removingIndex, setRemovingIndex, setSettings, settings }) => {
    const [gameName, setGameName] = useState<string>("");
    const [processNames, setProcessNames] = useState<string>("");
    const [windowTitles, setWindowTitles] = useState<string>("");
    const [recordBool, setRecordBool] = useState<boolean>(false);
    const [replaySeconds, setReplaySeconds] = useState<string>("");
    const [isFormVisible, setIsFormVisible] = useState<boolean>(false);
    const [editingGame, setEditingGame] = useState<string | null>(null);

    const [currentProcesses, setCurrentProcesses] = useState<string[]>([]);
    const [showProcesses, setShowProcesses] = useState(false);

    useEffect(() => {
      const loadProcesses = async () => {
        try {
          const { running_processes } = await invoke<{
            running_processes: string[];
          }>("get_running_processes");

          setCurrentProcesses(running_processes);
        } catch (err) {
          console.error("Failed to load processes:", err);
        }
      };

      loadProcesses();
    }, []);

    const handleSave = useCallback(() => {
      if (gameName && processNames) {
        const processArray = processNames.split(",").map((name) => name.trim());
        const windowTitlesArray = windowTitles
          .split(",")
          .map((title) => title.trim())
          .filter((title) => title.length > 0);

        const parsedReplaySeconds = Number(replaySeconds);
        const hasReplaySeconds =
          replaySeconds.trim().length > 0 &&
          Number.isFinite(parsedReplaySeconds) &&
          parsedReplaySeconds >= 2;

        setSettings((prevSettings: Settings) => {
          const updatedGamesConfig = { ...prevSettings.gamesConfig };

          updatedGamesConfig[gameName] = {
            processes: processArray,
            record: recordBool,
            windowTitles: windowTitlesArray.length > 0 ? windowTitlesArray : [gameName],
            ...(hasReplaySeconds
              ? { replaySeconds: Math.round(parsedReplaySeconds) }
              : {}),
          };

          return {
            ...prevSettings,
            gamesConfig: updatedGamesConfig,
          };
        });

        setGameName("");
        setProcessNames("");
        setWindowTitles("");
        setRecordBool(false);
        setReplaySeconds("");
        setIsFormVisible(false);
        setEditingGame(null);
      } else {
        alert("Both game name and process names are required!");
      }
    }, [gameName, processNames, windowTitles, recordBool, replaySeconds, setSettings]);

    const startEditGame = useCallback(
      (gameName: string) => {
        const gameConfig = settings.gamesConfig[gameName];

        setEditingGame(gameName);
        setGameName(gameName);
        setProcessNames(gameConfig.processes.join(", "));
        setWindowTitles(gameConfig.windowTitles?.join(", ") || gameName);
        setRecordBool(gameConfig.record);
        setReplaySeconds(
          gameConfig.replaySeconds ? String(gameConfig.replaySeconds) : "",
        );
        setIsFormVisible(true);
      },
      [settings.gamesConfig],
    );

    const handleGameClick = useCallback(
      (index: number) => {
        setRemovingIndex(index);
      },
      [setRemovingIndex],
    );

    const removeGame = useCallback(
      (gameName: string) => {
        setRemovingIndex(null);

        setSettings((prevSettings) => {
          const updatedGamesConfig = { ...prevSettings.gamesConfig };
          delete updatedGamesConfig[gameName];
          return {
            ...prevSettings,
            gamesConfig: updatedGamesConfig,
          };
        });
      },
      [setSettings],
    );

    const toggleForm = useCallback(() => {
      setIsFormVisible((prev) => !prev);
      setEditingGame(null);
      if (isFormVisible) {
        setTimeout(() => {
          setGameName("");
          setProcessNames("");
          setWindowTitles("");
          setRecordBool(false);
          setReplaySeconds("");
        }, 500);
      }
    }, [isFormVisible]);

    const filteredProcesses = currentProcesses.filter((p) =>
      p.toLowerCase().includes(processNames.toLowerCase())
    );

    return (
      <div className={styles.settingIndividual}>
        <div className={styles.subSectionTitle}>
          <strong>Game Configurations</strong>
          <SettingButton
            text={isFormVisible ? "Cancel" : "Add Game"}
            func={toggleForm}
          />
        </div>

        <AnimatePresence initial={false}>
          {isFormVisible && (
            <motion.div
              className={`${styles.form} ${styles.addGameForm}`}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              style={{ overflow: "hidden" }}
            >
              <div className={styles.inputGroup}>
                <label htmlFor="gameName">Game Name</label>
                <input
                  autoComplete="off"
                  id="gameName"
                  type="text"
                  value={gameName}
                  onChange={(e) => setGameName(e.target.value)}
                  placeholder="Enter game name"
                />
              </div>
              <div className={styles.inputGroup} style={{ position: "relative" }}>
                <label htmlFor="processNames">Game Processes</label>

                <input
                  autoComplete="off"
                  id="processNames"
                  type="text"
                  value={processNames}
                  onChange={(e) => setProcessNames(e.target.value)}
                  onFocus={() => setShowProcesses(true)}
                  onBlur={() => setShowProcesses(false)}
                  placeholder="Enter process names, separated by commas"
                />
                <Dropdown
                  isOpen={showProcesses && filteredProcesses.length > 0}
                  onClose={() => setShowProcesses(false)}
                >
                  <div className={styles.processList}>
                    {filteredProcesses.map((process) => (
                      <button
                        key={process}
                        tabIndex={-1}
                        onMouseDown={() => {
                          setProcessNames(process);
                          setShowProcesses(false);
                        }}
                      >
                        {process}
                      </button>
                    ))}
                  </div>
                </Dropdown>
              </div>
              <div className={styles.inputGroup}>
                <label htmlFor="windowTitles">Window Titles</label>
                <input
                  autoComplete="off"
                  id="windowTitles"
                  type="text"
                  value={windowTitles}
                  onChange={(e) => setWindowTitles(e.target.value)}
                  placeholder="Enter window titles, separated by commas (optional)"
                />
              </div>
              <div className={styles.inputGroup}>
                <label htmlFor="recordBool">Record Full Sessions</label>
                <input
                  autoComplete="off"
                  id="recordBool"
                  type="checkbox"
                  checked={recordBool}
                  className={styles.checkboxInput}
                  onChange={(e) => setRecordBool(e.target.checked)}
                />
              </div>

              <div className={styles.inputGroup}>
                <label htmlFor="replaySeconds">Replay Buffer (seconds)</label>
                <input
                  autoComplete="off"
                  id="replaySeconds"
                  type="number"
                  min={2}
                  max={86400}
                  value={replaySeconds}
                  onChange={(e) => setReplaySeconds(e.target.value)}
                  placeholder="Leave empty to use the global value"
                />
              </div>

              <SettingButton
                func={handleSave}
                text={editingGame ? "Update Game" : "Save Game"}
              />
            </motion.div>
          )}
        </AnimatePresence>

        <div className={styles.gamesContainer}>
          {settings.gamesConfig &&
            Object.keys(settings.gamesConfig).length > 0 ? (
            Object.entries(settings.gamesConfig).map(
              ([gameName, config], index) => (
                <div
                  className={`${styles.gameItem} ${styles.currentSetting} ${index === removingIndex ? styles.remove : ""
                    } ${gameName === editingGame ? styles.editing : ""} ${config.record ? styles.recording : ""
                    }`}
                  key={index}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (index !== removingIndex) {
                      handleGameClick(index);
                    }
                  }}
                >
                  <strong>{gameName}</strong>
                  <p>{config.processes.join(", ")}</p>
                  {config.replaySeconds ? (
                    <p>{config.replaySeconds}s replay buffer</p>
                  ) : null}
                  {index === removingIndex ? (
                    <>
                      <button onClick={() => removeGame(gameName)}>
                        Remove
                      </button>
                      <button
                        className={styles.edit}
                        onClick={() => {
                          startEditGame(gameName);
                          setRemovingIndex(null);
                        }}
                      >
                        Edit
                      </button>
                    </>
                  ) : null}
                </div>
              ),
            )
          ) : (
            <p>No games added yet.</p>
          )}
        </div>
      </div>
    );
  },
);

export default GameConfigForm;
