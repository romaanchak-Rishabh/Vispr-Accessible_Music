import type { JSX } from 'react';
import { BorderBeam } from 'border-beam';
import { InfoIcon } from '../Icons';
import { AI_PLAN_STAGES, type DjPlanning } from './useDjPlanning';

interface DjAiPlanPanelProps {
  planning: DjPlanning;
  onApplyPlan: () => void;
  onOpenInfo: () => void;
}

export function DjAiPlanPanel({ planning, onApplyPlan, onOpenInfo }: DjAiPlanPanelProps): JSX.Element {
  const { prompt, setPrompt, busy, result, error, stage, runPlan } = planning;
  return (
    <BorderBeam
      className="dj-ai-beam"
      size="md"
      colorVariant="colorful"
      strength={0.9}
      active={busy}
      theme="dark"
      borderRadius={18}
      duration={1.8}
    >
      <section className="dj-panel dj-ai-panel" aria-label="Plan with AI (optional)">
        <div className="dj-panel-heading dj-ai-heading">
          <span className="dj-step">AI</span>
          <h2>Plan with AI <span className="dj-ai-optional">(optional)</span></h2>
          <button
            type="button"
            className="dj-ai-info-btn"
            aria-label="How Plan with AI works"
            onClick={onOpenInfo}
          >
            <InfoIcon size={16} />
          </button>
        </div>
        <div className="dj-ai-row">
          <input
            aria-label="Describe your DJ set"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Hindi party, mostly familiar, about 30 minutes, build the energy"
            style={{ flex: '1 1 170px', minWidth: 0, padding: '10px 12px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.14)', background: 'rgba(255,255,255,0.06)', color: 'inherit' }}
          />
          <button type="button" className="ds-btn ds-btn-glass" onClick={() => void runPlan()} disabled={busy || !prompt.trim()}>
            {busy ? 'Planning...' : 'Plan with AI'}
          </button>
          {result && result.track_ids.length > 0 && !busy && <button type="button" className="ds-btn ds-btn-primary" onClick={onApplyPlan}>Apply plan</button>}
        </div>
        {busy && (
          <div className="dj-ai-stages" role="status" aria-label="AI planning stages">
            {AI_PLAN_STAGES.map((planStage) => {
              const currentIdx = AI_PLAN_STAGES.findIndex((s) => s.key === stage);
              const idx = AI_PLAN_STAGES.findIndex((s) => s.key === planStage.key);
              const state = idx < currentIdx ? 'is-done' : idx === currentIdx ? 'is-active' : '';
              return (
                <span key={planStage.key} className={`dj-ai-stage ${state}`}>
                  {planStage.label}
                </span>
              );
            })}
          </div>
        )}
        {error && <p className="dj-ai-error" role="alert">{error}</p>}
        {result && !busy && (
          <p className={`dj-ai-result ${result.track_ids.length > 0 ? 'is-ready' : 'is-empty'}`} role="status">
            {result.track_ids.length > 0
              ? `${result.track_ids.length} ${result.track_ids.length === 1 ? 'track' : 'tracks'} ready`
              : 'No matching songs found. Try another description.'}
          </p>
        )}
      </section>
    </BorderBeam>
  );
}
