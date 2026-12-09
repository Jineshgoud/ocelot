import type { ModelSettings } from "@rakazo/contracts";
import { canonicalPiProviderId } from "@rakazo/contracts";
import type { StoredModelSecret } from "./model-secret.js";
import { catalogKnowsModel, compatibleModelSeesImages } from "./model-vision.js";

type LegacyCredential = { supportsImages?: boolean | null; defaultModel?: string | null };

/**
 * A provider's documented images-per-request cap, for models the bundled catalog does not
 * describe. The Mistral API rejects a request carrying more than eight images, including
 * models it hosts from other families, so a later call instead of a rejection rebuilds the
 * transcript down to the limit.
 */
const DEFAULT_MAX_IMAGES_PER_PROMPT: Readonly<Record<string, number>> = { mistral: 8 };

/**
 * The settings a model on this connection runs with. A model's own saved settings replace
 * everything; until it has some, values saved for the whole connection still apply to it.
 * Image input and thinking stay the catalog's answer for models it knows.
 */
export function connectionModelSettings(
  secret: StoredModelSecret,
  provider: string,
  modelId: string,
  credential?: LegacyCredential,
): ModelSettings {
  const settings = savedModelSettings(secret, modelId, credential);
  const imageDefault = DEFAULT_MAX_IMAGES_PER_PROMPT[canonicalPiProviderId(provider)];
  const limited =
    settings.maxImagesPerPrompt === undefined && imageDefault !== undefined
      ? { ...settings, maxImagesPerPrompt: imageDefault }
      : settings;
  if (!catalogKnowsModel(provider, modelId)) return limited;
  const { images: _images, reasoning: _reasoning, ...limits } = limited;
  return limits;
}

function savedModelSettings(
  secret: StoredModelSecret,
  modelId: string,
  credential?: LegacyCredential,
): ModelSettings {
  const own = secret.models?.[modelId.trim()];
  if (own) return own;
  const settings: ModelSettings = {};
  if (secret.maxTokens !== undefined) settings.maxTokens = secret.maxTokens;
  if (secret.kind !== "oauth" && secret.contextWindow !== undefined)
    settings.contextWindow = secret.contextWindow;
  if (secret.kind === "openai_compatible") {
    if (secret.reasoning !== undefined) settings.reasoning = secret.reasoning;
    if (compatibleModelSeesImages(credential ?? {}, secret, modelId)) settings.images = true;
    if (secret.maxImagesPerPrompt !== undefined)
      settings.maxImagesPerPrompt = secret.maxImagesPerPrompt;
  }
  return settings;
}

/**
 * Store one model's settings on the connection. Empty settings return it to the model card: the
 * entry goes away, unless values saved for the whole connection would apply to it instead.
 */
export function withModelSettings<T extends StoredModelSecret>(
  secret: T,
  modelId: string,
  settings: ModelSettings,
): T {
  const { [modelId.trim()]: _replaced, ...others } = secret.models ?? {};
  const keep = Object.keys(settings).length > 0 || hasConnectionWideSettings(secret);
  const models = keep ? { ...others, [modelId.trim()]: settings } : others;
  return { ...secret, models: Object.keys(models).length > 0 ? models : undefined };
}

function hasConnectionWideSettings(secret: StoredModelSecret): boolean {
  return (
    secret.maxTokens !== undefined ||
    (secret.kind !== "oauth" && secret.contextWindow !== undefined) ||
    (secret.kind === "openai_compatible" &&
      (secret.reasoning !== undefined ||
        secret.maxImagesPerPrompt !== undefined ||
        // Without a per-model list, the connection's earlier image answer can still apply.
        secret.visionModelIds === undefined ||
        secret.visionModelIds.length > 0))
  );
}
