import { cutSlab, type CutRequest } from './cutting';

self.onmessage = (event: MessageEvent<CutRequest>) => {
  self.postMessage(cutSlab(event.data));
};
