import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { STAGE2_WEIGHTS } from '../src/stage2/params.ts';
import { FEATURE_LABELS } from '../src/web/labels.ts';

describe('feature labels', () => {
  it('exist for every feature of both stages', () => {
    const stage1 = ['rate_global', 'rate_package', 'rate_scope', 'rate_cluster', 'breadth_mature', 'rev_jump', 'rev_regression', 'dormant_awake', 'new_package', 'watchlist',
      'name_homoglyph', 'name_scope_typo', 'name_transposition', 'name_keyboard', 'name_separator', 'name_edit', 'name_reorder', 'name_affix'];
    for (const id of [...stage1, ...Object.keys(STAGE2_WEIGHTS)]) assert.ok(FEATURE_LABELS[id], `no label for ${id}`);
  });
});
