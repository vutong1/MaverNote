'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import { useWs } from './ws-context';
import type { WsServerMessage, WsPresence } from '@/types';

import { IndexeddbPersistence } from 'y-indexeddb';

/**
 * Custom hook that manages a Yjs Y.Doc synced over the app's existing
 * WebSocket connection. Returns the Y.Doc (always the same reference for
 * a given docId) plus presence info.
 *
 * Usage:
 *   const { ydoc, connected, presence } = useCollabDoc(docId);
 *   // pass ydoc to Tiptap Collaboration extension
 */
export function useCollabDoc(docId: string | null) {
  const { send, onMessage, status } = useWs();
  const ydocRef = useRef<Y.Doc | null>(null);
  const persistenceRef = useRef<IndexeddbPersistence | null>(null);
  const [ydoc, setYdoc] = useState<Y.Doc | null>(null);
  const [connected, setConnected] = useState(false);
  const [presence, setPresence] = useState<WsPresence['users']>([]);
  const joinedRef = useRef<string | null>(null);
  const cleanupRef = useRef<Array<() => void>>([]);

  // Reset ydoc when docId changes
  useEffect(() => {
    let doc: Y.Doc | null = null;
    let persistence: IndexeddbPersistence | null = null;
    if (docId) {
      doc = new Y.Doc();
      persistence = new IndexeddbPersistence(`mavernote-doc-${docId}`, doc);
    }
    const t = setTimeout(() => {
      setYdoc(doc);
    }, 0);
    ydocRef.current = doc;
    persistenceRef.current = persistence;
    return () => {
      clearTimeout(t);
      persistence?.destroy();
      persistenceRef.current = null;
      doc?.destroy();
      ydocRef.current = null;
      setYdoc(null);
    };
  }, [docId]);

  // Join/leave doc room & wire up sync
  useEffect(() => {
    if (!docId || status !== 'connected' || !ydocRef.current) return;
    const ydoc = ydocRef.current;

    // Join room
    send({ type: 'doc-join', doc_id: docId });
    joinedRef.current = docId;

    // Listen for initial sync
    const unsubSync = onMessage('doc-sync', (msg: WsServerMessage) => {
      if (msg.type !== 'doc-sync' || msg.doc_id !== docId) return;
      try {
        const binary = Uint8Array.from(atob(msg.state), (c) => c.charCodeAt(0));
        Y.applyUpdate(ydoc, binary);
        setConnected(true);
      } catch (e) {
        console.error('[collab] Failed to apply doc-sync:', e);
        setConnected(false);
      }
    });

    // Listen for incremental updates from other users
    const unsubUpdate = onMessage('doc-update', (msg: WsServerMessage) => {
      if (msg.type !== 'doc-update' || msg.doc_id !== docId) return;
      try {
        const binary = Uint8Array.from(atob(msg.update), (c) => c.charCodeAt(0));
        Y.applyUpdate(ydoc, binary);
      } catch (e) {
        console.error('[collab] Failed to apply doc-update:', e);
      }
    });

    // Listen for presence changes
    const unsubPresence = onMessage('presence', (msg: WsServerMessage) => {
      if (msg.type !== 'presence' || msg.doc_id !== docId) return;
      setPresence(msg.users);
    });

    // Send local updates to server
    const onYjsUpdate = (update: Uint8Array, origin: unknown) => {
      // Don't echo back updates we received from the server
      if (origin === 'remote') return;
      const b64 = btoa(String.fromCharCode(...update));
      send({ type: 'doc-update', doc_id: docId, update: b64 });
    };
    ydoc.on('update', onYjsUpdate);

    cleanupRef.current = [unsubSync, unsubUpdate, unsubPresence];

    return () => {
      ydoc.off('update', onYjsUpdate);
      cleanupRef.current.forEach((fn) => fn());
      cleanupRef.current = [];
      if (joinedRef.current === docId) {
        send({ type: 'doc-leave', doc_id: docId });
        joinedRef.current = null;
      }
      setConnected(false);
      setPresence([]);
    };
  }, [docId, status, send, onMessage]);

  return {
    ydoc,
    connected,
    presence,
  };
}
