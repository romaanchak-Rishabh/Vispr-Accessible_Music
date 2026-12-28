import type { JSX } from 'react';
import { SpinnerIcon } from '../Icons';
import { DJ_CATALOG_EMPTY_MESSAGE, DJ_CATALOG_ERROR_MESSAGE, type DjCatalogState } from './useDjCatalog';

interface DjCatalogNoticeProps {
  catalog: DjCatalogState;
}

/**
 * Shows curated-catalog loading, empty and recoverable error states. Success
 * renders nothing because the catalog set picker is the success UI.
 */
export function DjCatalogNotice({ catalog }: DjCatalogNoticeProps): JSX.Element | null {
  if (catalog.status === 'success') return null;
  if (catalog.status === 'loading') {
    return (
      <div className="dj-catalog-notice is-loading" role="status" data-catalog-status="loading">
        <SpinnerIcon size={14} />
        <span>Loading curated sets…</span>
      </div>
    );
  }
  if (catalog.status === 'empty') {
    return (
      <div className="dj-catalog-notice is-empty" role="status" data-catalog-status="empty">
        <span>{DJ_CATALOG_EMPTY_MESSAGE}</span>
      </div>
    );
  }
  return (
    <div className="dj-catalog-notice is-error" role="alert" data-catalog-status="error">
      <span>{catalog.error ?? DJ_CATALOG_ERROR_MESSAGE}</span>
      <button type="button" className="ds-btn ds-btn-glass" onClick={catalog.retry}>Retry</button>
    </div>
  );
}
