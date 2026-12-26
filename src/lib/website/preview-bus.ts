/**
 * The Website editor's one small event bus (browser only, no React):
 * autosave emits `saved` once a change is stored, a section card emits `show`
 * when it opens, and the live preview pane emits `select` when a section is
 * clicked in the site. Listeners are called in the order they were added; one
 * that throws never stops the others.
 */

export type PreviewSelect = { section: string; page: string };

export type PreviewEvents = {
  saved: undefined;
  show: string;
  select: PreviewSelect;
};

export type PreviewEventName = keyof PreviewEvents;

type Handler<E extends PreviewEventName> = (payload: PreviewEvents[E]) => void;

type EmitArgs<E extends PreviewEventName> = PreviewEvents[E] extends undefined
  ? [event: E]
  : [event: E, payload: PreviewEvents[E]];

export type PreviewBus = {
  emit<E extends PreviewEventName>(...args: EmitArgs<E>): void;
  on<E extends PreviewEventName>(event: E, handler: Handler<E>): () => void;
};

/** A fresh bus; exported for tests. The app uses `previewBus`. */
export function createPreviewBus(): PreviewBus {
  const handlers: { [E in PreviewEventName]: Set<Handler<E>> } = {
    saved: new Set(),
    show: new Set(),
    select: new Set(),
  };

  return {
    emit<E extends PreviewEventName>(...args: EmitArgs<E>) {
      const [event, payload] = args as [E, PreviewEvents[E]];
      const set = handlers[event] as Set<Handler<E>> | undefined;
      if (!set) return;
      for (const handler of [...set]) {
        try {
          handler(payload);
        } catch (error) {
          // A listener's trouble is its own; the others still hear the event.
          console.error(`previewBus ${event} listener failed`, error);
        }
      }
    },
    on<E extends PreviewEventName>(event: E, handler: Handler<E>) {
      const set = handlers[event] as Set<Handler<E>>;
      set.add(handler);
      return () => {
        set.delete(handler);
      };
    },
  };
}

export const previewBus: PreviewBus = createPreviewBus();
