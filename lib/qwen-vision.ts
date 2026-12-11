import OpenAI from "openai";
import { QWEN_VISION_MODEL } from "./qwen-models";

const FALLBACK_MODEL = "qwen3-vl-plus";

export async function createVisionCompletion(
  client: OpenAI,
  request: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming,
) {
  if (request.model !== QWEN_VISION_MODEL) {
    return { completion: await client.chat.completions.create(request), model: request.model };
  }

  try {
    const options = { ...request, reasoning_effort: "none" } as const;
    return { completion: await client.chat.completions.create(options), model: request.model };
  } catch (error) {
    if (!(error instanceof OpenAI.APIError) || error.status !== 404 || !/model/i.test(error.message)) throw error;
    const completion = await client.chat.completions.create({ ...request, model: FALLBACK_MODEL });
    return { completion, model: FALLBACK_MODEL };
  }
}
