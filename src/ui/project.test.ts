import { expect, test } from 'vitest';
import manifest from '../../package.json';

test('工作台保持零运行时依赖', () => {
  expect(Object.keys(manifest.dependencies ?? {})).toEqual([]);
});
