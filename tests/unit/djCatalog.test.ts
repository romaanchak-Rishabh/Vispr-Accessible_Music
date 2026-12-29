import { describe, expect, it } from 'vitest';
import {
  DJ_CATALOG_EMPTY_MESSAGE,
  DJ_CATALOG_ERROR_MESSAGE,
  catalogStatusForSets,
} from '../../src/components/dj/useDjCatalog';
import { setsForCategory } from '../../src/components/dj/djHelpers';
import type { CuratedSet } from '../../src/lib/curatedCatalog';

const sampleSet: CuratedSet = {
  id: 'hindi-dance',
  label: 'Hindi Dance',
  description: 'Hindi · Dance',
  tracks: [],
};

describe('DJ catalog states', () => {
  it('maps a non-empty catalog to success and an empty catalog to empty', () => {
    expect(catalogStatusForSets([sampleSet])).toBe('success');
    expect(catalogStatusForSets([])).toBe('empty');
  });

  it('uses plain-language error copy that keeps the local library usable', () => {
    expect(DJ_CATALOG_ERROR_MESSAGE).toContain("couldn't load the curated sets");
    expect(DJ_CATALOG_ERROR_MESSAGE).toContain('Your own library still works');
    expect(DJ_CATALOG_EMPTY_MESSAGE).toContain('No curated sets are available');
    expect(DJ_CATALOG_EMPTY_MESSAGE).toContain('own library');
  });

  it('offers Christmas and New Year sets under the Party category', () => {
    const sets: CuratedSet[] = [
      { id: 'punjabi-party', label: 'Punjabi Party', description: '', tracks: [] },
      { id: 'christmas-party', label: 'Christmas Party', description: '', tracks: [] },
      { id: 'new-year-party', label: 'New Year Party', description: '', tracks: [] },
    ];
    const ids = setsForCategory('party', sets).map((s) => s.id);
    expect(ids).toContain('christmas-party');
    expect(ids).toContain('new-year-party');
  });
});
