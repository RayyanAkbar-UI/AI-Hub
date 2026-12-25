/** Stands in for an engine that gives the reply in the source, and then ends as the source says. */
const parts: Buffer[] = [];
for await (const part of process.stdin) parts.push(part as Buffer);
const { source } = JSON.parse(Buffer.concat(parts).toString()) as { source: string };
const { reply, ending } = JSON.parse(source) as { reply: unknown; ending: string };
process.stdout.write(JSON.stringify(reply), () => {
  if (ending === 'abort') process.abort();
  if (ending === 'hang') setInterval(() => undefined, 1_000);
  else process.exit(ending === 'fault' ? 3 : 0);
});

export {};
