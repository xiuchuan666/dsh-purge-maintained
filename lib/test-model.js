// lib/test-model.js — 评测默认模型的唯一来源。
//
// 2026-12-10 起按用户要求：所有评测脚本默认使用 MiniMax M4，不再默认 DeepSeek Flash。
// 需要临时换模型时用 CLI --model 覆盖（例如 --model auto/deepseek-v4.1-flash）。
export const DEFAULT_TEST_MODEL = 'auto/minimax-m4';
export const DEFAULT_TEST_MODEL_FAMILY = 'minimax';
