import { useEffect, useRef, useState } from 'react';
import { WebView } from 'react-native-webview';
import { videoPage, type FromVideo } from '../logic/video-page';
import type { WatchView } from '../logic/watch';

/** Never asked for. A page of https is allowed to use the video decoder. */
const base = 'https://screen.maxelle.invalid/';

/** Draws the video of a computer. On a phone without the decoder the view goes on with pictures. */
export function ScreenVideo({ view }: { view: WatchView }) {
  const web = useRef<WebView<object>>(null);
  const [run, setRun] = useState(0);
  useEffect(() => () => view.show(undefined), [view]);
  const again = () => {
    view.show(undefined);
    setRun((count) => count + 1);
  };
  return (
    <WebView
      key={run}
      ref={web}
      testID="screen-video"
      source={{ html: videoPage, baseUrl: base }}
      originWhitelist={['*']}
      onShouldStartLoadWithRequest={({ url }) => url === base || url === 'about:blank'}
      onMessage={({ nativeEvent }) => {
        const said = JSON.parse(nativeEvent.data) as FromVideo;
        if ('ready' in said)
          view.show(
            said.ready ? (message) => web.current?.postMessage(JSON.stringify(message)) : undefined,
          );
        else if ('lost' in said) view.lost();
        else view.drawn(said.drawn);
      }}
      onContentProcessDidTerminate={again}
      onRenderProcessGone={again}
      scrollEnabled={false}
      style={{ flex: 1, backgroundColor: 'transparent' }}
    />
  );
}
