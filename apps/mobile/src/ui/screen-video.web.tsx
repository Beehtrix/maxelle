import { useEffect, useRef } from 'react';
import { videoPage, type FromVideo } from '../logic/video-page';
import type { WatchView } from '../logic/watch';

export function ScreenVideo({ view }: { view: WatchView }) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const heard = ({ source, data }: MessageEvent) => {
      const page = frame.current?.contentWindow;
      if (!page || source !== page) return;
      const said = JSON.parse(String(data)) as FromVideo;
      if ('ready' in said)
        view.show(
          said.ready ? (message) => page.postMessage(JSON.stringify(message), '*') : undefined,
        );
      else if ('lost' in said) view.lost();
      else view.drawn(said.drawn);
    };
    window.addEventListener('message', heard);
    return () => {
      window.removeEventListener('message', heard);
      view.show(undefined);
    };
  }, [view]);
  return (
    <iframe
      ref={frame}
      title="Video"
      aria-hidden
      tabIndex={-1}
      sandbox="allow-scripts"
      srcDoc={videoPage}
      style={{ border: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    />
  );
}
