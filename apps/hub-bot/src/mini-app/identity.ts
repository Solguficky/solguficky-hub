import type { Client } from "@connectrpc/connect";
import { createClient } from "@connectrpc/connect";
import {
  createGrpcTransport,
  Http2SessionManager,
} from "@connectrpc/connect-node";
import { IdentityService } from "../../gen/identity/v1/identity_service_pb.js";
import { presentServiceToken, requestIdHeader } from "../core/rpc-metadata.js";

// Минимальный клиент Mini App: только read-only CheckHubAccess (ADR-090, п. 3).
// Ответ несёт granted и identity_id, без Telegram-ника; сервер Mini App не
// кэширует право и читает актуальное состояние Identity на каждый запрос.
export type HubAccess = {
  granted: boolean;
  identityId: string;
};

export type HubAccessPort = {
  check(telegramUserId: bigint, requestId: string): Promise<HubAccess>;
  close(): void;
};

export type CheckHubAccessRpc = Pick<
  Client<typeof IdentityService>,
  "checkHubAccess"
>;

export const hubAccessTimeoutMs = 3_000;

export function createHubAccessPort(
  rpc: CheckHubAccessRpc,
  timeoutMs: number = hubAccessTimeoutMs,
): HubAccessPort {
  return {
    async check(telegramUserId, requestId) {
      const response = await rpc.checkHubAccess(
        { telegramUserId },
        { timeoutMs, headers: { [requestIdHeader]: requestId } },
      );
      return { granted: response.granted, identityId: response.identityId };
    },
    close() {},
  };
}

export function createIdentityClient(options: {
  identityUrl: string;
  serviceToken: string;
}): HubAccessPort {
  const session = new Http2SessionManager(options.identityUrl);
  const identity = createClient(
    IdentityService,
    createGrpcTransport({
      baseUrl: options.identityUrl,
      sessionManager: session,
      interceptors: [presentServiceToken(options.serviceToken)],
    }),
  );
  const port = createHubAccessPort(identity);
  return {
    check: port.check,
    close: () => session.abort(),
  };
}
