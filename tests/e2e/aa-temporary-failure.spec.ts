// TEMPORARY, for P4-05: shows that the required check "browser" fails if one part fails. Removed
// before the review.
import { expect, test } from '@playwright/test';

test('fails on purpose', () => {
  expect('a failing part').toBe('a red check');
});
