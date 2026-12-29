import { useState } from 'react';

import { missingFor } from '@/features/setup/needs';
import type { Step } from '@/features/setup/steps';
import { errorMessage } from '@/lib/http';

import { act, liveState } from './actions';
import { useChatStore } from './assistant.store';
import { think } from './brain';

/** Sends a message, lets the brain decide, carries out the action and posts the answer. */
export function useAssistant() {
  const messages = useChatStore((s) => s.messages);
  const add = useChatStore((s) => s.add);
  const [isThinking, setThinking] = useState(false);
  const [missing, setMissing] = useState<Step[]>([]);

  /** Resolves to false when the message has to wait for a key, so it stays in the box. */
  const send = async (text: string): Promise<boolean> => {
    const said = text.trim();
    if (!said || isThinking) return false;
    const needed = await missingFor('assistant');
    setMissing(needed);
    if (needed.length) return false;
    const history = useChatStore.getState().messages;
    add({ from: 'me', text: said });
    setThinking(true);
    try {
      const plan = await think(said, history, await liveState());
      add({ from: 'assistant', ...(await act(plan)) });
    } catch (error) {
      add({ from: 'assistant', text: errorMessage(error) });
    } finally {
      setThinking(false);
    }
    return true;
  };

  return { messages, isThinking, missing, send, clear: useChatStore.getState().clear };
}
