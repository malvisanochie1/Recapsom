import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/** A tap-able follow-up under a reply: opens a screen or runs one of the assistant's actions. */
export interface ChatButton {
  label: string;
  /** A screen to open, e.g. "/trending" or "/job/abc". */
  route?: string;
  /** Route parameters for the screen. */
  params?: Record<string, string>;
  /** A message to send as if typed. */
  say?: string;
}

export interface ChatMessage {
  id: string;
  from: 'me' | 'assistant';
  text: string;
  buttons?: ChatButton[];
  /** Voices to play right in the chat. */
  voices?: string[];
  at: number;
}

interface ChatState {
  messages: ChatMessage[];
  add: (message: Omit<ChatMessage, 'id' | 'at'>) => void;
  clear: () => void;
}

const KEPT = 80;

/** The conversation stays on this device only, the newest 80 messages. */
export const useChatStore = create<ChatState>()(
  persist(
    (set) => ({
      messages: [],
      add: (message) =>
        set((state) => ({
          messages: [
            ...state.messages,
            { ...message, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, at: Date.now() },
          ].slice(-KEPT),
        })),
      clear: () => set({ messages: [] }),
    }),
    { name: 'recapsom.assistant', storage: createJSONStorage(() => AsyncStorage) },
  ),
);
