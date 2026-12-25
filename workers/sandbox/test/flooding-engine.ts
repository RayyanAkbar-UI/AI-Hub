/** Stands in for an engine that was taken over and answers without end. */
const flood = (): void => {
  while (process.stdout.write('x'.repeat(65_536)));
  process.stdout.once('drain', flood);
};
flood();
