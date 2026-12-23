/** Checks shared by `npm run setup` and `npm run check:env`. The key goes to OpenRouter and nowhere else, and is never printed. */
const API = 'https://openrouter.ai/api/v1';
const signal = () => AbortSignal.timeout(15_000);

export type KeyCheck = { state: 'valid'; freeTier: boolean } | { state: 'rejected' } | { state: 'unreachable'; detail: string };

export async function checkKey(key: string): Promise<KeyCheck> {
  try {
    const response = await fetch(`${API}/key`, { headers: { authorization: `Bearer ${key}` }, signal: signal() });
    if (response.status === 401 || response.status === 403) return { state: 'rejected' };
    if (!response.ok) return { state: 'unreachable', detail: `OpenRouter answered ${response.status}` };
    const { data } = await response.json() as { data?: { is_free_tier?: boolean } };
    return { state: 'valid', freeTier: data?.is_free_tier === true };
  } catch (error) {
    return { state: 'unreachable', detail: error instanceof Error ? error.message : String(error) };
  }
}

/** Returns what is wrong with the model, or null if it is fine or could not be checked. */
export async function modelProblem(model: string): Promise<string | null> {
  // Routers such as openrouter/free pick a model that supports what the request needs.
  if (model.startsWith('openrouter/')) return null;
  try {
    const response = await fetch(`${API}/models`, { signal: signal() });
    if (!response.ok) return null;
    const { data } = await response.json() as { data: { id: string; supported_parameters?: string[] }[] };
    const found = data.find((candidate) => candidate.id === model);
    if (!found) return `${model} is not on OpenRouter. See https://openrouter.ai/models?supported_parameters=tools`;
    return found.supported_parameters?.includes('tools') === false ? `${model} cannot use tools, which the agent needs` : null;
  } catch {
    return null;
  }
}
