'use client';

import { useEffect, useRef } from 'react';
import { useWs } from './ws-context';
import type { WsEntityChange } from '@/types';

/**
 * Hook that fires a callback when the server pushes real-time entity changes
 * for the current workspace. Use it in pages/components that display entity
 * lists so they can auto-refresh.
 *
 * Example:
 *   useEntityChangeListener((msg) => {
 *     if (msg.entity_type === 'task') refreshTasks();
 *   });
 */
export function useEntityChangeListener(
  callback: (msg: WsEntityChange) => void,
) {
  const { onEntityChange } = useWs();
  const cbRef = useRef(callback);

  useEffect(() => {
    cbRef.current = callback;
  });

  useEffect(() => {
    return onEntityChange((msg) => cbRef.current(msg));
  }, [onEntityChange]);
}
