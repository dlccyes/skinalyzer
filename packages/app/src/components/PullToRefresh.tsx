import React, { useRef, useState } from "react";

interface PullToRefreshProps {
  onRefresh: () => Promise<void>;
  disabled?: boolean;
  className?: string;
  scrollRef?: React.RefObject<HTMLDivElement>;
  pullLabel?: string;
  releaseLabel?: string;
  refreshingLabel?: string;
  children: React.ReactNode;
}

const THRESHOLD = 68;
const MAX_PULL = 110;

export function PullToRefresh({
  onRefresh,
  disabled,
  className,
  scrollRef,
  pullLabel = "Pull down to refresh",
  releaseLabel = "Release to refresh",
  refreshingLabel = "Refreshing…",
  children,
}: PullToRefreshProps) {
  const internalRef = useRef<HTMLDivElement>(null);
  const containerRef = scrollRef ?? internalRef;
  const startY = useRef<number | null>(null);
  const startX = useRef<number | null>(null);
  const pulling = useRef(false);
  const [pullDist, setPullDist] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const canStartPull = (target: EventTarget | null): boolean => {
    if (disabled || refreshing) return false;
    const el = containerRef.current;
    if (!el || el.scrollTop > 2) return false;
    if (target instanceof HTMLElement) {
      if (target.closest("dialog, .modal-sheet, .sheet, .leaflet-container, input, textarea, select")) {
        return false;
      }
    }
    return true;
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1 || !canStartPull(e.target)) {
      startY.current = null;
      return;
    }
    startY.current = e.touches[0].clientY;
    startX.current = e.touches[0].clientX;
    pulling.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (startY.current === null || startX.current === null || refreshing) return;
    const dy = e.touches[0].clientY - startY.current;
    const dx = Math.abs(e.touches[0].clientX - startX.current);

    if (!pulling.current) {
      if (dy > 10 && dy > dx * 1.4 && (containerRef.current?.scrollTop ?? 0) <= 2) {
        pulling.current = true;
      } else if (dy < -5 || dx > 15) {
        startY.current = null;
        return;
      } else {
        return;
      }
    }

    if (dy <= 0) {
      setPullDist(0);
      return;
    }
    const damped = Math.min(MAX_PULL, Math.round(dy * 0.52));
    setPullDist(damped);
  };

  const handleTouchEnd = async () => {
    if (!pulling.current) {
      startY.current = null;
      return;
    }
    startY.current = null;
    pulling.current = false;

    if (pullDist >= THRESHOLD) {
      setRefreshing(true);
      setPullDist(52);
      try {
        await onRefresh();
      } finally {
        setRefreshing(false);
        setPullDist(0);
      }
    } else {
      setPullDist(0);
    }
  };

  const ready = pullDist >= THRESHOLD;
  const visible = pullDist > 6 || refreshing;

  return (
    <div
      ref={containerRef}
      className={className ? `ptr-scroll ${className}` : "ptr-scroll"}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={() => {
        void handleTouchEnd();
      }}
      onTouchCancel={() => {
        startY.current = null;
        pulling.current = false;
        setPullDist(0);
      }}
    >
      <div
        className={`ptr-indicator ${visible ? "show" : ""} ${ready ? "ready" : ""} ${refreshing ? "spinning" : ""}`}
        style={{ height: visible ? `${Math.max(40, pullDist)}px` : "0px" }}
        aria-live="polite"
      >
        <div className="ptr-pill">
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={refreshing ? "spin-icon" : ""}
            style={{
              transform: refreshing ? undefined : `rotate(${Math.min(180, (pullDist / THRESHOLD) * 180)}deg)`,
            }}
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <path d="M21 3v6h-6" />
          </svg>
          <span>{refreshing ? refreshingLabel : ready ? releaseLabel : pullLabel}</span>
        </div>
      </div>
      {children}
    </div>
  );
}
