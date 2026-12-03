import type { IncomingMessage, ServerResponse } from 'node:http'

export function handleResolveMedia(
  request: IncomingMessage,
  response: ServerResponse,
  env: Record<string, string | undefined>,
): Promise<void>
