import type { JSX } from 'react';
import { DJ_CATEGORIES, type DjCategory, type DjCategoryId } from '../../lib/djEngine';
import { haptic } from '../../lib/haptics';
import { PlayIcon, SparklesIcon } from '../Icons';

interface DjVibeStepProps {
  categoryId: string;
  category: DjCategory;
  hasHistory: boolean;
  lastSetTitle: string | undefined;
  onSelectCategory: (id: DjCategoryId) => void;
  onPlayLastSet: () => void;
  onNext: () => void;
  onMakeSet: () => void;
}

export function DjVibeStep({
  categoryId,
  category,
  hasHistory,
  lastSetTitle,
  onSelectCategory,
  onPlayLastSet,
  onNext,
  onMakeSet,
}: DjVibeStepProps): JSX.Element {
  return (
    <section className="dj-panel">
      <div className="dj-panel-heading dj-vibe-heading">
        <span className="dj-step">1</span>
        <div className="dj-vibe-heading-copy">
          <h2>Pick a vibe</h2>
          <p>Choose the mood. Then pick sets and songs on the next step.</p>
        </div>
        <button
          type="button"
          className="dj-play-last-btn"
          onClick={onPlayLastSet}
          disabled={!hasHistory}
          title={lastSetTitle ? `Play ${lastSetTitle}` : 'No previous set yet'}
        >
          <PlayIcon size={15} />
          <span>Play last set</span>
        </button>
      </div>
      <div className="dj-category-grid" role="group" aria-label="Vibe categories">
        {DJ_CATEGORIES.map((c) => (
          <button key={c.id} type="button" className={`dj-category-card ${categoryId === c.id ? 'active' : ''}`} onClick={() => { haptic('selection'); onSelectCategory(c.id); }} aria-pressed={categoryId === c.id} style={{ '--dj-card-gradient': c.gradient } as React.CSSProperties}>
            <span className="dj-category-dot" aria-hidden="true" />
            <span className="dj-category-text"><strong>{c.label}</strong><small>{c.tagline}</small></span>
          </button>
        ))}
      </div>
      <p className="dj-category-desc">{category.description}</p>
      <div className="dj-step-actions">
        <button type="button" className="ds-btn ds-btn-primary" onClick={onNext}>Next: pick sets</button>
        <button type="button" className="ds-btn ds-btn-glass" onClick={onMakeSet}><SparklesIcon size={16} /> Make my set now</button>
      </div>
    </section>
  );
}
