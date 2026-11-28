import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { doc, getDoc } from 'firebase/firestore';
import { Camera, KeyRound, MapPin, AlertCircle } from 'lucide-react';
import { db } from '../../config/firebase';
import { QuizSession } from '../../types/models';
import { api, getFriendlyErrorMessage } from '../../services/api';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Field, Input, Textarea } from '../ui/Input';
import { useToast } from '../ui/Toast';

interface QrScannerModalProps {
  open: boolean;
  session: QuizSession | null;
  onClose: () => void;
  onVerified: (attemptId: string) => void;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  open,
  session,
  onClose,
  onVerified,
}) => {
  const { pushToast } = useToast();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [challengeCode, setChallengeCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [gpsLocation, setGpsLocation] = useState<{ lat: number; lng: number } | undefined>(
    undefined
  );

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }

    setCameraError(null);
    setManualMode(false);
    setManualInput('');
    setChallengeCode('');

    if (navigator.geolocation && (!session || session.requireGpsCheck)) {
      navigator.geolocation.getCurrentPosition(
        (pos) => setGpsLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => setGpsLocation(undefined),
        { enableHighAccuracy: true, timeout: 6000 }
      );
    }

    let cancelled = false;
    let rafId = 0;

    const startScanner = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera API unavailable in this browser. Use manual token entry.');
        setManualMode(true);
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const scanFrame = () => {
          if (cancelled) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (decoded?.data) {
                stopCamera();
                void handleRedeemPayload(decoded.data);
                return;
              }
            }
          }
          rafId = requestAnimationFrame(scanFrame);
        };

        rafId = requestAnimationFrame(scanFrame);
      } catch {
        setCameraError(
          'Camera permission denied or unavailable. Allow camera access or paste the QR token payload below.'
        );
        setManualMode(true);
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      stopCamera();
    };
  }, [open, session?.id]);

  const parseQrString = (raw: string): { sessionId: string; token: string } => {
    const trimmed = raw.trim();
    try {
      const obj = JSON.parse(trimmed) as { sessionId?: string; token?: string };
      if (obj.token) {
        return { sessionId: obj.sessionId || session?.id || '', token: obj.token };
      }
    } catch {
      // Not JSON — treat raw string as token for the selected session
    }
    return { sessionId: session?.id || '', token: trimmed };
  };

  const handleRedeemPayload = async (rawPayload: string) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const parsed = parseQrString(rawPayload);
      if (!parsed.sessionId || !parsed.token) {
        throw new Error('Scan or paste the full QR JSON containing sessionId and token.');
      }
      if (session && parsed.sessionId !== session.id) {
        throw new Error('This QR code belongs to a different examination session.');
      }
      if (!session) {
        const sSnap = await getDoc(doc(db, 'quizSessions', parsed.sessionId));
        if (!sSnap.exists()) {
          throw new Error('Session not found or you are not eligible for this quiz.');
        }
      }
      const res = await api.redeemQrAndStartAttempt({
        sessionId: parsed.sessionId,
        rawToken: parsed.token,
        liveChallengeCode: challengeCode.trim() || undefined,
        gpsLocation,
      });
      pushToast(`Presence verified. Assigned unique Set #${res.assignedSetNumber}.`, 'success');
      onVerified(res.attemptId);
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
      setManualMode(true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Scan Classroom QR Code"
      description={
        session
          ? `Verify presence for ${session.title}`
          : 'Scan the projected classroom QR code or paste the QR JSON payload.'
      }
    >
      <div className="space-y-4">
        {session?.liveChallengeCode && (
          <Field
            label="Live Board Verification Code"
            htmlFor="qr-board-code"
            hint="Enter the short code displayed by your instructor."
          >
            <Input
              id="qr-board-code"
              value={challengeCode}
              onChange={(e) => setChallengeCode(e.target.value)}
              placeholder="e.g. BLK-409"
              required
            />
          </Field>
        )}

        {session?.requireGpsCheck && (
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <MapPin className="h-4 w-4 shrink-0 text-slate-500" />
            <span>
              {gpsLocation
                ? 'Classroom GPS signal captured.'
                : 'Requesting optional classroom location check...'}
            </span>
          </div>
        )}

        {!manualMode && (
          <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
            <video
              ref={videoRef}
              playsInline
              muted
              className="aspect-square w-full object-cover"
            />
            <canvas ref={canvasRef} className="hidden" />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="h-48 w-48 rounded-2xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(15,23,42,0.45)]" />
            </div>
            <div className="absolute bottom-3 left-0 right-0 text-center text-xs font-medium text-white">
              Point camera at the projected classroom QR code
            </div>
          </div>
        )}

        {cameraError && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{cameraError}</span>
          </div>
        )}

        {manualMode ? (
          <div className="space-y-3">
            <Field
              label="QR Payload or Token"
              htmlFor="qr-manual"
              hint="Paste the scanned QR JSON or raw token if camera scanning is unavailable."
            >
              <Textarea
                id="qr-manual"
                rows={3}
                className="font-mono text-xs"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder='{"sessionId":"...","token":"..."}'
              />
            </Field>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setManualMode(false)}
                className="flex-1"
              >
                <Camera className="h-4 w-4" />
                Use Camera
              </Button>
              <Button
                type="button"
                loading={submitting}
                disabled={!manualInput.trim()}
                onClick={() => void handleRedeemPayload(manualInput)}
                className="flex-1"
              >
                Verify & Enter
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-between items-center pt-1">
            <button
              type="button"
              onClick={() => {
                stopCamera();
                setManualMode(true);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Enter QR token manually
            </button>
            <Button variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
};
