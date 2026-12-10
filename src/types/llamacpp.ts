/** llama.cpp's server speaks the OpenAI API on this port unless it was started with --port. */
export const LLAMACPP_PROVIDER_ID = "llamacpp";
export const LLAMACPP_BASE_URL = "http://127.0.0.1:8080/v1";

/** One model llama.cpp's server answered with, as far as OpenCode needs to know. */
export interface LlamaCppModel {
  id: string;
  name: string;
  context: number | null;
  image: boolean;
  video: boolean;
  audio: boolean;
}
