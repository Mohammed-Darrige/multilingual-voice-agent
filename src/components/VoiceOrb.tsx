"use client";

import { useEffect, useRef } from "react";
import styles from "./VoiceOrb.module.css";

export default function VoiceOrb() {
  const scene = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const element = scene.current;
    if (!element) return;

    let inView = true;
    const update = () => element.toggleAttribute("data-paused", document.hidden || !inView);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      update();
    });
    observer.observe(element);
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  return (
    <span ref={scene} className={styles.scene} aria-hidden="true">
      <span className={styles.sphere}>
        <span className={styles.surface}>
          <span className={styles.axis}>
            <span className={styles.rotor}>
              <span className={styles.band} />
              <span className={styles.band} />
              <span className={styles.band} />
              <span className={styles.band} />
            </span>
          </span>
        </span>
      </span>
      <span className={styles.orbit}>
        <span className={styles.flight}>
          <span className={styles.star} />
          <span className={styles.star} />
        </span>
      </span>
    </span>
  );
}
