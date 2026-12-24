/** AI, media and search providers, clouds that sell them, and payment services. */
const SERVICES = [
  'AI21|ANTHROPIC|ASSEMBLYAI|AWS|AZURE|BEDROCK|CEREBRAS|CLAUDE(?=_API)|CLOUDFLARE|COHERE',
  'DASHSCOPE|DEEPGRAM|DEEPINFRA|DEEPSEEK|ELEVENLABS|EXA|FAL|FIREWORKS|GEMINI|GOOGLE|GROK|GROQ',
  'HF|HUGGINGFACE|HUGGING_FACE|MISTRAL|MOONSHOT|NVIDIA|OPENAI|OPENROUTER|PERPLEXITY|PPLX',
  'REPLICATE|RUNWAY|SERPAPI|SERPER|STABILITY|TAVILY|TOGETHER|VERTEX|VOYAGE|XAI',
  'ADYEN|BRAINTREE|DOKU|DUITKU|MIDTRANS|PAYPAL|STRIPE|TRIPAY|XENDIT',
].join('|');
const SERVICE_CREDENTIAL = new RegExp(
  `(?:^|_)(?:${SERVICES})\\w*(?:KEYS?|SECRETS?|TOKEN|PASSWORD|CREDENTIALS?)(?![A-Z])`,
  'i',
);
/** Names that nearly always hold a credential of some service, also of one not listed above. */
const ANY_CREDENTIAL = /(?:API_?KEYS?|SECRET_?KEY|SERVER_?KEY)(?![A-Z])/i;

/**
 * Finds provider and payment credentials by NAME only. Values are never read or printed.
 * A credential under an unusual name is missed, so no finding is not a proof.
 */
export const findCredentialNames = (names: readonly string[]): string[] =>
  names.filter((name) => SERVICE_CREDENTIAL.test(name) || ANY_CREDENTIAL.test(name)).sort();

if (import.meta.main) {
  const found = findCredentialNames(Object.keys(process.env));
  for (const name of found) console.log(`present: ${name} (value not read)`);
  console.log(`${found.length} provider or payment credential variable(s) found, by name only`);
  // The mock product needs none of them.
  process.exitCode = found.length === 0 ? 0 : 1;
}
