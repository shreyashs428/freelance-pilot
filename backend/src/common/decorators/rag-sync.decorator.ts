import { SetMetadata } from '@nestjs/common';

export const RAG_SYNC_KEY = 'ragSync';
/**
 * Marks a controller (or handler) whose successful POST/PATCH/PUT/DELETE requests change the RAG
 * corpus. The global RagSyncInterceptor then notifies the AI service (debounced, fire-and-forget).
 */
export const RagSync = (enabled = true) => SetMetadata(RAG_SYNC_KEY, enabled);
