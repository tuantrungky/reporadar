import { useCallback, useEffect, useState } from 'react';
import { fetchWeeklyInfographic, generateWeeklyInfographic } from '../../api';
import { WeeklyInfographicBanner } from './WeeklyInfographicBanner';
import { WeeklyInfographicDrawer } from './WeeklyInfographicDrawer';
import type { WeeklyInfographicSnapshot, WeeklyTabKey } from './types';

let cachedSnapshot: WeeklyInfographicSnapshot | null = null;
let inflightPromise: Promise<WeeklyInfographicSnapshot | null> | null = null;

function loadSharedSnapshot(): Promise<WeeklyInfographicSnapshot | null> {
  if (cachedSnapshot) return Promise.resolve(cachedSnapshot);
  if (inflightPromise) return inflightPromise;
  inflightPromise = fetchWeeklyInfographic(7)
    .then((res) => {
      cachedSnapshot = res.snapshot;
      return res.snapshot;
    })
    .catch(() => null)
    .finally(() => {
      inflightPromise = null;
    });
  return inflightPromise;
}

export function WeeklySectionSlot({ tab }: { tab: WeeklyTabKey }) {
  const [snapshot, setSnapshot] = useState<WeeklyInfographicSnapshot | null>(cachedSnapshot);
  const [open, setOpen] = useState(false);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadSharedSnapshot().then((snap) => {
      if (!cancelled && snap) setSnapshot(snap);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleGenerateAi = useCallback(async () => {
    setGenerating(true);
    try {
      const res = await generateWeeklyInfographic(7);
      if (res?.snapshot) {
        cachedSnapshot = res.snapshot;
        setSnapshot(res.snapshot);
      }
    } catch {
      // keep existing deterministic snapshot
    } finally {
      setGenerating(false);
    }
  }, []);

  if (!snapshot) return null;

  return (
    <>
      <WeeklyInfographicBanner
        snapshot={snapshot}
        tab={tab}
        onOpen={() => setOpen(true)}
        onGenerateAi={() => void handleGenerateAi()}
        generating={generating}
      />
      <WeeklyInfographicDrawer
        open={open}
        onClose={() => setOpen(false)}
        snapshot={snapshot}
        tab={tab}
        onGenerateAi={() => void handleGenerateAi()}
        generating={generating}
      />
    </>
  );
}
