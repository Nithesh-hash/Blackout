import React, { useEffect, useRef, useState } from 'react';
import { Compass, Hand, Lock, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { UnlockConfig } from '../../types/models';
import { isAngleWithinRange, useDeviceTilt } from '../../hooks/useDeviceTilt';
import { Button } from '../ui/Button';
import { Card, Badge } from '../ui/Card';

interface QuestionUnlockGateProps {
  questionNumber: number;
  totalQuestions: number;
  unlockConfig: UnlockConfig;
  userAccommodation?: boolean;
  unlockingApi: boolean;
  onSensorDenied?: (reason: 'sensor_permission_denied' | 'sensor_unavailable') => void;
  onUnlock: (telemetry: {
    mode: 'sensor' | 'accessibility_fallback';
    measuredBetaDeg?: number;
    holdDurationMs: number;
  }) => void;
}

export const QuestionUnlockGate: React.FC<QuestionUnlockGateProps> = ({
  questionNumber,
  totalQuestions,
  unlockConfig,
  userAccommodation,
  unlockingApi,
  onSensorDenied,
  onUnlock,
}) => {
  const { permissionState, beta, hasSensorData, requestPermission } = useDeviceTilt(true);

  const [topLeftHeld, setTopLeftHeld] = useState(false);
  const [bottomRightHeld, setBottomRightHeld] = useState(false);
  const [accessibilityMode, setAccessibilityMode] = useState(false);
  const [progress, setProgress] = useState(0);
  const triggeredRef = useRef(false);
  const reportedSensorRef = useRef(false);

  const canUseFallback =
    unlockConfig.allowAccessibilityFallback || Boolean(userAccommodation);

  useEffect(() => {
    if (
      (permissionState === 'denied' || permissionState === 'unsupported') &&
      !reportedSensorRef.current
    ) {
      reportedSensorRef.current = true;
      onSensorDenied?.(
        permissionState === 'denied' ? 'sensor_permission_denied' : 'sensor_unavailable'
      );
    }
  }, [permissionState, onSensorDenied]);

  const tiltOk =
    accessibilityMode ||
    isAngleWithinRange(beta, unlockConfig.tiltTargetDeg, unlockConfig.tiltToleranceDeg);

  const allConditionsMet = topLeftHeld && bottomRightHeld && tiltOk && !unlockingApi;

  useEffect(() => {
    triggeredRef.current = false;
    setProgress(0);
    setTopLeftHeld(false);
    setBottomRightHeld(false);
  }, [questionNumber]);

  useEffect(() => {
    if (!allConditionsMet) {
      setProgress(0);
      return;
    }

    const start = performance.now();
    const duration = unlockConfig.holdDurationMs;
    let raf = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const pct = Math.min(100, (elapsed / duration) * 100);
      setProgress(pct);

      if (elapsed >= duration && !triggeredRef.current) {
        triggeredRef.current = true;
        onUnlock({
          mode: accessibilityMode ? 'accessibility_fallback' : 'sensor',
          measuredBetaDeg: beta ?? undefined,
          holdDurationMs: duration,
        });
        return;
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [allConditionsMet, unlockConfig.holdDurationMs, accessibilityMode, beta, onUnlock]);

  const minAngle = unlockConfig.tiltTargetDeg - unlockConfig.tiltToleranceDeg;
  const maxAngle = unlockConfig.tiltTargetDeg + unlockConfig.tiltToleranceDeg;
  const clampedGauge = Math.max(0, Math.min(90, beta ?? 0));

  return (
    <div className="relative min-h-[76vh] flex flex-col justify-between py-2 select-none">
      {/* Top-Left Hold Button */}
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            setTopLeftHeld(true);
          }}
          onPointerUp={() => setTopLeftHeld(false)}
          onPointerCancel={() => setTopLeftHeld(false)}
          onContextMenu={(e) => e.preventDefault()}
          className={`no-touch-callout flex h-24 w-28 flex-col items-center justify-center rounded-2xl border-2 text-xs font-semibold transition-colors ${
            topLeftHeld
              ? 'border-emerald-600 bg-emerald-600 text-white shadow-md'
              : 'border-slate-300 bg-white text-slate-700 shadow-sm active:bg-slate-100'
          }`}
        >
          <Hand className="mb-1 h-5 w-5" />
          <span>Hold Top-Left</span>
          <span className="mt-0.5 text-[10px] opacity-80">
            {topLeftHeld ? 'Holding' : 'Press & hold'}
          </span>
        </button>

        <div className="text-right">
          <Badge tone="neutral">
            Question {questionNumber} of {totalQuestions}
          </Badge>
          <p className="mt-1 text-[11px] text-slate-500">Forward-only · Hidden until unlocked</p>
        </div>
      </div>

      {/* Center Blurred Question Card & Tilt Calibration */}
      <Card className="my-4 space-y-4 border-slate-200 bg-white">
        <div className="flex items-center gap-2 text-slate-900">
          <Lock className="h-4 w-4" />
          <h2 className="text-sm font-semibold">Reveal Question {questionNumber}</h2>
        </div>

        {/* Simulated hidden question preview */}
        <div
          aria-hidden="true"
          className="rounded-lg border border-slate-200 bg-slate-100 p-4 blur-[5px] select-none"
        >
          <div className="h-3 w-3/4 rounded bg-slate-300" />
          <div className="mt-2 h-3 w-1/2 rounded bg-slate-300" />
          <div className="mt-4 grid grid-cols-2 gap-2">
            <div className="h-7 rounded bg-slate-200" />
            <div className="h-7 rounded bg-slate-200" />
          </div>
        </div>

        {/* Sensor permission / calibration */}
        {permissionState === 'prompt' && !accessibilityMode && (
          <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 space-y-2">
            <p className="text-xs font-medium text-sky-900">
              iOS Motion & Orientation Permission Required
            </p>
            <p className="text-xs text-sky-800">
              Tap below to allow Safari to read your phone tilt angle for question unlocking.
            </p>
            <Button size="sm" onClick={() => void requestPermission()}>
              <Compass className="h-4 w-4" />
              Enable Motion Sensors
            </Button>
          </div>
        )}

        {(permissionState === 'denied' || permissionState === 'unsupported') && !accessibilityMode && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
            <div className="flex items-start gap-2 text-xs text-amber-900">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">
                  {permissionState === 'denied'
                    ? 'Motion sensor permission denied'
                    : 'Orientation sensor unavailable on this device/browser'}
                </p>
                <p className="mt-0.5">
                  On iOS Safari: enable Settings → Safari → Motion & Orientation Access and reload.
                  On desktop or unsupported devices, use the authorized fallback below if enabled.
                </p>
              </div>
            </div>
            {canUseFallback && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setAccessibilityMode(true)}
              >
                Use Accessibility Dual-Hold Mode
              </Button>
            )}
          </div>
        )}

        {/* Tilt gauge */}
        {!accessibilityMode && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">
                Phone Tilt Target: {minAngle}° – {maxAngle}° (ref {unlockConfig.tiltTargetDeg}°)
              </span>
              <span
                className={`font-mono font-semibold ${
                  tiltOk ? 'text-emerald-700' : 'text-slate-600'
                }`}
              >
                {beta !== null ? `${beta}°` : hasSensorData ? 'Reading...' : 'No angle'}
              </span>
            </div>
            <div className="relative h-3 w-full overflow-hidden rounded-full bg-slate-100">
              {/* Permitted target band */}
              <div
                className="absolute top-0 bottom-0 bg-emerald-200/80"
                style={{
                  left: `${(Math.max(0, minAngle) / 90) * 100}%`,
                  width: `${((Math.min(90, maxAngle) - Math.max(0, minAngle)) / 90) * 100}%`,
                }}
              />
              {/* Current tilt marker */}
              {beta !== null && (
                <div
                  className={`absolute top-0 bottom-0 w-2 -ml-1 rounded-full transition-all ${
                    tiltOk ? 'bg-emerald-600' : 'bg-slate-800'
                  }`}
                  style={{ left: `${(clampedGauge / 90) * 100}%` }}
                />
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Calibration: Hold your phone slightly tilted upward from flat (~{unlockConfig.tiltTargetDeg}°)
              while holding both corner pads simultaneously for {(unlockConfig.holdDurationMs / 1000).toFixed(1)}s.
            </p>
          </div>
        )}

        {accessibilityMode && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
            <p className="font-medium text-slate-900">Accessibility Dual-Hold Mode Active</p>
            <p className="mt-0.5">
              Tilt requirement bypassed; hold both corner pads simultaneously for{' '}
              {(unlockConfig.holdDurationMs / 1000).toFixed(1)}s. This accommodation is noted in
              session logs.
            </p>
          </div>
        )}

        {/* Condition Checklist + Progress */}
        <div className="space-y-2 pt-1">
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge tone={topLeftHeld ? 'success' : 'neutral'}>
              {topLeftHeld && <CheckCircle2 className="mr-1 h-3 w-3" />}
              Top-Left Hold
            </Badge>
            <Badge tone={bottomRightHeld ? 'success' : 'neutral'}>
              {bottomRightHeld && <CheckCircle2 className="mr-1 h-3 w-3" />}
              Bottom-Right Hold
            </Badge>
            <Badge tone={tiltOk ? 'success' : 'neutral'}>
              {tiltOk && <CheckCircle2 className="mr-1 h-3 w-3" />}
              {accessibilityMode ? 'Accommodation' : `Tilt (${minAngle}°–${maxAngle}°)`}
            </Badge>
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full bg-slate-900 transition-all duration-75"
              style={{ width: `${progress}%` }}
            />
          </div>
          {unlockingApi && (
            <p className="text-center text-xs font-medium text-slate-700">
              Requesting question from server...
            </p>
          )}
        </div>
      </Card>

      {/* Bottom-Right Hold Button */}
      <div className="flex items-end justify-between gap-3">
        <div className="text-[11px] text-slate-500">
          {canUseFallback && !accessibilityMode && permissionState === 'granted' && (
            <button
              type="button"
              onClick={() => setAccessibilityMode(true)}
              className="underline hover:text-slate-800"
            >
              Need accessibility mode?
            </button>
          )}
        </div>

        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            setBottomRightHeld(true);
          }}
          onPointerUp={() => setBottomRightHeld(false)}
          onPointerCancel={() => setBottomRightHeld(false)}
          onContextMenu={(e) => e.preventDefault()}
          className={`no-touch-callout flex h-24 w-28 flex-col items-center justify-center rounded-2xl border-2 text-xs font-semibold transition-colors ${
            bottomRightHeld
              ? 'border-emerald-600 bg-emerald-600 text-white shadow-md'
              : 'border-slate-300 bg-white text-slate-700 shadow-sm active:bg-slate-100'
          }`}
        >
          <Hand className="mb-1 h-5 w-5" />
          <span>Hold Bottom-Right</span>
          <span className="mt-0.5 text-[10px] opacity-80">
            {bottomRightHeld ? 'Holding' : 'Press & hold'}
          </span>
        </button>
      </div>
    </div>
  );
};
