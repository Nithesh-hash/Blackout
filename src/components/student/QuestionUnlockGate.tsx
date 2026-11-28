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
  optionsPreview?: string[];
  marksPreview?: number;
  difficultyPreview?: string;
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
  optionsPreview,
  marksPreview,
  difficultyPreview,
  onSensorDenied,
  onUnlock,
}) => {
  const { permissionState, beta, hasSensorData, requestPermission } = useDeviceTilt(true);

  const [leftHeld, setLeftHeld] = useState(false);
  const [rightHeld, setRightHeld] = useState(false);
  const [accessibilityMode, setAccessibilityMode] = useState(false);
  const [progress, setProgress] = useState(0);

  const triggeredRef = useRef(false);
  const reportedSensorRef = useRef(false);
  const betaRef = useRef<number | null>(beta);
  const onUnlockRef = useRef(onUnlock);

  betaRef.current = beta;
  onUnlockRef.current = onUnlock;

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

  const allConditionsMet = leftHeld && rightHeld && tiltOk && !unlockingApi;

  useEffect(() => {
    triggeredRef.current = false;
    setProgress(0);
    setLeftHeld(false);
    setRightHeld(false);
  }, [questionNumber]);

  // Do NOT include `beta` or `onUnlock` in deps — continuous sensor updates would reset hold progress!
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
        onUnlockRef.current({
          mode: accessibilityMode ? 'accessibility_fallback' : 'sensor',
          measuredBetaDeg: betaRef.current ?? undefined,
          holdDurationMs: duration,
        });
        return;
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [allConditionsMet, unlockConfig.holdDurationMs, accessibilityMode]);

  const minAngle = unlockConfig.tiltTargetDeg - unlockConfig.tiltToleranceDeg;
  const maxAngle = unlockConfig.tiltTargetDeg + unlockConfig.tiltToleranceDeg;
  const clampedGauge = Math.max(0, Math.min(90, beta ?? 0));

  return (
    <div className="flex min-h-[calc(100dvh-5.5rem)] flex-col justify-between gap-3 pb-2 select-none">
      {/* Top Question Header */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Badge tone="neutral">
            Question {questionNumber} of {totalQuestions}
          </Badge>
          <div className="flex items-center gap-2">
            {difficultyPreview && (
              <Badge tone="info" className="capitalize">
                {difficultyPreview}
              </Badge>
            )}
            {marksPreview !== undefined && (
              <span className="text-xs font-medium text-slate-500">
                {marksPreview} {marksPreview === 1 ? 'mark' : 'marks'}
              </span>
            )}
          </div>
        </div>

        {/* Hidden Question Prompt Gate + Visible Options */}
        <Card className="space-y-4 border-slate-200 bg-white">
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-slate-900">
                <Lock className="h-4 w-4 shrink-0" />
                <h2 className="text-sm font-semibold">Question Prompt Sealed</h2>
              </div>
              <span className="text-[11px] text-slate-500">Hold both bottom pads + tilt</span>
            </div>

            <div
              aria-hidden="true"
              className="rounded-lg border border-slate-200 bg-white p-3 blur-[5px] select-none"
            >
              <div className="h-3 w-11/12 rounded bg-slate-300" />
              <div className="mt-2 h-3 w-3/4 rounded bg-slate-300" />
            </div>

            {permissionState === 'prompt' && !accessibilityMode && (
              <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 space-y-2">
                <p className="text-xs font-medium text-sky-900">
                  Motion & Orientation Permission Required
                </p>
                <Button size="sm" onClick={() => void requestPermission()}>
                  <Compass className="h-4 w-4" />
                  Enable Motion Sensors
                </Button>
              </div>
            )}

            {(permissionState === 'denied' || permissionState === 'unsupported') &&
              !accessibilityMode && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
                  <div className="flex items-start gap-2 text-xs text-amber-900">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                      <p className="font-semibold">
                        {permissionState === 'denied'
                          ? 'Motion sensor permission denied'
                          : 'Orientation sensor unavailable'}
                      </p>
                      <p className="mt-0.5">
                        Enable Motion & Orientation Access in Safari/browser settings, or use the
                        authorized fallback below.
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

            {!accessibilityMode && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">
                    Tilt: {minAngle}° – {maxAngle}° (ref {unlockConfig.tiltTargetDeg}°)
                  </span>
                  <span
                    className={`font-mono font-semibold ${
                      tiltOk ? 'text-emerald-700' : 'text-slate-600'
                    }`}
                  >
                    {beta !== null ? `${beta}°` : hasSensorData ? 'Reading...' : 'No angle'}
                  </span>
                </div>
                <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="absolute top-0 bottom-0 bg-emerald-300/80"
                    style={{
                      left: `${(Math.max(0, minAngle) / 90) * 100}%`,
                      width: `${((Math.min(90, maxAngle) - Math.max(0, minAngle)) / 90) * 100}%`,
                    }}
                  />
                  {beta !== null && (
                    <div
                      className={`absolute top-0 bottom-0 w-2 -ml-1 rounded-full ${
                        tiltOk ? 'bg-emerald-700' : 'bg-slate-800'
                      }`}
                      style={{ left: `${(clampedGauge / 90) * 100}%` }}
                    />
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
              <Badge tone={leftHeld ? 'success' : 'neutral'}>
                {leftHeld && <CheckCircle2 className="mr-1 h-3 w-3" />}
                Left Hold
              </Badge>
              <Badge tone={rightHeld ? 'success' : 'neutral'}>
                {rightHeld && <CheckCircle2 className="mr-1 h-3 w-3" />}
                Right Hold
              </Badge>
              <Badge tone={tiltOk ? 'success' : 'neutral'}>
                {tiltOk && <CheckCircle2 className="mr-1 h-3 w-3" />}
                {accessibilityMode ? 'Accommodation' : `Tilt (${minAngle}°–${maxAngle}°)`}
              </Badge>
            </div>

            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full bg-emerald-600 transition-all duration-75"
                style={{ width: `${progress}%` }}
              />
            </div>
            {unlockingApi && (
              <p className="text-center text-xs font-medium text-slate-700">
                Unlocking question prompt...
              </p>
            )}
          </div>

          {/* Options Visible by Default */}
          {optionsPreview && optionsPreview.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Answer Options
              </p>
              <div className="space-y-2">
                {optionsPreview.map((opt, idx) => (
                  <div
                    key={idx}
                    className="flex min-h-[48px] items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-800"
                  >
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-300 text-xs font-semibold text-slate-600">
                      {String.fromCharCode(65 + idx)}
                    </span>
                    <span className="flex-1 leading-snug">{opt}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* Responsive Bottom Dual-Hold Pads */}
      <div className="sticky bottom-2 z-10 space-y-2 rounded-2xl border border-slate-200 bg-white/95 p-2.5 shadow-lg backdrop-blur">
        {canUseFallback && !accessibilityMode && permissionState === 'granted' && (
          <div className="text-center">
            <button
              type="button"
              onClick={() => setAccessibilityMode(true)}
              className="text-[11px] text-slate-500 underline hover:text-slate-800"
            >
              Need accessibility dual-hold mode?
            </button>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore if pointer capture is unsupported
              }
              setLeftHeld(true);
            }}
            onPointerUp={() => setLeftHeld(false)}
            onPointerCancel={() => setLeftHeld(false)}
            onContextMenu={(e) => e.preventDefault()}
            className={`no-touch-callout flex min-h-[76px] w-full flex-col items-center justify-center rounded-xl border-2 px-3 py-2 text-xs font-semibold transition-colors ${
              leftHeld
                ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                : 'border-slate-300 bg-slate-50 text-slate-800 active:bg-slate-100'
            }`}
          >
            <Hand className="mb-1 h-4 w-4" />
            <span>Hold Left</span>
            <span className="text-[10px] opacity-80">{leftHeld ? 'Holding' : 'Press & hold'}</span>
          </button>

          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore if pointer capture is unsupported
              }
              setRightHeld(true);
            }}
            onPointerUp={() => setRightHeld(false)}
            onPointerCancel={() => setRightHeld(false)}
            onContextMenu={(e) => e.preventDefault()}
            className={`no-touch-callout flex min-h-[76px] w-full flex-col items-center justify-center rounded-xl border-2 px-3 py-2 text-xs font-semibold transition-colors ${
              rightHeld
                ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                : 'border-slate-300 bg-slate-50 text-slate-800 active:bg-slate-100'
            }`}
          >
            <Hand className="mb-1 h-4 w-4" />
            <span>Hold Right</span>
            <span className="text-[10px] opacity-80">{rightHeld ? 'Holding' : 'Press & hold'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
