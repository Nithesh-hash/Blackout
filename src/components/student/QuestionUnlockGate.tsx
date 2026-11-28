import React, { useEffect, useRef, useState } from 'react';
import { Compass, Hand, Lock, ArrowRight, SkipForward } from 'lucide-react';
import { UnlockConfig } from '../../types/models';
import { isAngleWithinRange, useDeviceTilt } from '../../hooks/useDeviceTilt';
import { Button } from '../ui/Button';
import { Card, Badge } from '../ui/Card';

interface QuestionUnlockGateProps {
  questionNumber: number;
  totalQuestions: number;
  unlockConfig: UnlockConfig;
  userAccommodation?: boolean;
  unlockedPrompt?: string | null;
  unlockingApi: boolean;
  options: string[];
  marks: number;
  difficulty: string;
  selectedOption: number | null;
  onSelectOption: (idx: number) => void;
  submittingAction: boolean;
  sessionPaused: boolean;
  onSkip: () => void;
  onSubmitAnswer: () => void;
  onSensorDenied?: (reason: 'sensor_permission_denied' | 'sensor_unavailable') => void;
  onRequestPrompt: (telemetry: {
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
  unlockedPrompt,
  unlockingApi,
  options,
  marks,
  difficulty,
  selectedOption,
  onSelectOption,
  submittingAction,
  sessionPaused,
  onSkip,
  onSubmitAnswer,
  onSensorDenied,
  onRequestPrompt,
}) => {
  const { permissionState, beta, hasSensorData, requestPermission } = useDeviceTilt(true);

  const [leftHeld, setLeftHeld] = useState(false);
  const [rightHeld, setRightHeld] = useState(false);
  const [accessibilityMode, setAccessibilityMode] = useState(false);

  const requestedForQuestionRef = useRef<number | null>(null);
  const reportedSensorRef = useRef(false);
  const betaRef = useRef<number | null>(beta);
  const onRequestRef = useRef(onRequestPrompt);

  betaRef.current = beta;
  onRequestRef.current = onRequestPrompt;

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

  useEffect(() => {
    setLeftHeld(false);
    setRightHeld(false);
    requestedForQuestionRef.current = null;
  }, [questionNumber]);

  const tiltOk =
    accessibilityMode ||
    isAngleWithinRange(beta, unlockConfig.tiltTargetDeg, unlockConfig.tiltToleranceDeg);

  const isConditionMet = leftHeld && rightHeld && tiltOk;

  // Trigger prompt fetch immediately when both fingers are held and tilt is in range (0ms wait)
  useEffect(() => {
    if (!isConditionMet || unlockedPrompt || unlockingApi) return;
    if (requestedForQuestionRef.current === questionNumber) return;
    requestedForQuestionRef.current = questionNumber;
    onRequestRef.current({
      mode: accessibilityMode ? 'accessibility_fallback' : 'sensor',
      measuredBetaDeg: betaRef.current ?? undefined,
      holdDurationMs: 0,
    });
  }, [isConditionMet, unlockedPrompt, unlockingApi, questionNumber, accessibilityMode]);

  const minAngle = unlockConfig.tiltTargetDeg - unlockConfig.tiltToleranceDeg;
  const maxAngle = unlockConfig.tiltTargetDeg + unlockConfig.tiltToleranceDeg;
  const showQuestion = Boolean(isConditionMet && unlockedPrompt);

  return (
    <div className="flex min-h-[calc(100dvh-5.25rem)] flex-col justify-between gap-3 pb-2">
      {/* Main Question & Options Card */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Badge tone="neutral">
            Question {questionNumber} of {totalQuestions}
          </Badge>
          <div className="flex items-center gap-2">
            {difficulty && (
              <Badge tone="info" className="capitalize">
                {difficulty}
              </Badge>
            )}
            <span className="text-xs font-medium text-slate-500">
              {marks} {marks === 1 ? 'mark' : 'marks'}
            </span>
          </div>
        </div>

        <Card className="space-y-4 border-slate-200 bg-white">
          {/* Question Prompt: Revealed ONLY while holding both bottom pads + proper tilt */}
          {showQuestion ? (
            <p className="text-base font-medium leading-relaxed text-slate-900">
              {unlockedPrompt}
            </p>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-center">
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <Lock className="h-3.5 w-3.5" />
                <span>
                  {unlockingApi && isConditionMet
                    ? 'Loading question...'
                    : 'Hold both bottom pads & tilt phone to view question'}
                </span>
              </div>
              <div
                aria-hidden="true"
                className="mt-2.5 space-y-2 rounded-lg bg-white p-2.5 blur-[5px] select-none"
              >
                <div className="h-3 w-11/12 rounded bg-slate-300" />
                <div className="h-3 w-3/4 rounded bg-slate-300" />
              </div>
            </div>
          )}

          {/* Answer Options: Always visible & selectable by default */}
          <div className="space-y-2" role="radiogroup" aria-label="Answer options">
            {options.length === 0 ? (
              <p className="py-2 text-center text-xs text-slate-500">Loading options...</p>
            ) : (
              options.map((opt, idx) => {
                const selected = selectedOption === idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => onSelectOption(idx)}
                    className={`flex min-h-[48px] w-full items-start gap-3 rounded-xl border p-3 text-left text-sm transition-colors ${
                      selected
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
                        selected
                          ? 'border-white bg-white text-slate-900'
                          : 'border-slate-300 text-slate-600'
                      }`}
                    >
                      {String.fromCharCode(65 + idx)}
                    </span>
                    <span className="flex-1 leading-snug">{opt}</span>
                  </button>
                );
              })
            )}
          </div>

          {/* Forward-only Actions */}
          <div className="grid grid-cols-2 gap-3 pt-1">
            <Button
              type="button"
              variant="outline"
              size="md"
              disabled={submittingAction || sessionPaused}
              onClick={onSkip}
            >
              <SkipForward className="h-4 w-4" />
              Skip
            </Button>
            <Button
              type="button"
              size="md"
              loading={submittingAction}
              disabled={selectedOption === null || sessionPaused}
              onClick={onSubmitAnswer}
            >
              {questionNumber >= totalQuestions ? 'Submit Exam' : 'Submit & Next'}
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      </div>

      {/* Bottom Control Dock: Compact Condition Status + Ergonomic Dual Hold Pads */}
      <div className="sticky bottom-2 z-10 space-y-2 rounded-2xl border border-slate-200 bg-white/95 p-2.5 shadow-lg backdrop-blur select-none">
        {/* Compact Condition Bar at Bottom */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px]">
          {permissionState === 'prompt' && !accessibilityMode ? (
            <button
              type="button"
              onClick={() => void requestPermission()}
              className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-2 py-1 font-medium text-sky-800 hover:bg-sky-100"
            >
              <Compass className="h-3.5 w-3.5" />
              Tap to Enable Tilt Sensor
            </button>
          ) : accessibilityMode ? (
            <span className="font-medium text-emerald-700">
              Accessibility Dual-Hold Active
            </span>
          ) : permissionState === 'denied' || permissionState === 'unsupported' ? (
            <span className="font-medium text-amber-700">
              {permissionState === 'denied' ? 'Tilt sensor denied' : 'Tilt sensor unavailable'}
            </span>
          ) : (
            <span className={`font-mono font-medium ${tiltOk ? 'text-emerald-700' : 'text-slate-600'}`}>
              Tilt {beta !== null ? `${beta}°` : hasSensorData ? '...' : '—'} (Target {minAngle}°–{maxAngle}°)
            </span>
          )}

          {canUseFallback && !accessibilityMode && (
            <button
              type="button"
              onClick={() => setAccessibilityMode(true)}
              className="text-slate-500 underline hover:text-slate-800"
            >
              Fallback
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore if pointer capture unsupported
              }
              setLeftHeld(true);
            }}
            onPointerUp={() => setLeftHeld(false)}
            onPointerCancel={() => setLeftHeld(false)}
            onContextMenu={(e) => e.preventDefault()}
            className={`no-touch-callout flex min-h-[72px] w-full flex-col items-center justify-center rounded-xl border-2 px-3 py-2 text-xs font-semibold transition-colors ${
              leftHeld
                ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                : 'border-slate-300 bg-slate-50 text-slate-800 active:bg-slate-100'
            }`}
          >
            <Hand className="mb-1 h-4 w-4" />
            <span>Hold Left</span>
          </button>

          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore if pointer capture unsupported
              }
              setRightHeld(true);
            }}
            onPointerUp={() => setRightHeld(false)}
            onPointerCancel={() => setRightHeld(false)}
            onContextMenu={(e) => e.preventDefault()}
            className={`no-touch-callout flex min-h-[72px] w-full flex-col items-center justify-center rounded-xl border-2 px-3 py-2 text-xs font-semibold transition-colors ${
              rightHeld
                ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                : 'border-slate-300 bg-slate-50 text-slate-800 active:bg-slate-100'
            }`}
          >
            <Hand className="mb-1 h-4 w-4" />
            <span>Hold Right</span>
          </button>
        </div>
      </div>
    </div>
  );
};
