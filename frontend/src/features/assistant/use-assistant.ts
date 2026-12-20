import { useState } from 'react';

import { errorMessage } from '@/lib/http';

import { act, liveState } from './actions';
import { useChatStore } from './assistant.store';
import { think } from './brain';

/** Sends a message, lets the brain decide, carries out the action and posts the answer. */
export function useAssistant() {
  const messages = useChatStore((s) => s.messages);
  const add = useChatStore((s) => s.add);
  const [isThinking, setThinking] = useState(false);

  const send = async (text: string) => {
    const said = text.trim();
    if (!said || isThinking) return;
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
  };

  return { messages, isThinking, send, clear: useChatStore.getState().clear };
}
