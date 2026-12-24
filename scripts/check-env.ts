/** AI, media and search providers, clouds that sell them, and payment services. */
const SERVICES = [
  'AI21|ALIBABA|ALIYUN|ANTHROPIC|ASSEMBLYAI|AWS|AZURE|BEDROCK|CEREBRAS|CF|CLAUDE(?=_API|_CODE_OAUTH)|CLOUDFLARE|COHERE',
  'DASHSCOPE|DEEPGRAM|DEEPINFRA|DEEPSEEK|ELEVENLABS|EXA|FAL|FIREWORKS|GCP|GEMINI|GITHUB_MODELS|GOOGLE|GROK|GROQ',
  'HF|HUGGINGFACE|HUGGINGFACEHUB|HUGGING_FACE|MINIMAX|MISTRAL|MOONSHOT|NVIDIA|OPENAI|OPENROUTER|PERPLEXITY|PPLX|QWEN',
  'REPLICATE|RUNWAY|SERPAPI|SERPER|STABILITY|TAVILY|TOGETHER|VERTEX|VOYAGE|XAI',
  'ADYEN|BRAINTREE|DANA|DOKU|DUITKU|ESPAY|FASPAY|FLIP|GOPAY|IPAYMU|MIDTRANS|NICEPAY|OVO',
  'PAYPAL|SHOPEEPAY|STRIPE|TRIPAY|XENDIT',
].join('|');
/** Settings around a credential, such as OPENAI_TOKEN_LIMIT or AZURE_KEY_VAULT_URL. */
const NOT_A_SETTING =
  '(?![A-Z]|_(?:BUDGET|COUNT|ENDPOINT|EXPIR|LENGTH|LIMIT|NAME|TTL|TYPE|URI|URL|USAGE|VAULT))';
const SERVICE_CREDENTIAL = new RegExp(
  `(?:^|_)(?:${SERVICES})(?:_\\w*|API_?)?(?:KEYS?|SECRETS?|TOKEN|PASSWORD|CREDENTIALS?)${NOT_A_SETTING}`,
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
