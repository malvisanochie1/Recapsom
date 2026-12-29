import { readJson, writeJson } from '@/features/storage/b2.api';
import { storage } from '@/features/storage/session';

import { useNoticeStore } from './notices.store';

const NOTICE_FILE = 'storage/notice.json';

/**
 * Notes that this person has seen the rule about deleting after a week. Their older videos get a whole week from this
 * moment, and nothing of theirs is ever deleted before it (the engine's storage/week.py).
 */
export async function noteWeekSeen(): Promise<void> {
  const session = await storage();
  if (!(await readJson(session, NOTICE_FILE))) {
    await writeJson(session, NOTICE_FILE, { since: Math.floor(Date.now() / 1000) });
  }
  useNoticeStore.getState().markWeekNoted();
}
