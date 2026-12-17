import type { Terrain } from '../sim/types';

export const TERRAIN_COLORS: Record<Terrain, string> = {
  plains: '#a8b46a',
  hills: '#b48a52',
  mountain: '#8a7d78',
  forest: '#3f8f55',
  desert: '#e0bd78',
  urban: '#ff4fd2',
  flood: '#3fa3c4',
};

/** Development 0..10: from dead grey to neon cyan/magenta. */
export const DEV_COLORS = [
  '#3a3530', '#5a4a3a', '#7a5a34', '#9a6a2c', '#b8782a', '#d08a2e',
  '#c9a23c', '#4fc3b0', '#2fc6ff', '#7a7dff', '#ff3fd2',
];

export const TERRAIN_NAMES: Record<Terrain, string> = {
  plains: '平原',
  hills: '丘陵',
  mountain: '山地',
  forest: '森林',
  desert: '沙漠',
  urban: '城市',
  flood: '洪泛区',
};
