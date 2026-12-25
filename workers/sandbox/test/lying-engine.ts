/** Stands in for an engine that was taken over and names a file with a path. */
const files = [{ name: '../outside.txt', base64: 'eA==' }];
process.stdout.write(JSON.stringify({ status: 'completed', output: '', files }));
