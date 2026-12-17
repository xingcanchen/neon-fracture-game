// Campaign levels in play order. Content lives in data/campaign/*.json.
import detroit from '../../data/campaign/detroit.json';
import type { CampaignDef } from './campaign';

export const LEVELS: CampaignDef[] = [detroit as unknown as CampaignDef].sort((a, b) => a.order - b.order);

export const levelById = (id: string) => LEVELS.find((l) => l.id === id);
