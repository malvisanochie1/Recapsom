import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import Pause from 'lucide-react-native/icons/pause';
import Volume2 from 'lucide-react-native/icons/volume-2';
import { useEffect } from 'react';

import { Button } from '@/components/ui/Button';

import type { Voice } from '../narration';

/** One recorded hook line per voice, at natural speed; playback speed is applied with pitch kept. */
const SAMPLES: Record<Exclude<Voice, 'mix'>, number> = {
  andrew: require('../../../../assets/voices/andrew.mp3'),
  brian: require('../../../../assets/voices/brian.mp3'),
  christopher: require('../../../../assets/voices/christopher.mp3'),
  guy: require('../../../../assets/voices/guy.mp3'),
  steffan: require('../../../../assets/voices/steffan.mp3'),
  ryan: require('../../../../assets/voices/ryan.mp3'),
  ava: require('../../../../assets/voices/ava.mp3'),
  emma: require('../../../../assets/voices/emma.mp3'),
  abeo: require('../../../../assets/voices/abeo.mp3'),
  ezinne: require('../../../../assets/voices/ezinne.mp3'),
  madhur: require('../../../../assets/voices/madhur.mp3'),
  swara: require('../../../../assets/voices/swara.mp3'),
  jorge: require('../../../../assets/voices/jorge.mp3'),
  dalia: require('../../../../assets/voices/dalia.mp3'),
  antonio: require('../../../../assets/voices/antonio.mp3'),
  francisca: require('../../../../assets/voices/francisca.mp3'),
};

interface Props {
  voice: Exclude<Voice, 'mix'>;
  speed: number;
}

/** Plays a few sentences in the chosen voice at the chosen speed, so the pace can be judged first. */
export function VoicePreview({ voice, speed }: Props) {
  const player = useAudioPlayer(SAMPLES[voice]);
  const status = useAudioPlayerStatus(player);

  useEffect(() => {
    void setAudioModeAsync({ playsInSilentMode: true });
  }, []);

  useEffect(() => {
    player.replace(SAMPLES[voice]);
  }, [player, voice]);

  const toggle = async () => {
    if (status.playing) {
      player.pause();
      return;
    }
    player.setPlaybackRate(speed, 'high');
    await player.seekTo(0);
    player.play();
  };

  return (
    <Button
      label={status.playing ? 'Stop' : `Hear it at ${speed.toFixed(1)}x`}
      variant="secondary"
      icon={status.playing ? Pause : Volume2}
      onPress={() => void toggle()}
    />
  );
}
