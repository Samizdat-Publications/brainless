// Preact hook for a memo card: one VO player per line id, disposed with the card.
import { useEffect, useMemo } from 'preact/hooks';
import { createVoPlayer, type VoPlayer } from './vo.ts';

export function useVoMemo(id: string): VoPlayer {
  const p = useMemo(() => createVoPlayer(id), [id]);
  useEffect(() => () => p.dispose(), [p]);
  return p;
}
