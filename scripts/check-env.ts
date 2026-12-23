/**
 * Reports provider and payment credential variables by NAME only. Values are never
 * read or printed. Exits 1 when any exists, because Phase 0 needs none of them.
 */
export const CREDENTIAL_NAME =
  /(OPENAI|ANTHROPIC|CLAUDE(?=_API)|GEMINI|GOOGLE|OPENROUTER|MISTRAL|COHERE|GROQ|DEEPSEEK|XAI|HUGGINGFACE|HF|REPLICATE|ELEVENLABS|STABILITY|STRIPE|MIDTRANS|XENDIT)\w*(API_?KEY|SECRET|TOKEN|SERVER_KEY)/i;

export const findCredentialNames = (names: readonly string[]): string[] =>
  names.filter((name) => CREDENTIAL_NAME.test(name)).sort();

if (import.meta.main) {
  const found = findCredentialNames(Object.keys(process.env));
  for (const name of found) console.log(`present: ${name} (value not read)`);
  console.log(`${found.length} provider or payment credential variable(s) found`);
  process.exitCode = found.length === 0 ? 0 : 1;
}
