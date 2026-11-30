/** Task queues: general newsroom work, and the LLM queue the llm worker drains one task at a time. */
export const TASK_QUEUE = 'newsroom';
export const LLM_TASK_QUEUE = 'llm';
/** Speech synthesis, one episode at a time: free-tier rate limits and one budget check at a time. */
export const AUDIO_TASK_QUEUE = 'audio';
