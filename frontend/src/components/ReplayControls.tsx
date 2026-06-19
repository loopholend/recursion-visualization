import { CSSProperties } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import type { TraceSnapshot } from "../types";

interface ReplayControlsProps {
  snapshot: TraceSnapshot | null;
  currentStep: number;
  totalSteps: number;
  playing: boolean;
  speedMs: number;
  onPlayToggle: () => void;
  onReset: () => void;
  onStepChange: (step: number) => void;
  onSpeedChange: (speed: number) => void;
}

export default function ReplayControls(props: ReplayControlsProps) {
  const max = Math.max(props.totalSteps - 1, 0);
  const progress = max > 0 ? (props.currentStep / max) * 100 : 0;
  const hasTrace = props.totalSteps > 0;

  return (
    <div
      style={{
        position: "absolute",
        top: 16,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 20,
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "8px 14px",
        background: "rgba(26,27,42,0.92)",
        border: "1px solid rgba(255,255,255,0.09)",
        borderRadius: 12,
        backdropFilter: "blur(20px)",
        boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
        minWidth: 400,
        maxWidth: 680,
        width: "60vw",
      }}
    >
      {/* Reset */}
      <button
        type="button"
        className="nb-icon-btn"
        onClick={props.onReset}
        title="Reset to start"
        disabled={!hasTrace}
        style={{ opacity: hasTrace ? 1 : 0.35 }}
      >
        <RotateCcw size={13} />
      </button>

      {/* Prev */}
      <button
        type="button"
        className="nb-icon-btn"
        onClick={() => props.onStepChange(Math.max(props.currentStep - 1, 0))}
        title="Previous step"
        disabled={!hasTrace || props.currentStep === 0}
        style={{ opacity: hasTrace && props.currentStep > 0 ? 1 : 0.35 }}
      >
        <ChevronLeft size={15} />
      </button>

      {/* Play/Pause */}
      <button
        type="button"
        className="nb-icon-btn nb-icon-btn-primary"
        style={{ width: 34, height: 34, borderRadius: 9 }}
        onClick={props.onPlayToggle}
        title={props.playing ? "Pause" : "Play"}
        disabled={!hasTrace}
      >
        {props.playing ? <Pause size={13} /> : <Play size={13} />}
      </button>

      {/* Next */}
      <button
        type="button"
        className="nb-icon-btn"
        onClick={() => props.onStepChange(Math.min(props.currentStep + 1, max))}
        title="Next step"
        disabled={!hasTrace || props.currentStep >= max}
        style={{ opacity: hasTrace && props.currentStep < max ? 1 : 0.35 }}
      >
        <ChevronRight size={15} />
      </button>

      {/* Divider */}
      <div style={{ width: 1, height: 24, background: "rgba(255,255,255,0.08)", margin: "0 2px" }} />

      {/* Slider + counter */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span
            style={{
              fontSize: 11,
              color: "var(--text-2)",
              fontFamily: "monospace",
              maxWidth: 260,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {props.snapshot?.message ?? (hasTrace ? "Ready" : "No trace loaded")}
          </span>
          <span style={{ fontSize: 11, color: "var(--text-3)", fontFamily: "monospace" }}>
            {hasTrace ? `${props.currentStep + 1} / ${props.totalSteps}` : "-"}
          </span>
        </div>
        <input
          type="range"
          className="nb-slider"
          min={0}
          max={max}
          value={props.currentStep}
          onChange={(e) => props.onStepChange(Number(e.target.value))}
          style={{ "--progress": `${progress}%` } as CSSProperties}
          disabled={!hasTrace}
        />
      </div>

      {/* Divider */}
      <div style={{ width: 1, height: 24, background: "rgba(255,255,255,0.08)", margin: "0 2px" }} />

      {/* Speed */}
      <div style={{ display: "flex", flexDirection: "column", gap: 4, width: 80 }}>
        <span style={{ fontSize: 10, color: "var(--text-3)", letterSpacing: "0.06em" }}>
          SPEED
        </span>
        <input
          type="range"
          className="nb-slider"
          min={120}
          max={1200}
          step={40}
          value={props.speedMs}
          onChange={(e) => props.onSpeedChange(Number(e.target.value))}
          style={{
            "--progress": `${((props.speedMs - 120) / (1200 - 120)) * 100}%`,
          } as CSSProperties}
        />
      </div>
    </div>
  );
}

