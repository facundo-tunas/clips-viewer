import styles from "./TitleBar.module.css";
import { X, Minus, Square, Copy } from "lucide-react";
import { appWindow } from "../lib/native";
import React, { useEffect, useState } from "react";

const TitleBar = React.memo(() => {
  Square;
  const [maximized, setMaximized] = useState<boolean | null>(null);

  useEffect(() => {
    async function set() {
      setMaximized(await appWindow.isMaximized());
    }
    set();
  }, []);

  const handleMinimize = () => {
    appWindow.minimize();
    appWindow.hide();
  };

  const handleMaximize = async () => {
    const isMaximized = await appWindow.isMaximized();
    if (isMaximized) {
      appWindow.unmaximize();
    } else {
      appWindow.maximize();
    }

    setMaximized(!isMaximized);
  };

  const handleClose = () => {
    appWindow.close();
  };

  return (
    <div className={styles.titleBar}>
      <div className={styles.dragRegion}></div>
      <div className={styles.windowControls}>
        <button onClick={handleMinimize} className={styles.controlButton}>
          <Minus size={18} />
        </button>
        <button onClick={handleMaximize} className={styles.controlButton}>
          {!maximized ? <Square size={14} /> : <Copy size={16} />}
        </button>
        <button
          onClick={handleClose}
          className={`${styles.controlButton} ${styles.closeButton}`}
        >
          <X size={18} />
        </button>
      </div>
    </div>
  );
});

export default TitleBar;
