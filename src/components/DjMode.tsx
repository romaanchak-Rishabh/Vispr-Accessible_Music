import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { haptic } from '../lib/haptics';
import { useLibrary } from '../store/library';
import { useUI } from '../store/ui';
import { useDj } from '../store/dj';
import { ChevronLeftIcon, HistoryIcon, SparklesIcon } from './Icons';
import { DjAiPlanPanel } from './dj/DjAiPlanPanel';
import { DjVibeStep } from './dj/DjVibeStep';
import { DjRefineStep } from './dj/DjRefineStep';
import { DjCatalogNotice } from './dj/DjCatalogNotice';
import { DjCatalogStage } from './dj/DjCatalogStage';
import { DjLibraryStage } from './dj/DjLibraryStage';
import { DjPlayerDock } from './dj/DjPlayerDock';
import { DjAiInfoModal, DjHistoryModal } from './dj/DjModals';
import { DjEmptyState } from './dj/DjEmptyState';
import { useDjCatalog } from './dj/useDjCatalog';
import { useDjPlanning } from './dj/useDjPlanning';
import { useDjPlayback } from './dj/useDjPlayback';
import { useDjSession } from './dj/useDjSession';
import { useUpNextReorder } from './dj/useUpNextReorder';
import { useDjCuratedPlayAnalytics } from './dj/useDjCuratedAnalytics';

/**
 * DJ mode shell. Each concern lives in its own hook/component:
 * catalog loading (useDjCatalog), planning/discovery (useDjPlanning),
 * playback (useDjPlayback), history (useDjHistory via useDjSession),
 * session/set composition (useDjSession) and the step/stage UI.
 */
export function DjMode(): JSX.Element | null {
  const djOpen = useUI((s) => s.djOpen);
  const closeDj = useUI((s) => s.closeDj);

  const status = useLibrary((s) => s.status);
  const tracks = useLibrary((s) => s.tracks);
  const byId = useLibrary((s) => s.byId);

  const categoryId = useDj((s) => s.categoryId);
  const controls = useDj((s) => s.controls);
  const generate = useDj((s) => s.generate);
  const regenerate = useDj((s) => s.regenerate);
  const setCategory = useDj((s) => s.setCategory);
  const keepTrack = useDj((s) => s.keepTrack);
  const removeTrack = useDj((s) => s.removeTrack);

  const [introPhase, setIntroPhase] = useState<'vinyl' | 'ready'>('vinyl');

  const catalog = useDjCatalog(djOpen);
  const planning = useDjPlanning({ tracks, catalogSongs: catalog.songs });
  const playback = useDjPlayback();
  const session = useDjSession({
    libraryStatus: status,
    tracks,
    byId,
    categoryId,
    generate,
    regenerate,
    catalog,
    planning,
    playback,
  });

  const upNextListRef = useUpNextReorder(playback, djOpen && session.step === 'set');
  useDjCuratedPlayAnalytics({
    djOpen,
    step: session.step,
    categoryId,
    activeCatalogSet: session.activeCatalogSet,
    playback,
  });

  // Vinyl intro on open, and always land on step 1 when DJ opens.
  useEffect(() => {
    if (!djOpen) {
      setIntroPhase('vinyl');
      session.setAiInfoOpen(false);
      session.setHistoryOpen(false);
      return;
    }
    session.resetStep();
    setIntroPhase('vinyl');
    const t = window.setTimeout(() => setIntroPhase('ready'), 1200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [djOpen]);

  useEffect(() => {
    if (!djOpen) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      if (session.aiInfoOpen) { session.setAiInfoOpen(false); return; }
      if (session.historyOpen) { session.setHistoryOpen(false); return; }
      closeDj();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [djOpen, session.aiInfoOpen, session.historyOpen, closeDj]);

  if (!djOpen) return null;

  return (
    <div className="dj-overlay dj-overlay-v2" role="dialog" aria-modal="true" aria-label="DJ" style={{ ['--dj-vibe' as any]: (session.category as any).solid || '#C8FF00E6', ['--dj-fg' as any]: '#F5F2ED', ['--dj-muted' as any]: 'rgba(245,242,237,0.72)', ['--dj-surface' as any]: 'rgba(255,255,255,0.07)', ['--dj-surface-strong' as any]: 'rgba(255,255,255,0.14)', ['--dj-border' as any]: 'rgba(255,255,255,0.14)' }}>
      <div className="dj-v2-bg" aria-hidden="true" />
      <AnimatePresence>
        {introPhase === 'vinyl' && (
          <motion.div className="dj-vinyl-intro" aria-label="Starting DJ" role="status" initial={{ opacity: 1 }} exit={{ opacity: 0, scale: 1.04 }} transition={{ duration: 0.45, ease: 'easeOut' }}>
            <motion.div className="dj-vinyl-disc" initial={{ scale: 0.2, rotate: -40, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} exit={{ scale: 1.4, opacity: 0 }} transition={{ type: 'spring', stiffness: 180, damping: 18 }}>
              <div className="dj-vinyl-grooves" />
              <div className="dj-vinyl-label"><SparklesIcon size={30} /></div>
              <div className="dj-vinyl-hole" />
            </motion.div>
            <motion.p className="dj-vinyl-intro-text" initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.15 }}>DJ</motion.p>
            <motion.p className="dj-vinyl-intro-sub" initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.25 }}>Mixing your set</motion.p>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="dj-shell">
        <header className="dj-header">
          <button className="dj-exit-btn" onClick={closeDj} aria-label="Exit DJ and return to your music">
            <ChevronLeftIcon size={22} />
            <span>Exit DJ</span>
          </button>
          <div className="dj-brand">
            <span className="dj-brand-mark" aria-hidden="true"><SparklesIcon size={18} /></span>
            <div>
              <div className="dj-brand-title">DJ</div>
              <div className="dj-brand-sub">Build a set for the moment</div>
            </div>
          </div>
          <button
            type="button"
            className="dj-history-btn"
            aria-label={`DJ set history${session.djHistory.length > 0 ? `, ${session.djHistory.length} saved` : ''}`}
            onClick={() => { haptic('light'); session.setAiInfoOpen(false); session.setHistoryOpen(true); }}
          >
            <HistoryIcon size={18} />
            <span className="dj-history-label">History</span>
            {session.djHistory.length > 0 && <span className="dj-history-badge" aria-hidden="true">{session.djHistory.length}</span>}
          </button>
        </header>

        <div className="dj-scroll">
          {session.libraryEmpty ? (
            <DjEmptyState libraryLoading={status === 'loading'} catalog={catalog} onClose={closeDj} />
          ) : (
            <div className="dj-layout">
              <div style={{ gridColumn: '1 / -1' }}>
                <div className="dj-steps" aria-label="DJ steps">
                  <button type="button" className={`dj-step-pill ${session.step === 'vibe' ? 'is-active' : 'is-done'}`} onClick={() => session.goToStep('vibe')}><span className="dj-step-num">1</span> Pick vibe</button>
                  <button type="button" className={`dj-step-pill ${session.step === 'refine' ? 'is-active' : session.step === 'set' ? 'is-done' : ''}`} onClick={() => session.goToStep('refine')}><span className="dj-step-num">2</span> Pick sets</button>
                  <button type="button" className={`dj-step-pill ${session.step === 'set' ? 'is-active' : ''}`} onClick={() => { if (session.session) session.goToStep('set'); else session.generateAndOpenSet(); }}><span className="dj-step-num">3</span> Your set</button>
                </div>
              </div>

              <aside className="dj-setup" aria-label="Customize your set" style={{ display: session.step === 'set' ? 'none' : undefined }}>
                <DjCatalogNotice catalog={catalog} />
                {session.step === 'vibe' && (
                  <DjAiPlanPanel
                    planning={planning}
                    onApplyPlan={session.applyAiPlan}
                    onOpenInfo={() => session.setAiInfoOpen(true)}
                  />
                )}
                {session.step === 'vibe' && (
                  <DjVibeStep
                    categoryId={categoryId}
                    category={session.category}
                    hasHistory={session.djHistory.length > 0}
                    lastSetTitle={session.djHistory[0]?.title}
                    onSelectCategory={setCategory}
                    onPlayLastSet={session.playLastSet}
                    onNext={() => session.goToStep('refine')}
                    onMakeSet={session.generateAndOpenSet}
                  />
                )}

                {session.step === 'refine' && (
                  <DjRefineStep
                    categoryId={categoryId}
                    catalogSets={session.catalogSets}
                    activeCatalogSet={session.activeCatalogSet}
                    selectedSetIds={session.selectedSetIds}
                    setPillCounts={session.setPillCounts}
                    onToggleSet={session.toggleSetSelection}
                    tracks={tracks}
                    libQuery={session.libQuery}
                    onLibQueryChange={session.setLibQuery}
                    extraTrackIds={session.extraTrackIds}
                    byId={byId}
                    onToggleExtra={session.toggleExtraTrack}
                    onRemoveExtra={session.removeExtraTrack}
                    onBack={() => session.goToStep('vibe')}
                    onMakeSet={session.generateAndOpenSet}
                  />
                )}
              </aside>

              <main className="dj-stage" aria-label="Generated DJ set" style={{ display: session.step !== 'set' ? 'none' : undefined }}>
                {session.catalogStageActive ? (
                  <DjCatalogStage
                    playback={playback}
                    catalogSets={session.catalogSets}
                    activeCatalogSet={session.activeCatalogSet}
                    plannedSetLabel={session.plannedSetLabel}
                    selectedSetIds={session.selectedSetIds}
                    categoryLabel={session.category.label}
                    catalogLoading={catalog.status === 'loading'}
                    listRef={upNextListRef}
                    onBack={() => session.goToStep('refine')}
                    onStart={session.handleStart}
                    onSelectSet={session.selectSet}
                  />
                ) : (
                  <DjLibraryStage
                    session={session.session}
                    categoryLabel={session.category.label}
                    estimatedMinutes={session.estimatedMinutes}
                    isGenerating={session.isGenerating}
                    lockedTrackIds={controls.lockedTrackIds}
                    onBackToRefine={() => session.goToStep('refine')}
                    onRegenerate={session.regenerateWithSkeleton}
                    onStart={session.handleStart}
                    onKeepTrack={keepTrack}
                    onRemoveTrack={removeTrack}
                  />
                )}
              </main>
            </div>
          )}
        </div>

        {!session.catalogStageActive && <DjPlayerDock />}
      </div>
      {session.aiInfoOpen && <DjAiInfoModal onClose={() => session.setAiInfoOpen(false)} />}
      {session.historyOpen && (
        <DjHistoryModal
          entries={session.djHistory}
          onClose={() => session.setHistoryOpen(false)}
          onRestore={session.restoreHistoryEntry}
          onClear={session.clearHistory}
        />
      )}
    </div>
  );
}
