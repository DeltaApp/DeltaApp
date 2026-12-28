import { begin, type Question } from './bot';

self.onmessage = ({ data }: MessageEvent<Question>) => {
  const search = begin(data);
  while (!search.step(Infinity));
  self.postMessage(search.answer());
};
