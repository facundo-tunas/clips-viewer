import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ActiveRecording, useRecording } from "../contexts/RecordingContext";
import { formatTime } from "../helpers/formatTime";
import styles from "./RecordingOverlay.module.css";

const ElapsedTime = ({ since }: { since: number }) => {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <span className={styles.time}>
      {formatTime(Math.max(0, Math.floor((now - since) / 1000)))}
    </span>
  );
};

const Indicator = ({ game, record, startedAt }: ActiveRecording) => (
  <motion.div
    className={`${styles.overlay} ${record ? "" : styles.replay}`}
    initial={{ opacity: 0, y: 20 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: 20 }}
  >
    <span className={styles.dot} />
    <div className={styles.text} role="status">
      <p className={styles.label}>{record ? "Recording" : "Replay buffer on"}</p>
      <p className={styles.game}>{game}</p>
    </div>
    <ElapsedTime key={startedAt} since={startedAt} />
  </motion.div>
);

const RecordingOverlay = () => {
  const { activeRecording } = useRecording();

  return (
    <AnimatePresence>
      {activeRecording && <Indicator {...activeRecording} />}
    </AnimatePresence>
  );
};

export default RecordingOverlay;
