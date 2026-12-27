/**
 * The page that turns the video of a computer into a picture. It runs in a web view, because that
 * has the video decoder of the phone on iOS, Android and in the browser alike. It loads nothing,
 * and what it is given is gone with the next picture.
 */
export type ToVideo = { n: number; key: boolean; data: string } | { clear: true };
export type FromVideo =
  /** Whether this phone can show video at all. */
  | { ready: boolean }
  | { drawn: number; width: number; height: number }
  /** It cannot go on without a picture that stands on its own. */
  | { lost: true };

/** Kept as text: the engine of the phone cannot give back the source of a function. */
const script = String.raw`
  const scope = window;
  const say = (message) => {
      const text = JSON.stringify(message);
      if (scope.ReactNativeWebView)
          scope.ReactNativeWebView.postMessage(text);
      else
          window.parent.postMessage(text, '*');
  };
  const canvas = document.querySelector('canvas');
  const brush = canvas.getContext('2d', { alpha: false, desynchronized: true });
  let decoder;
  let codec = '';
  let waiting = true;
  const lost = () => {
      decoder = undefined;
      codec = '';
      if (!waiting)
          say({ lost: true });
      waiting = true;
  };
  /** The profile and level stand right after the mark of the first part. */
  const codecOf = (bytes) => {
      for (let at = 0; at + 7 < bytes.length; at++)
          if (!bytes[at] && !bytes[at + 1] && bytes[at + 2] === 1 && (bytes[at + 3] & 31) === 7)
              return ('avc1.' +
                  [...bytes.subarray(at + 4, at + 7)].map((b) => b.toString(16).padStart(2, '0')).join(''));
      return '';
  };
  const open = (next) => {
      if (decoder && decoder.state !== 'closed')
          decoder.close();
      const mine = new VideoDecoder({
          output(frame) {
              if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
                  canvas.width = frame.displayWidth;
                  canvas.height = frame.displayHeight;
              }
              brush.drawImage(frame, 0, 0);
              say({ drawn: frame.timestamp, width: frame.displayWidth, height: frame.displayHeight });
              frame.close();
          },
          error: () => {
              if (decoder === mine)
                  lost();
          },
      });
      mine.configure({ codec: next, optimizeForLatency: true });
      decoder = mine;
      codec = next;
  };
  const take = ({ data }) => {
      if (typeof data !== 'string')
          return;
      const message = JSON.parse(data);
      if (message.clear) {
          if (decoder && decoder.state !== 'closed')
              decoder.close();
          decoder = undefined;
          codec = '';
          waiting = true;
          brush.clearRect(0, 0, canvas.width, canvas.height);
          return;
      }
      if (waiting && !message.key)
          return;
      const text = atob(message.data);
      const bytes = new Uint8Array(text.length);
      for (let at = 0; at < text.length; at++)
          bytes[at] = text.charCodeAt(at);
      try {
          const next = message.key ? codecOf(bytes) : codec;
          if (next !== codec || !decoder)
              open(next);
          waiting = false;
          decoder.decode(new EncodedVideoChunk({
              type: message.key ? 'key' : 'delta',
              timestamp: message.n,
              data: bytes,
          }));
      }
      catch {
          lost();
      }
  };
  // The bridge of Android speaks to the document.
  window.addEventListener('message', take);
  document.addEventListener('message', take);
  if (typeof VideoDecoder !== 'function')
      say({ ready: false });
  else
      VideoDecoder.isConfigSupported({ codec: 'avc1.4d0028', optimizeForLatency: true }).then(({ supported }) => say({ ready: supported === true }), () => say({ ready: false }));
`;

export const videoPage = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Screen</title>
<style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}canvas{display:block;width:100%;height:100%}</style>
</head><body><canvas aria-hidden="true"></canvas><script>(() => {${script}})()</script></body></html>`;
