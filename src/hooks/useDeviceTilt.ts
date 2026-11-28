import { useCallback, useEffect, useState } from 'react';

export type SensorPermissionState = 'checking' | 'granted' | 'prompt' | 'denied' | 'unsupported';

interface DeviceOrientationEventWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

export function isAngleWithinRange(
  betaDeg: number | null,
  targetDeg: number,
  toleranceDeg: number
): boolean {
  if (betaDeg === null || !Number.isFinite(betaDeg)) return false;
  return Math.abs(betaDeg - targetDeg) <= toleranceDeg;
}

export function useDeviceTilt(active: boolean) {
  const [permissionState, setPermissionState] = useState<SensorPermissionState>('checking');
  const [beta, setBeta] = useState<number | null>(null);
  const [gamma, setGamma] = useState<number | null>(null);
  const [hasSensorData, setHasSensorData] = useState(false);

  const needsIosPermission =
    typeof window !== 'undefined' &&
    typeof DeviceOrientationEvent !== 'undefined' &&
    typeof (DeviceOrientationEvent as unknown as DeviceOrientationEventWithPermission)
      .requestPermission === 'function';

  useEffect(() => {
    if (!active) return;

    if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
      setPermissionState('unsupported');
      return;
    }

    if (needsIosPermission) {
      setPermissionState((prev) => (prev === 'granted' ? 'granted' : 'prompt'));
    } else {
      setPermissionState('granted');
    }
  }, [active, needsIosPermission]);

  useEffect(() => {
    if (!active || permissionState !== 'granted') return;

    let received = false;
    const onOrientation = (e: DeviceOrientationEvent) => {
      if (e.beta !== null && Number.isFinite(e.beta)) {
        received = true;
        setHasSensorData(true);
        setBeta(Math.round(e.beta * 10) / 10);
        setGamma(e.gamma !== null ? Math.round(e.gamma * 10) / 10 : null);
      }
    };

    window.addEventListener('deviceorientation', onOrientation);

    const fallbackTimer = setTimeout(() => {
      if (!received) {
        setHasSensorData(false);
        setPermissionState('unsupported');
      }
    }, 1800);

    return () => {
      window.removeEventListener('deviceorientation', onOrientation);
      clearTimeout(fallbackTimer);
    };
  }, [active, permissionState]);

  const requestPermission = useCallback(async (): Promise<'granted' | 'denied' | 'unsupported'> => {
    if (typeof DeviceOrientationEvent === 'undefined') {
      setPermissionState('unsupported');
      return 'unsupported';
    }
    const ctor = DeviceOrientationEvent as unknown as DeviceOrientationEventWithPermission;
    if (typeof ctor.requestPermission === 'function') {
      try {
        const res = await ctor.requestPermission();
        setPermissionState(res);
        return res;
      } catch {
        setPermissionState('denied');
        return 'denied';
      }
    }
    setPermissionState('granted');
    return 'granted';
  }, []);

  return {
    permissionState,
    needsIosPermission,
    beta,
    gamma,
    hasSensorData,
    requestPermission,
  };
}
