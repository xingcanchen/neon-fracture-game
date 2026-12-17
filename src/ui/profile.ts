// The player's out-of-match progress, kept in this browser / Electron profile.
import { newProfile, type Profile } from '../sim/meta';

const KEY = 'nf.profile.v1';

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...newProfile(), ...(JSON.parse(raw) as Partial<Profile>) };
  } catch {
    // unreadable storage: start fresh
  }
  return newProfile();
}

export function saveProfile(p: Profile) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // storage blocked: progress lasts for this session only
  }
}
