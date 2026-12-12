// Each store owns an independent queue. Failure must not stall later work.
export function createSerialQueue() {
  let tail = Promise.resolve();
  return task => {
    const result = tail.then(task);
    tail = result.catch(() => {});
    return result;
  };
}
