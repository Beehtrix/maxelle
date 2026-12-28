import { Asset } from 'expo-asset';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { RoutineReply } from '../logic/routines';
import { useServices } from '../services/context';
import { useVisits } from './use-visits';

/** Loaded only while visits are noticed. */
export function RoutineEngine() {
  return useVisits().on ? <Page /> : null;
}

/** The engine in a page of its own that shows nothing and can load nothing. */
function Page() {
  const { visits } = useServices();
  const view = useRef<WebView<object>>(null);
  const [page, setPage] = useState<string>();
  const waiting = useRef(new Map<number, (reply?: RoutineReply) => void>());
  const asked = useRef(0);
  useEffect(() => {
    Asset.fromModule(require('../../assets/routines/routines.html'))
      .downloadAsync()
      .then((asset) => setPage(asset.localUri ?? asset.uri))
      // Without the page there are no proposals, and nothing else changes.
      .catch(() => {});
    return () => visits.setRunner(undefined);
  }, [visits]);
  if (!page) return null;
  const run = () =>
    visits.setRunner(
      (request) =>
        new Promise((resolve, reject) => {
          const id = ++asked.current;
          const late = setTimeout(() => done(), 10_000);
          const done = (reply?: RoutineReply) => {
            clearTimeout(late);
            waiting.current.delete(id);
            if (reply) resolve(reply);
            else reject(new Error('The routines could not be read.'));
          };
          waiting.current.set(id, done);
          view.current?.postMessage(JSON.stringify({ id, request }));
        }),
    );
  return (
    <View
      style={styles.hidden}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <WebView
        ref={view}
        testID="routines"
        source={{ uri: page }}
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={({ url }) => url === page || url === 'about:blank'}
        onMessage={({ nativeEvent }) => {
          const said = JSON.parse(nativeEvent.data) as {
            ready?: true;
            id?: number;
            reply?: RoutineReply;
          };
          if (said.ready) run();
          else waiting.current.get(said.id!)?.(said.reply);
        }}
        allowFileAccess
        allowingReadAccessToURL={page}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        setSupportMultipleWindows={false}
        incognito
        cacheEnabled={false}
        domStorageEnabled={false}
        onContentProcessDidTerminate={() => view.current?.reload()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { position: 'absolute', width: 1, height: 1, opacity: 0 },
});
